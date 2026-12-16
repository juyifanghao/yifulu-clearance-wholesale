// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import {
  classifyErrorCode,
  resolveErrorMessage,
  type ErrorSurface,
} from "../src/domain/errorCatalog";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { MerchantTaxAndInvoicePanel } from "../src/pages/merchant/dashboard/MerchantReadinessAndInvoicePanel";
import { StoreSettingsPage } from "../src/pages/merchant/StoreSettingsPage";
import {
  buildFreightPolicyPayload,
  StorefrontFreightPolicyCard,
} from "../src/pages/merchant/store-settings/StorefrontFreightPolicyCard";
import { ProductSkuMatrixPanel } from "../src/pages/storefront/product-detail/ProductSkuMatrixPanel";
import type { SiblingSkuItem } from "../src/pages/storefront/storefrontTypes";
import {
  fetchMerchantInvoices,
  fetchMerchantPickupPoints,
  fetchMerchantStorefront,
  fetchMerchantSuppliers,
} from "../src/queries/merchantQueries";
import { api } from "../src/services/api";
import { httpClient } from "../src/services/httpClient";
import type { LiveUser, PlatformInvoiceItem } from "../src/types";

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

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const ownerUser: LiveUser = {
  id: "usr_triage_owner",
  login: "triage_owner",
  platformRoles: [],
  merchants: [
    {
      id: "mer_triage_01",
      name: "易富路源头五金总仓",
      state: "ACTIVE",
      sellerType: "FACTORY",
      owner: true,
      roles: ["OWNER"],
      permissions: [
        "merchant.shop.edit",
        "merchant.wholesale.create",
        "merchant.wholesale.edit",
        "merchant.clearance.create",
        "merchant.clearance.edit",
        "merchant.inventory.read",
        "merchant.order.read",
        "merchant.order.ship",
        "merchant.pickup.verify",
      ],
    },
  ],
};

const ownerAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: ownerUser,
  currentMerchant: ownerUser.merchants[0],
});

const afterSalesStaffUser: LiveUser = {
  id: "usr_triage_as",
  login: "triage_as",
  platformRoles: [],
  merchants: [
    {
      id: "mer_triage_01",
      name: "易富路源头五金总仓",
      state: "ACTIVE",
      sellerType: "FACTORY",
      owner: false,
      roles: ["AFTERSALES"],
      permissions: ["merchant.aftersales.read", "merchant.aftersales.review"],
    },
  ],
};

const afterSalesAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: afterSalesStaffUser,
  currentMerchant: afterSalesStaffUser.merchants[0],
});

