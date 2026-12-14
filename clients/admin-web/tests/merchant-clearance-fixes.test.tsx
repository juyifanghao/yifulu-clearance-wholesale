import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MerchantProductVisual } from "../src/components/MerchantProductVisual";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { ClearanceLotsPage } from "../src/pages/merchant/ClearanceLotsPage";
import { ClearanceCreateDrawer } from "../src/pages/merchant/clearance/ClearanceCreateDrawer";
import { ClearanceReviseDrawer } from "../src/pages/merchant/clearance/ClearanceReviseDrawer";
import {
  createInitialClearanceCreateState,
  isClearanceCreateDirty,
  validateClearanceCreateForm,
} from "../src/pages/merchant/clearance/clearanceCreateModel";
import { lotVisualProduct } from "../src/pages/merchant/clearance/clearanceHelpers";
import {
  computeClearanceInventorySummary,
  filterClearanceLots,
  getClearanceResubmitGuard,
  resolveAbnormalClearanceTab,
} from "../src/pages/merchant/clearance/clearanceLotsModel";
import {
  createInitialClearanceReviseState,
  deriveReviseInitialInputs,
  isClearanceReviseDirty,
  validateClearanceReviseForm,
} from "../src/pages/merchant/clearance/clearanceReviseModel";
import {
  fetchMerchantClearanceLotsPage,
  type MerchantClearanceLotRecord,
} from "../src/queries/merchantQueries";
import { api } from "../src/services/api";
import type { LiveUser, Product, SupplierItem } from "../src/types";

function ensureDomObservers() {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
  }
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}

const FUTURE_ISO = "2028-06-30T15:59:59Z";
const PAST_ISO = "2020-01-01T00:00:00Z";

function makeLot(
  overrides: Partial<MerchantClearanceLotRecord> = {},
): MerchantClearanceLotRecord {
  return {
    lotId: "lot_1",
    listingId: "lst_1",
    stockId: "stk_1",
    merchantId: "mer_1",
    title: "测试清仓批次",
    category: "EQUIPMENT",
    saleMode: "PIECE",
    assets: [
      { assetRef: "ast_1", name: "测试设备", quantity: 10, unit: "台" },
    ],
    unitOrLotPriceCents: 18000,
    negotiable: true,
    disclosure: {
      condition: "NEW_OVERSTOCK",
      defects: "全新未拆封库存尾货",
      manufactureYear: 2024,
      publicLocation: "浙江义乌仓",
      images: ["ev_1"],
      handoverTerms: "物流直发或自提",
      afterSalesTerms: "当场验货交割",
      policyVersion: "vNext-D-2026",
      ownershipDeclaration: "合法完整处分权",
    },
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryFeeCents: 0,
    expiresAt: FUTURE_ISO,
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    supplierSkuCode: "",
    supplierCostCents: null,
    lotVersion: 1,
    listingState: "PUBLISHED",
    effectiveState: "PUBLISHED",
    expired: false,
    listingVersion: 1,
    reviewReason: "",
    publishedAt: "2026-01-01T00:00:00Z",
    hasInventory: true,
    hasReserved: false,
    soldTakeAll: false,
    onHand: 10,
    reserved: 2,
    sold: 0,
    refundRestockQuota: 0,
    inventoryVersion: 1,
    ...overrides,
  };
}

const activeSuppliers: SupplierItem[] = [
  { id: "sup_1", merchantId: "mer_1", name: "源头厂家A", state: "ACTIVE" },
  { id: "sup_2", merchantId: "mer_1", name: "源头厂家B", state: "ACTIVE" },
];

const ownerMerchant = {
  id: "mer_1",
  name: "测试商家",
  state: "ACTIVE",
  sellerType: "FACTORY" as const,
  owner: true,
  roles: ["OWNER"],
  permissions: [...MERCHANT_PERMISSION_CODES],
};

const ownerUser: LiveUser = {
  id: "usr_owner",
  login: "owner",
  platformRoles: [],
  permissions: [...MERCHANT_PERMISSION_CODES],
  merchants: [ownerMerchant],
  suppliers: [],
};

const fullMerchantAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: ownerUser,
  currentMerchant: ownerMerchant,
});

