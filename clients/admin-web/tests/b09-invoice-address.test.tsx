import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { InvoicesSection } from "../src/pages/finance/InvoicesSection";
import {
  InvoiceActionDrawer,
  parseRedFlushAmountCents,
} from "../src/pages/finance/invoices/InvoiceActionDrawer";
import { BuyerAddressBookPanel } from "../src/pages/storefront/BuyerAddressBookPanel";
import { InvoiceRequestModal } from "../src/pages/storefront/BuyerCenterModals";
import {
  MAX_SAVED_ADDRESSES,
  MAX_SAVED_ADDRESSES_MESSAGE,
  addressBookReducer,
  createInitialAddressBookState,
  validateAddressDraft,
} from "../src/pages/storefront/address-book/addressBookFormModel";
import {
  BuyerInvoiceProfileForm,
  applyInvoiceDraftPatch,
  buildSanitizedInvoiceProfilePayload,
} from "../src/pages/storefront/buyer-center/BuyerInvoiceProfileForm";
import { BuyerInvoicesTab } from "../src/pages/storefront/buyer-center/BuyerInvoicesTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { INITIAL_STANDALONE_INVOICE_DRAFT } from "../src/pages/storefront/buyer-center/buyerCenterModels";
import { CheckoutDeliverySection } from "../src/pages/storefront/checkout/CheckoutDeliverySection";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { BuyerAddressResponseDTO } from "../src/generated/contracts";
import type {
  BuyerOrder,
  InvoiceProfileItem,
  InvoiceRequestItem,
  SavedBuyerAddress,
} from "../src/pages/storefront/storefrontTypes";
import { httpClient } from "../src/services/httpClient";
import type { PlatformInvoiceItem } from "../src/types";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../mini-program",
);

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

function makeCloudAddresses(count: number): BuyerAddressResponseDTO[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `addr_${idx + 1}`,
    version: 1,
    receiver: `收货人${idx + 1}`,
    phone: `138001380${String(idx).padStart(2, "0")}`,
    address: `浙江省杭州市上城区四季青市场 ${idx + 1} 号档口`,
    isDefault: idx === 0,
    createdAt: "2026-12-10T08:00:00Z",
    updatedAt: "2026-12-10T08:00:00Z",
  }));
}

function makeOrder(id = "ord_b09_1"): BuyerOrder {
  return {
    id,
    version: 1,
    merchantId: "m_self",
    state: "PAID",
    totalCents: 20000,
    goodsCents: 20000,
    freightCents: 0,
    createdAt: "2026-12-10T08:00:00Z",
    lines: [],
  } as unknown as BuyerOrder;
}

function makeInvoiceProfile(
  overrides: Partial<InvoiceProfileItem> = {},
): InvoiceProfileItem {
  return {
    id: "prof_1",
    version: 1,
    ownerId: "u_buyer_1",
    invoiceType: "SPECIAL",
    buyerKind: "ENTERPRISE",
    title: "杭州测试服饰有限公司",
    taxId: "91330102MA2700001X",
    email: "finance@company.com",
    bankName: "中国工商银行杭州分行",
    bankAccount: "1202020209900123456",
    registerAddress: "浙江省杭州市上城区九堡街道100号",
    registerPhone: "0571-88886666",
    state: "ACTIVE",
    updatedAt: "2026-12-10T08:00:00Z",
    ...overrides,
  };
}

