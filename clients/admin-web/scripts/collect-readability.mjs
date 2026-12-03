#!/usr/bin/env node
/**
 * Readability metrics collector for frontend (admin-web) and WeChat mini-program.
 *
 * Metrics emitted as JSON to stdout:
 *   {
 *     "frontend_file_lines": { "<repo-rel-posix-path>": <non-negative int>, ... },
 *     "frontend_component_use_state": { "<repo-rel-posix-path>#<Component>": <non-negative int>, ... },
 *     "mini_app_wxss_lines": { "<repo-rel-posix-path>": <non-negative int>, ... }
 *   }
 *
 * Parser runtime location (clients/admin-web/node_modules) is strictly separated
 * from the inspected --root directory so fixtures outside the repo work cleanly,
 * while missing AST runtime dependencies fail explicitly.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const RUNTIME_DIR = path.resolve(path.dirname(SCRIPT_PATH), "..");
const DEFAULT_REPO_ROOT = path.resolve(RUNTIME_DIR, "../..");

export const FRONTEND_SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  ".wxss",
  ".wxml",
  ".wxs",
  ".scss",
  ".less",
]);

export const AST_SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);

export const EXCLUDED_DIR_NAMES = new Set([
  "generated",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".vite",
  ".cache",
  ".turbo",
  ".git",
  "miniprogram_npm",
]);

const REACT_COMPONENT_TYPE_RE =
  /\b(?:FC|FunctionComponent|VFC|ReactElement|ReactNode|ReactPortal|MemoExoticComponent|ForwardRefExoticComponent|NamedExoticComponent)\b|\bJSX\.Element\b/;
const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9_$]*$/;
const HOOK_NAME_RE = /^use[A-Z]/;

/**
 * Count physical lines consistently across LF, CRLF, CR, empty files, and files
 * with or without a trailing newline.
 */
export function countLines(text) {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let newlines = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized.charCodeAt(i) === 10) newlines += 1;
  }
  return normalized.endsWith("\n") ? newlines : newlines + 1;
}

function readUtf8Strict(filePath) {
  const raw = fs.readFileSync(filePath);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    return decoder.decode(raw);
  } catch (err) {
    throw new Error(`Invalid UTF-8 content in ${filePath}: ${err.message}`);
  }
}

function toPosixRelPath(realRoot, absPath) {
  return path.relative(realRoot, absPath).split(path.sep).join("/");
}

function discoverFrontendFiles(realRoot) {
  const clientsDir = path.join(realRoot, "clients");
  let clientsStat;
  try {
    clientsStat = fs.statSync(clientsDir);
  } catch (err) {
    throw new Error(`Missing clients directory under ${realRoot}: ${err.message}`);
  }
  if (!clientsStat.isDirectory()) {
    throw new Error(`Expected clients directory at ${clientsDir}`);
  }

  const files = [];
  const visitedDirs = new Set();

  function walk(dirPath) {
    const realDir = fs.realpathSync(dirPath);
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    const entries = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      const stat = fs.statSync(fullPath); // Throws explicitly on broken symlinks or permission errors.
      if (stat.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name)) continue;
        walk(fullPath);
        continue;
      }
      if (!stat.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (!FRONTEND_SOURCE_EXTENSIONS.has(ext)) continue;

      const realFile = fs.realpathSync(fullPath);
      const relPath = toPosixRelPath(realRoot, fullPath);
      files.push({
        relPath,
        absPath: realFile,
        ext,
        isDeclarationFile: entry.name.toLowerCase().endsWith(".d.ts"),
      });
    }
  }

  walk(clientsDir);
  files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return files;
}

/**
 * Load the locked TypeScript runtime strictly from this script's runtime location
 * (clients/admin-web/node_modules), completely independent of the target root.
 */