describe("Triage fixes: merchantQueries (#716, #726, #719, #701)", () => {
  it("#716: fetchMerchantStorefront rethrows HTTP 500 from /api/resources/storefronts/{id} instead of swallowing to null", async () => {
    vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
      if (path === "/api/shops/mer_500") {
        return {
          merchantId: "mer_500",
          sellerType: "FACTORY",
          shopName: "测试五金店",
          logoRef: "ev_logo_1",
          intro: "源头现货",
          servicePhone: "400-100-2000",
          pickupAddress: "义乌总仓",
          categories: ["GENERAL"],
        } as never;
      }
      if (path === "/api/resources/storefronts/mer_500") {
        throw Object.assign(new Error("Internal Server Error"), {
          status: 500,
          code: "INTERNAL_ERROR",
        });
      }
      throw new Error(`Unexpected path: ${String(path)}`);
    });

    await expect(
      fetchMerchantStorefront({
        merchantId: "mer_500",
        fallbackName: "测试五金店",
      }),
    ).rejects.toMatchObject({ status: 500, code: "INTERNAL_ERROR" });
  });

  it("#716: fetchMerchantStorefront still falls back to freightConfig=null on 403 or 404 from /api/resources/storefronts/{id}", async () => {
    for (const err of [
      Object.assign(new Error("Forbidden"), { status: 403, code: "FORBIDDEN" }),
      Object.assign(new Error("Not Found"), { status: 404, code: "NOT_FOUND" }),
    ]) {
      vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
        if (path === "/api/shops/mer_fallback") {
          return {
            merchantId: "mer_fallback",
            sellerType: "FACTORY",
            shopName: "兼容店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          } as never;
        }
        if (path === "/api/resources/storefronts/mer_fallback") {
          throw err;
        }
        throw new Error(`Unexpected path: ${String(path)}`);
      });

      const view = await fetchMerchantStorefront({
        merchantId: "mer_fallback",
        fallbackName: "兼容店",
      });
      expect(view.shopName).toBe("兼容店");
      expect(view.freightConfig).toBeNull();
      vi.restoreAllMocks();
    }
  });

  it("#726/#719/#701: fetchMerchantInvoices, fetchMerchantPickupPoints and fetchMerchantSuppliers follow nextCursor across multiple pages", async () => {
    const page1Invoices: PlatformInvoiceItem[] = Array.from(
      { length: 100 },
      (_, idx) => ({
        id: `inv_${idx + 1}`,
        version: 0,
        ownerId: "buyer_1",
        merchantId: "mer_paged",
        orderId: `ord_${idx + 1}`,
        amountCents: 10000,
        invoiceType: "NORMAL",
        buyerKind: "ENTERPRISE",
        title: `采购单位 ${idx + 1}`,
        state: "ISSUED",
        issuerMode: "MERCHANT_DIRECT",
      }),
    );
    const page2Invoices: PlatformInvoiceItem[] = Array.from(
      { length: 25 },
      (_, idx) => ({
        id: `inv_${idx + 101}`,
        version: 0,
        ownerId: "buyer_2",
        merchantId: "mer_paged",
        orderId: `ord_${idx + 101}`,
        amountCents: 20000,
        invoiceType: "SPECIAL",
        buyerKind: "ENTERPRISE",
        title: `采购单位 ${idx + 101}`,
        state: "REQUESTED",
        issuerMode: "MERCHANT_DIRECT",
      }),
    );

    const querySpy = vi
      .spyOn(httpClient, "queryPage")
      .mockImplementation(async (params) => {
        if (params.view === "invoices") {
          if (!params.cursor) {
            return { items: page1Invoices, nextCursor: "cur_inv_2" };
          }
          if (params.cursor === "cur_inv_2") {
            return { items: page2Invoices, nextCursor: null };
          }
        }
        if (params.view === "pickupPoints") {
          if (!params.cursor) {
            return {
              items: [
                {
                  id: "pp_1",
                  version: 1,
                  merchantId: "mer_paged",
                  name: "一店",
                  address: "东门",
                  contactPhone: "13800000001",
                  enabled: true,
                },
              ],
              nextCursor: "cur_pp_2",
            };
          }
          return {
            items: [
              {
                id: "pp_2",
                version: 1,
                merchantId: "mer_paged",
                name: "二店",
                address: "西门",
                contactPhone: "13800000002",
                enabled: false,
              },
            ],
            nextCursor: "cur_pp_2", // duplicate cursor terminates loop safely
          };
        }
        if (params.view === "suppliers") {
          if (!params.cursor) {
            return {
              items: [{ id: "sup_1", name: "代发厂A" }],
              nextCursor: "cur_sup_2",
            };
          }
          return {
            items: [{ id: "sup_2", name: "代发厂B" }],
            nextCursor: null,
          };
        }
        return { items: [], nextCursor: null };
      });

    const invoices = await fetchMerchantInvoices("mer_paged");
    expect(invoices).toHaveLength(125);
    expect(invoices[0].id).toBe("inv_1");
    expect(invoices[124].id).toBe("inv_125");

    const points = await fetchMerchantPickupPoints("mer_paged");
    expect(points.map((p) => p.id)).toEqual(["pp_1", "pp_2"]);

    const suppliers = await fetchMerchantSuppliers("mer_paged");
    expect(suppliers.map((s) => s.id)).toEqual(["sup_1", "sup_2"]);

    expect(querySpy).toHaveBeenCalledTimes(6);
  });
});