function makePlatformInvoice(
  overrides: Partial<PlatformInvoiceItem> = {},
): PlatformInvoiceItem {
  return {
    id: "inv_plat_1",
    version: 1,
    ownerId: "u_buyer_1",
    merchantId: "m_self",
    orderId: "ord_self_123456",
    amountCents: 20000,
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "杭州测试服饰有限公司",
    taxId: "91330102MA2700001X",
    email: "finance@company.com",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
    state: "REQUESTED",
    invoiceNo: "",
    evidenceId: "",
    issuedBy: "",
    issuedAt: null,
    rejectReason: "",
    redFlushReason: "",
    redFlushInvoiceNo: "",
    redFlushEvidenceId: "",
    redFlushedBy: "",
    redFlushedAt: null,
    createdAt: "2026-12-10T08:00:00Z",
    updatedAt: "2026-12-10T08:00:00Z",
    history: [],
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectPromise: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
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

describe("B09 #471 #474 #481: 云端收货地址簿容量拦截、电话与长度校验、默认切换与注销按钮防折行", () => {
  it("supports cloud set-default and delete via buyer.addressSave / buyer.addressDelete and refreshes cache", async () => {
    const userId = "u_addr_cloud_ops";
    let serverRows = makeCloudAddresses(2);
    const saveCalls: Array<Record<string, unknown>> = [];
    const deleteCalls: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/buyer/addresses")) {
        return Response.json(serverRows);
      }
      if (url.endsWith("/api/commands/buyer.addressSave")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        saveCalls.push(body);
        const targetId = String(body.id ?? "");
        serverRows = serverRows.map((row) => ({
          ...row,
          isDefault: row.id === targetId ? Boolean(body.isDefault) : body.isDefault ? false : row.isDefault,
        }));
        const hit = serverRows.find((r) => r.id === targetId) ?? serverRows[0];
        return Response.json({ txOutcome: "COMMITTED", data: hit });
      }
      if (url.endsWith("/api/commands/buyer.addressDelete")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        deleteCalls.push(body);
        const targetId = String(body.id ?? "");
        serverRows = serverRows.filter((row) => row.id !== targetId);
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: targetId, deleted: true, promotedDefaultId: serverRows[0]?.id ?? "" },
        });
      }
      return Response.json({});
    });

    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <BuyerAddressBookPanel userId={userId} onNotify={onNotify} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("已保存 2 / 12 条")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "设为默认" }));
    await waitFor(() => {
      expect(saveCalls).toHaveLength(1);
    });
    expect(saveCalls[0]).toMatchObject({ id: "addr_2", isDefault: true });
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith("已设为默认收货地址", "success");
    });

    const deleteButtons = screen.getAllByRole("button", { name: "删除" });
    fireEvent.click(deleteButtons[0]);
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() => {
      expect(deleteCalls).toHaveLength(1);
    });
    expect(deleteCalls[0]).toEqual({ id: "addr_1" });
    expect(await screen.findByText("已保存 1 / 12 条")).toBeTruthy();
  });

  it("validates phone digits, field max lengths, and clears reducer errors on input change", () => {
    expect(
      validateAddressDraft({
        receiver: "张三",
        phone: "-------",
        address: "浙江省杭州市上城区四季青市场 1 号",
      }),
    ).toEqual({ ok: false, error: "请填写有效的收货人联系电话" });

    expect(
      validateAddressDraft({
        receiver: "张三",
        phone: "123-456",
        address: "浙江省杭州市上城区四季青市场 1 号",
      }),
    ).toEqual({ ok: false, error: "请填写有效的收货人联系电话" });

    expect(
      validateAddressDraft({
        receiver: "张".repeat(81),
        phone: "13800138000",
        address: "浙江省杭州市上城区四季青市场 1 号",
      }).ok,
    ).toBe(false);

    expect(
      validateAddressDraft({
        receiver: "张三",
        phone: "1".repeat(41),
        address: "浙江省杭州市上城区四季青市场 1 号",
      }).ok,
    ).toBe(false);

    expect(
      validateAddressDraft({
        receiver: "张三",
        phone: "13800138000",
        address: "浙".repeat(501),
      }).ok,
    ).toBe(false);

    expect(
      validateAddressDraft({
        receiver: "张三",
        phone: "+86 0571-88886666",
        address: "浙江省杭州市上城区四季青市场 1 号",
      }).ok,
    ).toBe(true);

    let state = createInitialAddressBookState();
    state = addressBookReducer(state, {
      type: "SET_FORM_ERROR",
      error: "旧错误",
    });
    expect(state.editor.formError).toBe("旧错误");
    state = addressBookReducer(state, {
      type: "SET_EDITOR_FIELD",
      field: "receiver",
      value: "李四",
    });
    expect(state.editor.formError).toBe("");

    state = addressBookReducer(state, {
      type: "SET_DELETE_ERROR",
      error: "注销口令错误",
    });
    expect(state.deleteAccount.error).toBe("注销口令错误");
    state = addressBookReducer(state, {
      type: "SET_DELETE_CONFIRM_TEXT",
      value: "DEL",
    });
    expect(state.deleteAccount.error).toBe("");
  });

  it("renders capacity status, blocks 13th address in UI without calling save API, allows editing existing ID, and keeps nowrap delete button", async () => {
    const userId = "u_addr_ui";
    const twelve = makeCloudAddresses(MAX_SAVED_ADDRESSES);
    const saveCalls: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/buyer/addresses")) {
        return Response.json(twelve);
      }
      if (url.endsWith("/api/commands/buyer.addressSave")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        saveCalls.push(body);
        return Response.json({
          txOutcome: "COMMITTED",
          data: { ...twelve[2], ...body, version: 2 },
        });
      }
      return Response.json({});
    });

    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <BuyerAddressBookPanel userId={userId} onNotify={onNotify} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("已保存 12 / 12 条")).toBeTruthy();

    const deleteBtn = screen.getByRole("button", { name: "申请注销账号" });
    expect(deleteBtn.className).toContain("whitespace-nowrap");
    expect(deleteBtn.className).toContain("shrink-0");

    fireEvent.click(screen.getByRole("button", { name: "+ 新增收货地址" }));

    const receiverInput = screen.getByPlaceholderText(
      "如：王主管 / 采购仓管",
    ) as HTMLInputElement;
    const phoneInput = screen.getByPlaceholderText(
      "13800138000",
    ) as HTMLInputElement;
    const addressInput = screen.getByPlaceholderText(
      "如：浙江省杭州市上城区九堡四季青服装交易中心 A 区 208 室",
    ) as HTMLInputElement;

    expect(receiverInput.maxLength).toBe(80);
    expect(phoneInput.maxLength).toBe(40);
    expect(addressInput.maxLength).toBe(500);

    fireEvent.change(receiverInput, { target: { value: "第十三位" } });
    fireEvent.change(phoneInput, { target: { value: "13900139000" } });
    fireEvent.change(addressInput, {
      target: { value: "浙江省杭州市西湖区文三路 99 号" },
    });

    fireEvent.click(screen.getByRole("button", { name: "保存收货地址" }));

    expect(screen.getByText(MAX_SAVED_ADDRESSES_MESSAGE)).toBeTruthy();
    expect(onNotify).not.toHaveBeenCalled();
    expect(saveCalls).toHaveLength(0);

    // Editing an existing address succeeds at 12/12 capacity
    const editButtons = screen.getAllByRole("button", { name: "编辑" });
    fireEvent.click(editButtons[2]);
    fireEvent.change(screen.getByPlaceholderText("如：王主管 / 采购仓管"), {
      target: { value: "收货人3修改版" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => {
      expect(saveCalls).toHaveLength(1);
    });
    expect(saveCalls[0]).toMatchObject({
      id: "addr_3",
      receiver: "收货人3修改版",
    });
  });

  it("clamps and breaks long address text in CheckoutDeliverySection saved cards", () => {
    const longItem: SavedBuyerAddress = {
      id: "addr_long",
      receiver: "收货人".repeat(25),
      phone: "13800138000",
      address: "超长地址无空格".repeat(60),
      isDefault: true,
      source: "saved",
    };
    render(
      <CheckoutDeliverySection
        canShip
        canPickup={false}
        method="SHIP"
        pickupPoints={[]}
        pickupPointId=""
        addressBook={[longItem]}
        selectedAddressId="addr_long"
        receiver={longItem.receiver}
        phone={longItem.phone}
        address={longItem.address}
        isDemoEnv={false}
        onMethodChange={vi.fn()}
        onPickupPointChange={vi.fn()}
        onSelectSavedAddress={vi.fn()}
        onResetNewAddress={vi.fn()}
        onFillDemoAddress={vi.fn()}
        onReceiverChange={vi.fn()}
        onPhoneChange={vi.fn()}
        onAddressChange={vi.fn()}
        onBlurPreview={vi.fn()}
      />,
    );

    const addrParagraph = screen.getByText(longItem.address);
    expect(addrParagraph.className).toContain("line-clamp-2");
    expect(addrParagraph.className).toContain("break-all");
    const cardButton = addrParagraph.closest("button");
    expect(cardButton?.className).toContain("min-w-0");
    expect(cardButton?.className).toContain("overflow-hidden");
  });
});