async function loadTypeScriptRuntime(tsSpecifier = process.env.FE_READABILITY_TYPESCRIPT || "typescript") {
  let tsPkg;
  try {
    tsPkg = require(tsSpecifier);
  } catch (err) {
    throw new Error(
      `TypeScript AST runtime dependency missing (failed to load '${tsSpecifier}' from ${RUNTIME_DIR}): ${err.message}. ` +
        `Install frontend dependencies with 'npm --prefix clients/admin-web ci'.`
    );
  }

  if (typeof tsPkg?.createSourceFile === "function" && typeof tsPkg?.createProgram === "function") {
    return { mode: "classic", ts: tsPkg };
  }

  try {
    const asyncSubpath = tsSpecifier === "typescript" ? "typescript/unstable/async" : `${tsSpecifier}/unstable/async`;
    const astSubpath = tsSpecifier === "typescript" ? "typescript/unstable/ast" : `${tsSpecifier}/unstable/ast`;
    const [{ API }, { SyntaxKind }] = await Promise.all([import(asyncSubpath), import(astSubpath)]);
    if (typeof API !== "function" || !SyntaxKind) {
      throw new Error("Loaded TypeScript 7 modules did not expose API and SyntaxKind");
    }
    return { mode: "ts7", API, SyntaxKind };
  } catch (err) {
    throw new Error(
      `TypeScript AST runtime dependency incompatible or incomplete for '${tsSpecifier}' in ${RUNTIME_DIR}: ${err.message}.`
    );
  }
}

class LexicalScope {
  constructor(parent = null) {
    this.parent = parent;
    this.bindings = new Map();
  }

  set(name, kind) {
    if (name) this.bindings.set(name, kind);
  }

  lookup(name) {
    if (this.bindings.has(name)) return this.bindings.get(name);
    return this.parent ? this.parent.lookup(name) : undefined;
  }
}

function isLiteralString(node, kind) {
  return node?.kind === kind.StringLiteral || node?.kind === kind.NoSubstitutionTemplateLiteral;
}

function unwrapExpr(expr, kind) {
  let current = expr;
  while (
    current &&
    (current.kind === kind.ParenthesizedExpression ||
      current.kind === kind.AsExpression ||
      current.kind === kind.SatisfiesExpression ||
      current.kind === kind.NonNullExpression ||
      current.kind === kind.TypeAssertionExpression)
  ) {
    current = current.expression;
  }
  return current;
}

function staticPropertyName(nameNode, kind) {
  if (!nameNode) return undefined;
  if (nameNode.kind === kind.ComputedPropertyName) {
    const inner = unwrapExpr(nameNode.expression, kind);
    return isLiteralString(inner, kind) ? inner.text : undefined;
  }
  if (
    nameNode.kind === kind.Identifier ||
    nameNode.kind === kind.StringLiteral ||
    nameNode.kind === kind.NoSubstitutionTemplateLiteral ||
    nameNode.kind === kind.NumericLiteral
  ) {
    return nameNode.text;
  }
  return undefined;
}

function extractMember(expr, kind) {
  const node = unwrapExpr(expr, kind);
  if (!node) return null;
  if (node.kind === kind.PropertyAccessExpression) {
    return { receiver: node.expression, name: node.name?.text };
  }
  if (node.kind === kind.ElementAccessExpression) {
    const arg = unwrapExpr(node.argumentExpression, kind);
    if (isLiteralString(arg, kind)) {
      return { receiver: node.expression, name: arg.text };
    }
  }
  return null;
}

function isRequireReactCall(expr, scope, kind) {
  const node = unwrapExpr(expr, kind);
  if (!node || node.kind !== kind.CallExpression) return false;
  const callee = unwrapExpr(node.expression, kind);
  if (callee?.kind !== kind.Identifier || callee.text !== "require") return false;
  if (scope.lookup("require") !== undefined) return false;
  if (!node.arguments || node.arguments.length < 1) return false;
  const arg = unwrapExpr(node.arguments[0], kind);
  return isLiteralString(arg, kind) && arg.text === "react";
}

