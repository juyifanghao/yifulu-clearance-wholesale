import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import { PermissionsPage } from "../src/pages/management/PermissionsPage";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import type { LiveUser } from "../src/types";

const PLATFORM_ALL_PERMS = [
  "platform.merchant.review",
  "platform.clearance.review",
  "platform.wholesale.review",
  "platform.catalog.manage",
  "platform.order.read",
  "platform.aftersales.arbitrate",
  "platform.payment.verify",
  "platform.refund.execute",
  "platform.invoice.issue",
  "platform.reconciliation.read",
  "platform.role.manage",
  "platform.audit.read",
];

const MERCHANT_ALL_PERMS = [
  "merchant.shop.edit",
  "merchant.staff.manage",
  "merchant.wholesale.create",
  "merchant.wholesale.edit",
  "merchant.clearance.create",
  "merchant.clearance.edit",
  "merchant.inventory.read",
  "merchant.order.read",
  "merchant.order.ship",
  "merchant.pickup.verify",
  "merchant.aftersales.read",
  "merchant.aftersales.review",
  "merchant.refund.request",
  "merchant.quote.read",
  "merchant.quote.reply",
  "merchant.invoice.issue",
];

const platformAdminUser: LiveUser = {
  id: "usr_admin_1",
  login: "demo_admin",
  workspaces: ["platform"],
  platformRoles: ["ADMIN"],
  permissions: PLATFORM_ALL_PERMS,
  merchants: [],
  suppliers: [],
};

const platformAccess: AccessContext = resolveAccessContext({
  workspace: "platform",
  liveUser: platformAdminUser,
});

function makeMerchantUser(state = "ACTIVE"): LiveUser {
  return {
    id: "usr_owner_1",
    login: "demo_seller_self",
    workspaces: ["merchant"],
    platformRoles: [],
    permissions: [],
    merchants: [
      {
        id: "mer_self_001",
        name: "易富路自营供应链中心",
        state,
        owner: true,
        roles: [],
        permissions: MERCHANT_ALL_PERMS,
      },
    ],
    suppliers: [],
  };
}

function makeMerchantAccess(state = "ACTIVE"): AccessContext {
  const user = makeMerchantUser(state);
  return resolveAccessContext({
    workspace: "merchant",
    liveUser: user,
    currentMerchant: user.merchants[0],
  });
}

function renderWithProviders(ui: React.ReactElement, surface: "platform" | "merchant") {
  const queryClient = createAppQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ConsoleThemeProvider surface={surface}>{ui}</ConsoleThemeProvider>
    </QueryClientProvider>,
  );
}

