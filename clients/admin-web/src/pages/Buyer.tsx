import { backofficeWorkspacesForUser } from "../domain/accessControl";
import { useState } from "react";
import { api } from "../services/api";
import type {
  LiveUser,
  Product,
  ToastMessage,
  Workspace,
} from "../types";
import { copyTextToClipboard } from "../utils/clipboard";
import { translateStorefrontError } from "./storefront/storefrontApi";
import { SfIcon } from "./storefront/StorefrontIcons";
import { AuthFormCore } from "./buyer/AuthFormCore";
import { MerchantApplyFormCore } from "./buyer/MerchantApplyFormCore";

export function StorefrontAuthModal({
  open,
  initialMode = "login",
  promptText = "",
  onClose,
  onLoggedIn,
}: {
  open: boolean;
  initialMode?: "login" | "register";
  promptText?: string;
  onClose: () => void;
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
}) {
  if (!open) return null;
  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-auth-modal"
        role="dialog"
        aria-modal="true"
        aria-label="会员登录与注册"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="sf-modal-close sf-auth-close"
          onClick={onClose}
          aria-label="关闭登录窗口"
        >
          <SfIcon name="close" size={19} />
        </button>
        {promptText && <div className="sf-auth-prompt">{promptText}</div>}
        <AuthFormCore
          initialMode={initialMode}
          headingContext="storefront"
          onLoggedIn={onLoggedIn}
        />
      </div>
    </div>
  );
}