describe("Triage fixes: StorefrontFreightPolicyCard (#716, #717, #721, #728)", () => {
  it("#716: shows error banner, hides fake empty states, disables Save, and skips catalog queries on hasLoadError", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const onRetry = vi.fn();
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StorefrontFreightPolicyCard
            liveUserId="usr_triage_owner"
            merchantId="mer_triage_01"
            freightConfig={null}
            canEdit={true}
            canReadCatalog={true}
            loading={false}
            hasLoadError={true}
            onRetry={onRetry}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText("读取店铺运费策略失败，已禁止保存以防覆盖历史配置"),
    ).toBeTruthy();
    expect(container.textContent).not.toContain("未单独配置");
    expect(container.textContent).not.toContain("暂无单商品覆盖");

    const saveBtn = screen.getByRole("button", {
      name: "保存店铺运费策略",
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("#717 + #721 + #728: enforces 300-char limit, formats single-bound FREIGHT_COLLECT, hides raw IDs, resets form on unconfigured listing switch, and requires Popconfirm before removing override", async () => {
    const freightCommands: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=listings") && url.includes("scene=WHOLESALE")) {
        return Response.json({
          data: {
            items: [
              {
                id: "off_configured_01",
                scene: "WHOLESALE",
                merchantId: "mer_triage_01",
                state: "PUBLISHED",
                _detail: {
                  id: "off_configured_01",
                  merchantId: "mer_triage_01",
                  title: "304不锈钢操作台",
                  skuCode: "SKU-304",
                  state: "PUBLISHED",
                  unit: "台",
                  minOrderQty: 1,
                  purchaseStep: 1,
                  tiers: [{ threshold: 1, unitPriceCents: 50000 }],
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                },
              },
              {
                id: "off_unconfigured_02",
                scene: "WHOLESALE",
                merchantId: "mer_triage_01",
                state: "PUBLISHED",
                _detail: {
                  id: "off_unconfigured_02",
                  merchantId: "mer_triage_01",
                  title: "铝合金货架",
                  skuCode: "SKU-ALU",
                  state: "PUBLISHED",
                  unit: "组",
                  minOrderQty: 1,
                  purchaseStep: 1,
                  tiers: [{ threshold: 1, unitPriceCents: 20000 }],
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                },
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=listings") && url.includes("scene=CLEARANCE")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.endsWith("/api/commands/merchant.freightPolicy")) {
        freightCommands.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "mer_triage_01" },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StorefrontFreightPolicyCard
            liveUserId="usr_triage_owner"
            merchantId="mer_triage_01"
            freightConfig={{
              defaultPolicy: {
                mode: "FREIGHT_COLLECT",
                estimatedMinCents: 8000,
                estimatedMaxCents: null,
                logisticsNote: "德邦专线到付",
              },
              listingPolicies: {
                off_configured_01: {
                  mode: "NEGOTIATED_FREIGHT",
                  handlingTerms: "需要吊装叉车",
                },
              },
            }}
            canEdit={true}
            canReadCatalog={true}
            loading={false}
            hasLoadError={false}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // 1. Human-readable title shown & raw off_ ID hidden (#721)
    await screen.findByText("[批发] 304不锈钢操作台 · SKU-304");
    expect(container.textContent).not.toContain("off_configured_01");

    // 2. FREIGHT_COLLECT min-only summary renders "预估 ¥80.00 起" (#721)
    expect(container.textContent).toContain("预估 ¥80.00 起");

    // 3. logisticsNote TextArea maxLength is 300 (#717)
    const logisticsNoteInput = screen.getByLabelText(
      "专线物流说明",
    ) as HTMLTextAreaElement;
    expect(logisticsNoteInput.maxLength).toBe(300);

    // 4. Click 编辑 on configured listing -> loads NEGOTIATED_FREIGHT with maxLength=300
    fireEvent.click(screen.getByRole("button", { name: /编\s*辑/ }));
    const handlingTermsInput = (await screen.findByLabelText(
      "装卸条款说明",
    )) as HTMLTextAreaElement;
    expect(handlingTermsInput.value).toBe("需要吊装叉车");
    expect(handlingTermsInput.maxLength).toBe(300);

    // 5. Switch target listing dropdown to unconfigured listing -> resets form to shop default (FREIGHT_COLLECT), NOT leaking NEGOTIATED_FREIGHT (#721)
    const listingSelect = screen.getByLabelText("单品运费覆盖商品选择");
    fireEvent.mouseDown(listingSelect);
    const unconfiguredOption = await screen.findByText(
      "[批发] 铝合金货架 · SKU-ALU",
    );
    expect(unconfiguredOption.textContent).not.toContain("off_unconfigured_02");
    fireEvent.click(unconfiguredOption);

    await waitFor(() => {
      const noteAfterSwitch = screen.getByLabelText(
        "专线物流说明",
      ) as HTMLTextAreaElement;
      expect(noteAfterSwitch.value).toBe("德邦专线到付");
    });
    expect(screen.queryByLabelText("装卸条款说明")).toBeNull();

    // 6. Re-select configured listing, then click 移除 -> opens Popconfirm, does NOT send command until confirmed, and resets target on confirm (#728 + #721)
    fireEvent.click(screen.getByRole("button", { name: /编\s*辑/ }));
    await screen.findByLabelText("装卸条款说明");

    fireEvent.click(screen.getByRole("button", { name: /移\s*除/ }));
    expect(
      await screen.findByText("确认移除该商品的专属运费覆盖？"),
    ).toBeTruthy();
    expect(freightCommands).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "确认移除" }));
    await waitFor(() => {
      expect(freightCommands).toHaveLength(1);
    });
    expect(freightCommands[0]).toMatchObject({
      merchantId: "mer_triage_01",
      listingId: "off_configured_01",
      removeListingPolicy: true,
    });
    // Target listing and formState were reset back to shop default after removing currently selected listing
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /保存店铺运费策略/ }),
      ).toBeTruthy();
      expect(
        (screen.getByLabelText("专线物流说明") as HTMLTextAreaElement).value,
      ).toBe("德邦专线到付");
    });
    expect(onNotify).toHaveBeenCalledWith(
      expect.stringContaining("[批发] 304不锈钢操作台 · SKU-304"),
      "info",
    );
    expect(onNotify).not.toHaveBeenCalledWith(
      expect.stringContaining("off_configured_01"),
      expect.anything(),
    );
  });

  it("#717 + #721: buildFreightPolicyPayload enforces 300-char limit and FREIGHT_COLLECT max-only summary renders 预估不超过 ¥150.00", () => {
    const tooLongNote = buildFreightPolicyPayload({
      mode: "FREIGHT_COLLECT",
      fixedFeeYuan: "0",
      firstUnits: "1",
      firstFeeYuan: "0",
      nextUnits: "1",
      nextFeeYuan: "0",
      unitGrossWeightGrams: "1000",
      firstWeightGrams: "1000",
      stepWeightGrams: "1000",
      stepFeeYuan: "0",
      estimatedMinYuan: "",
      estimatedMaxYuan: "150.00",
      logisticsNote: "专".repeat(301),
      handlingTerms: "",
    });
    expect(tooLongNote.ok).toBe(false);

    const tooLongTerms = buildFreightPolicyPayload({
      mode: "NEGOTIATED_FREIGHT",
      fixedFeeYuan: "0",
      firstUnits: "1",
      firstFeeYuan: "0",
      nextUnits: "1",
      nextFeeYuan: "0",
      unitGrossWeightGrams: "1000",
      firstWeightGrams: "1000",
      stepWeightGrams: "1000",
      stepFeeYuan: "0",
      estimatedMinYuan: "",
      estimatedMaxYuan: "",
      logisticsNote: "",
      handlingTerms: "装".repeat(301),
    });
    expect(tooLongTerms.ok).toBe(false);

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StorefrontFreightPolicyCard
            liveUserId="usr_triage_as"
            merchantId="mer_triage_01"
            freightConfig={{
              defaultPolicy: {
                mode: "FREIGHT_COLLECT",
                estimatedMinCents: null,
                estimatedMaxCents: 15000,
                logisticsNote: "安能到付",
              },
              listingPolicies: {},
            }}
            canEdit={false}
            canReadCatalog={false}
            loading={false}
            hasLoadError={false}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(container.textContent).toContain("预估不超过 ¥150.00");
  });
});