function isReactNamespaceExpr(expr, scope, kind) {
  const node = unwrapExpr(expr, kind);
  if (!node) return false;
  if (node.kind === kind.Identifier) {
    const binding = scope.lookup(node.text);
    if (binding === "react") return true;
    // Ambient React namespace (valid under jsx: "react-jsx" / UMD) when not locally shadowed.
    if (binding === undefined && node.text === "React") return true;
    return false;
  }
  const member = extractMember(node, kind);
  if (member && member.name === "React") {
    const recv = unwrapExpr(member.receiver, kind);
    if (
      recv?.kind === kind.Identifier &&
      (recv.text === "globalThis" || recv.text === "window") &&
      scope.lookup(recv.text) === undefined
    ) {
      return true;
    }
  }
  return isRequireReactCall(node, scope, kind);
}

function classifyReactExportName(exportName) {
  if (exportName === "useState") return "useState";
  if (exportName === "memo") return "memo";
  if (exportName === "forwardRef") return "forwardRef";
  if (exportName === "createElement" || exportName === "cloneElement") return "createElement";
  if (HOOK_NAME_RE.test(exportName)) return "reactHook";
  return "other";
}

function classifyReactExpr(expr, scope, kind) {
  const node = unwrapExpr(expr, kind);
  if (!node) return "other";

  if (node.kind === kind.Identifier) {
    const binding = scope.lookup(node.text);
    if (binding !== undefined) return binding;
    if (node.text === "React") return "react";
    return "other";
  }

  if (isRequireReactCall(node, scope, kind)) {
    return "react";
  }

  const member = extractMember(node, kind);
  if (member && member.name && isReactNamespaceExpr(member.receiver, scope, kind)) {
    return classifyReactExportName(member.name);
  }

  return "other";
}

function bindPattern(pattern, sourceKind, scope, kind) {
  if (!pattern) return;
  if (pattern.kind === kind.Identifier) {
    scope.set(pattern.text, sourceKind);
    return;
  }
  if (pattern.kind === kind.ObjectBindingPattern) {
    for (const element of pattern.elements ?? []) {
      if (element.dotDotDotToken) {
        bindPattern(element.name, "other", scope, kind);
        continue;
      }
      const propName = staticPropertyName(element.propertyName ?? element.name, kind);
      const nextKind =
        sourceKind === "react" && propName ? classifyReactExportName(propName) : "other";
      bindPattern(element.name, nextKind, scope, kind);
    }
    return;
  }
  if (pattern.kind === kind.ArrayBindingPattern) {
    for (const element of pattern.elements ?? []) {
      if (element?.kind === kind.BindingElement) {
        bindPattern(element.name, "other", scope, kind);
      }
    }
  }
}

function isTypeOnlyImportClause(clause, kind) {
  if (!clause) return false;
  return Boolean(clause.isTypeOnly || clause.phaseModifier === kind.TypeKeyword);
}

function registerImportDeclaration(node, scope, kind) {
  const clause = node.importClause;
  if (!clause || isTypeOnlyImportClause(clause, kind)) return;

  const spec = node.moduleSpecifier;
  const isReact = isLiteralString(spec, kind) && spec.text === "react";

  if (clause.name?.kind === kind.Identifier) {
    scope.set(clause.name.text, isReact ? "react" : "other");
  }

  const bindings = clause.namedBindings;
  if (!bindings) return;
  if (bindings.kind === kind.NamespaceImport && bindings.name?.kind === kind.Identifier) {
    scope.set(bindings.name.text, isReact ? "react" : "other");
  } else if (bindings.kind === kind.NamedImports) {
    for (const specItem of bindings.elements ?? []) {
      if (specItem.isTypeOnly) continue;
      const localName = specItem.name?.text;
      if (!localName) continue;
      if (!isReact) {
        scope.set(localName, "other");
        continue;
      }
      const importedName = specItem.propertyName?.text ?? localName;
      scope.set(localName, classifyReactExportName(importedName));
    }
  }
}