describe("M09/P05 Permissions triage fixes (#731-#736)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("#731/#732/#733/#736: platform modals lock scope to PLATFORM, prefill existing roles with full-replace warning, reset draft on close, filter self/disabled/ADMIN quick picks, and unify role names", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=roles")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ADMIN",
                code: "ADMIN",
                name: "系统管理员",
                scopeType: "PLATFORM",
                scopeId: "",
                permissions: PLATFORM_ALL_PERMS,
                enabled: true,
              },
              {
                id: "REVIEWER",
                code: "REVIEWER",
                name: "平台审核员",
                scopeType: "PLATFORM",
                scopeId: "",
                permissions: ["platform.merchant.review"],
                enabled: true,
              },
              {
                id: "FINANCE",
                code: "FINANCE",
                name: "财务核验员",
                scopeType: "PLATFORM",
                scopeId: "",
                permissions: ["platform.payment.verify"],
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=roleBindings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "rb_admin",
                ownerId: "usr_admin_1",
                _ownerLogin: "demo_admin",
                _ownerStatus: "ACTIVE",
                roleId: "ADMIN",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
              {
                id: "rb_admin_2",
                ownerId: "usr_admin_2",
                _ownerLogin: "other_admin",
                _ownerStatus: "ACTIVE",
                roleId: "ADMIN",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
              {
                id: "rb_fin",
                ownerId: "usr_fin_1",
                _ownerLogin: "demo_finance_checker",
                _ownerStatus: "ACTIVE",
                roleId: "FINANCE",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
              {
                id: "rb_disabled",
                ownerId: "usr_dis_1",
                _ownerLogin: "disabled_staff",
                _ownerStatus: "DISABLED",
                roleId: "REVIEWER",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=merchants")) {
        return Response.json({
          data: {
            items: [
              {
                id: "mer_ext_1",
                name: "外部商家A",
                ownerId: "usr_ext_owner",
                state: "ACTIVE",
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.endsWith("/api/commands/platform.roles")) {
        return Response.json(
          { code: "NOT_FOUND", message: "not found" },
          { status: 404 },
        );
      }
      return Response.json({ data: {} });
    });

    renderWithProviders(
      <PermissionsPage
        isPlatform
        access={platformAccess}
        liveUser={platformAdminUser}
        onNotify={vi.fn()}
      />,
      "platform",
    );

    expect(await screen.findByText("demo_finance_checker")).toBeTruthy();

    // #732: Open "授予平台岗位", check full-replacement warning, quick-pick filtering (#733), and existing FINANCE prefill
    fireEvent.click(screen.getByRole("button", { name: /授予平台岗位/ }));
    const grantDialog = await screen.findByRole("dialog", {
      name: /授予平台预置岗位/,
    });
    expect(within(grantDialog).getByText(/全量更新该账号的平台岗位/)).toBeTruthy();
    // #736: Unified REVIEWER label in modal
    expect(within(grantDialog).getByText("商品与准入审核员")).toBeTruthy();
    expect(within(grantDialog).queryByText("准入与商品审核员")).toBeNull();
    // #733: Self, other ADMIN, and DISABLED staff are excluded from quick pick
    expect(within(grantDialog).queryByText(/demo_admin/)).toBeNull();
    expect(within(grantDialog).queryByText(/other_admin/)).toBeNull();
    expect(within(grantDialog).queryByText(/disabled_staff/)).toBeNull();

    // Pick demo_finance_checker -> FINANCE checkbox is auto-checked, REVIEWER is NOT checked
    fireEvent.click(within(grantDialog).getByText(/demo_finance_checker/));
    const checkboxes = within(grantDialog).getAllByRole("checkbox");
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(false); // REVIEWER
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(true); // FINANCE

    // Unchecking FINANCE triggers clear-all warning
    fireEvent.click(checkboxes[1]);
    expect(
      within(grantDialog).getByText(/将清空该账号的全部平台预置岗位/),
    ).toBeTruthy();

    // #736: Submit nonexistent userId -> 404 shows member-specific error, and editing input clears it
    const userInput = within(grantDialog).getByPlaceholderText(
      /点击上方快捷选择/,
    );
    fireEvent.change(userInput, { target: { value: "usr_missing_404" } });
    fireEvent.click(within(grantDialog).getByRole("button", { name: /确认授予岗位/ }));
    expect(
      await within(grantDialog).findByText(/未找到对应的成员账号/),
    ).toBeTruthy();
    fireEvent.change(userInput, { target: { value: "usr_fin_1" } });
    await waitFor(() => {
      expect(within(grantDialog).queryByText(/未找到对应的成员账号/)).toBeNull();
    });

    // #732: Cancel & reopen resets draft cleanly
    fireEvent.click(within(grantDialog).getByRole("button", { name: /取\s*消/ }));
    fireEvent.click(screen.getByRole("button", { name: /授予平台岗位/ }));
    const reopenedDialog = await screen.findByRole("dialog", {
      name: /授予平台预置岗位/,
    });
    await waitFor(() => {
      expect(
        (within(reopenedDialog).getByPlaceholderText(/点击上方快捷选择/) as HTMLInputElement)
          .value,
      ).toBe("");
    });
    const reopenedCheckboxes = within(reopenedDialog).getAllByRole("checkbox");
    expect((reopenedCheckboxes[0] as HTMLInputElement).checked).toBe(false);
    expect((reopenedCheckboxes[1] as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(reopenedDialog).getByRole("button", { name: /取\s*消/ }));

    // #731: Platform "分配角色成员" locks scope to PLATFORM (no "指定商家" dead-end option)
    fireEvent.click(screen.getByRole("button", { name: /分配角色成员/ }));
    expect(await screen.findByText("适用范围")).toBeTruthy();
    const bindModal = screen
      .getByText("适用范围")
      .closest(".ant-modal") as HTMLElement;
    expect(bindModal).toBeTruthy();
    expect(within(bindModal).queryByText("指定商家")).toBeNull();
    const scopeCombobox = within(bindModal).getAllByRole("combobox")[0];
    expect((scopeCombobox as HTMLInputElement).disabled).toBe(true);
  });

  it("#734/#733/#736: merchant permissions shows real shop name in table & read-only shop name in modal, excludes owner/disabled from quick-picks", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=roles")) {
        return Response.json({
          data: {
            items: [
              {
                id: "CATALOG",
                code: "CATALOG",
                name: "商品运营",
                scopeType: "MERCHANT",
                scopeId: "mer_self_001",
                permissions: ["merchant.wholesale.create"],
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=roleBindings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "rb_cat_1",
                ownerId: "usr_staff_cat",
                _ownerLogin: "cat_operator",
                _ownerStatus: "ACTIVE",
                roleId: "CATALOG",
                scopeType: "MERCHANT",
                scopeId: "mer_self_001",
                enabled: true,
              },
              {
                id: "rb_cat_dis",
                ownerId: "usr_staff_dis",
                _ownerLogin: "m09_disabled_staff",
                _ownerStatus: "DISABLED",
                roleId: "CATALOG",
                scopeType: "MERCHANT",
                scopeId: "mer_self_001",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: {} });
    });

    renderWithProviders(
      <PermissionsPage
        isPlatform={false}
        access={makeMerchantAccess("ACTIVE")}
        liveUser={makeMerchantUser("ACTIVE")}
        merchantId="mer_self_001"
        merchantState="ACTIVE"
        onNotify={vi.fn()}
      />,
      "merchant",
    );

    // #734: Table shows real shop name instead of generic "指定店铺"
    expect(
      (await screen.findAllByText("易富路自营供应链中心")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("指定店铺")).toBeNull();

    // Filter by real shop name matches rows
    const filterInput = screen.getByLabelText("筛选已授权成员与角色绑定");
    fireEvent.change(filterInput, { target: { value: "易富路自营供应链中心" } });
    expect(screen.getByText("cat_operator")).toBeTruthy();

    // #736: RoleEditorDrawer uses unified ROLE_CODE_LABEL ("商品与报价专员") instead of raw "商品运营"
    fireEvent.click(screen.getByRole("button", { name: /查看权限/ }));
    expect(
      await screen.findByText(/岗位权限矩阵 · 商品与报价专员/),
    ).toBeTruthy();
    const closeBtns = screen.getAllByRole("button", { name: /关\s*闭/ });
    fireEvent.click(closeBtns[closeBtns.length - 1]);

    // #734/#733: Open bind modal -> shows read-only shop name (not editable raw mer_*), excludes owner & disabled staff
    fireEvent.click(screen.getByRole("button", { name: /分配角色成员/ }));
    expect(await screen.findByText("适用范围")).toBeTruthy();
    const bindDialog = screen
      .getByText("适用范围")
      .closest(".ant-modal") as HTMLElement;
    expect(bindDialog).toBeTruthy();
    const shopInput = within(bindDialog).getByDisplayValue(
      "易富路自营供应链中心",
    ) as HTMLInputElement;
    expect(shopInput.disabled).toBe(true);
    expect(within(bindDialog).queryByDisplayValue("mer_self_001")).toBeNull();
    expect(within(bindDialog).queryByText(/demo_seller_self/)).toBeNull();
    expect(within(bindDialog).queryByText(/m09_disabled_staff/)).toBeNull();
    expect(within(bindDialog).getByText(/cat_operator/)).toBeTruthy();
  });

  it("#735: SUSPENDED merchant disables assign buttons while keeping unbind enabled, and cold-load 500 renders single error without fake empty table", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=roles")) {
        return Response.json({
          data: {
            items: [
              {
                id: "CATALOG",
                code: "CATALOG",
                name: "商品运营",
                scopeType: "MERCHANT",
                scopeId: "mer_self_001",
                permissions: ["merchant.wholesale.create"],
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=roleBindings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "rb_cat_1",
                ownerId: "usr_staff_cat",
                _ownerLogin: "cat_operator",
                _ownerStatus: "ACTIVE",
                roleId: "CATALOG",
                scopeType: "MERCHANT",
                scopeId: "mer_self_001",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: {} });
    });

    renderWithProviders(
      <PermissionsPage
        isPlatform={false}
        access={makeMerchantAccess("ACTIVE")}
        liveUser={makeMerchantUser("SUSPENDED")}
        merchantId="mer_self_001"
        merchantState="SUSPENDED"
        onNotify={vi.fn()}
      />,
      "merchant",
    );

    expect(await screen.findByText("cat_operator")).toBeTruthy();
    const topAssignBtn = screen.getByRole("button", {
      name: /分配角色成员/,
    }) as HTMLButtonElement;
    const cardAssignBtn = screen.getByRole("button", {
      name: /分配成员/,
    }) as HTMLButtonElement;
    const unbindBtn = screen.getByRole("button", {
      name: /解除绑定/,
    }) as HTMLButtonElement;
    expect(topAssignBtn.disabled).toBe(true);
    expect(cardAssignBtn.disabled).toBe(true);
    expect(unbindBtn.disabled).toBe(false);

    // Cold-load 500: single error alert, zero fake "暂无角色绑定记录"
    cleanup();
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=roleBindings")) {
        return Response.json(
          { code: "INTERNAL_ERROR", message: "boom 500" },
          { status: 500 },
        );
      }
      if (url.includes("view=roles")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    renderWithProviders(
      <PermissionsPage
        isPlatform={false}
        access={makeMerchantAccess("ACTIVE")}
        liveUser={makeMerchantUser("ACTIVE")}
        merchantId="mer_self_001"
        merchantState="ACTIVE"
        onNotify={vi.fn()}
      />,
      "merchant",
    );

    expect(await screen.findByText("成员绑定读取失败")).toBeTruthy();
    expect(screen.queryByText("权限与角色数据加载失败")).toBeNull();
    expect(screen.queryByText("暂无角色绑定记录")).toBeNull();
    // #736: Owner fallback session card displays "企业主账号（全量权限）"
    expect(screen.getByText("企业主账号（全量权限）")).toBeTruthy();
  });
});
