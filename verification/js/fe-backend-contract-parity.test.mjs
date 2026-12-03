import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

async function loadDomain(relPath) {
  const source = new URL(`../../clients/admin-web/src/domain/${relPath}`, import.meta.url);
  const { module } = await runnerImport(fileURLToPath(source), { configFile: false });
  return module;
}

function walkJavaFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJavaFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".java")) out.push(full);
  }
  return out;
}

function stripJavaComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
}

const TRANSPORT_ENVELOPE_CODES = new Set(["INVALID_REQUEST", "REQUEST_TOO_LARGE", "INTERNAL_ERROR"]);

function collectErrorCodeEnumLookup(roots) {
  const enumMap = new Map();
  const enumDeclRe = /\benum\s+([A-Z][A-Za-z0-9_]*)\s+implements\s+[^{]*\bErrorCode\b[^{]*\{/g;
  for (const root of roots) {
    for (const file of walkJavaFiles(root)) {
      const clean = stripJavaComments(fs.readFileSync(file, "utf8"));
      for (const m of clean.matchAll(enumDeclRe)) {
        const enumName = m[1];
        const bodyStart = m.index + m[0].length;
        let depth = 0;
        let inStr = false;
        let endIdx = clean.length;
        for (let i = bodyStart; i < clean.length; i += 1) {
          const ch = clean[i];
          if (inStr) {
            if (ch === "\\") { i += 1; continue; }
            if (ch === '"') inStr = false;
          } else if (ch === '"') {
            inStr = true;
          } else if (ch === "(" || ch === "{" || ch === "[") {
            depth += 1;
          } else if (ch === ")" || ch === "}" || ch === "]") {
            if (depth === 0 && ch === "}") { endIdx = i; break; }
            depth = Math.max(0, depth - 1);
          } else if (ch === ";" && depth === 0) {
            endIdx = i;
            break;
          }
        }
        const constSection = clean.slice(bodyStart, endIdx);
        const entries = [];
        let start = 0;
        let d2 = 0;
        let s2 = false;
        for (let i = 0; i < constSection.length; i += 1) {
          const ch = constSection[i];
          if (s2) {
            if (ch === "\\") { i += 1; continue; }
            if (ch === '"') s2 = false;
          } else if (ch === '"') {
            s2 = true;
          } else if (ch === "(" || ch === "{" || ch === "[") {
            d2 += 1;
          } else if (ch === ")" || ch === "}" || ch === "]") {
            d2 = Math.max(0, d2 - 1);
          } else if (ch === "," && d2 === 0) {
            entries.push(constSection.slice(start, i).trim());
            start = i + 1;
          }
        }
        const tail = constSection.slice(start).trim();
        if (tail) entries.push(tail);
        for (const entry of entries) {
          const cm = entry.match(/^([A-Z][A-Z0-9_]+)\s*(?:\(([^)]*)\))?/);
          if (!cm) continue;
          const constName = cm[1];
          const args = (cm[2] ?? "").trim();
          const strMatch = args.match(/^"([A-Za-z0-9_.-]+)"/);
          const wireCode = strMatch ? strMatch[1] : constName;
          enumMap.set(`${enumName}.${constName}`, { wireCode, file });
        }
      }
    }
  }
  return enumMap;
}

function extractCodesFromExpression(expr, enumMap) {
  // Handle ternary `cond ? CODE_A : CODE_B` without picking up string literals in `cond`.
  const results = [];
  let depth = 0;
  let inStr = false;
  let qMark = -1;
  let colon = -1;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (inStr) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (depth === 0 && ch === "?" && qMark === -1) qMark = i;
    else if (depth === 0 && ch === ":" && qMark !== -1 && colon === -1) colon = i;
  }
  if (qMark !== -1 && colon !== -1) {
    return [
      ...extractCodesFromExpression(expr.slice(qMark + 1, colon).trim(), enumMap),
      ...extractCodesFromExpression(expr.slice(colon + 1).trim(), enumMap),
    ];
  }
  // Ignore dynamic string concatenations like "WECHAT_SHIPPING_HTTP_" + code or "UNKNOWN_FIELD_" + key
  if (/^\s*"[A-Z][A-Z0-9_]*_"\s*\+/.test(expr)) return results;
  for (const match of expr.matchAll(/"([A-Z][A-Z0-9_]{2,})"/g)) {
    results.push(match[1]);
  }
  for (const match of expr.matchAll(/\b([A-Z][A-Za-z0-9_]*ErrorCode)\s*\.\s*([A-Z][A-Z0-9_]+)\b/g)) {
    const key = `${match[1]}.${match[2]}`;
    const hit = enumMap?.get(key);
    results.push(hit ? hit.wireCode : match[2]);
  }
  return results;
}

function extractBackendBusinessErrorCodes() {
  const roots = [
    path.join(repoRoot, "market-types", "src", "main", "java"),
    path.join(repoRoot, "market-api", "src", "main", "java"),
    path.join(repoRoot, "market-domain", "src", "main", "java"),
    path.join(repoRoot, "market-case", "src", "main", "java"),
    path.join(repoRoot, "market-infrastructure", "src", "main", "java"),
    path.join(repoRoot, "market-trigger", "src", "main", "java"),
  ];
  const enumMap = collectErrorCodeEnumLookup(roots);
  const codes = new Map();
  const record = (code, file) => {
    if (!code || TRANSPORT_ENVELOPE_CODES.has(code)) return;
    if (!codes.has(code)) codes.set(code, new Set());
    codes.get(code).add(path.basename(file));
  };
  for (const { wireCode, file } of enumMap.values()) {
    record(wireCode, file);
  }
  for (const root of roots) {
    for (const file of walkJavaFiles(root)) {
      const clean = stripJavaComments(fs.readFileSync(file, "utf8"));
      for (const m of clean.matchAll(/\bnew\s+BusinessException\s*\(([^;()]*)\)/g)) {
        for (const code of extractCodesFromExpression(m[1].trim(), enumMap)) {
          record(code, file);
        }
      }
      if (clean.includes("extends BusinessException")) {
        for (const m of clean.matchAll(/\bsuper\s*\(([^;()]*)\)/g)) {
          for (const code of extractCodesFromExpression(m[1].trim(), enumMap)) {
            record(code, file);
          }
        }
      }
      if (clean.includes("implements CodedEnum")) {
        for (const m of clean.matchAll(/invalidCode\s*\(\s*\)\s*\{\s*return\s*"([A-Z][A-Z0-9_]+)"\s*;/g)) {
          record(m[1], file);
        }
        for (const m of clean.matchAll(/(?:invalidError|invalidCode)\s*\(\s*\)\s*\{\s*return\s*([A-Z][A-Za-z0-9_]*ErrorCode\s*\.\s*[A-Z][A-Z0-9_]+)(?:\s*\.\s*code\s*\(\s*\))?\s*;/g)) {
          for (const code of extractCodesFromExpression(m[1], enumMap)) {
            record(code, file);
          }
        }
      }
      if (clean.includes("constraintConflict(")) {
        record("DATABASE_CONSTRAINT_CONFLICT", file);
      }
      for (const m of clean.matchAll(/(?:BusinessException\.)?\brequire\s*\(/g)) {
        let i = m.index + m[0].length;
        let depth = 1;
        let inStr = false;
        const commas = [];
        while (i < clean.length && depth > 0) {
          const ch = clean[i];
          if (inStr) {
            if (ch === "\\") { i += 2; continue; }
            if (ch === '"') inStr = false;
          } else {
            if (ch === '"') inStr = true;
            else if (ch === "(") depth += 1;
            else if (ch === ")") depth -= 1;
            else if (ch === "," && depth === 1) commas.push(i);
          }
          i += 1;
        }
        if (commas.length > 0) {
          const codeArg = clean.slice(commas[commas.length - 1] + 1, i - 1).trim();
          for (const code of extractCodesFromExpression(codeArg, enumMap)) {
            record(code, file);
          }
        }
      }
    }
  }
  return codes;
}

test("Gate A: 100% of backend domain/case/trigger BusinessException codes are translated in admin-web errorCatalog", async () => {
  const errorCatalog = await loadDomain("errorCatalog.ts");
  const backendCodes = extractBackendBusinessErrorCodes();
  assert.ok(backendCodes.size >= 300, `Expected >=300 backend codes, saw ${backendCodes.size}`);

  const missing = [];
  const serverClassified = [];
  for (const [code, files] of [...backendCodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!Object.hasOwn(errorCatalog.BASE_ERROR_MESSAGES, code)) {
      missing.push(`${code} (${[...files].join(", ")})`);
      continue;
    }
    if (errorCatalog.classifyErrorCode(code) === "SERVER") {
      serverClassified.push(code);
    }
  }
  assert.deepEqual(missing, [], `Uncovered backend BusinessException codes in errorCatalog.ts:\n${missing.join("\n")}`);
  assert.deepEqual(serverClassified, [], `Codes classified as SERVER: ${serverClassified.join(", ")}`);
});

test("Gate A2: buyer-reachable critical error codes are covered in mini-program errors.js", () => {
  const mpErrors = createRequire(import.meta.url)("../../clients/mini-program/utils/errors.js");
  const requiredBuyerCodes = [
    "RETURN_SHIPMENT_WINDOW_EXPIRED",
    "DISPUTE_WINDOW_EXPIRED",
    "AFTERSALES_BLOCKS_RECEIPT",
    "AFTERSALES_BLOCKS_HANDOVER",
    "AFTERSALES_BLOCKS_NEW_SHIPMENT",
    "RED_FLUSH_AMOUNT_VERIFICATION_REQUIRED",
    "ORDER_NOT_INVOICABLE",
    "INVOICE_SELF_OPERATED_ONLY",
    "PAYMENT_RESULT_UNKNOWN",
    "WECHAT_REFUND_STATE_UNKNOWN",
    "PAYMENT_CHANNEL_ALREADY_SELECTED",
    "PAYMENT_NOT_PENDING",
    "BANK_PAYMENT_NOT_PENDING",
    "PAYMENT_PAYER_MISMATCH",
    "PAYMENT_STATE_CONFLICT",
    "LISTING_NOT_PUBLISHED",
    "QUOTE_EXPIRED_OR_UNAVAILABLE",
    "QUOTE_ALREADY_USED",
    "ORDER_NOT_ACTIVE",
    "OVER_RECEIPT",
    "EMPTY_RECEIPT",
    "CART_CHANGED_REPREVIEW",
    "DATABASE_RETRYABLE_CONFLICT",
    "DATABASE_CONSTRAINT_CONFLICT",
    "IDEMPOTENCY_TYPE_CONFLICT",
    "INVALID_APPOINTMENT_STATE",
    "WECHAT_RESULT_UNKNOWN",
    "WECHAT_IDENTITY_UNAVAILABLE",
    "INVALID_QUOTE_BINDING",
    "SECOND_PAYMENT_NEEDS_RECONCILIATION",
    "DUPLICATE_CART_ITEM",
    "MIXED_POLICY_DISABLED",
    "REFUND_IN_PROGRESS",
  ];
  const missing = requiredBuyerCodes.filter((code) => !Object.hasOwn(mpErrors.MESSAGES, code));
  assert.deepEqual(missing, [], `Missing buyer error codes in mini-program/utils/errors.js: ${missing.join(", ")}`);
});

test("Gate B: 100% of backend AfterSalesCase timeline actions are mapped in admin-web and mini-program", async () => {
  const afterSalesCaseSrc = fs.readFileSync(
    path.join(repoRoot, "market-domain/src/main/java/com/yifulu/market/domain/aftersales/model/aggregate/AfterSalesCase.java"),
    "utf8",
  );
  const timelineEnumSrc = fs.readFileSync(
    path.join(repoRoot, "market-domain/src/main/java/com/yifulu/market/domain/aftersales/model/valobj/AfterSalesTimelineAction.java"),
    "utf8",
  );
  const enumBody = stripJavaComments(timelineEnumSrc).split(/enum\s+AfterSalesTimelineAction[^{]*\{/)[1]?.split(";")[0] ?? "";
  const enumActions = [...enumBody.matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)].map((m) => m[1]);
  const backendActions = [
    ...afterSalesCaseSrc.matchAll(
      /public static final String ACTION_[A-Z0-9_]+\s*=\s*(?:"([A-Z0-9_]+)"|AfterSalesTimelineAction\.([A-Z0-9_]+)\s*\.\s*name\(\))/g,
    ),
  ].map((m) => m[1] ?? m[2]);
  assert.ok(enumActions.length >= 18, `Expected >=18 AfterSalesTimelineAction constants, saw ${enumActions.length}`);
  assert.deepEqual(
    [...backendActions].sort(),
    [...enumActions].sort(),
    "AfterSalesCase ACTION_* constants must match AfterSalesTimelineAction enum 1:1",
  );

  const timelineDomain = await loadDomain("afterSalesTimeline.ts");
  const mpAfterSalesSrc = fs.readFileSync(
    path.join(repoRoot, "clients/mini-program/pages/aftersales/index.js"),
    "utf8",
  );
  const mpBlock = mpAfterSalesSrc.split("const TIMELINE_ACTION_LABELS = {")[1]?.split("};")[0] ?? "";
  const mpKeys = new Set([...mpBlock.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*:/gm)].map((m) => m[1]));

  const missingWeb = [];
  const missingMp = [];
  for (const action of backendActions) {
    for (const surface of ["buyer", "merchant", "platform"]) {
      const label = timelineDomain.resolveAfterSalesActionLabel(action, surface, "__MISSING__");
      if (label === "__MISSING__" || label === "进度更新") {
        missingWeb.push(`${surface}:${action}`);
      }
    }
    if (!mpKeys.has(action)) {
      missingMp.push(action);
    }
  }
  assert.deepEqual(missingWeb, [], `Uncovered timeline actions in admin-web afterSalesTimeline.ts: ${missingWeb.join(", ")}`);
  assert.deepEqual(missingMp, [], `Uncovered timeline actions in mini-program aftersales/index.js: ${missingMp.join(", ")}`);
});

test("Gate C: every backend TradeOrder state is handled explicitly in buyerOrderView without falling back to 待付款", async () => {
  const tradeOrderSrc = fs.readFileSync(
    path.join(repoRoot, "market-domain/src/main/java/com/yifulu/market/domain/trade/model/aggregate/TradeOrder.java"),
    "utf8",
  );
  const tradeOrderStateSrc = fs.readFileSync(
    path.join(repoRoot, "market-domain/src/main/java/com/yifulu/market/domain/trade/model/valobj/TradeOrderState.java"),
    "utf8",
  );
  const stateEnumBody = stripJavaComments(tradeOrderStateSrc).split(/enum\s+TradeOrderState[^{]*\{/)[1]?.split(";")[0] ?? "";
  const observedStates = new Set([
    ...[...stateEnumBody.matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)].map((m) => m[1]),
    ...[...tradeOrderSrc.matchAll(/TradeOrderState\.([A-Z_]+)/g)].map((m) => m[1]),
    ...[...tradeOrderSrc.matchAll(/state\.equals\("([A-Z_]+)"\)/g)].map((m) => m[1]),
    ...[...tradeOrderSrc.matchAll(/copy\("([A-Z_]+)"/g)].map((m) => m[1]),
  ]);
  for (const required of ["PENDING_PAYMENT", "CLOSING", "PAYMENT_EXCEPTION", "CANCELLED", "ACTIVE", "COMPLETED", "CLOSED"]) {
    assert.ok(observedStates.has(required), `Expected TradeOrderState / TradeOrder.java to contain state ${required}`);
  }

  const buyerOrderView = await loadDomain("buyerOrderView.ts");
  for (const state of observedStates) {
    const paymentState =
      state === "PAYMENT_EXCEPTION"
        ? "CAPTURED_EXCEPTION"
        : state === "ACTIVE" || state === "COMPLETED" || state === "CLOSED"
          ? "PAID"
          : "UNPAID";
    const view = buyerOrderView.resolveBuyerOrderStatus({
      state,
      paymentState,
      totalCents: 10000,
      delivery: { method: "SHIP" },
      shipped: {},
      refundBudget: { held: 0, refunded: state === "CLOSED" ? 10000 : 0 },
    });
    assert.notEqual(view.label, "状态更新中", `State ${state} fell through to unknown fallback`);
    if (state !== "PENDING_PAYMENT") {
      assert.notEqual(view.label, "待付款", `Non-pending state ${state} must never render as 待付款`);
      assert.notEqual(view.bucket, "PENDING_PAY", `Non-pending state ${state} must never enter PENDING_PAY bucket`);
    }
  }

  const orderModel = await loadDomain("orderModel.ts");
  for (const state of observedStates) {
    const paymentState =
      state === "PAYMENT_EXCEPTION"
        ? "CAPTURED_EXCEPTION"
        : state === "ACTIVE" || state === "COMPLETED" || state === "CLOSED"
          ? "PAID"
          : "UNPAID";
    const code = orderModel.deriveOrderStatusCode({
      state,
      paymentState,
      totalQuantity: 2,
      shippedQuantity: 0,
    });
    assert.ok(orderModel.ORDER_STATUS_LABELS[code], `orderModel missing label for ${state} -> ${code}`);
    assert.ok(orderModel.ORDER_STATUS_TO_PLATFORM_TAB[code], `orderModel missing platform tab for ${state} -> ${code}`);
    if (state === "PAYMENT_EXCEPTION") {
      assert.equal(code, "PAYMENT_EXCEPTION");
      assert.equal(orderModel.orderStatusLabel(code), "付款异常");
      assert.equal(orderModel.isOrderPaidActive({ state, paymentState, statusCode: code, status: "付款异常" }), false);
      assert.equal(orderModel.getOrderStatusTone({ state, paymentState, statusCode: code, status: "付款异常" }), "red");
    }
    if (state === "CLOSING") {
      assert.equal(code, "CLOSING");
      assert.notEqual(code, "PENDING_PAYMENT");
      assert.equal(orderModel.isOrderPaidActive({ state, paymentState, statusCode: code, status: "关单核实中" }), false);
    }
  }
});