function registerStatementListBindings(statements, scope, kind, includeImports = false) {
  if (!statements) return;
  // Pass 1: imports and hoisted function/class declarations.
  for (const stmt of statements) {
    if (includeImports && stmt.kind === kind.ImportDeclaration) {
      registerImportDeclaration(stmt, scope, kind);
    } else if (stmt.kind === kind.FunctionDeclaration && stmt.name?.kind === kind.Identifier) {
      scope.set(stmt.name.text, "other");
    } else if (stmt.kind === kind.ClassDeclaration && stmt.name?.kind === kind.Identifier) {
      scope.set(stmt.name.text, "other");
    }
  }
  // Pass 2: variable declarations (resolving grounded React aliases and recording shadows).
  for (const stmt of statements) {
    if (stmt.kind !== kind.VariableStatement) continue;
    for (const decl of stmt.declarationList?.declarations ?? []) {
      const sourceKind = decl.initializer ? classifyReactExpr(decl.initializer, scope, kind) : "other";
      bindPattern(decl.name, sourceKind, scope, kind);
    }
  }
}

function hasModifier(node, modifierKind) {
  return Boolean(node?.modifiers?.some((mod) => mod.kind === modifierKind));
}

function hasReactComponentTypeAnnotation(typeNode, sourceText) {
  if (!typeNode || typeof typeNode.pos !== "number" || typeof typeNode.end !== "number") return false;
  const snippet = sourceText.slice(typeNode.pos, typeNode.end);
  return REACT_COMPONENT_TYPE_RE.test(snippet);
}

function unwrapComponentInitializer(expr, scope, kind) {
  let current = unwrapExpr(expr, kind);
  let wrappedInReactHoc = false;

  while (current && current.kind === kind.CallExpression && (current.arguments?.length ?? 0) >= 1) {
    const calleeKind = classifyReactExpr(current.expression, scope, kind);
    if (calleeKind !== "memo" && calleeKind !== "forwardRef") break;
    wrappedInReactHoc = true;
    current = unwrapExpr(current.arguments[0], kind);
  }

  if (
    current &&
    (current.kind === kind.ArrowFunction || current.kind === kind.FunctionExpression)
  ) {
    return { fnNode: current, wrappedInReactHoc };
  }
  return null;
}

function nodeKey(node) {
  return `${node.kind}:${node.pos}:${node.end}`;
}