export function StorefrontOpenShopModal({
  open,
  user = null,
  onClose,
  onApplied,
  onNotify,
}: {
  open: boolean;
  user?: LiveUser | null;
  onClose: () => void;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  if (!open) return null;
  const rejectedMerchant =
    user?.merchants?.find((m) => m.state === "REJECTED" && m.owner) ??
    user?.merchants?.find((m) => m.state === "REJECTED");

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal"
        role="dialog"
        aria-modal="true"
        aria-label={rejectedMerchant ? "重新提交开店审核" : "免费申请开店"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>
            {rejectedMerchant
              ? "修改并重新提交开店申请"
              : "源头工厂 / 批发商家免费入驻"}
          </h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭开店申请窗口"
          >
            <SfIcon name="close" size={18} />
          </button>
        </div>
        <div className="sf-compact-modal-body">
          <MerchantApplyFormCore
            rejectedMerchantId={rejectedMerchant?.id}
            initialMerchantName={rejectedMerchant?.name}
            onApplied={onApplied}
            onNotify={onNotify}
          />
        </div>
      </div>
    </div>
  );
}

export function LiveLogin({
  onLoggedIn,
  onGoStorefront,
}: {
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  onGoStorefront?: () => void;
}) {
  return (
    <div className="sf-standalone-auth">
      <div className="sf-standalone-card">
        <AuthFormCore
          initialMode="login"
          headingContext="workspace"
          onLoggedIn={onLoggedIn}
          onGoStorefront={onGoStorefront}
        />
      </div>
    </div>
  );
}

export function LiveOnboarding({
  user,
  allowMerchantApply = true,
  onRefreshUser,
  onLogout,
  onNotify,
  onGoStorefront,
}: {
  user: LiveUser;
  allowMerchantApply?: boolean;
  onRefreshUser: (next: LiveUser) => void;
  onLogout: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onGoStorefront?: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [staffExpanded, setStaffExpanded] = useState(
    () => !onGoStorefront && !allowMerchantApply,
  );

  const refreshAccess = async () => {
    setRefreshing(true);
    try {
      const next = await api.me();
      onRefreshUser(next);
      if (backofficeWorkspacesForUser(next).length === 0) {
        onNotify(
          onGoStorefront && allowMerchantApply
            ? "当前账号尚未绑定后台岗位，可直接采购或提交开店申请"
            : onGoStorefront
              ? "当前账号尚未绑定后台岗位，可直接进入采购商城选购"
              : allowMerchantApply
                ? "当前账号尚未绑定后台岗位，可提交供货商家入驻申请或联系管理员授权"
                : "当前账号尚未绑定后台岗位，请将员工授权码交由管理员开通权限",
          "info",
        );
      }
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "状态刷新失败"), "warning");
    } finally {
      setRefreshing(false);
    }
  };

  const rejectedMerchant =
    user.merchants?.find((m) => m.state === "REJECTED" && m.owner) ??
    user.merchants?.find((m) => m.state === "REJECTED");
  const pendingMerchant = user.merchants?.find((m) => m.state === "APPLIED");

  const copyAccountId = async () => {
    const ok = await copyTextToClipboard(user.id);
    onNotify(
      ok
        ? "已复制员工授权识别码，请发送给企业管理员"
        : "当前浏览器限制自动复制，请手动选中复制",
      ok ? "success" : "warning",
    );
  };

  return (
    <div className="sf-standalone-auth">
      <div className="sf-standalone-card sf-standalone-onboarding">
        <div className="sf-onboarding-top">
          <div className="sf-auth-brand">
            <span className="sf-brand-mark">易</span>
            <div>
              <strong>您好，{user.login}</strong>
              <small>
                {onGoStorefront || allowMerchantApply
                  ? "企业采购立即可用 · 商家供货在线入驻"
                  : "直营业务工作台 · 内部岗位授权开通"}
              </small>
            </div>
          </div>
          <button
            type="button"
            className="sf-btn sf-btn-ghost sf-btn-sm"
            onClick={onLogout}
          >
            退出账号
          </button>
        </div>

        {onGoStorefront && (
          <div className="sf-onboarding-market-cta">
            <div>
              <b>前往批发与清仓采购商城</b>
              <p>支持多规格批量加购、阶梯批价与门店免费自提。</p>
            </div>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={onGoStorefront}
            >
              进入采购商城
            </button>
          </div>
        )}

        {(allowMerchantApply || pendingMerchant || rejectedMerchant) && (
          <div className="sf-onboarding-apply-section">
            <h2>
              {pendingMerchant
                ? "商家入驻审核处理中"
                : rejectedMerchant && allowMerchantApply
                  ? "重新提交供货商家入驻审核"
                  : rejectedMerchant
                    ? "供货商家入驻申请状态"
                    : "免费入驻成为供货商家"}
            </h2>
            {pendingMerchant ? (
              <div className="sf-inline-notice">
                主体「{pendingMerchant.name}」的入驻申请正在等待平台审核，点击下方“刷新岗位状态”可同步最新审核进度。
              </div>
            ) : !allowMerchantApply && rejectedMerchant ? (
              <div className="sf-inline-notice">
                主体「{rejectedMerchant.name}」的入驻申请未通过审核；当前环境仅开放平台自营供货模式，暂不支持重新提交入驻申请。
              </div>
            ) : (
              <MerchantApplyFormCore
                rejectedMerchantId={rejectedMerchant?.id}
                initialMerchantName={rejectedMerchant?.name}
                onApplied={onRefreshUser}
                onNotify={onNotify}
              />
            )}
          </div>
        )}

        {!onGoStorefront && !allowMerchantApply && (
          <div className="sf-inline-notice">
            当前环境仅开放平台自营供货模式与微信小程序买家端。若您是企业内部员工，请复制下方员工授权码交由管理员开通后台岗位权限。
          </div>
        )}

        <div className="sf-onboarding-staff-collapse">
          <button
            type="button"
            className="sf-onboarding-staff-toggle"
            onClick={() => setStaffExpanded((prev) => !prev)}
          >
            <span>我是企业内部员工，需管理员授权后台岗位 &gt;</span>
          </button>
          {staffExpanded && (
            <div className="sf-onboarding-staff-bar">
              <span>
                员工授权码：<code className="sf-staff-id-code">{user.id}</code>
              </span>
              <div className="sf-onboarding-staff-btns">
                <button
                  type="button"
                  className="sf-btn sf-btn-outline sf-btn-sm"
                  onClick={() => void copyAccountId()}
                >
                  <SfIcon name="copy" size={14} />
                  复制员工授权码
                </button>
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost sf-btn-sm"
                  disabled={refreshing}
                  onClick={() => void refreshAccess()}
                >
                  <SfIcon name="refresh" size={14} />
                  {refreshing ? "正在检查…" : "刷新岗位状态"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function BuyerApp({
  products,
  onWorkspaceChange,
}: {
  products: Product[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  return (
    <div className="sf-offline-preview sf-container">
      <div className="sf-shop-hero-card">
        <div className="sf-shop-title-row">
          <h1>易富路批发与清仓商城</h1>
          <button
            type="button"
            className="sf-btn sf-btn-outline sf-btn-sm"
            onClick={() => onWorkspaceChange("merchant")}
          >
            切换商家工作台
          </button>
        </div>
        <p className="sf-shop-intro">
          当前展示 {products.filter((p) => p.status === "PUBLISHED").length} 款在售货源。
        </p>
      </div>
    </div>
  );
}
