import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fs.realpathSync(process.argv[2] ?? fileURLToPath(new URL("../src", import.meta.url)));
const files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
  .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .sort();
if (!files.length) throw new Error(`No TypeScript sources in ${root}`);

const graph = new Map(files.map(file => [file, new Map()]));
const violations = new Set();
const baseUI = new Set(["Overlays.tsx", "overlayStack.ts", "primitives.tsx", "ui.tsx"]
  .map(file => `components/${file}`));
const headlessInfraPackagePattern = /^(?:react-router(?:-dom)?|@tanstack\/(?:react-query|query-core))(?:\/|$)/;
const headlessInfraForbiddenLayerPattern = /^(?:domain|constants|utils|services)\//;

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
  if (!local && headlessInfraPackagePattern.test(specifier) && headlessInfraForbiddenLayerPattern.test(file)) {
    violations.add(`headless infra boundary: ${file} -> ${specifier}`);
  }
  if (!target) return;
  const edges = graph.get(file);
  edges.set(target, runtime || edges.get(target) === true);
}

function onlyTypeBindings(bindings) {
  return bindings?.elements?.length > 0 && bindings.elements.every(element => element.isTypeOnly);
}

const orderLabels = new Set(["待付款", "关单核实中", "待发货", "部分发货", "已发货", "配送中", "待收货", "已完成", "已关闭", "售后中", "付款异常", "发货异常"]);
const statusComparisons = [];

function unwrap(expression, kind) {
  while (expression && [kind.ParenthesizedExpression, kind.AsExpression, kind.SatisfiesExpression,
    kind.NonNullExpression].includes(expression.kind)) expression = expression.expression;
  return expression;
}

function isLabel(node, kind) {
  const literal = unwrap(node, kind);
  return literal && [kind.StringLiteral, kind.NoSubstitutionTemplateLiteral].includes(literal.kind) &&
    orderLabels.has(literal.text);
}

function collectComparison(file, node, kind) {
  if (file === "domain/orderModel.ts") return;
  function record(expression) {
    if (expression) statusComparisons.push({ file, expression: unwrap(expression, kind) });
  }
  if (node.kind === kind.BinaryExpression) {
    if (![kind.EqualsEqualsEqualsToken, kind.ExclamationEqualsEqualsToken, kind.EqualsEqualsToken,
      kind.ExclamationEqualsToken].includes(node.operatorToken.kind)) return;
    if (isLabel(node.left, kind)) record(node.right);
    if (isLabel(node.right, kind)) record(node.left);
  } else if (node.kind === kind.SwitchStatement) {
    if (node.caseBlock.clauses.some(clause => isLabel(clause.expression, kind))) record(node.expression);
  } else if (node.expression.kind === kind.PropertyAccessExpression) {
    const method = node.expression.name.text;
    if ((method === "includes" || method === "has") && node.arguments[0]) {
      statusComparisons.push({ file, expression: unwrap(node.arguments[0], kind), method, collection: node.expression.expression });
    }
  }
}

async function declarations(symbol) {
  return Promise.all((symbol?.declarations ?? []).map(handle => handle.resolve ? handle.resolve() : handle));
}

async function containsOrderLabels(collection, method, checker, kind, seen = new Set()) {
  const node = unwrap(collection, kind);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (node.kind === kind.Identifier) {
    const [declaration] = await declarations(await checker.getSymbolAtLocation(node));
    return containsOrderLabels(declaration?.initializer, method, checker, kind, seen);
  }
  if (method === "has") {
    return node.kind === kind.NewExpression && node.expression.text === "Set" &&
      containsOrderLabels(node.arguments?.[0], "includes", checker, kind, seen);
  }
  return node.kind === kind.ArrayLiteralExpression && node.elements.some(item => isLabel(item, kind));
}

async function hasOrderStatusDeclaration(owner, checker, kind) {
  const type = await checker.getTypeAtLocation(owner);
  const nonNullable = type && await checker.getNonNullableType(type);
  const symbol = nonNullable && await checker.getPropertyOfType(nonNullable, "status");
  for (const declaration of await declarations(symbol)) {
    if (declaration?.parent?.kind === kind.InterfaceDeclaration && declaration.parent.name.text === "Order" &&
        path.relative(root, fs.realpathSync(declaration.getSourceFile().fileName)) === "types.ts") return true;
  }
  return false;
}