function analyzeSourceFile(relPath, sourceFile, sourceText, kind, walkChildren) {
  const isJsxFile = relPath.endsWith(".tsx") || relPath.endsWith(".jsx");
  const fileScope = new LexicalScope(null);
  registerStatementListBindings(sourceFile.statements, fileScope, kind, true);

  const componentCounts = new Map();
  const collisionCounts = new Map();
  const fnMeta = new Map(); // nodeKey -> { name, wrappedInReactHoc, typeNode, isDefaultExport }

  function recordComponent(qualifiedName, count) {
    const baseKey = `${relPath}#${qualifiedName}`;
    const seen = collisionCounts.get(baseKey) ?? 0;
    collisionCounts.set(baseKey, seen + 1);
    const finalKey = seen === 0 ? baseKey : `${baseKey}#${seen + 1}`;
    componentCounts.set(finalKey, count);
  }

  function attachFunctionMeta(node, scope) {
    if (node.kind === kind.VariableDeclaration && node.initializer) {
      const unwrapped = unwrapComponentInitializer(node.initializer, scope, kind);
      if (unwrapped && node.name?.kind === kind.Identifier) {
        fnMeta.set(nodeKey(unwrapped.fnNode), {
          name: node.name.text,
          wrappedInReactHoc: unwrapped.wrappedInReactHoc,
          typeNode: node.type ?? null,
          isDefaultExport: false,
        });
      }
    } else if (node.kind === kind.ExportAssignment && !node.isExportEquals && node.expression) {
      const unwrapped = unwrapComponentInitializer(node.expression, scope, kind);
      if (unwrapped) {
        fnMeta.set(nodeKey(unwrapped.fnNode), {
          name: unwrapped.fnNode.name?.text || "default",
          wrappedInReactHoc: unwrapped.wrappedInReactHoc,
          typeNode: null,
          isDefaultExport: true,
        });
      }
    } else if (node.kind === kind.PropertyAssignment && node.initializer) {
      const unwrapped = unwrapComponentInitializer(node.initializer, scope, kind);
      const propName = staticPropertyName(node.name, kind);
      if (unwrapped && propName) {
        fnMeta.set(nodeKey(unwrapped.fnNode), {
          name: propName,
          wrappedInReactHoc: unwrapped.wrappedInReactHoc,
          typeNode: null,
          isDefaultExport: false,
        });
      }
    }
  }

  function isFunctionLike(node) {
    return (
      node.kind === kind.FunctionDeclaration ||
      node.kind === kind.FunctionExpression ||
      node.kind === kind.ArrowFunction
    );
  }

  function analyzeFunction(fnNode, outerScope, ownerPath) {
    // Skip ambient declarations and TypeScript overload signatures without bodies.
    if (!fnNode.body) return { isComponent: false, hasJsx: false };

    const meta = fnMeta.get(nodeKey(fnNode));
    let name = meta?.name ?? null;
    let wrappedInReactHoc = meta?.wrappedInReactHoc ?? false;
    let typeNode = meta?.typeNode ?? null;
    let isDefaultExport = meta?.isDefaultExport ?? false;

    if (!name && fnNode.kind === kind.FunctionDeclaration) {
      isDefaultExport = hasModifier(fnNode, kind.DefaultKeyword);
      name = fnNode.name?.text || (isDefaultExport ? "default" : null);
    } else if (!name && fnNode.kind === kind.FunctionExpression && fnNode.name?.text) {
      name = fnNode.name.text;
    }

    const fnScope = new LexicalScope(outerScope);
    if (fnNode.kind === kind.FunctionExpression && fnNode.name?.kind === kind.Identifier) {
      fnScope.set(fnNode.name.text, "other");
    }
    for (const param of fnNode.parameters ?? []) {
      bindPattern(param.name, "other", fnScope, kind);
    }

    let directUseStateCount = 0;
    let directReactHookCount = 0;
    let hasJsx = false;

    const nextOwnerPath = name ? [...ownerPath, name] : ownerPath;

    function visitBody(node, scope) {
      if (!node) return;
      attachFunctionMeta(node, scope);

      if (isFunctionLike(node)) {
        const childResult = analyzeFunction(node, scope, nextOwnerPath);
        // Propagate JSX from non-component callbacks (e.g. items.map(x => <li />))
        // without ever propagating nested useState counts or nested component JSX.
        if (!childResult.isComponent && childResult.hasJsx) {
          hasJsx = true;
        }
        return;
      }

      if (
        node.kind === kind.JsxElement ||
        node.kind === kind.JsxSelfClosingElement ||
        node.kind === kind.JsxFragment
      ) {
        hasJsx = true;
      } else if (node.kind === kind.CallExpression) {
        const calleeKind = classifyReactExpr(node.expression, scope, kind);
        if (calleeKind === "useState") {
          directUseStateCount += 1;
        } else if (calleeKind === "reactHook") {
          directReactHookCount += 1;
        } else if (calleeKind === "createElement") {
          hasJsx = true;
        }
      }

      if (node.kind === kind.Block) {
        const blockScope = new LexicalScope(scope);
        registerStatementListBindings(node.statements, blockScope, kind, false);
        walkChildren(node, (child) => visitBody(child, blockScope));
        return;
      }

      if (node.kind === kind.CatchClause) {
        const catchScope = new LexicalScope(scope);
        if (node.variableDeclaration) {
          bindPattern(node.variableDeclaration.name, "other", catchScope, kind);
        }
        walkChildren(node, (child) => visitBody(child, catchScope));
        return;
      }

      if (
        node.kind === kind.ForStatement ||
        node.kind === kind.ForInStatement ||
        node.kind === kind.ForOfStatement
      ) {
        const loopScope = new LexicalScope(scope);
        const init = node.initializer;
        if (init?.kind === kind.VariableDeclarationList) {
          for (const decl of init.declarations ?? []) {
            const sourceKind = decl.initializer ? classifyReactExpr(decl.initializer, loopScope, kind) : "other";
            bindPattern(decl.name, sourceKind, loopScope, kind);
          }
        }
        walkChildren(node, (child) => visitBody(child, loopScope));
        return;
      }

      walkChildren(node, (child) => visitBody(child, scope));
    }

    if (fnNode.body.kind === kind.Block) {
      registerStatementListBindings(fnNode.body.statements, fnScope, kind, false);
      walkChildren(fnNode.body, (child) => visitBody(child, fnScope));
    } else {
      visitBody(fnNode.body, fnScope);
    }

    const isPascalName = Boolean(name && PASCAL_CASE_RE.test(name));
    const isAnonymousDefault = isDefaultExport && (!name || name === "default");
    const hasComponentType =
      hasReactComponentTypeAnnotation(typeNode, sourceText) ||
      hasReactComponentTypeAnnotation(fnNode.type, sourceText);
    const hasHookCalls = directUseStateCount > 0 || directReactHookCount > 0;
    const hasComponentSignals = hasJsx || hasComponentType || hasHookCalls;

    const isComponent =
      wrappedInReactHoc ||
      (isPascalName && hasComponentSignals) ||
      (isAnonymousDefault && (hasJsx || hasComponentType || (isJsxFile && hasHookCalls)));

    if (isComponent) {
      const componentName = name || "default";
      const qualified = ownerPath.length > 0 ? `${ownerPath.join(".")}.${componentName}` : componentName;
      recordComponent(qualified, directUseStateCount);
    }

    return { isComponent, hasJsx };
  }

  function visitTopLevel(node, scope) {
    if (!node) return;
    attachFunctionMeta(node, scope);

    if (isFunctionLike(node)) {
      analyzeFunction(node, scope, []);
      return;
    }

    if (node.kind === kind.Block) {
      const blockScope = new LexicalScope(scope);
      registerStatementListBindings(node.statements, blockScope, kind, false);
      walkChildren(node, (child) => visitTopLevel(child, blockScope));
      return;
    }

    walkChildren(node, (child) => visitTopLevel(child, scope));
  }

  walkChildren(sourceFile, (child) => visitTopLevel(child, fileScope));
  return componentCounts;
}

