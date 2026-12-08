import { SUPPLIER_NAV_GROUPS as navGroups, getSupplierPageMeta } from "../domain/navigation";
import { type AccessContext, ANONYMOUS_ACCESS } from "../domain/accessControl";
import { pickPreferredMerchant } from "../domain/merchantEntry";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../services/api";
import type { LiveUser, Order, Product, Section, ToastMessage, Workspace } from "../types";
import { MerchantResubmitModal } from "./MerchantResubmitModal";
import { Avatar, Icon, QuickSearchBar, canSeeSection } from "./ui";

const sellerTypeBadgeLabel: Record<string, { label: string; tone: string }> = {
  SELF_OPERATED: { label: "自营", tone: "orange" },
  FACTORY: { label: "工厂", tone: "blue" },
  MERCHANT: { label: "商家", tone: "green" },
};

const merchantStateText: Record<string, string> = {
  APPLIED: "您的商家入驻正在等待平台审核，审核通过后店铺与商品即可公开销售。",
  SUSPENDED: "当前店铺已暂停营业，请联系平台运营恢复。",
  REJECTED: "商家入驻申请未通过，请核对资料后重新提交。",
};

const merchantOptionSuffix = (state?: string): string => {
  if (!state || state === "ACTIVE") return "";
  if (state === "SUSPENDED") return "（已暂停）";
  if (state === "APPLIED") return "（待审核）";
  if (state === "REJECTED") return "（已驳回）";
  return "";
};

function SupplierBrandMark() {
  return (
    <span className="supplier-brand-mark" aria-hidden="true">
      <svg viewBox="0 0 44 44">
        <rect x="4" y="4" width="36" height="36" rx="11" fill="currentColor" />
        <path
          d="M14 28V18.5L22 13l8 5.5V28h-5v-6h-6v6Z"
          fill="#fff"
          opacity=".96"
        />
      </svg>
    </span>
  );
}

