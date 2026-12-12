import { useEffect, useState } from "react";
import { CopyOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Modal, Space } from "antd";
import { ConsoleThemeProvider } from "../../components/theme/ConsoleThemeProvider";
import { backofficeWorkspacesForUser } from "../../domain/accessControl";
import { resolveMerchantEntry } from "../../domain/merchantEntry";
import { api } from "../../services/api";
import type { LiveUser, Product, ToastMessage, Workspace } from "../../types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { translateStorefrontError } from "../storefront/storefrontApi";
import { AuthFormCore } from "./AuthFormCore";
import { MerchantApplyFormCore } from "./MerchantApplyFormCore";

export function StorefrontAuthModalView({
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
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) setSubmitting(false);
  }, [open]);

  return (
    <ConsoleThemeProvider surface="merchant">
      <Modal
        open={open}
        title="会员登录与注册"
        closable={!submitting}
        mask={{ closable: !submitting }}
        keyboard={!submitting}
        onCancel={() => {
          if (!submitting) onClose();
        }}
        footer={null}
        width={440}
        destroyOnHidden
      >
        <div className="space-y-3 pt-1">
          {promptText && <Alert type="info" showIcon title={promptText} />}
          <AuthFormCore
            initialMode={initialMode}
            headingContext="storefront"
            onLoggedIn={onLoggedIn}
            onSubmittingChange={setSubmitting}
          />
        </div>
      </Modal>
    </ConsoleThemeProvider>
  );
}

export function StorefrontOpenShopModalView({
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
  const [submitting, setSubmitting] = useState(false);
  const rejectedMerchant = resolveMerchantEntry(user).ownerRejectedMerchant;

  useEffect(() => {
    if (!open) setSubmitting(false);
  }, [open]);

  return (
    <ConsoleThemeProvider surface="merchant">
      <Modal
        open={open}
        title={
          rejectedMerchant
            ? "修改并重新提交开店申请"
            : "源头工厂 / 批发商家免费入驻"
        }
        closable={!submitting}
        mask={{ closable: !submitting }}
        keyboard={!submitting}
        onCancel={() => {
          if (!submitting) onClose();
        }}
        footer={null}
        width={520}
        destroyOnHidden
      >
        <div className="pt-1">
          <MerchantApplyFormCore
            rejectedMerchantId={rejectedMerchant?.id}
            initialMerchantName={rejectedMerchant?.name}
            onApplied={onApplied}
            onNotify={onNotify}
            onSubmittingChange={setSubmitting}
          />
        </div>
      </Modal>
    </ConsoleThemeProvider>
  );
}

export function LiveLoginView({
  onLoggedIn,
  onGoStorefront,
}: {
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  onGoStorefront?: () => void;
}) {
  return (
    <ConsoleThemeProvider surface="merchant">
      <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
        <Card className="w-full max-w-md border-line shadow-card">
          <AuthFormCore
            initialMode="login"
            headingContext="workspace"
            onLoggedIn={onLoggedIn}
            onGoStorefront={onGoStorefront}
          />
        </Card>
      </div>
    </ConsoleThemeProvider>
  );
}

export function LiveOnboardingView({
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

  const rejectedMerchant = resolveMerchantEntry(user).ownerRejectedMerchant;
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
    <ConsoleThemeProvider surface="merchant">
      <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
        <Card className="w-full max-w-xl border-line shadow-card">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-merchant text-base font-bold text-white shadow-xs">
                  易
                </span>
                <div>
                  <strong className="block text-base font-bold text-ink-primary">
                    您好，{user.login}
                  </strong>
                  <span className="text-caption text-ink-muted">
                    {onGoStorefront || allowMerchantApply
                      ? "企业采购立即可用 · 商家供货在线入驻"
                      : "直营业务工作台 · 内部岗位授权开通"}
                  </span>
                </div>
              </div>
              <Button size="small" onClick={onLogout}>
                退出账号
              </Button>
            </div>

            {onGoStorefront && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-merchant-border bg-brand-merchant-soft p-3.5">
                <div>
                  <strong className="block text-console font-semibold text-ink-primary">
                    前往批发与清仓采购商城
                  </strong>
                  <span className="text-dense text-ink-secondary">
                    支持多规格批量加购、阶梯批价与门店免费自提。
                  </span>
                </div>
                <Button type="primary" onClick={onGoStorefront}>
                  进入采购商城
                </Button>
              </div>
            )}

            {(allowMerchantApply || pendingMerchant || rejectedMerchant) && (
              <div className="space-y-3">
                <h2 className="m-0 text-base font-bold text-ink-primary">
                  {pendingMerchant
                    ? "商家入驻审核处理中"
                    : rejectedMerchant && allowMerchantApply
                      ? "重新提交供货商家入驻审核"
                      : rejectedMerchant
                        ? "供货商家入驻申请状态"
                        : "免费入驻成为供货商家"}
                </h2>
                {pendingMerchant ? (
                  <Alert
                    type="info"
                    showIcon
                    title={`主体「${pendingMerchant.name}」的入驻申请正在等待平台审核，点击下方“刷新岗位状态”可同步最新审核进度。`}
                  />
                ) : !allowMerchantApply && rejectedMerchant ? (
                  <Alert
                    type="warning"
                    showIcon
                    title={`主体「${rejectedMerchant.name}」的入驻申请未通过审核；当前环境仅开放平台自营供货模式，暂不支持重新提交入驻申请。`}
                  />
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
              <Alert
                type="info"
                showIcon
                title="当前环境仅开放平台自营供货模式与微信小程序买家端。若您是企业内部员工，请复制下方员工授权码交由管理员开通后台岗位权限。"
              />
            )}

            <div className="border-t border-line pt-3">
              <Button
                type="link"
                size="small"
                className="h-auto p-0 text-dense"
                onClick={() => setStaffExpanded((prev) => !prev)}
              >
                我是企业内部员工，需管理员授权后台岗位 &gt;
              </Button>
              {staffExpanded && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas-subtle px-3 py-2.5 text-dense">
                  <span>
                    员工授权码：
                    <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-ink-primary">
                      {user.id}
                    </code>
                  </span>
                  <Space size={6}>
                    <Button
                      size="small"
                      icon={<CopyOutlined />}
                      onClick={() => void copyAccountId()}
                    >
                      复制员工授权码
                    </Button>
                    <Button
                      size="small"
                      icon={<ReloadOutlined />}
                      loading={refreshing}
                      onClick={() => void refreshAccess()}
                    >
                      刷新岗位状态
                    </Button>
                  </Space>
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>
    </ConsoleThemeProvider>
  );
}

export function BuyerAppView({
  products,
  onWorkspaceChange,
}: {
  products: Product[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  return (
    <ConsoleThemeProvider surface="merchant">
      <div className="p-6">
        <Card className="border-line shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="m-0 text-lg font-bold text-ink-primary">
                易富路批发与清仓商城
              </h1>
              <p className="mt-1 mb-0 text-dense text-ink-muted">
                当前展示{" "}
                {products.filter((p) => p.status === "PUBLISHED").length}{" "}
                款在售货源。
              </p>
            </div>
            <Button onClick={() => onWorkspaceChange("merchant")}>
              切换商家工作台
            </Button>
          </div>
        </Card>
      </div>
    </ConsoleThemeProvider>
  );
}