const readOnlyMerchant = {
  ...ownerMerchant,
  owner: false,
  roles: ["VIEWER"],
  permissions: ["merchant.clearance.read", "merchant.inventory.read"],
};

const readOnlyAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: {
    ...ownerUser,
    permissions: readOnlyMerchant.permissions,
    merchants: [readOnlyMerchant],
  },
  currentMerchant: readOnlyMerchant,
});

beforeEach(() => {
  ensureDomObservers();
  api.clearSession();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  api.clearSession();
  sessionStorage.clear();
  localStorage.clear();
});

describe("M03 Clearance pure model fixes (#511, #512, #513, #517)", () => {
  it("#511 computeClearanceInventorySummary counts ONLY effectively PUBLISHED lots", () => {
    const nowMs = Date.parse("2026-12-11T00:00:00Z");
    const lots = [
      makeLot({
        lotId: "lot_pub",
        listingState: "PUBLISHED",
        effectiveState: "PUBLISHED",
        expiresAt: FUTURE_ISO,
        onHand: 30,
        reserved: 6, // 24 available
      }),
      makeLot({
        lotId: "lot_pending",
        listingState: "PENDING_REVIEW",
        effectiveState: "PENDING_REVIEW",
        onHand: 100,
        reserved: 0,
      }),
      makeLot({
        lotId: "lot_suspended",
        listingState: "SUSPENDED",
        effectiveState: "SUSPENDED",
        onHand: 50,
        reserved: 0,
      }),
      makeLot({
        lotId: "lot_rejected",
        listingState: "REJECTED",
        effectiveState: "REJECTED",
        onHand: 40,
        reserved: 0,
      }),
      makeLot({
        lotId: "lot_expired",
        listingState: "PUBLISHED",
        effectiveState: "EXPIRED",
        expired: true,
        expiresAt: PAST_ISO,
        onHand: 80,
        reserved: 0,
      }),
    ];

    const summary = computeClearanceInventorySummary(lots, true, nowMs);
    expect(summary).toEqual({
      anyInventoryKnown: true,
      totalAvailableUnits: 24,
    });

    // Zero published lots -> 0 (not sum of pending/suspended/rejected/expired)
    const zeroPubSummary = computeClearanceInventorySummary(
      lots.slice(1),
      true,
      nowMs,
    );
    expect(zeroPubSummary).toEqual({
      anyInventoryKnown: true,
      totalAvailableUnits: 0,
    });
  });

  it("#511 resolveAbnormalClearanceTab + filterClearanceLots returns all expired/suspended/rejected 1:1", () => {
    const nowMs = Date.parse("2026-12-11T00:00:00Z");
    const lots = [
      makeLot({ lotId: "l_pub", listingState: "PUBLISHED", effectiveState: "PUBLISHED" }),
      makeLot({ lotId: "l_exp", listingState: "PUBLISHED", effectiveState: "EXPIRED", expired: true, expiresAt: PAST_ISO }),
      makeLot({ lotId: "l_sus", listingState: "SUSPENDED", effectiveState: "SUSPENDED" }),
      makeLot({ lotId: "l_rej", listingState: "REJECTED", effectiveState: "REJECTED" }),
      makeLot({ lotId: "l_pen", listingState: "PENDING_REVIEW", effectiveState: "PENDING_REVIEW" }),
    ];
    const tab = resolveAbnormalClearanceTab();
    expect(tab).toBe("abnormal");
    const filtered = filterClearanceLots(
      lots,
      { tab, query: "", saleModeFilter: "ALL" },
      {
        nowMs,
        categoryNameMap: new Map(),
        supplierNameMap: new Map(),
      },
    );
    expect(filtered.map((l) => l.lotId)).toEqual(["l_exp", "l_sus", "l_rej"]);
  });

  it("#512 + #514 getClearanceResubmitGuard hides sold TAKE_ALL and disables expired / suspended merchant", () => {
    const nowMs = Date.parse("2026-12-11T00:00:00Z");

    const soldTakeAll = makeLot({
      listingState: "SUSPENDED",
      saleMode: "TAKE_ALL",
      hasInventory: false,
      soldTakeAll: true,
    });
    expect(
      getClearanceResubmitGuard({
        lot: soldTakeAll,
        canEdit: true,
        isMerchantActive: true,
        nowMs,
      }).visible,
    ).toBe(false);

    const expiredSuspended = makeLot({
      listingState: "SUSPENDED",
      effectiveState: "SUSPENDED",
      expired: true,
      expiresAt: PAST_ISO,
    });
    const expGuard = getClearanceResubmitGuard({
      lot: expiredSuspended,
      canEdit: true,
      isMerchantActive: true,
      nowMs,
    });
    expect(expGuard.visible).toBe(true);
    expect(expGuard.disabled).toBe(true);
    expect(expGuard.reason).toContain("延长有效期");

    const normalSuspended = makeLot({
      listingState: "SUSPENDED",
      effectiveState: "SUSPENDED",
      expiresAt: FUTURE_ISO,
    });
    const inactiveGuard = getClearanceResubmitGuard({
      lot: normalSuspended,
      canEdit: true,
      isMerchantActive: false,
      nowMs,
    });
    expect(inactiveGuard.visible).toBe(true);
    expect(inactiveGuard.disabled).toBe(true);
    expect(inactiveGuard.reason).toContain("暂停营业");
  });

  it("#513 validateClearanceReviseForm validates 4 disclosure fields & maxLength limits", () => {
    const lot = makeLot({ listingState: "SUSPENDED" });
    const init = deriveReviseInitialInputs(lot);
    const base = createInitialClearanceReviseState(lot, activeSuppliers, init);

    expect(
      validateClearanceReviseForm({ form: { ...base, defects: "   " }, lot }),
    ).toEqual({ ok: false, error: "请填写成色与瑕疵说明" });

    expect(
      validateClearanceReviseForm({
        form: { ...base, sourceLocation: "" },
        lot,
      }),
    ).toEqual({ ok: false, error: "请填写货源存放地点" });

    expect(
      validateClearanceReviseForm({
        form: { ...base, handoverTerms: "" },
        lot,
      }),
    ).toEqual({ ok: false, error: "请填写交接说明" });

    expect(
      validateClearanceReviseForm({
        form: { ...base, warrantyTerms: "" },
        lot,
      }),
    ).toEqual({ ok: false, error: "请填写售后说明" });

    expect(
      validateClearanceReviseForm({
        form: { ...base, title: "标".repeat(161) },
        lot,
      }).ok,
    ).toBe(false);

    expect(
      validateClearanceReviseForm({
        form: { ...base, sourceLocation: "地".repeat(201) },
        lot,
      }).ok,
    ).toBe(false);

    expect(validateClearanceReviseForm({ form: base, lot }).ok).toBe(true);
  });

  it("#513 validateClearanceCreateForm parses empty deliveryFeeYuan as 0 and enforces maxLength", () => {
    const base = {
      ...createInitialClearanceCreateState("EQUIPMENT", activeSuppliers),
      title: "尾货清仓",
      deliveryFeeYuan: "",
      images: [{ id: "ev_1", name: "1.png" }],
    };

    const okEmptyFee = validateClearanceCreateForm({
      form: base,
      merchantId: "mer_1",
      seedSuffix: "ABC",
      canCreate: true,
    });
    expect(okEmptyFee.ok).toBe(true);
    if (okEmptyFee.ok) {
      expect(okEmptyFee.payload.deliveryFeeCents).toBe(0);
    }

    const negFee = validateClearanceCreateForm({
      form: { ...base, deliveryFeeYuan: "-1" },
      merchantId: "mer_1",
      seedSuffix: "ABC",
      canCreate: true,
    });
    expect(negFee).toEqual({ ok: false, error: "运费不能为负数" });

    const longUnitTakeAll = validateClearanceCreateForm({
      form: {
        ...base,
        saleMode: "TAKE_ALL",
        bundleAssets: [
          { name: "冷柜", quantity: "2", unit: "单".repeat(31) },
        ],
      },
      merchantId: "mer_1",
      seedSuffix: "ABC",
      canCreate: true,
    });
    expect(longUnitTakeAll.ok).toBe(false);

    const longAssetName = validateClearanceCreateForm({
      form: {
        ...base,
        saleMode: "TAKE_ALL",
        bundleAssets: [{ name: "名".repeat(201), quantity: "2", unit: "台" }],
      },
      merchantId: "mer_1",
      seedSuffix: "ABC",
      canCreate: true,
    });
    expect(longAssetName.ok).toBe(false);
  });

  it("#517 isClearanceCreateDirty & isClearanceReviseDirty detect all fields", () => {
    const createInit = createInitialClearanceCreateState(
      "EQUIPMENT",
      activeSuppliers,
    );
    expect(isClearanceCreateDirty(createInit, createInit)).toBe(false);
    expect(
      isClearanceCreateDirty({ ...createInit, priceYuan: "199.00" }, createInit),
    ).toBe(true);
    expect(
      isClearanceCreateDirty({ ...createInit, initialStock: "20" }, createInit),
    ).toBe(true);
    expect(
      isClearanceCreateDirty({ ...createInit, deliveryFeeYuan: "15" }, createInit),
    ).toBe(true);
    expect(
      isClearanceCreateDirty(
        { ...createInit, deliveryMethods: new Set(["SHIP"]) },
        createInit,
      ),
    ).toBe(true);
    expect(
      isClearanceCreateDirty(
        { ...createInit, expiresAt: "2028-01-01T12:00" },
        createInit,
      ),
    ).toBe(true);

    const lot = makeLot({
      fulfillmentMode: "SUPPLIER_DROPSHIP",
      supplierId: "sup_1",
    });
    const reviseInit = createInitialClearanceReviseState(
      lot,
      activeSuppliers,
      deriveReviseInitialInputs(lot),
    );
    expect(isClearanceReviseDirty(reviseInit, reviseInit)).toBe(false);
    expect(
      isClearanceReviseDirty(
        { ...reviseInit, deliveryMethods: new Set(["SHIP", "PICKUP"]) },
        reviseInit,
      ),
    ).toBe(true);
    expect(
      isClearanceReviseDirty({ ...reviseInit, supplierId: "sup_2" }, reviseInit),
    ).toBe(true);
    expect(
      isClearanceReviseDirty(
        { ...reviseInit, expiresAt: "2029-01-01T12:00" },
        reviseInit,
      ),
    ).toBe(true);
  });
});