export function SupplierShell({
  section,
  access = ANONYMOUS_ACCESS,
  merchantName = "商家工作台",
  merchantState,
  merchantOwner = false,
  sellerType,
  merchants,
  selectedMerchantId,
  onSelectMerchant,
  onMerchantResubmitted,
  onNotify,
  userName = "商家账号",
  userRoleLabel = "商家成员",
  pendingOrderCount,
  products,
  orders,
  availableWorkspaces = ["merchant"],
  onWorkspaceChange,
  onSectionChange,
  onLogout,
  children,
}: {
  section: Section;
  access?: AccessContext;
  merchantName?: string;
  merchantState?: string;
  merchantOwner?: boolean;
  sellerType?: string;
  merchants?: Array<{ id: string; name: string; state?: string }>;
  selectedMerchantId?: string;
  onSelectMerchant?: (merchantId: string) => void;
  onMerchantResubmitted?: (updatedUser: LiveUser) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  userName?: string;
  userRoleLabel?: string;
  pendingOrderCount?: number;
  products?: Product[];
  orders?: Order[];
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: Section) => void;
  onLogout?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [resubmitOpen, setResubmitOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const meta = getSupplierPageMeta(section);
  const sellerBadge = sellerType ? sellerTypeBadgeLabel[sellerType] : undefined;
  const isRejected = merchantState === "REJECTED";
  const stateNotice =
    merchantState && merchantState !== "ACTIVE"
      ? (merchantStateText[merchantState] ?? "当前店铺状态待核实")
      : "";
  const showMerchantSwitcher =
    Boolean(merchants && merchants.length > 1 && onSelectMerchant);
  const activeMerchantValue =
    selectedMerchantId ?? pickPreferredMerchant(merchants)?.id ?? "";

  useEffect(() => {
    setResubmitOpen(false);
    if (!isRejected || !selectedMerchantId || !api.isLive()) {
      setRejectionReason("");
      return;
    }
    let cancelled = false;
    setRejectionReason("");
    api
      .resource<{ reason?: string }>("merchants", selectedMerchantId)
      .then((raw) => {
        if (cancelled) return;
        const text = typeof raw?.reason === "string" ? raw.reason.trim() : "";
        setRejectionReason(text);
      })
      .catch(() => {
        if (!cancelled) setRejectionReason("");
      });
    return () => {
      cancelled = true;
    };
  }, [isRejected, selectedMerchantId]);

  return (
    <div className={`supplier-shell ${mobileOpen ? "is-mobile-open" : ""}`}>
      <aside className="supplier-sidebar">
        <div className="supplier-brand">
          <SupplierBrandMark />
          <span>
            <b>易富路</b>
            <small>商家工作台</small>
          </span>
          <button
            type="button"
            className="supplier-side-close"
            onClick={() => setMobileOpen(false)}
            aria-label="关闭导航"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        {showMerchantSwitcher && merchants && onSelectMerchant && (
          <div className="supplier-shop-switcher">
            <label className="supplier-shop-switcher-box">
              <Icon name="shop" size={15} />
              <select
                value={activeMerchantValue}
                onChange={(event) => onSelectMerchant(event.target.value)}
                aria-label="切换当前经营店铺"
              >
                {merchants.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {shop.name}
                    {merchantOptionSuffix(shop.state)}
                  </option>
                ))}
              </select>
              <Icon name="down" size={13} />
            </label>
          </div>
        )}
        <nav className="supplier-nav" aria-label="商家工作台导航">
          {navGroups.map((group, groupIndex) => {
            const items = group.items.filter((item) =>
              canSeeSection("merchant", item.section, access),
            );
            if (items.length === 0) return null;
            return (
              <div className="supplier-nav-group" key={group.label ?? groupIndex}>
                {group.label && <span>{group.label}</span>}
                {items.map((item) => (
                  <button
                    type="button"
                    key={item.section}
                    className={item.section === section ? "is-active" : ""}
                    onClick={() => {
                      onSectionChange(item.section);
                      setMobileOpen(false);
                    }}
                  >
                    <Icon name={item.icon} size={18} />
                    <b>{item.label}</b>
                    {item.badge &&
                      typeof pendingOrderCount === "number" &&
                      pendingOrderCount > 0 && <em>{pendingOrderCount}</em>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="supplier-side-footer">
          <div className="supplier-side-user">
            <Avatar text={merchantName || userName} />
            <span>
              <b>{merchantName}</b>
              <small>{userRoleLabel}</small>
            </span>
          </div>
        </div>
      </aside>
      <div className="supplier-body">
        <header className="supplier-topbar">
          <button
            type="button"
            className="supplier-mobile-menu"
            onClick={() => setMobileOpen(true)}
            aria-label="打开导航"
          >
            <Icon name="grid" size={20} />
          </button>
          <div className="supplier-breadcrumb">
            <span>{meta.parent}</span>
            <i>/</i>
            <b>{meta.title}</b>
          </div>
          <div className="supplier-top-actions">
            <QuickSearchBar
              workspace="merchant"
              access={access}
              products={products}
              orders={orders}
              onNavigate={(next) => {
                if (next !== "finance") onSectionChange(next);
              }}
              className="supplier-quick-search"
            />
            <a href="#market" className="storefront-jump-link is-merchant">
              <Icon name="cart" size={15} />
              <span>逛采购商城</span>
            </a>
            {sellerBadge && (
              <span
                className={`supplier-status-pill tone-${sellerBadge.tone}`}
                title="卖家类型"
              >
                {sellerBadge.label}
              </span>
            )}
            {availableWorkspaces.length > 1 && (
              <label className="supplier-company-select">
                <span>商家工作台</span>
                <select
                  value="merchant"
                  aria-label="切换工作空间"
                  onChange={(event) =>
                    onWorkspaceChange(event.target.value as Workspace)
                  }
                >
                  <option value="merchant">商家工作台</option>
                  {availableWorkspaces.includes("platform") && (
                    <option value="platform">平台管理端</option>
                  )}
                  {availableWorkspaces.includes("supplier") && (
                    <option value="supplier">代发门户</option>
                  )}
                  {availableWorkspaces.includes("buyer") && (
                    <option value="buyer">采购商城</option>
                  )}
                </select>
                <Icon name="down" size={13} />
              </label>
            )}
            {onLogout && (
              <button
                type="button"
                className="supplier-outline-button supplier-logout-btn"
                onClick={onLogout}
              >
                <Icon name="logout" size={15} />
                退出登录
              </button>
            )}
          </div>
        </header>
        <main className="supplier-main">
          {stateNotice && (
            <div
              className={`supplier-api-gap-banner supplier-state-banner${isRejected ? " is-rejected" : ""}`}
            >
              <Icon name="alert" size={16} />
              <div className="supplier-state-banner-body">
                <span>{stateNotice}</span>
                {isRejected && rejectionReason && (
                  <p className="supplier-state-banner-reason">
                    审核意见：{rejectionReason}
                  </p>
                )}
                {isRejected && !merchantOwner && (
                  <p className="supplier-state-banner-hint">
                    请联系店铺主账号修改并重新提交资料
                  </p>
                )}
              </div>
              {isRejected && merchantOwner && selectedMerchantId && api.isLive() && (
                <button
                  type="button"
                  className="supplier-outline-button supplier-state-banner-cta"
                  onClick={() => setResubmitOpen(true)}
                >
                  修改并重新提交资料
                </button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>
      {isRejected && merchantOwner && selectedMerchantId && (
        <MerchantResubmitModal
          open={resubmitOpen}
          merchantId={selectedMerchantId}
          merchantName={merchantName}
          onClose={() => setResubmitOpen(false)}
          onApplied={(updatedUser) => {
            setResubmitOpen(false);
            onMerchantResubmitted?.(updatedUser);
          }}
          onNotify={onNotify ?? (() => undefined)}
        />
      )}
      {mobileOpen && (
        <button
          type="button"
          className="supplier-mobile-scrim"
          onClick={() => setMobileOpen(false)}
          aria-label="关闭导航遮罩"
        />
      )}
      <span className="supplier-company-name" aria-hidden="true">
        {merchantName}
      </span>
    </div>
  );
}
