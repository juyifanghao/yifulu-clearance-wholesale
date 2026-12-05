import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const adminPkg = path.join(repoRoot, "clients/admin-web/package.json");
const requireAdmin = createRequire(adminPkg);
const React = requireAdmin("react");
const { renderToStaticMarkup } = requireAdmin("react-dom/server");
const { runnerImport } = await import(pathToFileURL(requireAdmin.resolve("vite")));

async function loadWeb(relPath) {
  return (await runnerImport(path.join(repoRoot, "clients/admin-web/src", relPath), { configFile: false })).module;
}

const { buildLatestVoucherByPayment } = await loadWeb("pages/finance/financePageModel.ts");
const { resolveBankPaymentRowDecision } = await loadWeb("pages/finance/payments/paymentsVerificationModel.ts");
const { PaymentsSection } = await loadWeb("pages/finance/PaymentsSection.tsx");
const { buildLatestVoucherByOrderMap } = await loadWeb("pages/storefront/buyer-center/buyerCenterModels.ts");

function makePlatformVoucher(overrides = {}) {
  return {
    id: "vch_1",
    version: 0,
    ownerId: "buyer_1",
    merchantId: "m_1",
    paymentId: "pay_1",
    evidenceIds: ["ev_1"],
    payerNote: "对公打款",
    state: "SUBMITTED",
    reviewedBy: null,
    bankReference: null,
    submittedAt: "2026-12-05T10:00:00Z",
    ...overrides,
  };
}

function makeBuyerVoucher(overrides = {}) {
  return {
    id: "vch_1",
    version: 0,
    paymentId: "pay_1",
    evidenceIds: ["ev_1"],
    payerNote: "对公打款",
    state: "SUBMITTED",
    bankReference: null,
    submittedAt: "2026-12-05T10:00:00Z",
    ...overrides,
  };
}

test("Issue #310: platform finance prefers re-uploaded SUBMITTED V2(v0) over rejected V1(v1) and keeps 核验水单 enabled", () => {
  const v2Submitted = makePlatformVoucher({
    id: "vch_v2_new",
    version: 0,
    state: "SUBMITTED",
    submittedAt: "2026-12-05T10:10:00Z",
  });
  const v1Rejected = makePlatformVoucher({
    id: "vch_v1_old",
    version: 1,
    state: "REJECTED",
    bankReference: "REJECT:流水号模糊",
    submittedAt: "2026-12-05T10:00:00Z",
  });

  // Both API newest-first order [V2, V1] and reverse [V1, V2] must pick V2 (SUBMITTED)
  for (const list of [
    [v2Submitted, v1Rejected],
    [v1Rejected, v2Submitted],
  ]) {
    const picked = buildLatestVoucherByPayment(list).get("pay_1");
    assert.equal(picked?.id, "vch_v2_new");
    assert.equal(picked?.state, "SUBMITTED");

    const decision = resolveBankPaymentRowDecision({
      payment: {
        id: "pay_1",
        version: 0,
        ownerId: "buyer_1",
        merchantId: "m_1",
        orderId: "ord_1",
        channel: "BANK",
        payeeRef: "payee_1",
        amountCents: 10000,
        state: "PENDING",
        providerTradeNo: null,
        paidAt: null,
        refundedCents: 0,
      },
      voucher: picked,
      canVerify: true,
      isMakerCheckerBlocked: false,
      bankTransferDisabledReason: undefined,
    });
    assert.equal(decision.showBankVerify, true);
    assert.equal(decision.showBankClaim, false);
    assert.equal(decision.bankDisabledReason, undefined);
  }
});