async function isOrderStatus(expression, checker, kind, symbolFlags) {
  const seen = new Set();
  async function trace(source) {
    const node = unwrap(source, kind);
    if (!node || seen.has(node)) return false;
    seen.add(node);
    switch (node.kind) {
      case kind.PropertyAccessExpression:
        return node.name.text === "status" && hasOrderStatusDeclaration(node.expression, checker, kind);
      case kind.ElementAccessExpression: {
        const key = unwrap(node.argumentExpression, kind);
        return key && [kind.StringLiteral, kind.NoSubstitutionTemplateLiteral].includes(key.kind) &&
          key.text === "status" && hasOrderStatusDeclaration(node.expression, checker, kind);
      }
      case kind.IndexedAccessType:
        return node.indexType.literal?.text === "status" && hasOrderStatusDeclaration(node.objectType, checker, kind);
      case kind.ParenthesizedType:
        return trace(node.type);
      case kind.UnionType:
        for (const member of node.types) if (await trace(member)) return true;
        return false;
      case kind.TypeReference: {
        let symbol = await checker.getSymbolAtLocation(node.typeName);
        if (symbol && (symbol.flags & symbolFlags.Alias)) symbol = await checker.getAliasedSymbol(symbol);
        const alias = (await declarations(symbol)).find(decl => decl?.kind === kind.TypeAliasDeclaration);
        return trace(alias?.type);
      }
      case kind.Identifier: {
        const [decl] = await declarations(await checker.getSymbolAtLocation(node));
        if (decl?.kind === kind.BindingElement && (decl.propertyName ?? decl.name).text === "status") {
          return hasOrderStatusDeclaration(decl.parent, checker, kind);
        }
        return await trace(decl?.type) || (decl?.kind === kind.VariableDeclaration && trace(decl.initializer));
      }
      case kind.CallExpression: {
        const handle = (await checker.getResolvedSignature(node))?.declaration;
        const decl = handle?.resolve ? await handle.resolve() : handle;
        if (await trace(decl?.type)) return true;
        if (decl?.body?.kind !== kind.Block) return trace(decl?.body);
        for (const statement of decl.body.statements) {
          if (statement.kind === kind.ReturnStatement && await trace(statement.expression)) return true;
        }
        return false;
      }
      default:
        return false;
    }
  }
  return trace(expression);
}

async function checkStatusComparisons(checker, kind, symbolFlags) {
  for (const { file, expression, method, collection } of statusComparisons) {
    if (await isOrderStatus(expression, checker, kind, symbolFlags) &&
        (!collection || await containsOrderLabels(collection, method, checker, kind))) {
      violations.add(`order status label comparison: ${file} at offset ${expression.pos}`);
    }
  }
}

function isLiteralString(node, kind) {
  return node?.kind === kind.StringLiteral || node?.kind === kind.NoSubstitutionTemplateLiteral;
}

function isObjectMethod(call, method, kind) {
  if (call.kind !== kind.CallExpression) return false;
  const member = extractMember(call.expression, kind);
  const receiver = unwrap(member?.receiver, kind);
  return member?.name === method && receiver?.kind === kind.Identifier && receiver.text === "Object";
}

function unwrapValue(expression, kind) {
  let value = unwrap(expression, kind);
  while (value && isObjectMethod(value, "freeze", kind)) value = unwrap(value.arguments[0], kind);
  return value;
}

function extractMember(expression, kind) {
  const node = unwrap(expression, kind);
  if (node?.kind === kind.PropertyAccessExpression) return { name: node.name.text, receiver: node.expression };
  if (node?.kind === kind.ElementAccessExpression) {
    const key = unwrap(node.argumentExpression, kind);
    if (isLiteralString(key, kind)) return { name: key.text, receiver: node.expression };
  }
}

function isEntriesFactory(node, kind) {
  return (node.kind === kind.NewExpression && node.expression.kind === kind.Identifier &&
    node.expression.text === "Map") || isObjectMethod(node, "fromEntries", kind);
}

function entryKeys(entries, kind, acceptKey) {
  const keys = [];
  if (entries?.kind !== kind.ArrayLiteralExpression) return keys;
  for (const entry of entries.elements) {
    const tuple = unwrapValue(entry, kind);
    if (tuple?.kind !== kind.ArrayLiteralExpression || tuple.elements.length !== 2) continue;
    const key = unwrapValue(tuple.elements[0], kind);
    if (isLiteralString(key, kind) && acceptKey(key.text, tuple.elements[1])) keys.push(key.text);
  }
  return keys;
}

function staticPropertyName(name, kind) {
  if (name?.kind !== kind.ComputedPropertyName) return name?.text;
  const key = unwrapValue(name.expression, kind);
  return isLiteralString(key, kind) ? key.text : undefined;
}