function formatDiagnosticMessage(diag, tsApi) {
  if (typeof diag?.text === "string") return diag.text;
  if (typeof diag?.messageText === "string") return diag.messageText;
  if (tsApi?.flattenDiagnosticMessageText && diag?.messageText) {
    return tsApi.flattenDiagnosticMessageText(diag.messageText, " ");
  }
  return "syntax error";
}

async function analyzeAstTargets(targets, textByRelPath, tsRuntime) {
  const result = new Map();
  if (targets.length === 0) return result;

  if (tsRuntime.mode === "classic") {
    const { ts } = tsRuntime;
    const program = ts.createProgram(
      targets.map((item) => item.absPath),
      {
        jsx: ts.JsxEmit.ReactJSX,
        allowJs: true,
        noLib: true,
        types: [],
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler ?? ts.ModuleResolutionKind.NodeJs,
      }
    );
    for (const target of targets) {
      const sourceFile = program.getSourceFile(target.absPath);
      if (!sourceFile) {
        throw new Error(`TypeScript AST parser failed to load source file: ${target.relPath}`);
      }
      const diags = program.getSyntacticDiagnostics(sourceFile);
      if (diags.length > 0) {
        throw new Error(
          `Syntax error in ${target.relPath}: ${formatDiagnosticMessage(diags[0], ts)}`
        );
      }
      const fileCounts = analyzeSourceFile(
        target.relPath,
        sourceFile,
        textByRelPath.get(target.relPath),
        ts.SyntaxKind,
        (node, fn) => ts.forEachChild(node, fn)
      );
      for (const [k, v] of fileCounts) result.set(k, v);
    }
    return result;
  }

  const { API, SyntaxKind } = tsRuntime;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fe-readability-tsconfig-"));
  const configPath = path.join(tempDir, "tsconfig.json");
  const api = new API();
  try {
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        compilerOptions: {
          jsx: "react-jsx",
          allowJs: true,
          noLib: true,
          types: [],
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
        },
        files: targets.map((item) => item.absPath),
      })
    );
    const snapshot = await api.updateSnapshot({ openProjects: [configPath] });
    const project = snapshot.getProject(configPath);
    if (!project) {
      throw new Error(`TypeScript 7 failed to open temporary project at ${configPath}`);
    }
    for (const target of targets) {
      const sourceFile = await project.program.getSourceFile(target.absPath);
      if (!sourceFile) {
        throw new Error(`TypeScript 7 AST parser failed to load source file: ${target.relPath}`);
      }
      const diags = await project.program.getSyntacticDiagnostics(target.absPath);
      if (diags.length > 0) {
        throw new Error(
          `Syntax error in ${target.relPath}: ${formatDiagnosticMessage(diags[0], null)}`
        );
      }
      const fileCounts = analyzeSourceFile(
        target.relPath,
        sourceFile,
        textByRelPath.get(target.relPath),
        SyntaxKind,
        (node, fn) => node.forEachChild(fn)
      );
      for (const [k, v] of fileCounts) result.set(k, v);
    }
  } finally {
    await api.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  return result;
}

