// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConsoleLayout } from "../src/components/console/ConsoleLayout";
import {
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";

const fullPlatformAccess: AccessContext = resolveAccessContext({
  workspace: "platform",
  liveUser: {
    id: "usr_plat_551",
    login: "plat_551",
    roles: ["ADMIN"],
    platformRoles: ["ADMIN"],
    permissions: [
      "platform.merchant.review",
      "platform.clearance.review",
      "platform.wholesale.review",
      "platform.catalog.manage",
      "platform.order.read",
      "platform.aftersales.decide",
      "platform.payment.verify",
      "platform.reconciliation.read",
      "platform.role.manage",
      "platform.audit.read",
    ],
    merchants: [],
    suppliers: [],
  },
});

const merchant551 = {
  id: "mch_551",
  name: "浙江易富路自营旗舰仓",
  state: "ACTIVE" as const,
  owner: true,
  roles: ["OWNER"],
  permissions: [] as string[],
};

const fullMerchantAccess: AccessContext = resolveAccessContext({
  workspace: "merchant",
  currentMerchant: merchant551,
  liveUser: {
    id: "usr_mch_551",
    login: "mch_551",
    roles: [],
    platformRoles: [],
    permissions: [],
    merchants: [merchant551],
    suppliers: [],
  },
});

afterEach(() => {
  cleanup();
});

describe("Issue #551: ConsoleLayout narrow-screen (1093x614) header & sidebar layout invariants", () => {
  it("prevents top header vertical wrapping and overflow on 1093px viewports", () => {
    const { container } = render(
      <ConsoleLayout
        surface="merchant"
        section="products"
        access={fullMerchantAccess}
        availableWorkspaces={["merchant", "buyer"]}
        userName="浙江易富路自营旗舰仓"
        userRoleLabel="店铺主账号"
        headerExtra={
          <span
            data-testid="seller-badge"
            className="m-0 shrink-0 whitespace-nowrap font-medium"
          >
            自营旗舰店
          </span>
        }
        onWorkspaceChange={vi.fn()}
        onSectionChange={vi.fn()}
        onLogout={vi.fn()}
      >
        <div>内容区</div>
      </ConsoleLayout>,
    );

    const storefrontLink = screen.getByRole("link", { name: "逛采购商城" });
    expect(storefrontLink.getAttribute("href")).toBe("#market");
    expect(storefrontLink.getAttribute("title")).toBe("逛采购商城");
    expect(storefrontLink.getAttribute("aria-label")).toBe("逛采购商城");
    expect(storefrontLink.className).toContain("whitespace-nowrap");
    expect(storefrontLink.className).toContain("shrink-0");

    const storefrontLabel = screen.getByText("逛采购商城");
    expect(storefrontLabel.className).toContain("hidden");
    expect(storefrontLabel.className).toContain("xl:inline");
    expect(storefrontLabel.className).not.toContain("md:inline");

    const accountButton = screen.getByRole("button", {
      name: "账号与工作台菜单",
    });
    expect(accountButton.className).toContain("shrink-0");
    expect(accountButton.className).toContain("whitespace-nowrap");

    const rightActionGroup = storefrontLink.parentElement;
    expect(rightActionGroup).not.toBeNull();
    expect(rightActionGroup?.className).toContain("shrink-0");

    const quickSearchWrap = container.querySelector(".quick-search-wrap");
    expect(quickSearchWrap).not.toBeNull();
    expect(quickSearchWrap?.className).toContain("[&_.global-search]:w-44");
    expect(quickSearchWrap?.className).toContain("lg:[&_.global-search]:w-52");
    expect(quickSearchWrap?.className).toContain("xl:[&_.global-search]:w-72");

    const breadcrumbNav = container.querySelector(".ant-breadcrumb");
    expect(breadcrumbNav).not.toBeNull();
    expect(breadcrumbNav?.className).toContain("min-w-0");
    expect(breadcrumbNav?.className).toContain("overflow-hidden");

    const leftHeaderGroup = breadcrumbNav?.parentElement;
    expect(leftHeaderGroup?.className).toContain("min-w-0");
    expect(leftHeaderGroup?.className).toContain("overflow-hidden");

    const breadcrumbTitle = breadcrumbNav?.querySelector("strong");
    expect(breadcrumbTitle?.className).toContain("truncate");
    expect(breadcrumbTitle?.className).toContain("whitespace-nowrap");
  });

  it("isolates desktop sidebar scrolling inside <nav> strictly above shrink-0 footer at 614px height", () => {
    render(
      <ConsoleLayout
        surface="platform"
        section="dashboard"
        access={fullPlatformAccess}
        availableWorkspaces={["platform", "buyer"]}
        userName="平台审核管理员"
        userRoleLabel="平台管理员"
        siderExtra={<div data-testid="sider-extra-slot">店铺切换器</div>}
        onWorkspaceChange={vi.fn()}
        onSectionChange={vi.fn()}
        onLogout={vi.fn()}
      >
        <div>平台内容</div>
      </ConsoleLayout>,
    );

    const desktopNav = screen.getByRole("navigation", { name: "平台主导航" });
    expect(desktopNav.className).toContain("min-h-0");
    expect(desktopNav.className).toContain("flex-1");
    expect(desktopNav.className).toContain("overflow-y-auto");
    expect(desktopNav.className).toContain("overflow-x-hidden");

    const stickyContainer = desktopNav.parentElement;
    expect(stickyContainer).not.toBeNull();
    expect(stickyContainer?.className).toContain("sticky");
    expect(stickyContainer?.className).toContain("h-screen");
    expect(stickyContainer?.className).toContain("flex-col");
    expect(stickyContainer?.className).toContain("overflow-hidden");

    const siderExtraWrapper =
      screen.getByTestId("sider-extra-slot").parentElement;
    expect(siderExtraWrapper?.className).toContain("shrink-0");

    const logoutBtn = screen.getByRole("button", { name: "退出登录" });
    const footerRoot = logoutBtn.closest("div.border-t");
    expect(footerRoot).not.toBeNull();
    expect(footerRoot?.className).toContain("shrink-0");
    expect(footerRoot?.parentElement).toBe(stickyContainer);
  });

  it("applies the same non-overlapping flex scroll constraints inside mobile Drawer", () => {
    render(
      <ConsoleLayout
        surface="merchant"
        section="dashboard"
        access={fullMerchantAccess}
        availableWorkspaces={["merchant", "buyer"]}
        userName="义乌源头百货厂"
        userRoleLabel="商家主理人"
        siderExtra={<div data-testid="mobile-sider-extra">切换店铺</div>}
        onWorkspaceChange={vi.fn()}
        onSectionChange={vi.fn()}
        onLogout={vi.fn()}
      >
        <div>商家内容</div>
      </ConsoleLayout>,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开菜单" }));

    const mobileNav = screen.getByRole("navigation", { name: "移动端主导航" });
    expect(mobileNav.className).toContain("min-h-0");
    expect(mobileNav.className).toContain("flex-1");
    expect(mobileNav.className).toContain("overflow-y-auto");

    const drawerInner = mobileNav.parentElement;
    expect(drawerInner?.className).toContain("flex-col");
    expect(drawerInner?.className).toContain("overflow-hidden");

    const extraSlots = screen.getAllByTestId("mobile-sider-extra");
    const mobileExtraWrapper = extraSlots
      .map((el) => el.parentElement)
      .find((el) => el?.parentElement === drawerInner);
    expect(mobileExtraWrapper).toBeDefined();
    expect(mobileExtraWrapper?.className).toContain("shrink-0");
  });
});