test("Issue #310: platform finance and buyer center pick newest voucher on double rejection (same version=1) and multiple SUBMITTED", () => {
  const r2 = makePlatformVoucher({
    id: "vch_rej_2",
    version: 1,
    state: "REJECTED",
    bankReference: "REJECT:第二次驳回原因",
    submittedAt: "2026-12-05T10:05:00Z",
  });
  const r1 = makePlatformVoucher({
    id: "vch_rej_1",
    version: 1,
    state: "REJECTED",
    bankReference: "REJECT:第一次旧驳回原因",
    submittedAt: "2026-12-05T10:00:00Z",
  });

  // Reverse-chronological [r2, r1] must NOT let r1 overwrite r2 via version >= version
  assert.equal(buildLatestVoucherByPayment([r2, r1]).get("pay_1")?.id, "vch_rej_2");
  assert.equal(buildLatestVoucherByPayment([r1, r2]).get("pay_1")?.id, "vch_rej_2");

  const buyerPayments = [
    { id: "pay_1", orderId: "ord_1", state: "PENDING", channel: "BANK", amountCents: 10000 },
  ];
  const br2 = makeBuyerVoucher({
    id: "vch_rej_2",
    version: 1,
    state: "REJECTED",
    bankReference: "REJECT:第二次驳回原因",
    submittedAt: "2026-12-05T10:05:00Z",
  });
  const br1 = makeBuyerVoucher({
    id: "vch_rej_1",
    version: 1,
    state: "REJECTED",
    bankReference: "REJECT:第一次旧驳回原因",
    submittedAt: "2026-12-05T10:00:00Z",
  });
  assert.equal(buildLatestVoucherByOrderMap(buyerPayments, [br2, br1]).get("ord_1")?.id, "vch_rej_2");
  assert.equal(buildLatestVoucherByOrderMap(buyerPayments, [br1, br2]).get("ord_1")?.id, "vch_rej_2");

  // Multiple SUBMITTED vouchers (including sub-second Instant format .500Z vs Z): pick newest submittedAt
  const subNew = makeBuyerVoucher({
    id: "vch_sub_new",
    version: 0,
    state: "SUBMITTED",
    submittedAt: "2026-12-05T10:00:00.500Z",
  });
  const subOld = makeBuyerVoucher({
    id: "vch_sub_old",
    version: 0,
    state: "SUBMITTED",
    submittedAt: "2026-12-05T10:00:00Z",
  });
  assert.equal(buildLatestVoucherByOrderMap(buyerPayments, [subNew, subOld]).get("ord_1")?.id, "vch_sub_new");
  assert.equal(buildLatestVoucherByOrderMap(buyerPayments, [subOld, subNew]).get("ord_1")?.id, "vch_sub_new");
  assert.equal(
    buildLatestVoucherByPayment([
      makePlatformVoucher({ id: "vch_sub_new", version: 0, state: "SUBMITTED", submittedAt: "2026-12-05T10:00:00.500Z" }),
      makePlatformVoucher({ id: "vch_sub_old", version: 0, state: "SUBMITTED", submittedAt: "2026-12-05T10:00:00Z" }),
    ]).get("pay_1")?.id,
    "vch_sub_new",
  );
});

test("Issue #310: PaymentsSection distinguishes SUBMITTED / VERIFIED / REJECTED / CLOSED voucher labels instead of generic 已审核", () => {
  const renderForState = (state) => {
    const payment = {
      id: "pay_label_1",
      version: 0,
      ownerId: "buyer_1",
      merchantId: "m_1",
      _merchantName: "自营商家",
      orderId: "ord_1",
      channel: "BANK",
      payeeRef: "payee_1",
      amountCents: 10000,
      state: state === "CLOSED" ? "CLOSED" : "PENDING",
      providerTradeNo: null,
      paidAt: null,
      refundedCents: 0,
    };
    const voucher = makePlatformVoucher({
      id: `vch_${state}`,
      paymentId: payment.id,
      state,
    });
    return renderToStaticMarkup(
      React.createElement(PaymentsSection, {
        visiblePayments: [payment],
        latestVoucherByPayment: new Map([[payment.id, voucher]]),
        merchantNames: new Map([["m_1", "自营商家"]]),
        health: null,
        canVerify: true,
        isMakerCheckerBlocked: () => false,
        onMutated: async () => {},
        onDemoPaymentConfirmed: () => {},
        onNotify: () => {},
      }),
    );
  };

  assert.ok(renderForState("SUBMITTED").includes("待核验水单"));
  assert.ok(renderForState("VERIFIED").includes("已通过"));
  assert.ok(renderForState("REJECTED").includes("已驳回"));
  assert.ok(!renderForState("REJECTED").includes("已审核"));
  assert.ok(renderForState("CLOSED").includes("已关闭"));
  assert.ok(!renderForState("CLOSED").includes("已审核"));
});

test("Issue #310: multi-payment order prefers SUBMITTED voucher across payments regardless of payment order", () => {
  const pOld = { id: "pay_old", orderId: "ord_multi", state: "CLOSED", channel: "BANK", amountCents: 10000 };
  const pNew = { id: "pay_new", orderId: "ord_multi", state: "PENDING", channel: "BANK", amountCents: 10000 };
  const vOld = makeBuyerVoucher({
    id: "vch_old_rej",
    paymentId: "pay_old",
    version: 1,
    state: "REJECTED",
    submittedAt: "2026-12-05T10:00:00Z",
  });
  const vNew = makeBuyerVoucher({
    id: "vch_new_sub",
    paymentId: "pay_new",
    version: 0,
    state: "SUBMITTED",
    submittedAt: "2026-12-05T10:15:00Z",
  });
  assert.equal(buildLatestVoucherByOrderMap([pNew, pOld], [vNew, vOld]).get("ord_multi")?.id, "vch_new_sub");
  assert.equal(buildLatestVoucherByOrderMap([pOld, pNew], [vOld, vNew]).get("ord_multi")?.id, "vch_new_sub");
});