function dictionaryKeys(node, kind, acceptKey) {
  if (isEntriesFactory(node, kind)) return entryKeys(unwrapValue(node.arguments?.[0], kind), kind, acceptKey);
  const keys = [];
  if (node.kind === kind.ObjectLiteralExpression) {
    for (const property of node.properties) {
      const key = staticPropertyName(property.name, kind);
      if (key !== undefined && acceptKey(key, property.initializer)) keys.push(key);
    }
  }
  return keys;
}

const permissionPattern = /^(platform|merchant)\.[a-z_]+\.[a-z_]+$/;
const permissionChecks = [];
const isPermissionKey = key => permissionPattern.test(key);

function inspectAccess(file, node, kind) {
  const location = file + " at offset " + node.pos;
  function check(expression, shape, rule) {
    if (expression) permissionChecks.push({ expression, shape, message: rule + ": " + location });
  }

  if ([kind.FunctionDeclaration, kind.FunctionExpression, kind.VariableDeclaration, kind.MethodDeclaration,
    kind.PropertyDeclaration, kind.PropertyAssignment].includes(node.kind) &&
    staticPropertyName(node.name, kind) === "canSeeSection") {
    violations.add("duplicate canSeeSection: " + location);
  }

  if (node.kind === kind.PrefixUnaryExpression && node.operator === kind.ExclamationToken) {
    const operand = unwrap(node.operand, kind);
    const name = operand?.kind === kind.Identifier ? operand.text : extractMember(operand, kind)?.name;
    if (name === "permissions") violations.add("negated permissions: " + location);
  }

  if (node.kind === kind.ObjectLiteralExpression && dictionaryKeys(node, kind, isPermissionKey).length >= 5) {
    violations.add("duplicate permission dictionary: " + location);
  }
  if (isEntriesFactory(node, kind)) check(node.arguments?.[0], "entries", "duplicate permission dictionary");

  if (node.kind === kind.BinaryExpression &&
      [kind.EqualsEqualsEqualsToken, kind.ExclamationEqualsEqualsToken, kind.EqualsEqualsToken,
        kind.ExclamationEqualsToken].includes(node.operatorToken.kind)) {
    check(node.left, "code", "raw permission comparison");
    check(node.right, "code", "raw permission comparison");
  }
  if (node.kind === kind.CaseClause) check(node.expression, "code", "raw permission comparison");

  if (node.kind !== kind.CallExpression) return;
  const member = extractMember(node.expression, kind);
  if (!member) return;
  switch (member.name) {
    case "some":
    case "every":
      check(member.receiver, "array", "raw permission membership");
      break;
    case "includes":
    case "indexOf":
    case "lastIndexOf":
    case "has":
      check(node.arguments[0], "code", "raw permission membership");
      check(member.receiver, member.name === "has" ? "set" : "array", "raw permission membership");
      break;
  }
}

async function checkPermissionAliases(checker, kind, symbolFlags) {
  async function matchesPermission(expression, shape, seen) {
    const node = unwrapValue(expression, kind);
    if (!node) return false;
    if (node.kind === kind.Identifier) {
      let symbol = await checker.getSymbolAtLocation(node);
      if (symbol && (symbol.flags & symbolFlags.Alias)) symbol = await checker.getAliasedSymbol(symbol);
      if (!symbol || seen.has(symbol)) return false;
      const [decl] = await declarations(symbol);
      if (decl?.kind !== kind.VariableDeclaration) return false;
      seen.add(symbol);
      const match = await matchesPermission(decl.initializer, shape, seen);
      seen.delete(symbol);
      return match;
    }
    if (node.kind === kind.ConditionalExpression) {
      return await matchesPermission(node.whenTrue, shape, seen) || matchesPermission(node.whenFalse, shape, seen);
    }
    switch (shape) {
      case "code":
        return isLiteralString(node, kind) && isPermissionKey(node.text);
      case "array":
        if (node.kind !== kind.ArrayLiteralExpression) return false;
        for (const element of node.elements) {
          if (await matchesPermission(element, "code", seen)) return true;
        }
        return false;
      case "set":
        return node.kind === kind.NewExpression && node.expression.kind === kind.Identifier &&
          node.expression.text === "Set" && matchesPermission(node.arguments?.[0], "array", seen);
      case "entries":
        return entryKeys(node, kind, isPermissionKey).length >= 5;
    }
  }
  for (const { expression, shape, message } of permissionChecks) {
    if (await matchesPermission(expression, shape, new Set())) violations.add(message);
  }
}

const moneyDeclarations = new Set(["centsToYuan", "parseYuanToCents", "parseOptionalYuanToCents",
  "multiplyYuanQtyToCents", "centsToYuanInput", "centsToCompactYuanInput", "formatMoneyFromCents",
  "formatMoneyYuan", "formatCompactMoneyYuan", "formatStorefrontYuan", "splitPricePartsFromCents"]);
