// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveWorkspaceRouteRedirect } from "../src/app/AppWorkspaceHelpers";
import { ConsoleHost } from "../src/app/ConsoleHost";
import { MerchantWorkspaceContent } from "../src/app/MerchantWorkspaceContent";
import { resolveAccessContext } from "../src/domain/accessControl";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import type { LiveUser } from "../src/types";

const platformWorkspaceSpy = vi.fn();
const supplierPortalSpy = vi.fn();
const resubmitModalSpy = vi.fn();

vi.mock("../src/app/PlatformWorkspaceContent", () => ({
  PlatformWorkspaceContent: (props: Record<string, unknown>) => {
    platformWorkspaceSpy(props);
    return (
      <div data-testid="platform-workspace-shell">
        Platform Shell ({String(props.section)})
      </div>
    );
  },
}));

vi.mock("../src/pages/SupplierPortalPage", () => ({
  SupplierPortalPage: (props: Record<string, unknown>) => {
    supplierPortalSpy(props);
    return <div data-testid="supplier-portal-shell">Supplier Portal</div>;
  },
}));

vi.mock("../src/pages/merchant/MerchantDashboardPage", () => ({
  MerchantDashboardPage: () => (
    <div data-testid="merchant-dashboard-stub">Merchant Dashboard</div>
  ),
}));

vi.mock("../src/components/MerchantResubmitModal", () => ({
  MerchantResubmitModal: (props: { open: boolean; merchantId: string }) => {
    resubmitModalSpy(props);
    return (
      <div
        data-testid="merchant-resubmit-modal"
        data-open={String(props.open)}
      />
    );
  },
}));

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

const pureMerchantUser: LiveUser = {
  id: "usr_merchant_pure",
  login: "pure_merchant",
  platformRoles: [],
  permissions: [],
  merchants: [
    {
      id: "mer_active_01",
      name: "纯商家测试店铺",
      state: "ACTIVE",
      sellerType: "MERCHANT",
      owner: true,
      roles: ["OWNER"],
      permissions: [],
    },
  ],
  suppliers: [],
};

const pureSupplierUser: LiveUser = {
  id: "usr_supplier_pure",
  login: "pure_supplier",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [
    {
      id: "sup_01",
      merchantId: "mer_active_01",
      name: "代发供应商测试账号",
      state: "ACTIVE",
    },
  ],
};

const purePlatformReviewer: LiveUser = {
  id: "usr_platform_reviewer",
  login: "platform_reviewer",
  platformRoles: ["REVIEWER"],
  permissions: ["platform.merchant.review"],
  merchants: [],
  suppliers: [],
};

const rejectedMerchantEntry: LiveUser["merchants"][number] = {
  id: "mer_rejected_01",
  name: "被驳回商家测试店",
  state: "REJECTED",
  sellerType: "MERCHANT",
  owner: true,
  roles: ["OWNER"],
  permissions: [],
};

const rejectedMerchantOwner: LiveUser = {
  id: "usr_rejected_owner",
  login: "rejected_owner",
  platformRoles: [],
  permissions: [],
  merchants: [rejectedMerchantEntry],
  suppliers: [],
};

let unregisterClient: (() => void) | null = null;

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
}

function stubMerchantFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/qualification")) {
      return Response.json({ reason: "营业执照照片不清晰，请补充原件" });
    }
    if (url.includes("/shops/")) {
      return Response.json({
        merchantId: rejectedMerchantEntry.id,
        sellerType: "MERCHANT",
        shopName: rejectedMerchantEntry.name,
        logoRef: "",
        intro: "",
        servicePhone: "",
        pickupAddress: "",
        categories: [],
      });
    }
    return Response.json({});
  });
}

beforeEach(() => {
  ensureDomObservers();
  platformWorkspaceSpy.mockReset();
  supplierPortalSpy.mockReset();
  resubmitModalSpy.mockReset();
});

afterEach(() => {
  cleanup();
  unregisterClient?.();
  unregisterClient = null;
  vi.restoreAllMocks();
});

function createConsoleHostBaseProps(
  overrides: Partial<React.ComponentProps<typeof ConsoleHost>> = {},
): React.ComponentProps<typeof ConsoleHost> {
  return {
    workspace: "platform",
    section: "dashboard",
    liveUser: pureMerchantUser,
    currentMerchant: undefined,
    sessionChecking: false,
    pcStorefrontEnabled: true,
    allowedSellerTypes: ["SELF_OPERATED", "MERCHANT"],
    enabledScenes: ["WHOLESALE", "CLEARANCE"],
    availableWorkspaces: ["merchant", "buyer"],
    toastMessages: [],
    onGoStorefront: vi.fn(),
    onLoggedIn: vi.fn(),
    onRefreshOnboardingUser: vi.fn(),
    onSelectMerchant: vi.fn(),
    onMerchantResubmitted: vi.fn(),
    onWorkspaceChange: vi.fn(),
    onSectionChange: vi.fn(),
    onLogout: vi.fn().mockResolvedValue(undefined),
    onNotify: vi.fn(),
    ...overrides,
  };
}

