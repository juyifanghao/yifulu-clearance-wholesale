import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MerchantResubmitModal } from "../src/components/MerchantResubmitModal";
import "../src/pages/buyer/MerchantApplyFormCore";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { StorefrontOpenShopModal } from "../src/pages/storefront/modals/StorefrontOpenShopModal";
import { fetchMerchantQualification } from "../src/queries/merchantQueries";
import { api } from "../src/services/api";
import type { ApiClientError } from "../src/services/apiBoundary";
import { buyerClient } from "../src/services/buyerClient";
import { httpClient } from "../src/services/httpClient";
import type { LiveUser } from "../src/types";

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
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      writable: true,
      configurable: true,
      value: () => "blob:mock-preview",
    });
  }
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      writable: true,
      configurable: true,
      value: () => undefined,
    });
  }
}

function makeHttpError(status: number, message: string, code = ""): ApiClientError {
  const err: ApiClientError = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function makeRejectedOwnerUser(merchantId = "m_rejected_562"): LiveUser {
  return {
    id: "u_owner_562",
    login: "owner562",
    platformRoles: [],
    merchants: [
      {
        id: merchantId,
        name: "义乌鸿泰百货批发部",
        owner: true,
        roles: ["OWNER"],
        state: "REJECTED",
        sellerType: "MERCHANT",
      },
    ],
  };
}

function makeBuyerUser(): LiveUser {
  return {
    id: "u_buyer_563",
    login: "buyer563",
    platformRoles: [],
    merchants: [],
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("B01 #562: qualification query errors surface with retry & honest license copy", () => {
  it("fetchMerchantQualification rethrows HTTP 500 while returning null for 403/404", async () => {
    const requestSpy = vi.spyOn(httpClient, "request");

    requestSpy.mockRejectedValueOnce(makeHttpError(500, "服务器内部错误"));
    await expect(fetchMerchantQualification("m_err_500")).rejects.toMatchObject({
      status: 500,
    });

    requestSpy.mockRejectedValueOnce(makeHttpError(404, "未找到商户"));
    await expect(fetchMerchantQualification("m_not_found")).resolves.toBeNull();

    requestSpy.mockRejectedValueOnce(makeHttpError(403, "无权访问", "FORBIDDEN"));
    await expect(fetchMerchantQualification("m_forbidden")).resolves.toBeNull();
  });

  it("StorefrontOpenShopModal surfaces HTTP 500 error, hides optional-reuse hint, and recovers on retry to allow resubmit without re-upload", async () => {
    const merchantId = "m_rejected_sf_562";
    const user = makeRejectedOwnerUser(merchantId);
    const updatedUser: LiveUser = {
      ...user,
      merchants: [{ ...user.merchants[0], state: "PENDING_REVIEW" }],
    };

    vi.spyOn(buyerClient, "loadCategories").mockResolvedValue([
      { code: "GENERAL", name: "日用百货" },
      { code: "HARDWARE", name: "五金工具" },
    ]);

    let qualificationCalls = 0;
    vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
      if (path === `/api/resources/merchants/${merchantId}`) {
        qualificationCalls += 1;
        if (qualificationCalls === 1) {
          throw makeHttpError(500, "后端服务暂时异常");
        }
        return {
          legalName: "义乌鸿泰百货批发部",
          categories: ["GENERAL", "HARDWARE"],
          qualificationRef: "ev_orig_license_562",
          reason: "营业执照四角拍全且清晰可见",
        };
      }
      throw new Error(`Unexpected request: ${String(path)}`);
    });

    const runCommandSpy = vi
      .spyOn(buyerClient, "runCommand")
      .mockResolvedValue({ ok: true });
    vi.spyOn(buyerClient, "me").mockResolvedValue(updatedUser);

    const onClose = vi.fn();
    const onApplied = vi.fn();
    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <StorefrontOpenShopModal
          open
          user={user}
          onClose={onClose}
          onApplied={onApplied}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "原入驻资质与审核意见加载失败，暂时无法沿用原营业执照",
    );
    expect(screen.getByText("营业执照照片（原件读取失败，请重试加载或重新上传）")).toBeTruthy();
    expect(screen.queryByText("营业执照照片（选填，不上传沿用原件）")).toBeNull();

    const retryBtn = screen.getByRole("button", { name: "重试加载" });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByText(/审核意见：营业执照四角拍全且清晰可见/)).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("营业执照照片（选填，不上传沿用原件）")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重新提交开店审核" }));

    await waitFor(() => {
      expect(runCommandSpy).toHaveBeenCalledWith("merchant.resubmit", {
        merchantId,
        qualificationRef: "ev_orig_license_562",
        categories: ["GENERAL", "HARDWARE"],
      });
    });
    expect(onApplied).toHaveBeenCalledWith(updatedUser);
  });

  it("MerchantResubmitModal / MerchantApplyFormCore surfaces HTTP 500 error and recovers on retry", async () => {
    const merchantId = "m_rejected_console_562";
    const updatedUser = makeRejectedOwnerUser(merchantId);

    let qualificationCalls = 0;
    vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
      if (path === "/api/catalog/categories") {
        return {
          items: [
            { code: "GENERAL", name: "日用百货", enabled: true },
            { code: "PACKAGING", name: "包装耗材", enabled: true },
          ],
        };
      }
      if (path === `/api/resources/merchants/${merchantId}`) {
        qualificationCalls += 1;
        if (qualificationCalls === 1) {
          throw makeHttpError(500, "资质查询接口 500");
        }
        return {
          id: merchantId,
          legalName: "义乌鸿泰百货批发部",
          sellerType: "EXTERNAL_MERCHANT",
          state: "REJECTED",
          categories: ["PACKAGING"],
          qualificationRef: "ev_console_orig_562",
          reason: "请补充包装耗材类目说明",
        };
      }
      throw new Error(`Unexpected request: ${String(path)}`);
    });

    const commandSpy = vi
      .spyOn(httpClient, "command")
      .mockResolvedValue({
        txOutcome: "COMMITTED",
        result: { ok: true },
      } as never);
    vi.spyOn(api, "me").mockResolvedValue(updatedUser);

    const onClose = vi.fn();
    const onApplied = vi.fn();
    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <MerchantResubmitModal
          open
          merchantId={merchantId}
          merchantName="义乌鸿泰百货批发部"
          onClose={onClose}
          onApplied={onApplied}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    const alert = await screen.findByRole("alert", {}, { timeout: 10_000 });
    expect(alert.textContent).toContain(
      "原入驻资质与审核意见加载失败，暂时无法沿用原营业执照",
    );
    expect(
      screen.getByText("营业执照照片（原件读取失败，请重试加载或重新上传）"),
    ).toBeTruthy();
    expect(screen.queryByText("营业执照照片（选填，不上传沿用原件）")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重试加载" }));

    await waitFor(() => {
      expect(screen.getByText(/审核意见：请补充包装耗材类目说明/)).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("营业执照照片（选填，不上传沿用原件）")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重新提交开店审核" }));

    await waitFor(() => {
      expect(commandSpy).toHaveBeenCalledWith(
        "merchant.resubmit",
        {
          merchantId,
          qualificationRef: "ev_console_orig_562",
          categories: ["PACKAGING"],
        },
        { surface: "buyer" },
      );
    });
    expect(onApplied).toHaveBeenCalledWith(updatedUser);
  });
});