const dateTimeDeclarations = new Set(["toLocalDateTimeInputValue", "formatDateTimeInput",
  "formatShanghaiDateTime", "parseShanghaiInputTime", "formatShanghaiDate", "SHANGHAI_TIME_ZONE", "SHANGHAI_OFFSET_MS"]);

const roundingCandidates = [];
const MONEY_TOFIXED_NAME_RE =
  /(?:price|amount|yuan|target|cost|fee|total|subtotal|freight|refund|pay|paid|balance|money|cents)$/i;
const LEGACY_MONEY_TOFIXED_LIMITS = new Map([
  ["pages/merchant/inquiries/InquiryReplyDrawer.tsx", 5],
  ["pages/merchant/inquiries/inquiryHelpers.ts", 1],
  ["pages/merchant/offers/wholesaleCreateFormReducer.ts", 2],
  ["pages/products/ProductEditor.tsx", 1],
]);
const moneyToFixedHits = new Map();

function hasMoneyIdentifier(node, kind, walk) {
  if (!node) return false;
  if (node.kind === kind.Identifier && MONEY_TOFIXED_NAME_RE.test(node.text)) return true;
  if (node.kind === kind.PropertyAccessExpression && MONEY_TOFIXED_NAME_RE.test(node.name?.text ?? "")) return true;
  let found = false;
  walk(node, child => { if (!found) found = hasMoneyIdentifier(child, kind, walk); });
  return found;
}

function checkMoneyToFixedRatchet() {
  for (const [file, positions] of moneyToFixedHits.entries()) {
    const allowed = LEGACY_MONEY_TOFIXED_LIMITS.get(file) ?? 0;
    if (positions.length > allowed) {
      for (const pos of positions.slice(allowed)) {
        violations.add(`raw money toFixed(2): ${file} at offset ${pos}`);
      }
    }
  }
}

function inspectCanonicalDeclaration(file, node, kind) {
  if ([kind.FunctionDeclaration, kind.FunctionExpression, kind.VariableDeclaration, kind.MethodDeclaration,
    kind.PropertyDeclaration, kind.PropertyAssignment].includes(node.kind)) {
    const name = staticPropertyName(node.name, kind);
    if ((file !== "domain/receiptQuantities.ts" && name === "receiptQuantities") ||
        (file !== "domain/money.ts" && moneyDeclarations.has(name)) ||
        (file !== "domain/dateTime.ts" && dateTimeDeclarations.has(name))) {
      violations.add(`duplicate ${name}: ${file} at offset ${node.pos}`);
    }
  }
}

function inspectMoneyDateTime(file, node, kind, walk) {
  if (file === "domain/money.ts" || node.kind !== kind.CallExpression) return;
  const member = extractMember(node.expression, kind);
  if (member?.name === "toFixed" && node.arguments?.length === 1 && staticInt(node.arguments[0], kind) === 2) {
    if (hasMoneyIdentifier(member.receiver, kind, walk)) {
      const list = moneyToFixedHits.get(file) ?? [];
      list.push(node.pos);
      moneyToFixedHits.set(file, list);
    }
  }
  const argument = unwrap(node.arguments?.[0], kind);
  if (argument?.kind === kind.BinaryExpression || argument?.kind === kind.PrefixUnaryExpression) {
    roundingCandidates.push({ file, node, argument, walk });
  }
}