describe("Triage fixes: StoreSettingsPage (#720, #722) & Invoice Modal Lock (#728)", () => {
  it("#720: AFTERSALES staff uses public shop logo URL, hides qualification original image without 404 evidence calls, and skips 403 listing queries", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("/api/shops/mer_triage_01")) {
        return Response.json({
          data: {
            merchantId: "mer_triage_01",
            sellerType: "FACTORY",
            shopName: "易富路源头五金总仓",
            logoRef: "ev_logo_private_01",
            intro: "现货直供",
            servicePhone: "400-800-1234",
            pickupAddress: "义乌总仓",
            categories: ["GENERAL"],
          },
        });
      }
      if (url.includes("/api/resources/storefronts/mer_triage_01")) {
        return Response.json({
          data: {
            id: "mer_triage_01",
            merchantId: "mer_triage_01",
            shopName: "易富路源头五金总仓",
            freightConfig: { defaultPolicy: null, listingPolicies: {} },
          },
        });
      }
      if (url.includes("/api/resources/merchants/mer_triage_01")) {
        return Response.json({
          data: {
            id: "mer_triage_01",
            legalName: "易富路五金有限公司",
            sellerType: "FACTORY",
            state: "ACTIVE",
            categories: ["GENERAL"],
            qualificationRef: "ev_qual_owner_only",
            payeeRef: "MCH_PAYEE_01",
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StoreSettingsPage
            merchantId="mer_triage_01"
            merchantName="易富路源头五金总仓"
            merchantState="ACTIVE"
            liveUser={afterSalesStaffUser}
            access={afterSalesAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const logoImg = (await screen.findByAltText(
      "店铺标志预览",
    )) as HTMLImageElement;
    expect(logoImg.getAttribute("src")).toBe("/api/shops/mer_triage_01/logo");

    // Switch to Freight tab -> should NOT fire listings query for AFTERSALES
    fireEvent.click(screen.getByRole("tab", { name: "运费模式配置" }));
    await screen.findByTestId("merchant-freight-policy-panel");

    // Switch to Qualification tab -> should show info Alert and NEVER fetch /api/evidence/*
    fireEvent.click(screen.getByRole("tab", { name: "主体资质与收款账户" }));
    expect(
      await screen.findByText(
        "当前岗位仅展示主体核准摘要，资质原件由平台准入档案安全托管。",
      ),
    ).toBeTruthy();

    expect(
      requestedUrls.some((url) => url.includes("/api/evidence/")),
    ).toBe(false);
    expect(
      requestedUrls.some((url) => url.includes("view=listings")),
    ).toBe(false);
  });

  it("#722: stopping an active pickup point requires Popconfirm before firing pickupPoint.update command", async () => {
    const updatePayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_triage_01")) {
        return Response.json({
          data: {
            merchantId: "mer_triage_01",
            sellerType: "FACTORY",
            shopName: "易富路源头五金总仓",
            logoRef: "",
            categories: ["GENERAL"],
          },
        });
      }
      if (url.includes("/api/resources/storefronts/mer_triage_01")) {
        return Response.json({
          data: { id: "mer_triage_01", merchantId: "mer_triage_01" },
        });
      }
      if (url.includes("view=pickupPoints")) {
        return Response.json({
          data: {
            items: [
              {
                id: "pp_active_01",
                version: 1,
                merchantId: "mer_triage_01",
                name: "义乌国际商贸城直营店",
                address: "一区东门101",
                contactPhone: "13800138000",
                businessHours: "09:00-18:00",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("/api/resources/merchants/mer_triage_01")) {
        return Response.json({
          data: {
            id: "mer_triage_01",
            legalName: "易富路五金有限公司",
            sellerType: "FACTORY",
            state: "ACTIVE",
            categories: ["GENERAL"],
          },
        });
      }
      if (url.endsWith("/api/commands/merchant.pickupPointUpdate")) {
        updatePayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "pp_active_01", enabled: false },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StoreSettingsPage
            merchantId="mer_triage_01"
            merchantName="易富路源头五金总仓"
            merchantState="ACTIVE"
            liveUser={ownerUser}
            access={ownerAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const pickupTab = await screen.findByRole("tab", { name: /自提门店/ });
    fireEvent.click(pickupTab);
    await screen.findByText("义乌国际商贸城直营店");

    fireEvent.click(screen.getByRole("button", { name: /停\s*用/ }));
    expect(await screen.findByText("确认停用该自提门店？")).toBeTruthy();
    expect(updatePayloads).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "确认停用" }));
    await waitFor(() => {
      expect(updatePayloads).toHaveLength(1);
    });
    expect(updatePayloads[0]).toMatchObject({
      pickupPointId: "pp_active_01",
      enabled: false,
    });
  });

  it("#728: MerchantTaxAndInvoicePanel locks invoice modal close controls while mutation or PDF upload is in flight", async () => {
    let resolveUpload: ((val: { id: string }) => void) | null = null;
    vi.spyOn(api, "uploadEvidence").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve as (val: { id: string }) => void;
        }) as never,
    );

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantTaxAndInvoicePanel
            liveUserId="usr_triage_owner"
            merchantId="mer_triage_01"
            qualification={{
              id: "mer_triage_01",
              legalName: "易富路五金有限公司",
              sellerType: "FACTORY",
              state: "ACTIVE",
              categories: ["GENERAL"],
              qualificationRef: "",
              payeeRef: "MCH_PAYEE_01",
              reason: "",
              taxPolicy: {
                supportedInvoiceTypes: ["NORMAL"],
                priceTaxInclusive: true,
                freightInvoicable: true,
                issueLeadDays: 7,
              },
              readinessState: "READY_FOR_TRADE",
              readinessMissingItems: [],
            }}
            invoices={[
              {
                id: "inv_lock_01",
                version: 0,
                ownerId: "buyer_ext_01",
                merchantId: "mer_triage_01",
                orderId: "ord_lock_01",
                amountCents: 30000,
                invoiceType: "NORMAL",
                buyerKind: "ENTERPRISE",
                title: "采购测试公司",
                state: "REQUESTED",
                issuerMode: "MERCHANT_DIRECT",
              },
            ]}
            canEditShop={true}
            canManageInvoices={true}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "开具蓝票" }));
    const dialog = await screen.findByRole("dialog");

    const fileInput = dialog.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const pdfFile = new File(["%PDF-1.4"], "invoice.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      const cancelBtn = within(dialog).getByRole("button", {
        name: /取\s*消/,
      }) as HTMLButtonElement;
      expect(cancelBtn.disabled).toBe(true);
    });
    // Close X button should not be present while busy
    expect(within(dialog).queryByLabelText("Close")).toBeNull();

    // Finish upload -> cancel button re-enabled and modal can close
    resolveUpload?.({ id: "ev_inv_pdf_01" });
    await waitFor(() => {
      const cancelBtn = within(dialog).getByRole("button", {
        name: /取\s*消/,
      }) as HTMLButtonElement;
      expect(cancelBtn.disabled).toBe(false);
    });
  });
});

