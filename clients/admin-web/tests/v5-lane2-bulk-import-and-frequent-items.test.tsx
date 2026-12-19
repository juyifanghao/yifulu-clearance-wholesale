// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FrequentPurchaseItemResponseDTO } from "../src/generated/contracts";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BulkListingImportDrawer } from "../src/pages/merchant/BulkListingImportDrawer";
import { useStorefrontCatalogAndBuyerData } from "../src/pages/storefront/app/useStorefrontCatalogAndBuyerData";
import {
  BuyerFrequentItemsTab,
  formatFrequentReorderButtonLabel,
  resolveFrequentReorderQty,
} from "../src/pages/storefront/buyer-center/BuyerFrequentItemsTab";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { resolveStorefrontCapabilities } from "../src/pages/storefront/storefrontTypes";
import { api } from "../src/services/api";
import { httpClient } from "../src/services/httpClient";
import type { LiveUser } from "../src/types";

configure({ asyncUtilTimeout: 8_000 });

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  registerAppQueryClient(qc);
  return qc;
}

function makeFrequentItem(
  overrides: Partial<FrequentPurchaseItemResponseDTO> = {},
): FrequentPurchaseItemResponseDTO {
  return {
    listingId: "off_001",
    scene: "WHOLESALE",
    title: "高粘耐磨封箱胶带",
    merchantId: "mer_001",
    merchantName: "江南源头厂",
    image: "ev_001",
    unit: "卷",
    orderCount: 3,
    totalPurchasedQty: 30,
    lastUnitPriceCents: 380,
    lastPurchasedAt: "2026-12-10T08:00:00Z",
    purchasable: true,
    available: 50,
    currentPriceCents: 360,
    minOrderQty: 10,
    purchaseStep: 1,
    effectiveMinQty: 10,
    mixedWaivable: false,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("V5 Lane 2 (#676, #677, #679, #683): BulkListingImportDrawer state, guards, upload & copy", () => {
  it("blocks dryRun & commit on malformed CSV, removes dryRun/PRODUCT jargon, routes footer close through dirty guard, and resets on reopen", async () => {
    const onClose = vi.fn();
    const onImported = vi.fn();
    const commandSpy = vi.spyOn(httpClient, "command");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const { rerender } = render(
      <BulkListingImportDrawer
        open={true}
        merchantId="mer_001"
        initialScene="WHOLESALE"
        canImport={true}
        onClose={onClose}
        onImported={onImported}
      />,
    );

    // #683: 严禁出现 dryRun / PRODUCT 技术术语
    expect(document.body.textContent ?? "").not.toContain("dryRun");
    expect(document.body.textContent ?? "").not.toContain("PRODUCT");
    const imgInput = screen.getByPlaceholderText(
      "可上传本人商品图片凭证，或手动填写已上传凭证 ID（多个用 | 分隔）",
    );
    expect(imgInput).toBeTruthy();

    // #677: 粘贴非法阶梯价/起批量/负库存 CSV 时必须同时禁用「行级预检」和「一键正式导入提交审核」
    const textarea = screen.getByPlaceholderText(/^skuCode,title,category/);
    fireEvent.change(textarea, {
      target: {
        value: [
          "skuCode,title,category,unit,minOrderQty,purchaseStep,tiers,deliveryMethods,deliveryFeeYuan,stock,images,description,spuId",
          "SKU-CORRUPT-1YUAN,错格阶梯价误变1元测试纸箱,GENERAL,箱,abc,xyz,1:abc;10:def,SHIP,0,-5,ev_1,测试错格阶梯价,SPU-CORRUPT-1Y",
        ].join("\n"),
      },
    });

    expect(
      screen.getByText(/本地解析发现 .* 处格式错误，请修正后再执行预检与导入/),
    ).toBeTruthy();

    const dryRunBtn = screen.getByRole("button", { name: "行级预检" });
    const commitBtn = screen.getByRole("button", {
      name: "一键正式导入提交审核",
    });
    expect((dryRunBtn as HTMLButtonElement).disabled).toBe(true);
    expect((commitBtn as HTMLButtonElement).disabled).toBe(true);
    expect(commandSpy).not.toHaveBeenCalled();

    // #679 (3): 底部「关闭」按钮走 ConsoleDrawer requestClose，有未保存草稿时触发二次确认条而非直接关闭
    const drawerFooter = document.querySelector(".ant-drawer-footer") as HTMLElement;
    expect(drawerFooter).toBeTruthy();
    const footerCloseBtn = within(drawerFooter).getByRole("button", {
      name: /^关\s*闭$/,
    });
    fireEvent.click(footerCloseBtn);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("未保存修改关闭确认")).toBeTruthy();

    // 点击「继续编辑」取消关闭确认
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));

    // #679 (1): 上传默认图与选择 CSV 文件同步返回 false，绝不触发多余 POST /console/
    const uploadSpy = vi.spyOn(api, "uploadEvidence").mockResolvedValue({
      id: "ev_uploaded_img_01",
    } as never);
    const fileInputs = Array.from(
      document.querySelectorAll('input[type="file"]'),
    ) as HTMLInputElement[];
    expect(fileInputs.length).toBeGreaterThanOrEqual(2);

    const pngFile = new File(["fake-png"], "sample.png", { type: "image/png" });
    fireEvent.change(fileInputs[0], { target: { files: [pngFile] } });
    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(pngFile, "PRODUCT");
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const csvFile = new File(
      [
        "skuCode,title,category,unit,minOrderQty,purchaseStep,tiers,deliveryMethods,deliveryFeeYuan,stock,images,description,spuId\nSKU-OK-1,正常批发货源,GENERAL,箱,10,5,1:12.50;10:10.00,SHIP,0,100,,说明,SPU-OK-1",
      ],
      "import.csv",
      { type: "text/csv" },
    );
    fireEvent.change(fileInputs[1], { target: { files: [csvFile] } });
    await waitFor(() => {
      expect((textarea as HTMLTextAreaElement).value).toContain("SKU-OK-1");
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // 正常执行 dryRun -> commit
    commandSpy
      .mockResolvedValueOnce({
        batchId: "",
        merchantId: "mer_001",
        scene: "WHOLESALE",
        dryRun: true,
        totalRows: 1,
        validRows: 1,
        createdCount: 0,
        createdListingIds: [],
        results: [
          {
            rowIndex: 1,
            valid: true,
            listingId: "",
            skuOrAssetRef: "SKU-OK-1",
            title: "正常批发货源",
            errorCode: "",
            errorMessage: "",
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        batchId: "imp_batch_99",
        merchantId: "mer_001",
        scene: "WHOLESALE",
        dryRun: false,
        totalRows: 1,
        validRows: 1,
        createdCount: 1,
        createdListingIds: ["off_new_1"],
        results: [
          {
            rowIndex: 1,
            valid: true,
            listingId: "off_new_1",
            skuOrAssetRef: "SKU-OK-1",
            title: "正常批发货源",
            errorCode: "",
            errorMessage: "",
          },
        ],
      } as never);

    expect((dryRunBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(dryRunBtn);
    await screen.findByText("全部校验通过，可正式导入");

    expect((commitBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(commitBtn);
    await screen.findByText(/已成功导入 1 条批发商品并提交平台审核/);
    expect(onImported).toHaveBeenCalledTimes(1);

    // #679 (2): 关闭并重开抽屉后，旧 CSV、旧绿色成功横幅与旧预检结果表必须全部清空
    rerender(
      <BulkListingImportDrawer
        open={false}
        merchantId="mer_001"
        initialScene="WHOLESALE"
        canImport={true}
        onClose={onClose}
        onImported={onImported}
      />,
    );
    rerender(
      <BulkListingImportDrawer
        open={true}
        merchantId="mer_001"
        initialScene="WHOLESALE"
        canImport={true}
        onClose={onClose}
        onImported={onImported}
      />,
    );

    const reopenedTextarea = screen.getByPlaceholderText(
      /^skuCode,title,category/,
    ) as HTMLTextAreaElement;
    expect(reopenedTextarea.value).toBe("");
    expect(screen.queryByText(/已成功导入 1 条批发商品/)).toBeNull();
    expect(screen.queryByText("服务端行级校验报告")).toBeNull();
  });

  it("fills valid clearance sample enums (#676) and passes dryRun 2/2", async () => {
    const commandSpy = vi.spyOn(httpClient, "command").mockResolvedValue({
      batchId: "",
      merchantId: "mer_001",
      scene: "CLEARANCE",
      dryRun: true,
      totalRows: 2,
      validRows: 2,
      createdCount: 0,
      createdListingIds: [],
      results: [
        {
          rowIndex: 1,
          valid: true,
          listingId: "",
          skuOrAssetRef: "ASSET-FRIDGE-01",
          title: "某食品厂搬迁清仓商用立式冷柜",
          errorCode: "",
          errorMessage: "",
        },
        {
          rowIndex: 2,
          valid: true,
          listingId: "",
          skuOrAssetRef: "ASSET-CHAIR-LOT01",
          title: "办公园区退租整批人体工学办公椅",
          errorCode: "",
          errorMessage: "",
        },
      ],
    } as never);

    render(
      <BulkListingImportDrawer
        open={true}
        merchantId="mer_001"
        initialScene="CLEARANCE"
        canImport={true}
        onClose={vi.fn()}
        onImported={vi.fn()}
      />,
    );

    fireEvent.change(
      screen.getByPlaceholderText(
        "可上传本人商品图片凭证，或手动填写已上传凭证 ID（多个用 | 分隔）",
      ),
      { target: { value: "ev_lot_cover" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /填入示例/ }));

    const dryRunBtn = screen.getByRole("button", { name: "行级预检" });
    expect((dryRunBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(dryRunBtn);

    await screen.findByText("全部校验通过，可正式导入");
    const payload = commandSpy.mock.calls[0][1] as {
      clearanceRows: Array<{ disclosure: { condition: string } }>;
    };
    expect(payload.clearanceRows.map((r) => r.disclosure.condition)).toEqual([
      "USED_EQUIPMENT",
      "DISPLAY_SAMPLE",
    ]);
  });
});

describe("V5 Lane 2 (#678, #682): BuyerFrequentItemsTab & reorder notification hygiene", () => {
  it("hides pseudo-empty state on cold-load 500 error and renders wholesaleLabel on cards (#682)", async () => {
    const qc = createRegisteredQueryClient();
    const loadSpy = vi
      .spyOn(storefrontApi, "loadFrequentItems")
      .mockRejectedValueOnce({ status: 500, code: "INTERNAL_ERROR" });

    const selfOnlyCaps = resolveStorefrontCapabilities({
      enabledScenes: ["WHOLESALE"],
      allowedSellerTypes: ["SELF_OPERATED"],
    });

    render(
      <QueryClientProvider client={qc}>
        <BuyerFrequentItemsTab
          userId="u_buyer_1"
          capabilities={selfOnlyCaps}
          onOpenProductById={vi.fn()}
          onOpenShop={vi.fn()}
          onReorder={vi.fn().mockResolvedValue(undefined)}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("暂无常购记录")).toBeNull();
    const retryBtn = screen.getByRole("button", { name: "重新加载" });
    expect(retryBtn).toBeTruthy();

    // 重试成功后加载自营批发卡片：卡片徽章应复用 wholesaleLabel ("自营批发") 而非写死 "源头批发"
    loadSpy.mockResolvedValueOnce({
      generatedAt: "2026-12-15T00:00:00Z",
      totalCount: 1,
      items: [makeFrequentItem({ title: "自营专供托盘" })],
    });
    fireEvent.click(retryBtn);

    expect(await screen.findByText("自营专供托盘")).toBeTruthy();
    expect(screen.getByText("自营批发")).toBeTruthy();
    expect(screen.queryByText("源头批发")).toBeNull();
  });

  it("uses effectiveMinQty for mixed-waivable low-stock items, catches reorder errors cleanly, and avoids duplicate toasts (#678)", async () => {
    const mixedLowStock = makeFrequentItem({
      listingId: "off_mixed_low",
      title: "混批低库存胶带",
      unit: "卷",
      available: 5,
      minOrderQty: 10,
      purchaseStep: 1,
      effectiveMinQty: 1,
      mixedWaivable: true,
    });
    const normalItem = makeFrequentItem({
      listingId: "off_normal",
      title: "普通标准纸箱",
      unit: "箱",
      available: 80,
      minOrderQty: 10,
      purchaseStep: 5,
      effectiveMinQty: 10,
      mixedWaivable: false,
    });

    expect(resolveFrequentReorderQty(mixedLowStock)).toBe(1);
    expect(formatFrequentReorderButtonLabel(mixedLowStock)).toBe(
      "按1卷加车（混批凑单）",
    );
    expect(resolveFrequentReorderQty(normalItem)).toBe(10);
    expect(formatFrequentReorderButtonLabel(normalItem)).toBe(
      "按10箱起批加车",
    );

    const qc = createRegisteredQueryClient();
    vi.spyOn(storefrontApi, "loadFrequentItems").mockResolvedValue({
      generatedAt: "2026-12-15T00:00:00Z",
      totalCount: 2,
      items: [mixedLowStock, normalItem],
    });
    const onReorder = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    render(
      <QueryClientProvider client={qc}>
        <BuyerFrequentItemsTab
          userId="u_buyer_1"
          onOpenProductById={vi.fn()}
          onOpenShop={vi.fn()}
          onReorder={onReorder}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    const mixedBtn = await screen.findByRole("button", {
      name: /按1卷加车（混批凑单）/,
    });
    fireEvent.click(mixedBtn);
    await waitFor(() => {
      expect(onReorder).toHaveBeenCalledWith([
        { listingId: "off_mixed_low", quantity: 1 },
      ]);
    });

    // 一键全加进货车发送 effectiveMinQty (1) 与 normal (10)，且不重复弹 onNotify
    fireEvent.click(
      screen.getByRole("button", { name: /一键全加进货车 \(2\)/ }),
    );
    await waitFor(() => {
      expect(onReorder).toHaveBeenLastCalledWith([
        { listingId: "off_mixed_low", quantity: 1 },
        { listingId: "off_normal", quantity: 10 },
      ]);
    });
    expect(onNotify).not.toHaveBeenCalled();

    // 当 onReorder 失败抛错（如 409 OUT_OF_STOCK）时，单款与一键全加均须 catch 并给出中文提示，不得产生未捕获拒绝
    onReorder.mockRejectedValueOnce({ status: 409, code: "OUT_OF_STOCK" });
    fireEvent.click(mixedBtn);
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        expect.stringContaining("库存"),
        "warning",
      );
    });

    onNotify.mockClear();
    onReorder.mockRejectedValueOnce({ status: 409, code: "OUT_OF_STOCK" });
    fireEvent.click(
      screen.getByRole("button", { name: /一键全加进货车 \(2\)/ }),
    );
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        expect.stringContaining("库存"),
        "warning",
      );
    });
  });

  it("emits a single accurate notification in useStorefrontCatalogAndBuyerData.handleReorder when partially or fully stock-capped (#678)", async () => {
    const qc = createRegisteredQueryClient();
    const onNotify = vi.fn();
    const onOpenCartDrawer = vi.fn();

    vi.spyOn(storefrontApi, "loadCatalogPage").mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    vi.spyOn(storefrontApi, "loadCategories").mockResolvedValue([]);
    const initialGroups = [
      {
        merchantId: "mer_001",
        merchantName: "江南源头厂",
        mixedProgress: [
          {
            mixedGroupId: "mix_1",
            thresholdType: "QUANTITY",
            minimum: 5,
            waiveSkuMinimum: true,
            quantityUnit: "卷",
            selectedSkuCount: 1,
            selectedTotal: 5,
            met: false,
          },
        ],
        lines: [
          {
            listingId: "off_capped",
            title: "已满库存胶带",
            quantity: 5,
            available: 5,
            minOrderQty: 10,
            purchaseStep: 1,
            selected: true,
            unitPriceCents: 360,
            lineTotalCents: 1800,
            unit: "卷",
            mixedGroupId: "mix_1",
            mixedPolicy: {
              id: "mix_1",
              merchantId: "mer_001",
              thresholdType: "QUANTITY",
              minimum: 5,
              waiveSkuMinimum: true,
              quantityUnit: "卷",
              enabled: true,
            },
          },
        ],
      },
    ];
    vi.spyOn(storefrontApi, "loadCart").mockResolvedValue({
      ownerId: "u_buyer_1",
      version: 1,
      items: [{ listingId: "off_capped", quantity: 5, selected: true }],
      merchantGroups: initialGroups,
    } as never);
    vi.spyOn(storefrontApi, "addItemsToCart").mockResolvedValue({
      ownerId: "u_buyer_1",
      version: 2,
      items: [
        { listingId: "off_capped", quantity: 5, selected: true },
        { listingId: "off_ok", quantity: 10, selected: true },
      ],
      merchantGroups: initialGroups,
    } as never);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => {
        const activeUserIdRef = useRef<string | null>("u_buyer_1");
        return useStorefrontCatalogAndBuyerData({
          user: null as LiveUser | null,
          activeUserIdRef,
          capabilitiesLoading: true,
          requireLogin: () => undefined,
          onOpenCartDrawer,
          onNotify,
        });
      },
      { wrapper },
    );

    // 部分达上限：只发 1 条准确提示
    await act(async () => {
      await result.current.handleReorder([
        { listingId: "off_capped", quantity: 1 },
        { listingId: "off_ok", quantity: 10 },
      ]);
    });
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith(
      "已将 1 款商品加入进货单，另有 1 款已达现货上限",
      "success",
    );

    // 全部达上限：只发 1 条 warning 提示
    onNotify.mockClear();
    await act(async () => {
      await result.current.handleReorder([
        { listingId: "off_capped", quantity: 1 },
      ]);
    });
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith(
      "进货单中商品已达当前可订现货上限",
      "warning",
    );
  });
});