async function checkRounding(checker, kind, symbolFlags, nodeFlags) {
  // Resolve only immutable bindings. Imports can point through several re-exports.
  async function valueOf(source, seen = new Set()) {
    const node = unwrap(source, kind);
    if (!node) return undefined;
    if (node.kind === kind.NumericLiteral) return Number(node.text);
    if (node.kind === kind.PrefixUnaryExpression && [kind.PlusToken, kind.MinusToken].includes(node.operator)) {
      const operand = await valueOf(node.operand, seen);
      if (typeof operand === "number") return node.operator === kind.MinusToken ? -operand : operand;
      return undefined;
    }

    const member = extractMember(node, kind);
    if (member?.name === "round" && await valueOf(member.receiver, seen) === Math) return Math.round;
    if (member?.name === "Math" && await valueOf(member.receiver, seen) === globalThis) return Math;
    const name = member ? node.name ?? node.argumentExpression : node;
    if (!member && node.kind !== kind.Identifier) return undefined;
    let symbol = await checker.getSymbolAtLocation(name);
    if (symbol && (symbol.flags & symbolFlags.Alias)) symbol = await checker.getAliasedSymbol(symbol);
    if (!symbol || seen.has(symbol)) return undefined;
    seen.add(symbol);

    if (symbol.name === "globalThis" && !symbol.declarations?.length) return globalThis;
    const decls = await declarations(symbol);
    if (symbol.name === "Math" && decls.some(decl => decl?.kind === kind.VariableDeclaration &&
        path.basename(decl.getSourceFile().fileName) === "lib.es5.d.ts")) return Math;
    const binding = decls.find(decl => decl?.kind === kind.BindingElement || decl?.kind === kind.VariableDeclaration);
    const variable = binding?.kind === kind.BindingElement ? binding.parent?.parent : binding;
    if (!(variable?.parent?.flags & nodeFlags.Const)) return undefined;
    const value = await valueOf(variable.initializer, seen);
    if (variable === binding) return value;
    const property = staticPropertyName(binding.propertyName ?? binding.name, kind);
    if (property === "round" && value === Math) return Math.round;
    if (property === "Math" && value === globalThis) return Math;
    return undefined;
  }

  function containsDivision(node, walk) {
    if (!node) return false;
    if (node.kind === kind.BinaryExpression && node.operatorToken?.kind === kind.SlashToken) return true;
    let found = false;
    walk(node, child => { if (!found) found = containsDivision(child, walk); });
    return found;
  }

  async function hasConversion(source, walk) {
    const node = unwrap(source, kind);
    if (node?.kind === kind.PrefixUnaryExpression && [kind.PlusToken, kind.MinusToken].includes(node.operator)) {
      return hasConversion(node.operand, walk);
    }
    if (node?.kind !== kind.BinaryExpression) return false;
    const operator = node.operatorToken?.kind;
    if (operator === kind.SlashToken) {
      const divisor = await valueOf(node.right);
      return typeof divisor === "number" && Math.abs(divisor) === 0.01;
    }
    if (operator === kind.AsteriskToken) {
      if (containsDivision(node, walk)) return false;
      for (const operand of [node.left, node.right]) {
        const factor = await valueOf(operand);
        if (typeof factor === "number" && Math.abs(factor) === 100) return true;
      }
    } else if (operator !== kind.PlusToken && operator !== kind.MinusToken) return false;
    return await hasConversion(node.left, walk) || hasConversion(node.right, walk);
  }

  for (const { file, node, argument, walk } of roundingCandidates) {
    if (await valueOf(node.expression) === Math.round && await hasConversion(argument, walk)) {
      violations.add(`raw yuan-to-cents rounding: ${file} at offset ${node.pos}`);
    }
  }
}

const utcSliceCandidates = [];
const SLICE_METHODS = new Set(["slice", "substring", "substr"]);
const ISO_SLICE_LENGTHS = new Set([10, 16, 19]);
const TIMESTAMP_NAME_RE =
  /(?:[a-z]At|[Tt]imestamp|[Dd]eadline)$|^(?:iso|isoTime|isoDate|utcTime|utcDate|occurredAt|requestedAt|createdAt|updatedAt|expiresAt|publishedAt|pickupExpiresAt)$/;

function staticInt(node, kind) {
  const n = unwrap(node, kind);
  if (!n) return undefined;
  if (n.kind === kind.NumericLiteral) return Number(n.text);
  if (n.kind === kind.PrefixUnaryExpression && n.operator === kind.PlusToken) {
    return staticInt(n.operand, kind);
  }
  return undefined;
}

function isIsoSliceCall(call, kind) {
  if (call?.kind !== kind.CallExpression) return null;
  const member = extractMember(call.expression, kind);
  if (!SLICE_METHODS.has(member?.name) || call.arguments?.length !== 2) return null;
  if (staticInt(call.arguments[0], kind) !== 0) return null;
  if (!ISO_SLICE_LENGTHS.has(staticInt(call.arguments[1], kind))) return null;
  return { receiver: member.receiver };
}

function isReplaceTToSpaceCall(call, kind) {
  if (call?.kind !== kind.CallExpression) return null;
  const member = extractMember(call.expression, kind);
  if ((member?.name !== "replace" && member?.name !== "replaceAll") || (call.arguments?.length ?? 0) < 2) return null;
  const target = unwrap(call.arguments[0], kind);
  const isT =
    (isLiteralString(target, kind) && target.text === "T") ||
    (target?.kind === kind.RegularExpressionLiteral && /^\/T\/[a-z]*$/.test(target.text));
  const repl = unwrap(call.arguments[1], kind);
  if (!isT || !isLiteralString(repl, kind) || repl.text !== " ") return null;
  return { receiver: member.receiver };
}

function isToIsoStringCall(call, kind) {
  if (call?.kind !== kind.CallExpression) return false;
  const member = extractMember(call.expression, kind);
  return member?.name === "toISOString" && (call.arguments?.length ?? 0) === 0;
}