describe("Triage fixes: ProductSkuMatrixPanel (#704) & errorCatalog (#717)", () => {
  const baseSku: SiblingSkuItem = {
    listingId: "off_sku_01",
    offerId: "off_sku_01",
    skuCode: "SKU-01",
    title: "工业收纳箱",
    specs: { 颜色: "蓝" },
    unit: "箱",
    minOrderQty: 5,
    purchaseStep: 5,
    tiers: [{ threshold: 5, unitPriceCents: 3500 }],
    priceCents: 3500,
    deliveryFeeCents: 0,
    available: 100,
    availability: "AVAILABLE",
  };

  it("#704: renders accurate freight badges for PER_UNIT, BY_WEIGHT, FIXED and FREE instead of falsely showing 包邮", () => {
    const commonProps = {
      activeId: "off_sku_01",
      siblings: [baseSku],
      skuDrafts: {},
      onSelectActiveSku: vi.fn(),
      onChangeSkuDraft: vi.fn(),
      onStepSku: vi.fn(),
      onBlurSku: vi.fn(),
    };

    const { rerender } = render(
      <ProductSkuMatrixPanel
        {...commonProps}
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          deliveryFeeCents: 0,
          freightPolicy: { mode: "PER_UNIT", firstUnits: 1, firstFeeCents: 1000 },
        }}
      />,
    );
    expect(screen.getByText("按量/按重计费")).toBeTruthy();
    expect(screen.queryByText("包邮")).toBeNull();

    rerender(
      <ProductSkuMatrixPanel
        {...commonProps}
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          deliveryFeeCents: 0,
          freightPolicy: { mode: "BY_WEIGHT", firstWeightGrams: 1000, firstFeeCents: 1200 },
        }}
      />,
    );
    expect(screen.getByText("按量/按重计费")).toBeTruthy();

    rerender(
      <ProductSkuMatrixPanel
        {...commonProps}
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          deliveryFeeCents: 0,
          freightPolicy: { mode: "FIXED", fixedFeeCents: 1500 },
        }}
      />,
    );
    expect(screen.getByText("运费 ¥15.00")).toBeTruthy();
    expect(screen.queryByText("包邮")).toBeNull();

    rerender(
      <ProductSkuMatrixPanel
        {...commonProps}
        siblings={[{ ...baseSku, deliveryFeeCents: 2000 }]}
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          deliveryFeeCents: 2000,
          freightPolicy: { mode: "FREE" },
        }}
      />,
    );
    expect(screen.getByText("包邮")).toBeTruthy();
  });

  it("#717: errorCatalog translates INVALID_LOGISTICS_NOTE, INVALID_HANDLING_TERMS, INVALID_FREIGHT_NOTE and INVALID_TRACKING_NO", () => {
    const surfaces: ErrorSurface[] = ["platform", "merchant", "buyer"];
    for (const surface of surfaces) {
      const logisticsMsg = resolveErrorMessage("INVALID_LOGISTICS_NOTE", surface);
      expect(logisticsMsg).toBeTruthy();
      expect(logisticsMsg).toContain("300 字");

      const handlingMsg = resolveErrorMessage("INVALID_HANDLING_TERMS", surface);
      expect(handlingMsg).toBeTruthy();
      expect(handlingMsg).toContain("300 字");

      const freightNoteMsg = resolveErrorMessage("INVALID_FREIGHT_NOTE", surface);
      expect(freightNoteMsg).toBeTruthy();

      const trackingMsg = resolveErrorMessage("INVALID_TRACKING_NO", surface);
      expect(trackingMsg).toBeTruthy();
    }

    for (const code of [
      "INVALID_LOGISTICS_NOTE",
      "INVALID_HANDLING_TERMS",
      "INVALID_FREIGHT_NOTE",
      "INVALID_TRACKING_NO",
    ]) {
      expect(classifyErrorCode(code, 422)).toBe("VALIDATION");
    }
  });
});
