import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(process.argv[2] ?? fileURLToPath(new URL("../src", import.meta.url)));
const files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
  .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .sort();
if (!files.length) throw new Error(`No TypeScript sources in ${root}`);

const graph = new Map(files.map(file => [file, new Map()]));
const violations = new Set();
const baseUI = new Set(["Overlays.tsx", "overlayStack.ts", "primitives.tsx", "ui.tsx"]
  .map(file => `components/${file}`));

function addEdge(file, specifier, runtime) {
  const local = specifier.startsWith(".") || specifier.startsWith("/src/");
  const base = specifier.startsWith("/src/")
    ? path.posix.normalize(specifier.slice(5))
    : path.posix.join(path.posix.dirname(file), specifier);
  const stem = base.replace(/\.jsx?$/, "");
  const target = local && [base, stem + ".ts", stem + ".tsx", stem + "/index.ts", stem + "/index.tsx"]
    .find(candidate => graph.has(candidate));
  if (file.startsWith("generated/") && (!local || !base.startsWith("generated/"))) {
    violations.add(`generated boundary: ${file} -> ${target || (local ? base : specifier)}`);
  }
  if (!target) return;
  const edges = graph.get(file);
  edges.set(target, runtime || edges.get(target) === true);
}

function onlyTypeBindings(bindings) {
  return bindings?.elements?.length > 0 && bindings.elements.every(element => element.isTypeOnly);
}

function inspect(file, source, kind, walk) {
  function visit(node) {
    let spec;
    let runtime = true;
    switch (node.kind) {
      case kind.ImportDeclaration: {
        spec = node.moduleSpecifier;
        const clause = node.importClause;
        runtime = !(clause?.isTypeOnly || clause?.phaseModifier === kind.TypeKeyword ||
          (!clause?.name && onlyTypeBindings(clause?.namedBindings)));
        break;
      }
      case kind.ExportDeclaration:
        spec = node.moduleSpecifier;
        runtime = !(node.isTypeOnly || onlyTypeBindings(node.exportClause));
        break;
      case kind.ImportEqualsDeclaration:
        spec = node.moduleReference.expression;
        runtime = !node.isTypeOnly;
        break;
      case kind.ImportType:
        spec = node.argument?.literal;
        runtime = false;
        break;
      case kind.CallExpression:
        if (node.expression.kind === kind.ImportKeyword) spec = node.arguments[0];
        break;
    }
    if (spec?.kind === kind.StringLiteral || spec?.kind === kind.NoSubstitutionTemplateLiteral) {
      addEdge(file, spec.text, runtime);
    }
    walk(node, visit);
  }
  visit(source);
}

// TypeScript 7 serves parsed source files through the native compiler API.
// A classic compiler can also supply createSourceFile in process.
const ts = require(process.env.FE_ARCH_TYPESCRIPT || "typescript");
if (ts.createSourceFile) {
  for (const file of files) {
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest);
    inspect(file, source, ts.SyntaxKind, ts.forEachChild);
  }
} else {
  const { API } = await import("typescript/unstable/async");
  const { SyntaxKind } = await import("typescript/unstable/ast");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fe-arch-config-"));
  const config = path.join(temp, "tsconfig.json");
  const api = new API();
  try {
    fs.writeFileSync(config, JSON.stringify({
      compilerOptions: { jsx: "react-jsx", noLib: true, noResolve: true, types: [] },
      files: files.map(file => path.join(root, file)),
    }));
    const snapshot = await api.updateSnapshot({ openProjects: [config] });
    const program = snapshot.getProject(config).program;
    for (const file of files) {
      const source = await program.getSourceFile(path.join(root, file));
      inspect(file, source, SyntaxKind, (node, fn) => node.forEachChild(fn));
    }
  } finally {
    await api.close();
    fs.unlinkSync(config);
    fs.rmdirSync(temp);
  }
}

function checkCycles(label, runtimeOnly) {
  const done = new Set();
  const active = new Set();
  const stack = [];
  function visit(file) {
    if (active.has(file)) {
      violations.add(`${label} cycle: ${[...stack.slice(stack.indexOf(file)), file].join(" -> ")}`);
      return;
    }
    if (done.has(file)) return;
    active.add(file);
    stack.push(file);
    for (const [target, runtime] of graph.get(file)) {
      if (!runtimeOnly || runtime) visit(target);
    }
    stack.pop();
    active.delete(file);
    done.add(file);
  }
  for (const file of files) visit(file);
}

for (const file of files) {
  let forbidden;
  if (file.startsWith("services/")) forbidden = /^(components|pages)\//;
  else if (/^(utils|constants)\//.test(file)) forbidden = /^(services|components|pages)\//;
  else if (baseUI.has(file)) forbidden = /^(services|pages)\//;
  else continue;

  // Follow barrels and helpers as well as direct imports. Report a shortest path.
  const queue = [[file]];
  const seen = new Set([file]);
  for (const chain of queue) {
    for (const target of graph.get(chain.at(-1)).keys()) {
      if (seen.has(target)) continue;
      seen.add(target);
      const next = [...chain, target];
      if (forbidden.test(target)) violations.add(`layer boundary: ${next.join(" -> ")}`);
      else queue.push(next);
    }
  }
}
checkCycles("runtime", true);
checkCycles("full", false);
for (const message of [...violations].sort()) console.error(message);
console.log(`Architecture gate: ${files.length} modules, ${violations.size} violations`);
process.exitCode = violations.size ? 1 : 0;