function isSplitTCall(call, kind) {
  if (call?.kind !== kind.CallExpression) return null;
  const member = extractMember(call.expression, kind);
  if (member?.name !== "split" || (call.arguments?.length ?? 0) < 1) return null;
  const arg = unwrap(call.arguments[0], kind);
  if (!isLiteralString(arg, kind) || arg.text !== "T") return null;
  return { receiver: member.receiver };
}

function inspectUtcTimestampSlice(file, node, ancestors, kind) {
  if (file === "domain/dateTime.ts" || file.startsWith("generated/") || node.kind !== kind.CallExpression) return;
  const slice = isIsoSliceCall(node, kind);
  if (slice) {
    utcSliceCandidates.push({ file, node, receiver: slice.receiver, mode: "slice" });
    return;
  }
  const rep = isReplaceTToSpaceCall(node, kind);
  if (rep) {
    const parentCall = ancestors.at(-2);
    const parentIsIsoSlice = Boolean(parentCall && isIsoSliceCall(parentCall, kind));
    utcSliceCandidates.push({ file, node, receiver: rep.receiver, mode: "replaceT", parentIsIsoSlice });
    return;
  }
  const split = isSplitTCall(node, kind);
  if (split) {
    utcSliceCandidates.push({ file, node, receiver: split.receiver, mode: "splitT" });
  }
}

async function checkUtcTimestampSlices(checker, kind, nodeFlags) {
  async function analyzeReceiver(expr, seen = new Set()) {
    const node = unwrap(expr, kind);
    if (!node || seen.has(node.pos)) return { replaceT: false, isoSlice: false, toIso: false, timestampName: false };
    seen.add(node.pos);

    if (node.kind === kind.BinaryExpression &&
        [kind.QuestionQuestionToken, kind.BarBarToken].includes(node.operatorToken?.kind)) {
      const left = await analyzeReceiver(node.left, seen);
      const right = await analyzeReceiver(node.right, seen);
      return {
        replaceT: left.replaceT || right.replaceT,
        isoSlice: left.isoSlice || right.isoSlice,
        toIso: left.toIso || right.toIso,
        timestampName: left.timestampName || right.timestampName,
      };
    }

    if (node.kind === kind.ConditionalExpression) {
      const whenTrue = await analyzeReceiver(node.whenTrue, seen);
      const whenFalse = await analyzeReceiver(node.whenFalse, seen);
      return {
        replaceT: whenTrue.replaceT || whenFalse.replaceT,
        isoSlice: whenTrue.isoSlice || whenFalse.isoSlice,
        toIso: whenTrue.toIso || whenFalse.toIso,
        timestampName: whenTrue.timestampName || whenFalse.timestampName,
      };
    }

    if (node.kind === kind.CallExpression) {
      if (isReplaceTToSpaceCall(node, kind)) {
        return { replaceT: true, isoSlice: false, toIso: false, timestampName: false };
      }
      if (isIsoSliceCall(node, kind)) {
        return { replaceT: false, isoSlice: true, toIso: false, timestampName: false };
      }
      if (isToIsoStringCall(node, kind)) {
        return { replaceT: false, isoSlice: false, toIso: true, timestampName: false };
      }
      const member = extractMember(node.expression, kind);
      if (member && ["trim", "trimStart", "trimEnd", "toString"].includes(member.name) && (node.arguments?.length ?? 0) === 0) {
        return analyzeReceiver(member.receiver, seen);
      }
      const callee = unwrap(node.expression, kind);
      if (callee?.kind === kind.Identifier && (callee.text === "String" || callee.text === "text") && node.arguments?.length >= 1) {
        return analyzeReceiver(node.arguments[0], seen);
      }
      return { replaceT: false, isoSlice: false, toIso: false, timestampName: false };
    }

    const member = extractMember(node, kind);
    if (member) {
      return {
        replaceT: false,
        isoSlice: false,
        toIso: false,
        timestampName: TIMESTAMP_NAME_RE.test(member.name),
      };
    }

    if (node.kind === kind.Identifier) {
      const nameHit = TIMESTAMP_NAME_RE.test(node.text);
      const symbol = await checker.getSymbolAtLocation(node);
      const [decl] = await declarations(symbol);
      if (decl?.kind === kind.VariableDeclaration && (decl.parent?.flags & nodeFlags.Const) &&
          decl.getSourceFile().fileName === node.getSourceFile().fileName && decl.initializer) {
        const inner = await analyzeReceiver(decl.initializer, seen);
        return {
          replaceT: inner.replaceT,
          isoSlice: inner.isoSlice,
          toIso: inner.toIso,
          timestampName: nameHit || inner.timestampName,
        };
      }
      return { replaceT: false, isoSlice: false, toIso: false, timestampName: nameHit };
    }

    return { replaceT: false, isoSlice: false, toIso: false, timestampName: false };
  }

  for (const { file, node, receiver, mode, parentIsIsoSlice } of utcSliceCandidates) {
    const info = await analyzeReceiver(receiver);
    const hit =
      (mode === "slice" && (info.replaceT || info.toIso || info.timestampName)) ||
      (mode === "replaceT" && (info.isoSlice || (!parentIsIsoSlice && info.toIso))) ||
      (mode === "splitT" && (info.toIso || info.timestampName));
    if (hit) {
      violations.add(`raw UTC timestamp slice: ${file} at offset ${node.pos}`);
    }
  }
}