describe("M03 Clearance API, Visual & Drawer/Page integration (#509-#517)", () => {
  it("#509 + #510 fetchMerchantClearanceLotsPage passes scene=CLEARANCE and reads _hasReserved/_soldTakeAll even when _inventory is null", async () => {
    const seenUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      seenUrls.push(url);
      return Response.json({
        data: {
          items: [
            {
              id: "lst_lock_1",
              targetId: "lot_lock_1",
              stockId: "stk_lock_1",
              merchantId: "mer_1",
              scene: "CLEARANCE",
              state: "PUBLISHED",
              version: 1,
              _merchantActive: true,
              _inventory: null,
              _hasReserved: true,
              _soldTakeAll: false,
              _detail: {
                id: "lot_lock_1",
                version: 1,
                merchantId: "mer_1",
                title: "有预占的清仓批次",
                category: "EQUIPMENT",
                saleMode: "PIECE",
                assets: [{ assetRef: "a1", name: "设备", quantity: 5, unit: "台" }],
                unitOrLotPriceCents: 10000,
                negotiable: false,
                disclosure: {
                  condition: "NEW_OVERSTOCK",
                  defects: "完好",
                  publicLocation: "仓库",
                  images: ["ev_lock_1"],
                  handoverTerms: "物流",
                  afterSalesTerms: "验货",
                  policyVersion: "vNext-D",
                },
                deliveryMethods: ["SHIP"],
                deliveryFeeCents: 0,
                expiresAt: FUTURE_ISO,
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
            },
          ],
          nextCursor: "cur_page_2",
        },
      });
    });

    const page = await fetchMerchantClearanceLotsPage({
      merchantId: "mer_1",
      canReadInventory: false,
    });
    expect(seenUrls[0]).toContain("scene=CLEARANCE");
    expect(page.nextCursor).toBe("cur_page_2");
    expect(page.items[0].hasInventory).toBe(false);
    expect(page.items[0].hasReserved).toBe(true);
    expect(page.items[0].soldTakeAll).toBe(false);
  });

  it("#509 + #493 ClearanceReviseDrawer locks when _hasReserved without inventory read permission, and submits atomic clearance.revise without calling listing.suspend", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ data: {} }, { status: 404 }),
    );
    const queryClient = createAppQueryClient();
    const lockedLot = makeLot({
      hasInventory: false,
      hasReserved: true,
      reserved: 0,
    });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceReviseDrawer
            liveUserId="usr_owner"
            lot={lockedLot}
            suppliers={activeSuppliers}
            canEdit={true}
            canReadInventory={false}
            isMerchantActive={true}
            onClose={vi.fn()}
            onResubmit={vi.fn()}
            onRevised={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText("当前存在未发完订单锁定库存，暂不可修改批次内容"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "下架并保存修改" })).toBeNull();
    unmount();

    // Now test atomic revise on PUBLISHED lot: MUST NOT call listing.suspend!
    const commands: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      commands.push(url);
      if (url.endsWith("/api/commands/clearance.revise")) {
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "lot_pub_atomic", version: 2 },
        });
      }
      return Response.json({ data: {} });
    });

    const onRevised = vi.fn();
    const publishedLot = makeLot({
      lotId: "lot_pub_atomic",
      listingId: "lst_pub_atomic",
      listingState: "PUBLISHED",
      reserved: 0,
      hasReserved: false,
      refundRestockQuota: 0,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceReviseDrawer
            liveUserId="usr_owner"
            lot={publishedLot}
            suppliers={activeSuppliers}
            canEdit={true}
            canReadInventory={true}
            isMerchantActive={true}
            onClose={vi.fn()}
            onResubmit={vi.fn()}
            onRevised={onRevised}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // #517: refundRestockQuota === 0 must not render noisy zero quota text
    expect(screen.queryByText(/退款可返仓额度/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "下架并保存修改" }));

    await waitFor(() => {
      expect(onRevised).toHaveBeenCalledWith(true);
    });
    expect(commands.some((u) => u.includes("listing.suspend"))).toBe(false);
    expect(commands.some((u) => u.endsWith("/api/commands/clearance.revise"))).toBe(
      true,
    );
  });

  it("#512 + #517 ClearanceReviseDrawer keeps drawer open & preserves edits on resubmit failure, and confirms dirty close", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ data: {} }, { status: 404 }),
    );
    const queryClient = createAppQueryClient();
    const onClose = vi.fn();
    const suspendedLot = makeLot({
      listingState: "SUSPENDED",
      effectiveState: "SUSPENDED",
      reserved: 0,
      hasReserved: false,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceReviseDrawer
            liveUserId="usr_owner"
            lot={suspendedLot}
            suppliers={activeSuppliers}
            canEdit={true}
            canReadInventory={true}
            isMerchantActive={true}
            onClose={onClose}
            onResubmit={async () => {
              throw new Error("重提失败测试错误");
            }}
            onRevised={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const titleInput = screen.getByLabelText("修订批次标题") as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "修改后的未保存标题" } });

    fireEvent.click(screen.getByRole("button", { name: "直接重新提审" }));
    expect(await screen.findByText("重提失败测试错误")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(titleInput.value).toBe("修改后的未保存标题");

    // Clicking footer close button when dirty triggers dirty confirmation instead of closing immediately
    const closeButtons = screen.getAllByRole("button", { name: /关\s*闭/ });
    const footerCloseBtn = closeButtons[closeButtons.length - 1];
    fireEvent.click(footerCloseBtn);
    expect(
      await screen.findByText(
        "当前修改的清仓批次内容尚未保存，确认放弃已编辑内容吗？",
      ),
    ).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "放弃修改并关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("#517 ClearanceCreateDrawer guards dirty cancel with confirmation and clears error on input", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ data: {} }, { status: 404 }),
    );
    const queryClient = createAppQueryClient();
    const onClose = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceCreateDrawer
            liveUserId="usr_owner"
            merchantId="mer_1"
            categoryOptions={[{ code: "EQUIPMENT", name: "商用设备" }]}
            approvedCategories={["EQUIPMENT"]}
            suppliers={activeSuppliers}
            canCreate={true}
            onClose={onClose}
            onCreated={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Submit empty title -> shows validation error
    fireEvent.click(screen.getByRole("button", { name: "确认发布清仓批次" }));
    expect(await screen.findByText("请填写清仓批次标题")).toBeTruthy();

    // Editing price clears error and marks form dirty
    const priceInput = screen.getByLabelText("清仓价格");
    fireEvent.change(priceInput, { target: { value: "250.00" } });
    await waitFor(() => {
      expect(screen.queryByText("请填写清仓批次标题")).toBeNull();
    });

    // Clicking footer cancel prompts dirty confirm
    fireEvent.click(screen.getByRole("button", { name: /取\s*消/ }));
    expect(
      await screen.findByText(
        "当前填写的清仓批次内容尚未发布，确认放弃已编辑内容吗？",
      ),
    ).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "放弃修改并关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("#516 MerchantProductVisual asynchronously loads & caches authorized evidence thumbnail for non-published items", async () => {
    let evidenceCalls = 0;
    const createObjectURLSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/ev-auth-1");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/evidence/ev_nonpub_1")) {
        evidenceCalls += 1;
        return new Response(new Blob(["img"], { type: "image/png" }), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return Response.json({ data: {} });
    });

    const nonPubProduct: Product = lotVisualProduct(
      makeLot({
        listingState: "PENDING_REVIEW",
        imageUrl: undefined,
        disclosure: {
          ...makeLot().disclosure,
          images: ["ev_nonpub_1"],
        },
      }),
    );
    expect(nonPubProduct.evidenceId).toBe("ev_nonpub_1");

    render(
      <div>
        <MerchantProductVisual product={nonPubProduct} />
        <MerchantProductVisual product={nonPubProduct} />
      </div>,
    );

    const imgs = await screen.findAllByRole("img", { name: "测试清仓批次" });
    expect(imgs).toHaveLength(2);
    expect((imgs[0] as HTMLImageElement).src).toBe(
      "blob:http://localhost/ev-auth-1",
    );
    expect(evidenceCalls).toBe(1);
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
  });

  it("#510, #511, #514, #515, #517 ClearanceLotsPage shows partial-load hint, abnormal merged view, Popconfirm suspend, hides suspend on expired, gates suspended merchant, and shows 查看 for read-only", async () => {
    const suspendCalls: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=listings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "lst_pub",
                targetId: "lot_pub",
                stockId: "stk_pub",
                merchantId: "mer_1",
                scene: "CLEARANCE",
                state: "PUBLISHED",
                version: 1,
                _merchantActive: true,
                _inventory: { onHand: 12, reserved: 2, sold: 0, version: 1 },
                _detail: {
                  id: "lot_pub",
                  version: 1,
                  merchantId: "mer_1",
                  title: "在售清仓批次",
                  category: "EQUIPMENT",
                  saleMode: "PIECE",
                  assets: [{ assetRef: "a1", name: "设备A", quantity: 12, unit: "台" }],
                  unitOrLotPriceCents: 10000,
                  negotiable: true,
                  disclosure: {
                    condition: "NEW_OVERSTOCK",
                    defects: "全新",
                    publicLocation: "义乌仓",
                    images: [],
                    handoverTerms: "自提",
                    afterSalesTerms: "验货",
                    policyVersion: "vNext-D",
                  },
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                  expiresAt: FUTURE_ISO,
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                },
              },
              {
                id: "lst_exp",
                targetId: "lot_exp",
                stockId: "stk_exp",
                merchantId: "mer_1",
                scene: "CLEARANCE",
                state: "PUBLISHED",
                _effectiveState: "EXPIRED",
                _expired: true,
                version: 1,
                _merchantActive: true,
                _inventory: { onHand: 50, reserved: 0, sold: 0, version: 1 },
                _detail: {
                  id: "lot_exp",
                  version: 1,
                  merchantId: "mer_1",
                  title: "已过期清仓批次",
                  category: "EQUIPMENT",
                  saleMode: "PIECE",
                  assets: [{ assetRef: "a2", name: "设备B", quantity: 50, unit: "台" }],
                  unitOrLotPriceCents: 9000,
                  negotiable: false,
                  disclosure: {
                    condition: "OTHER",
                    defects: "轻微划痕",
                    publicLocation: "义乌仓",
                    images: [],
                    handoverTerms: "自提",
                    afterSalesTerms: "验货",
                    policyVersion: "vNext-D",
                  },
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                  expiresAt: PAST_ISO,
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                },
              },
              {
                id: "lst_rej",
                targetId: "lot_rej",
                stockId: "stk_rej",
                merchantId: "mer_1",
                scene: "CLEARANCE",
                state: "REJECTED",
                reviewReason: "需补图",
                version: 1,
                _merchantActive: true,
                _inventory: { onHand: 30, reserved: 0, sold: 0, version: 1 },
                _detail: {
                  id: "lot_rej",
                  version: 1,
                  merchantId: "mer_1",
                  title: "已驳回清仓批次",
                  category: "EQUIPMENT",
                  saleMode: "PIECE",
                  assets: [{ assetRef: "a3", name: "设备C", quantity: 30, unit: "台" }],
                  unitOrLotPriceCents: 8000,
                  negotiable: false,
                  disclosure: {
                    condition: "OTHER",
                    defects: "待补图",
                    publicLocation: "义乌仓",
                    images: [],
                    handoverTerms: "自提",
                    afterSalesTerms: "验货",
                    policyVersion: "vNext-D",
                  },
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                  expiresAt: FUTURE_ISO,
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                },
              },
            ],
            nextCursor: "next_page_token",
          },
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json({
          data: [{ code: "EQUIPMENT", name: "商用设备", enabled: true }],
        });
      }
      if (url.includes("/api/shops/mer_1")) {
        return Response.json({
          data: {
            merchantId: "mer_1",
            sellerType: "FACTORY",
            shopName: "测试商家",
            categories: ["EQUIPMENT"],
          },
        });
      }
      if (url.includes("view=suppliers")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.endsWith("/api/commands/listing.suspend")) {
        suspendCalls.push(JSON.parse(String(init?.body ?? "{}")));
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "lst_pub", state: "SUSPENDED", version: 2 },
        });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceLotsPage
            liveUserId={ownerUser.id}
            merchantId="mer_1"
            merchantState="ACTIVE"
            access={fullMerchantAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("在售清仓批次")).toBeTruthy();
    // #510: partial load notice shown when nextCursor != null
    expect(
      screen.getByText(/当前仅统计已加载的前 3 个清仓批次/),
    ).toBeTruthy();

    // #515: only ONE "下架" button exists (expired row does NOT render "下架")
    const suspendButtons = screen.getAllByRole("button", { name: /下\s*架/ });
    expect(suspendButtons).toHaveLength(1);

    // #515: clicking "下架" opens Popconfirm without calling suspend immediately
    fireEvent.click(suspendButtons[0]);
    expect(suspendCalls).toHaveLength(0);
    expect(await screen.findByText("确认下架该清仓批次？")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认下架" }));
    await waitFor(() => {
      expect(suspendCalls).toHaveLength(1);
    });

    // #511: clicking merged abnormal KPI shows BOTH expired and rejected lots (2 items)
    fireEvent.click(screen.getByText("已过期 / 下架 / 驳回"));
    await waitFor(() => {
      expect(screen.queryByText("在售清仓批次")).toBeNull();
    });
    expect(screen.getByText("已过期清仓批次")).toBeTruthy();
    expect(screen.getByText("已驳回清仓批次")).toBeTruthy();
    unmount();

    // #514 + #517: suspended merchant + read-only access
    const queryClient2 = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient2}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceLotsPage
            liveUserId={ownerUser.id}
            merchantId="mer_1"
            merchantState="SUSPENDED"
            access={readOnlyAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("已驳回清仓批次")).toBeTruthy();
    expect(
      screen.getByText(/当前店铺处于暂停营业状态/),
    ).toBeTruthy();
    // Read-only user sees "查看" instead of "编辑"
    expect(screen.getAllByRole("button", { name: /查\s*看/ }).length).toBe(3);
    expect(screen.queryByRole("button", { name: /编\s*辑/ })).toBeNull();
    // Resubmit button is disabled for suspended merchant / read-only user
    const resubmitBtn = screen.getByRole("button", {
      name: "重新提审",
    }) as HTMLButtonElement;
    expect(resubmitBtn.disabled).toBe(true);
  });
});