describe("B01 #563: onboarding & resubmit modals lock dismiss while submitting", () => {
  it("StorefrontOpenShopModal blocks Escape, backdrop click, and close button while merchant.apply is pending", async () => {
    const user = makeBuyerUser();
    const appliedUser: LiveUser = {
      ...user,
      merchants: [
        {
          id: "m_new_563",
          name: "金华精工塑料包装制品厂",
          owner: true,
          roles: ["OWNER"],
          state: "APPLIED",
          sellerType: "MERCHANT",
        },
      ],
    };

    vi.spyOn(buyerClient, "loadCategories").mockResolvedValue([
      { code: "GENERAL", name: "日用百货" },
      { code: "HARDWARE", name: "五金工具" },
    ]);
    vi.spyOn(buyerClient, "uploadBuyerEvidence").mockResolvedValue({
      id: "ev_new_license_563",
    } as never);

    const pendingApply = createDeferred<{ ok: boolean }>();
    const runCommandSpy = vi
      .spyOn(buyerClient, "runCommand")
      .mockReturnValue(pendingApply.promise as never);
    vi.spyOn(buyerClient, "me").mockResolvedValue(appliedUser);

    const onClose = vi.fn();
    const onApplied = vi.fn();
    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <StorefrontOpenShopModal
          open
          user={user}
          onClose={onClose}
          onApplied={onApplied}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    const nameInput = screen.getByLabelText("企业或个体名称");
    fireEvent.change(nameInput, {
      target: { value: "金华精工塑料包装制品厂" },
    });

    const fileInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const licenseFile = new File(["mock-png"], "license.png", {
      type: "image/png",
    });
    fireEvent.change(fileInput, { target: { files: [licenseFile] } });

    fireEvent.click(screen.getByRole("button", { name: "提交免费开店申请" }));

    await waitFor(() => {
      expect(runCommandSpy).toHaveBeenCalledWith("merchant.apply", {
        legalName: "金华精工塑料包装制品厂",
        qualificationRef: "ev_new_license_563",
        categories: ["GENERAL"],
      });
    });

    const closeBtn = screen.getByRole("button", { name: "关闭开店申请窗口" }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);
    expect((nameInput as HTMLInputElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "日用百货" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // Try clicking close button, pressing Escape, and clicking backdrop
    fireEvent.click(closeBtn);
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    const backdrop = document.querySelector(".bg-slate-900\\/55");
    expect(backdrop).toBeTruthy();
    if (backdrop) {
      fireEvent.pointerDown(backdrop);
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
    }

    expect(onClose).not.toHaveBeenCalled();

    pendingApply.resolve({ ok: true });
    await waitFor(() => {
      expect(onApplied).toHaveBeenCalledWith(appliedUser);
    });
  });

  it("MerchantResubmitModal locks Antd Modal close, Escape, and mask click while merchant.resubmit is pending", async () => {
    const merchantId = "m_resubmit_lock_563";
    const updatedUser = makeRejectedOwnerUser(merchantId);

    vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
      if (path === "/api/catalog/categories") {
        return {
          items: [{ code: "GENERAL", name: "日用百货", enabled: true }],
        };
      }
      if (path === `/api/resources/merchants/${merchantId}`) {
        return {
          id: merchantId,
          legalName: "义乌鸿泰百货批发部",
          sellerType: "EXTERNAL_MERCHANT",
          state: "REJECTED",
          categories: ["GENERAL"],
          qualificationRef: "ev_existing_563",
          reason: "请核对资料",
        };
      }
      throw new Error(`Unexpected request: ${String(path)}`);
    });

    const pendingResubmit = createDeferred<{ txOutcome: string; result: { ok: boolean } }>();
    const commandSpy = vi
      .spyOn(httpClient, "command")
      .mockReturnValue(pendingResubmit.promise as never);
    vi.spyOn(api, "me").mockResolvedValue(updatedUser);

    const onClose = vi.fn();
    const onApplied = vi.fn();
    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <MerchantResubmitModal
          open
          merchantId={merchantId}
          merchantName="义乌鸿泰百货批发部"
          onClose={onClose}
          onApplied={onApplied}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/审核意见：请核对资料/)).toBeTruthy();
    });

    // Before submitting, close button exists
    expect(document.querySelector(".ant-modal-close")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重新提交开店审核" }));

    await waitFor(() => {
      expect(commandSpy).toHaveBeenCalledWith(
        "merchant.resubmit",
        {
          merchantId,
          qualificationRef: "ev_existing_563",
          categories: ["GENERAL"],
        },
        { surface: "buyer" },
      );
    });

    // While submitting, Antd Modal locks close button (closable=false)
    await waitFor(() => {
      expect(document.querySelector(".ant-modal-close")).toBeNull();
    });

    const wrap = document.querySelector(".ant-modal-wrap");
    const mask = document.querySelector(".ant-modal-mask");
    expect(wrap).toBeTruthy();

    // Pressing Escape and clicking mask/wrap must NOT call onClose
    if (wrap) {
      fireEvent.keyDown(wrap, { key: "Escape", code: "Escape", keyCode: 27 });
      fireEvent.mouseDown(wrap);
      fireEvent.click(wrap);
    }
    if (mask) {
      fireEvent.mouseDown(mask);
      fireEvent.click(mask);
    }
    fireEvent.keyDown(document, { key: "Escape", code: "Escape", keyCode: 27 });

    expect(onClose).not.toHaveBeenCalled();

    pendingResubmit.resolve({ txOutcome: "COMMITTED", result: { ok: true } });
    await waitFor(() => {
      expect(onApplied).toHaveBeenCalledWith(updatedUser);
    });
  });
});