const jsonFallbacks = [];

function inside(block, node) {
  return node.pos >= block.pos && node.end <= block.end;
}

function isHealthProbe(read, fallback, ancestors, kind) {
  const json = extractMember(read.expression, kind);
  const clone = unwrap(json.receiver, kind);
  if (clone.kind !== kind.CallExpression || clone.arguments.length !== 0) return false;
  const method = extractMember(clone.expression, kind);
  if (method?.name !== "clone") return false;
  const receiver = unwrap(method.receiver, kind);
  if (receiver.kind !== kind.Identifier) return false;
  if (!ancestors.some(parent => parent.kind === kind.MethodDeclaration && parent.name?.text === "health")) return false;
  return ancestors.some(parent => {
    if (parent.kind !== kind.IfStatement || !inside(parent.thenStatement, fallback) || !inside(parent.thenStatement, read)) return false;
    const test = unwrap(parent.expression, kind);
    if (test.kind !== kind.BinaryExpression || test.operatorToken.kind !== kind.EqualsEqualsEqualsToken) return false;
    const status = extractMember(test.left, kind);
    const owner = unwrap(status?.receiver, kind);
    const value = unwrap(test.right, kind);
    return status?.name === "status" && owner.kind === kind.Identifier && owner.text === receiver.text &&
      value.kind === kind.NumericLiteral && value.text === "503";
  });
}

function inspectApiBoundary(file, node, ancestors, kind) {
  if (file.startsWith("generated/")) return;
  if (node.kind === kind.AnyKeyword) violations.add(`explicit any: ${file} at offset ${node.pos}`);
  if (node.kind === kind.NonNullExpression) violations.add(`non-null assertion: ${file} at offset ${node.pos}`);
  if (file === "services/apiBoundary.ts" || node.kind !== kind.CallExpression) return;
  const member = extractMember(node.expression, kind);
  let promise;
  if (member?.name === "catch" || (member?.name === "then" && node.arguments.length >= 2)) {
    promise = member.receiver;
  } else if (member?.name === "json" && node.arguments.length === 0 && ancestors.some(parent =>
    parent.kind === kind.TryStatement && parent.catchClause && inside(parent.tryBlock, node))) {
    promise = node;
  }
  if (promise) jsonFallbacks.push({ file, node, promise, ancestors: file === "services/api.ts" ? [...ancestors] : [] });
}

async function findJsonRead(expression, checker, kind, nodeFlags) {
  const seen = new Set();
  let current = unwrap(expression, kind);
  while (current) {
    if (current.kind === kind.CallExpression) {
      const member = extractMember(current.expression, kind);
      if (member?.name === "json" && current.arguments.length === 0) return current;
      if (member?.name !== "then" && member?.name !== "finally") return;
      current = unwrap(member.receiver, kind);
    } else if (current.kind === kind.Identifier) {
      const symbol = await checker.getSymbolAtLocation(current);
      const [decl] = await declarations(symbol);
      if (decl?.kind !== kind.VariableDeclaration || !(decl.parent.flags & nodeFlags.Const) ||
          decl.getSourceFile().fileName !== current.getSourceFile().fileName || seen.has(decl.pos)) return;
      seen.add(decl.pos);
      current = unwrap(decl.initializer, kind);
    } else return;
  }
}

async function checkJsonFallbacks(checker, kind, nodeFlags) {
  for (const { file, node, promise, ancestors } of jsonFallbacks) {
    const read = await findJsonRead(promise, checker, kind, nodeFlags);
    if (read && !(file === "services/api.ts" && isHealthProbe(read, node, ancestors, kind))) {
      violations.add(`raw JSON response fallback: ${file} at offset ${node.pos}`);
    }
  }
}