describe("B09 #472 #473 #477 #479: 买家发票抬头清洗、编辑、下载错误处理与开票弹窗防重/锁闭", () => {
  it("clears hidden taxId/special fields on type switch and sanitizes submit payload", () => {
    const withTax = {
      ...INITIAL_STANDALONE_INVOICE_DRAFT,
      invoiceType: "NORMAL" as const,
      buyerKind: "ENTERPRISE" as const,
      title: "张三",
      taxId: "12345",
    };
    const switchedPersonal = applyInvoiceDraftPatch(
      withTax,
      "buyerKind",
      "PERSONAL",
    );
    expect(switchedPersonal.taxId).toBe("");

    const withSpecial = {
      ...INITIAL_STANDALONE_INVOICE_DRAFT,
      invoiceType: "SPECIAL" as const,
      buyerKind: "ENTERPRISE" as const,
      title: "杭州公司",
      taxId: "91330102MA2700001X",
      bankName: "工行",
      bankAccount: "622202123456",
      registerAddress: "杭州市",
      registerPhone: "0571-88888888",
    };
    const switchedNormal = applyInvoiceDraftPatch(
      withSpecial,
      "invoiceType",
      "NORMAL",
    );
    expect(switchedNormal.bankName).toBe("");
    expect(switchedNormal.bankAccount).toBe("");
    expect(switchedNormal.registerAddress).toBe("");
    expect(switchedNormal.registerPhone).toBe("");

    const payload = buildSanitizedInvoiceProfilePayload({
      ...withSpecial,
      invoiceType: "NORMAL",
      buyerKind: "PERSONAL",
    });
    expect(payload.taxId).toBe("");
    expect(payload.bankName).toBe("");
    expect(payload.bankAccount).toBe("");
    expect(payload.registerAddress).toBe("");
    expect(payload.registerPhone).toBe("");
  });

  it("clears hidden taxId when switching BuyerInvoiceProfileForm to personal, clears errors on edit, and enforces maxLength", async () => {
    const saveSpy = vi
      .spyOn(storefrontApi, "saveInvoiceProfile")
      .mockRejectedValueOnce(new Error("模拟失败"))
      .mockResolvedValueOnce(makeInvoiceProfile({ id: "prof_new" }));

    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();
    const onSaved = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    render(
      <BuyerInvoiceProfileForm
        actionGateRef={gateRef}
        onSaved={onSaved}
        onNotify={onNotify}
      />,
    );

    const titleInput = screen.getByPlaceholderText(
      "如：杭州某某商业管理有限公司",
    ) as HTMLInputElement;
    const taxInput = screen.getByPlaceholderText(
      "91330102MA27XXXXXX",
    ) as HTMLInputElement;
    const emailInput = screen.getByPlaceholderText(
      "finance@company.com",
    ) as HTMLInputElement;
    expect(titleInput.maxLength).toBe(120);
    expect(taxInput.maxLength).toBe(20);
    expect(emailInput.maxLength).toBe(120);

    fireEvent.change(titleInput, { target: { value: "个人测试抬头" } });
    fireEvent.change(taxInput, { target: { value: "12345" } });

    // Switch to PERSONAL -> hidden taxId must be cleared
    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[1], { target: { value: "PERSONAL" } });
    expect(screen.queryByPlaceholderText("91330102MA27XXXXXX")).toBeNull();

    // First submit triggers mocked failure
    fireEvent.click(screen.getByRole("button", { name: "保存开票抬头" }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveSpy.mock.calls[0][0].taxId).toBe("");
    expect(saveSpy.mock.calls[0][0].buyerKind).toBe("PERSONAL");
    expect(screen.getByText("模拟失败")).toBeTruthy();

    // Changing any input immediately clears previous error
    fireEvent.change(titleInput, { target: { value: "个人测试抬头二" } });
    expect(screen.queryByText("模拟失败")).toBeNull();
  });

  it("supports editing invoice profiles, displays special bank info, and catches PDF download errors in BuyerInvoicesTab", async () => {
    const prof = makeInvoiceProfile();
    const saveSpy = vi
      .spyOn(storefrontApi, "saveInvoiceProfile")
      .mockResolvedValue(prof);
    vi.spyOn(storefrontApi, "downloadEvidenceFile").mockRejectedValue(
      new Error("凭证文件加载失败（500）"),
    );

    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();
    const onReload = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    const issuedInvoice: InvoiceRequestItem = {
      id: "inv_issued_1",
      version: 1,
      ownerId: "u_buyer_1",
      merchantId: "m_self",
      orderId: "ord_b09_1",
      amountCents: 20000,
      invoiceType: "NORMAL",
      buyerKind: "ENTERPRISE",
      title: prof.title,
      taxId: prof.taxId,
      email: prof.email,
      bankName: "",
      bankAccount: "",
      registerAddress: "",
      registerPhone: "",
      state: "ISSUED",
      invoiceNo: "INV-20261210-001",
      evidenceId: "ev_pdf_1",
      issuedBy: "u_fin",
      issuedAt: "2026-12-10T09:00:00Z",
      rejectReason: "",
      redFlushReason: "",
      redFlushInvoiceNo: "",
      redFlushEvidenceId: "",
      redFlushedBy: "",
      redFlushedAt: null,
      createdAt: "2026-12-10T08:00:00Z",
      updatedAt: "2026-12-10T09:00:00Z",
      history: [],
    };

    render(
      <BuyerInvoicesTab
        actionGateRef={gateRef}
        profiles={[prof]}
        invoices={[issuedInvoice]}
        ordersById={new Map([[issuedInvoice.orderId, makeOrder()]])}
        invoicesError={null}
        profilesError={null}
        onOpenInvoiceModal={vi.fn()}
        onReload={onReload}
        onNotify={onNotify}
      />,
    );

    // #479: Special profile card displays bank name & account
    expect(
      screen.getByText(/中国工商银行杭州分行.*1202020209900123456/),
    ).toBeTruthy();

    // #479: Edit button opens form with profileId update
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    const emailInput = screen.getByPlaceholderText(
      "finance@company.com",
    ) as HTMLInputElement;
    expect(emailInput.value).toBe("finance@company.com");
    fireEvent.change(emailInput, { target: { value: "new@company.com" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveSpy.mock.calls[0][0]).toMatchObject({
      profileId: prof.id,
      email: "new@company.com",
    });

    // #477: Download PDF catches failure and notifies warning
    fireEvent.click(screen.getByRole("button", { name: "下载发票 PDF" }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(expect.any(String), "warning");
    });
  });

  it("prevents duplicate profile creation on retry and locks dismissal while submitting in InvoiceRequestModal", async () => {
    const createdProfile = makeInvoiceProfile({
      id: "prof_created_99",
      invoiceType: "NORMAL",
      buyerKind: "PERSONAL",
      title: "张三个人",
      taxId: "",
    });
    const saveSpy = vi
      .spyOn(storefrontApi, "saveInvoiceProfile")
      .mockResolvedValue(createdProfile);

    const secondAttemptDeferred = createDeferred<InvoiceRequestItem>();
    const requestSpy = vi
      .spyOn(storefrontApi, "requestInvoice")
      .mockRejectedValueOnce(new Error("退款进行中暂不可开票"))
      .mockImplementationOnce(() => secondAttemptDeferred.promise);

    const onClose = vi.fn();
    const onSubmitted = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    render(
      <InvoiceRequestModal
        order={makeOrder()}
        profiles={[]}
        onClose={onClose}
        onSubmitted={onSubmitted}
        onNotify={onNotify}
      />,
    );

    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[1], { target: { value: "PERSONAL" } });
    fireEvent.change(
      screen.getByPlaceholderText("请输入企业全称或个人姓名"),
      { target: { value: "张三个人" } },
    );

    // First submit: saveInvoiceProfile succeeds, requestInvoice fails
    fireEvent.click(screen.getByRole("button", { name: "提交开票申请" }));

    await waitFor(() => {
      expect(screen.getByText("退款进行中暂不可开票")).toBeTruthy();
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(requestSpy).toHaveBeenLastCalledWith({
      orderId: "ord_b09_1",
      profileId: "prof_created_99",
    });
    expect(onSubmitted).toHaveBeenCalledTimes(1);

    // Retry submit: MUST reuse prof_created_99 and NOT call saveInvoiceProfile again
    fireEvent.click(screen.getByRole("button", { name: "提交开票申请" }));

    await waitFor(() => {
      expect(requestSpy).toHaveBeenCalledTimes(2);
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(requestSpy).toHaveBeenLastCalledWith({
      orderId: "ord_b09_1",
      profileId: "prof_created_99",
    });

    // While submitting === true, Cancel, Close button, and Escape must NOT close modal
    const cancelBtn = screen.getByRole("button", {
      name: "取消",
    }) as HTMLButtonElement;
    const closeBtn = screen.getByRole("button", {
      name: "关闭开票窗口",
    }) as HTMLButtonElement;
    expect(cancelBtn.disabled).toBe(true);
    expect(closeBtn.disabled).toBe(true);
    fireEvent.click(cancelBtn);
    fireEvent.click(closeBtn);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // Finish pending request
    await act(async () => {
      secondAttemptDeferred.resolve({
        id: "inv_ok",
      } as unknown as InvoiceRequestItem);
      await secondAttemptDeferred.promise;
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

describe("B09 #475 #476 #480: 财务红冲按元换算、校验前置防孤儿PDF与驳回行文案", () => {
  it("converts positive yuan inputs accurately to cents and rejects invalid formats", () => {
    expect(parseRedFlushAmountCents("200")).toBe(20000);
    expect(parseRedFlushAmountCents("200.00")).toBe(20000);
    expect(parseRedFlushAmountCents("200.01")).toBe(20001);
    expect(parseRedFlushAmountCents("0.01")).toBe(1);
    expect(parseRedFlushAmountCents("0")).toBeNull();
    expect(parseRedFlushAmountCents("-200")).toBeNull();
    expect(parseRedFlushAmountCents("200.001")).toBeNull();
    expect(parseRedFlushAmountCents("abc")).toBeNull();
  });

  it("validates invoice number length before uploading PDF and accepts yuan in redFlush mode", async () => {
    const uploadSpy = vi
      .spyOn(httpClient, "uploadEvidence")
      .mockResolvedValue({ id: "file_pdf_1" } as never);
    const commandSpy = vi
      .spyOn(httpClient, "command")
      .mockResolvedValue({} as never);
    const queryClient = createAppQueryClient();

    // 1. Issue mode: >80 char invoiceNo must block BEFORE calling uploadEvidence
    const issueItem = makePlatformInvoice({ state: "REQUESTED" });
    const { unmount } = render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={queryClient}>
          <InvoiceActionDrawer
            userId="u_fin"
            modal={{
              mode: "issue",
              item: issueItem,
              defaultNo: "I".repeat(81),
            }}
            isSpecial={false}
            onClose={vi.fn()}
            onNotify={vi.fn()}
            onOpenEvidencePdf={vi.fn().mockResolvedValue(undefined)}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    const noInput = screen.getByLabelText("电子发票号码") as HTMLInputElement;
    expect(noInput.maxLength).toBe(80);
    const issueForm = document.getElementById(
      "invoice-action-form",
    ) as HTMLFormElement;
    fireEvent.submit(issueForm);

    expect(
      screen.getByText("请填写有效的发票号码（1-80 位字符）"),
    ).toBeTruthy();
    expect(uploadSpy).not.toHaveBeenCalled();

    // Editing clears error
    fireEvent.change(noInput, { target: { value: "INV-20261210-001" } });
    expect(
      screen.queryByText("请填写有效的发票号码（1-80 位字符）"),
    ).toBeNull();
    unmount();

    // 2. Red flush mode: accepts yuan (200.01) and submits 20001 cents
    const redItem = makePlatformInvoice({
      state: "RED_FLUSH_REQUIRED",
      invoiceNo: "INV-20261210-001",
      amountCents: 20001,
    });
    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={queryClient}>
          <InvoiceActionDrawer
            userId="u_fin"
            modal={{
              mode: "redFlush",
              item: redItem,
              defaultNo: "RED-20261210-001",
            }}
            isSpecial={false}
            onClose={vi.fn()}
            onNotify={vi.fn()}
            onOpenEvidencePdf={vi.fn().mockResolvedValue(undefined)}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    const redAmountInput = screen.getByLabelText(
      "实际红冲金额（元）",
    ) as HTMLInputElement;
    expect(redAmountInput.placeholder).toBe("200.01");

    const redForm = document.getElementById(
      "invoice-action-form",
    ) as HTMLFormElement;
    fireEvent.change(redAmountInput, { target: { value: "200.01" } });
    fireEvent.submit(redForm);

    await waitFor(() => {
      expect(commandSpy).toHaveBeenCalledWith(
        "invoice.markRedFlushed",
        expect.objectContaining({
          invoiceId: redItem.id,
          redFlushInvoiceNo: "RED-20261210-001",
          actualRedAmountCents: 20001,
        }),
        expect.anything(),
      );
    });
  });

  it("displays '未开票' instead of '待开票' for REJECTED rows without invoiceNo in InvoicesSection", () => {
    const rejectedInv = makePlatformInvoice({
      id: "inv_rej_1",
      state: "REJECTED",
      invoiceNo: "",
      rejectReason: "税号不匹配",
    });
    const requestedInv = makePlatformInvoice({
      id: "inv_req_1",
      state: "REQUESTED",
      invoiceNo: "",
    });

    render(
      <ConsoleThemeProvider>
        <InvoicesSection
          userId="u_fin"
          visibleInvoices={[rejectedInv, requestedInv]}
          canReadPayments
          canVerify
          isMakerCheckerBlocked={() => false}
          onNotify={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("未开票")).toBeTruthy();
    // Requested row still shows 待开票 in the invoiceNo column
    expect(screen.getAllByText("待开票").length).toBeGreaterThanOrEqual(1);
  });
});

describe("B09 #472 #478 #481: 小程序发票邮箱校验、红冲状态枚举与切换清理专票字段", () => {
  it("enforces strict email validation and maps RED_FLUSH_PENDING_VERIFICATION to tag-red", () => {
    const mpInvoice = require(path.join(mpRoot, "utils/invoice.js"));

    for (const badEmail of [
      "@.",
      "a.b@c",
      "a@b.",
      "a@.b",
      "a@b..c",
      "a b@c.com",
      `${"a".repeat(115)}@b.com`,
    ]) {
      expect(
        mpInvoice.validateInvoiceHeader({
          invoiceType: "NORMAL",
          buyerKind: "PERSONAL",
          title: "测试抬头",
          email: badEmail,
        }),
      ).toBe("请填写有效的收票电子邮箱");
    }

    for (const goodEmail of [
      "",
      "finance@company.com",
      "buyer.ops+1@sub.example.cn",
    ]) {
      expect(
        mpInvoice.validateInvoiceHeader({
          invoiceType: "NORMAL",
          buyerKind: "PERSONAL",
          title: "测试抬头",
          email: goodEmail,
        }),
      ).toBe("");
    }

    expect(mpInvoice.invoiceStateClass("RED_FLUSH_PENDING_VERIFICATION")).toBe(
      "tag-red",
    );
    const decorated = mpInvoice.decorateInvoiceRecord({
      id: "inv_mp_1",
      orderId: "ord_123456",
      amountCents: 20000,
      state: "RED_FLUSHED",
      redAmountVerificationRequired: true,
      invoiceType: "NORMAL",
      buyerKind: "ENTERPRISE",
    });
    expect(decorated.stateText).toBe("红冲金额待核");
    expect(decorated.stateClass).toBe("tag-red");
  });

  it("clears special-invoice fields when switching invoiceType to NORMAL in mini-program invoices page", () => {
    const prevPage = (globalThis as Record<string, unknown>).Page;
    const prevWx = (globalThis as Record<string, unknown>).wx;
    let capturedConfig: Record<string, unknown> | null = null;
    (globalThis as Record<string, unknown>).Page = (
      cfg: Record<string, unknown>,
    ) => {
      capturedConfig = cfg;
    };
    (globalThis as Record<string, unknown>).wx = {
      getStorageSync: () => "",
      setStorageSync: () => undefined,
      removeStorageSync: () => undefined,
    };
    try {
      const pagePath = path.join(mpRoot, "pages/invoices/index.js");
      delete require.cache[require.resolve(pagePath)];
      require(pagePath);
    } finally {
      if (prevPage === undefined) {
        delete (globalThis as Record<string, unknown>).Page;
      } else {
        (globalThis as Record<string, unknown>).Page = prevPage;
      }
      if (prevWx === undefined) {
        delete (globalThis as Record<string, unknown>).wx;
      } else {
        (globalThis as Record<string, unknown>).wx = prevWx;
      }
    }

    expect(capturedConfig).toBeTruthy();
    const pageInstance: Record<string, unknown> & {
      data: Record<string, unknown>;
      setData: (patch: Record<string, unknown>) => void;
    } = Object.assign({}, capturedConfig, {
      data: {
        form: {
          invoiceType: "SPECIAL",
          buyerKind: "ENTERPRISE",
          title: "测试公司",
          taxId: "91330102MA2700001X",
          email: "finance@company.com",
          bankName: "工行",
          bankAccount: "622202123456",
          registerAddress: "杭州市",
          registerPhone: "0571-88888888",
        },
        error: "历史错误",
        errorRef: "ref_1",
      },
      setData(patch: Record<string, unknown>) {
        Object.assign(this.data, patch);
      },
    });

    (
      pageInstance.pickInvoiceType as (e: {
        currentTarget: { dataset: { value: string } };
      }) => void
    )({
      currentTarget: { dataset: { value: "NORMAL" } },
    });

    const form = pageInstance.data.form as Record<string, string>;
    expect(form.invoiceType).toBe("NORMAL");
    expect(form.bankName).toBe("");
    expect(form.bankAccount).toBe("");
    expect(form.registerAddress).toBe("");
    expect(form.registerPhone).toBe("");
    expect(pageInstance.data.error).toBe("");
  });
});