function sortObjectEntries(entries) {
  const sorted = [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return Object.fromEntries(sorted);
}

export async function collectFrontendMetrics(rootDir = DEFAULT_REPO_ROOT, options = {}) {
  if (!rootDir || typeof rootDir !== "string") {
    throw new Error("rootDir must be a non-empty directory path");
  }
  let rootStat;
  try {
    rootStat = fs.statSync(rootDir);
  } catch (err) {
    throw new Error(`Root directory does not exist: ${rootDir} (${err.message})`);
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`Root path is not a directory: ${rootDir}`);
  }

  const realRoot = fs.realpathSync(rootDir);
  // Always verify parser runtime availability up front so missing dependencies never hide behind empty fixtures.
  const tsRuntime = await loadTypeScriptRuntime(options.tsSpecifier);
  const discovered = discoverFrontendFiles(realRoot);

  const fileLineEntries = [];
  const miniAppWxssEntries = [];
  const astTargets = [];
  const textByRelPath = new Map();

  for (const item of discovered) {
    const text = readUtf8Strict(item.absPath);
    const lines = countLines(text);
    fileLineEntries.push([item.relPath, lines]);
    if (
      item.relPath.startsWith("clients/mini-program/") &&
      path.posix.basename(item.relPath) === "app.wxss"
    ) {
      miniAppWxssEntries.push([item.relPath, lines]);
    }
    if (AST_SOURCE_EXTENSIONS.has(item.ext) && !item.isDeclarationFile) {
      textByRelPath.set(item.relPath, text);
      astTargets.push(item);
    }
  }

  const componentUseStateMap = await analyzeAstTargets(astTargets, textByRelPath, tsRuntime);

  return {
    frontend_file_lines: sortObjectEntries(fileLineEntries),
    frontend_component_use_state: sortObjectEntries(componentUseStateMap.entries()),
    mini_app_wxss_lines: sortObjectEntries(miniAppWxssEntries),
  };
}

function parseCliArgs(argv) {
  let rootDir = DEFAULT_REPO_ROOT;
  let rootSpecified = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") {
      const next = argv[i + 1];
      if (!next) throw new Error("Missing value for --root");
      rootDir = next;
      rootSpecified = true;
      i += 1;
    } else if (arg.startsWith("--root=")) {
      rootDir = arg.slice("--root=".length);
      if (!rootDir) throw new Error("Missing value for --root=");
      rootSpecified = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!rootSpecified) {
      rootDir = arg;
      rootSpecified = true;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }
  return { rootDir };
}

function isCliEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(SCRIPT_PATH);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(SCRIPT_PATH);
  }
}

if (isCliEntrypoint()) {
  try {
    const { rootDir } = parseCliArgs(process.argv.slice(2));
    const metrics = await collectFrontendMetrics(rootDir);
    process.stdout.write(`${JSON.stringify(metrics, null, 2)}\n`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`collect-readability failed: ${message}\n`);
    process.exit(1);
  }
}