function inspect(file, source, kind, walk) {
  const ancestors = [];
  const checkDictionaries = /^(services|queries|pages)\//.test(file);
  function visit(node) {
    inspectApiBoundary(file, node, ancestors, kind);
    inspectCanonicalDeclaration(file, node, kind);
    inspectMoneyDateTime(file, node, kind, walk);
    inspectUtcTimestampSlice(file, node, ancestors, kind);
    if (file !== "domain/accessControl.ts") inspectAccess(file, node, kind);
    if (checkDictionaries && [kind.ObjectLiteralExpression, kind.NewExpression, kind.CallExpression].includes(node.kind)) {
      const keys = dictionaryKeys(node, kind, (key, value) => key?.includes("_") &&
        /^[A-Z][A-Z0-9_]{2,}$/.test(key) && isLiteralString(unwrapValue(value, kind), kind));
      if (keys.length >= 10) {
        violations.add(`duplicate error dictionary: ${file} at offset ${node.pos}`);
      }
    }
    let spec;
    let runtime = true;
    switch (node.kind) {
      case kind.BinaryExpression:
      case kind.SwitchStatement:
        collectComparison(file, node, kind);
        break;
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
        else collectComparison(file, node, kind);
        break;
    }
    if (spec?.kind === kind.StringLiteral || spec?.kind === kind.NoSubstitutionTemplateLiteral) {
      addEdge(file, spec.text, runtime);
    }
    ancestors.push(node);
    walk(node, visit);
    ancestors.pop();
  }
  visit(source);
}

// TypeScript 7 serves parsed source files through the native compiler API.
// A classic compiler can also supply createSourceFile in process.
const ts = require(process.env.FE_ARCH_TYPESCRIPT || "typescript");
if (ts.createSourceFile) {
  const program = ts.createProgram(files.map(file => path.join(root, file)), {
    jsx: ts.JsxEmit.ReactJSX, types: [], strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler ?? ts.ModuleResolutionKind.NodeJs,
  });
  for (const file of files) {
    const source = program.getSourceFile(path.join(root, file));
    inspect(file, source, ts.SyntaxKind, ts.forEachChild);
  }
  await checkJsonFallbacks(program.getTypeChecker(), ts.SyntaxKind, ts.NodeFlags);
  await checkRounding(program.getTypeChecker(), ts.SyntaxKind, ts.SymbolFlags, ts.NodeFlags);
  checkMoneyToFixedRatchet();
  await checkUtcTimestampSlices(program.getTypeChecker(), ts.SyntaxKind, ts.NodeFlags);
  await checkPermissionAliases(program.getTypeChecker(), ts.SyntaxKind, ts.SymbolFlags);
  await checkStatusComparisons(program.getTypeChecker(), ts.SyntaxKind, ts.SymbolFlags);
} else {
  const { API, SymbolFlags } = await import("typescript/unstable/async");
  const { SyntaxKind, NodeFlags } = await import("typescript/unstable/ast");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fe-arch-config-"));
  const config = path.join(temp, "tsconfig.json");
  const api = new API();
  try {
    fs.writeFileSync(config, JSON.stringify({
      compilerOptions: { jsx: "react-jsx", strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", types: [] },
      files: files.map(file => path.join(root, file)),
    }));
    const snapshot = await api.updateSnapshot({ openProjects: [config] });
    const program = snapshot.getProject(config).program;
    for (const file of files) {
      const source = await program.getSourceFile(path.join(root, file));
      inspect(file, source, SyntaxKind, (node, fn) => node.forEachChild(fn));
    }
    await checkJsonFallbacks(snapshot.getProject(config).checker, SyntaxKind, NodeFlags);
    await checkRounding(snapshot.getProject(config).checker, SyntaxKind, SymbolFlags, NodeFlags);
    checkMoneyToFixedRatchet();
    await checkUtcTimestampSlices(snapshot.getProject(config).checker, SyntaxKind, NodeFlags);
    await checkPermissionAliases(snapshot.getProject(config).checker, SyntaxKind, SymbolFlags);
    await checkStatusComparisons(snapshot.getProject(config).checker, SyntaxKind, SymbolFlags);
  } finally {
    await api.close();
    fs.rmSync(temp, { recursive: true, force: true });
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
  if (file.startsWith("services/")) forbidden = /^(app|components|pages|hooks|queries)\//;
  else if (file.startsWith("queries/")) forbidden = /^(app|components|pages)\//;
  else if (file.startsWith("hooks/")) forbidden = /^(app|components|pages)\//;
  else if (/^(utils|constants|domain)\//.test(file)) forbidden = /^(app|services|queries|components|pages|hooks)\//;
  else if (baseUI.has(file)) forbidden = /^(app|services|queries|pages|hooks)\//;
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