describe("Issue #559: Unauthorized Backoffice Workspace URL Hash Guard in ConsoleHost", () => {
  it("blocks pure merchant hitting #platform and #platform/settings and redirects to merchant", async () => {
    for (const [initialEntry, routeHash, section] of [
      ["/platform", "#platform", "dashboard"],
      ["/platform/settings", "#platform/settings", "settings"],
    ] as const) {
      cleanup();
      platformWorkspaceSpy.mockReset();
      const onWorkspaceChange = vi.fn();

      expect(
        resolveWorkspaceRouteRedirect({
          routeHash,
          workspace: "platform",
          healthChecking: false,
          sessionChecking: false,
          pcStorefrontEnabled: true,
          liveUser: pureMerchantUser,
          availableWorkspaces: ["merchant", "buyer"],
        }),
      ).toBe("/merchant");

      const { container } = render(
        <MemoryRouter initialEntries={[initialEntry]}>
          <ConsoleHost
            {...createConsoleHostBaseProps({
              workspace: "platform",
              section,
              liveUser: pureMerchantUser,
              currentMerchant: pureMerchantUser.merchants[0],
              availableWorkspaces: ["merchant", "buyer"],
              onWorkspaceChange,
            })}
          />
        </MemoryRouter>,
      );

      expect(screen.queryByTestId("platform-workspace-shell")).toBeNull();
      expect(container.querySelector(".app-root")).toBeNull();
      expect(container.querySelector(".live-loading")).not.toBeNull();
      expect(platformWorkspaceSpy).not.toHaveBeenCalled();
      expect(onWorkspaceChange).not.toHaveBeenCalled();
    }
  });

  it("blocks pure supplier hitting #platform and redirects to supplier", async () => {
    const onWorkspaceChange = vi.fn();

    expect(
      resolveWorkspaceRouteRedirect({
        routeHash: "#platform/settings",
        workspace: "platform",
        healthChecking: false,
        sessionChecking: false,
        pcStorefrontEnabled: true,
        liveUser: pureSupplierUser,
        availableWorkspaces: ["supplier", "buyer"],
      }),
    ).toBe("/supplier");

    const { container } = render(
      <MemoryRouter initialEntries={["/platform/settings"]}>
        <ConsoleHost
          {...createConsoleHostBaseProps({
            workspace: "platform",
            section: "settings",
            liveUser: pureSupplierUser,
            currentMerchant: undefined,
            availableWorkspaces: ["supplier", "buyer"],
            onWorkspaceChange,
          })}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("platform-workspace-shell")).toBeNull();
    expect(container.querySelector(".app-root")).toBeNull();
    expect(platformWorkspaceSpy).not.toHaveBeenCalled();
    expect(onWorkspaceChange).not.toHaveBeenCalled();
  });

  it("blocks pure platform reviewer hitting #merchant and #supplier and redirects to platform", async () => {
    for (const [workspace, initialEntry, routeHash] of [
      ["merchant", "/merchant/dashboard", "#merchant/dashboard"],
      ["supplier", "/supplier", "#supplier"],
    ] as const) {
      cleanup();
      supplierPortalSpy.mockReset();
      const onWorkspaceChange = vi.fn();

      expect(
        resolveWorkspaceRouteRedirect({
          routeHash,
          workspace,
          healthChecking: false,
          sessionChecking: false,
          pcStorefrontEnabled: true,
          liveUser: purePlatformReviewer,
          availableWorkspaces: ["platform", "buyer"],
        }),
      ).toBe("/platform");

      const { container } = render(
        <MemoryRouter initialEntries={[initialEntry]}>
          <ConsoleHost
            {...createConsoleHostBaseProps({
              workspace,
              section: "dashboard",
              liveUser: purePlatformReviewer,
              currentMerchant: undefined,
              availableWorkspaces: ["platform", "buyer"],
              onWorkspaceChange,
            })}
          />
        </MemoryRouter>,
      );

      expect(screen.queryByTestId("supplier-portal-shell")).toBeNull();
      expect(screen.queryByTestId("merchant-dashboard-stub")).toBeNull();
      expect(container.querySelector(".app-root")).toBeNull();
      expect(supplierPortalSpy).not.toHaveBeenCalled();
      expect(onWorkspaceChange).not.toHaveBeenCalled();
    }
  });

  it("allows authorized pure platform reviewer hitting #platform/settings without redirect", async () => {
    const onWorkspaceChange = vi.fn();

    expect(
      resolveWorkspaceRouteRedirect({
        routeHash: "#platform/settings",
        workspace: "platform",
        healthChecking: false,
        sessionChecking: false,
        pcStorefrontEnabled: true,
        liveUser: purePlatformReviewer,
        availableWorkspaces: ["platform", "buyer"],
      }),
    ).toBeNull();

    render(
      <MemoryRouter initialEntries={["/platform/settings"]}>
        <ConsoleHost
          {...createConsoleHostBaseProps({
            workspace: "platform",
            section: "settings",
            liveUser: purePlatformReviewer,
            currentMerchant: undefined,
            availableWorkspaces: ["platform", "buyer"],
            onWorkspaceChange,
          })}
        />
      </MemoryRouter>,
    );

    expect(
      await screen.findByTestId("platform-workspace-shell"),
    ).not.toBeNull();
    expect(onWorkspaceChange).not.toHaveBeenCalled();
    expect(platformWorkspaceSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Issue #560 (Console side): Gate Rejected Merchant Resubmit in Self-Operated Only Mode", () => {
  it("hides resubmit button and modal, and shows self-operated notice when allowedSellerTypes is SELF_OPERATED only", async () => {
    const qc = createRegisteredQueryClient();
    stubMerchantFetch();
    const access = resolveAccessContext({
      workspace: "merchant",
      liveUser: rejectedMerchantOwner,
      currentMerchant: rejectedMerchantEntry,
    });

    render(
      <QueryClientProvider client={qc}>
        <MerchantWorkspaceContent
          workspaceScopeKey="usr_rejected_owner:merchant:mer_rejected_01"
          section="dashboard"
          access={access}
          allowedSellerTypes={["SELF_OPERATED"]}
          enabledScenes={["WHOLESALE", "CLEARANCE"]}
          liveUser={rejectedMerchantOwner}
          currentMerchant={rejectedMerchantEntry}
          availableWorkspaces={["merchant", "buyer"]}
          onSelectMerchant={vi.fn()}
          onMerchantResubmitted={vi.fn()}
          onWorkspaceChange={vi.fn()}
          onSectionChange={vi.fn()}
          onLogout={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(
        "当前环境仅开放平台自营供货模式，暂未开放外部商家入驻重提申请",
      ),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "修改并重新提交资料" }),
    ).toBeNull();
    expect(screen.queryByTestId("merchant-resubmit-modal")).toBeNull();
    expect(resubmitModalSpy).not.toHaveBeenCalled();
  });

  it("keeps resubmit button and modal available when external merchant seller types are enabled", async () => {
    const qc = createRegisteredQueryClient();
    stubMerchantFetch();
    const access = resolveAccessContext({
      workspace: "merchant",
      liveUser: rejectedMerchantOwner,
      currentMerchant: rejectedMerchantEntry,
    });

    render(
      <QueryClientProvider client={qc}>
        <MerchantWorkspaceContent
          workspaceScopeKey="usr_rejected_owner:merchant:mer_rejected_01"
          section="dashboard"
          access={access}
          allowedSellerTypes={["SELF_OPERATED", "MERCHANT"]}
          enabledScenes={["WHOLESALE", "CLEARANCE"]}
          liveUser={rejectedMerchantOwner}
          currentMerchant={rejectedMerchantEntry}
          availableWorkspaces={["merchant", "buyer"]}
          onSelectMerchant={vi.fn()}
          onMerchantResubmitted={vi.fn()}
          onWorkspaceChange={vi.fn()}
          onSectionChange={vi.fn()}
          onLogout={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("button", { name: "修改并重新提交资料" }),
    ).not.toBeNull();
    expect(
      screen.queryByText(
        "当前环境仅开放平台自营供货模式，暂未开放外部商家入驻重提申请",
      ),
    ).toBeNull();
    expect(screen.queryByTestId("merchant-resubmit-modal")).not.toBeNull();
  });

  it("forwards allowedSellerTypes from ConsoleHost to MerchantWorkspaceContent", async () => {
    const qc = createRegisteredQueryClient();
    stubMerchantFetch();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/merchant/dashboard"]}>
          <ConsoleHost
            {...createConsoleHostBaseProps({
              workspace: "merchant",
              section: "dashboard",
              liveUser: rejectedMerchantOwner,
              currentMerchant: rejectedMerchantEntry,
              allowedSellerTypes: ["SELF_OPERATED"],
              availableWorkspaces: ["merchant", "buyer"],
            })}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(
        "当前环境仅开放平台自营供货模式，暂未开放外部商家入驻重提申请",
      ),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "修改并重新提交资料" }),
    ).toBeNull();
  });
});
