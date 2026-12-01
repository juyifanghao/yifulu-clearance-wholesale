import { backofficeWorkspacesForUser } from "../domain/accessControl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  CategoryOption,
  HealthStatus,
  LiveUser,
  Product,
  ToastMessage,
  Workspace,
} from "../types";
import { copyTextToClipboard } from "../utils/clipboard";
import { categoryNameOf } from "./storefront/storefrontFormat";
import { translateStorefrontError } from "./storefront/storefrontApi";
import { SfIcon } from "./storefront/StorefrontIcons";
import { SingleImageUploadCard } from "./storefront/StorefrontWidgets";

const DEMO_QUICK_LOGINS: Array<{ login: string; role: string }> = [
  { login: "demo_buyer_shop", role: "门店买家" },
  { login: "demo_buyer_personal", role: "个体买家" },
  { login: "demo_seller_self", role: "自营卖家" },
  { login: "demo_seller_factory", role: "源头工厂" },
  { login: "demo_supplier_partner", role: "合作代发商" },
  { login: "market_admin", role: "平台管理" },
];

function createDemoBuyerCredentials(): { login: string; password: string } {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alnum = "abcdefghjkmnpqrstuvwxyz23456789";
  let suffix = "";
  for (let i = 0; i < 4; i += 1) {
    suffix += alnum[bytes[i] % alnum.length];
  }
  let secret = "YfBuyer9_";
  for (let i = 4; i < 12; i += 1) {
    secret += alnum[bytes[i] % alnum.length];
  }
  return {
    login: `buyer_demo_${suffix}`,
    password: secret,
  };
}

function AuthFormCore({
  initialMode = "login",
  headingContext = "storefront",
  onLoggedIn,
  onGoStorefront,
}: {
  initialMode?: "login" | "register";
  headingContext?: "storefront" | "workspace";
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  onGoStorefront?: () => void;
}) {
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [instantBusy, setInstantBusy] = useState(false);
  const [error, setError] = useState("");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [showQuickAccounts, setShowQuickAccounts] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError("");
  }, [initialMode]);

  useEffect(() => {
    if (!api.isLive()) return;
    api
      .health()
      .then(setHealth)
      .catch(() => undefined);
  }, []);

  const isDemoEnv = health?.liveMode === false;

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setError("");
  };

  const handleInstantDemoBuyer = async () => {
    setError("");
    setInstantBusy(true);
    try {
      const creds = createDemoBuyerCredentials();
      await api.register(creds.login, creds.password);
      onLoggedIn(await api.me(), true);
    } catch (cause) {
      setError(translateStorefrontError(cause, "生成体验账号失败，请重试"));
    } finally {
      setInstantBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = login.trim().toLowerCase();
    if (mode === "register") {
      if (
        !/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(normalized) ||
        normalized.startsWith("wx_")
      ) {
        setError("账号名请使用 3~80 位字母、数字或下划线");
        return;
      }
      if (password.length < 12) {
        setError("密码请至少设置 12 位字符");
        return;
      }
      if (password !== confirmPassword) {
        setError("两次输入的密码不一致，请核对后再试");
        return;
      }
    }
    setError("");
    setBusy(true);
    try {
      if (mode === "register") {
        await api.register(normalized, password);
        onLoggedIn(await api.me(), true);
      } else {
        await api.login(normalized, password);
        onLoggedIn(await api.me(), false);
      }
    } catch (cause) {
      setError(
        translateStorefrontError(
          cause,
          mode === "register"
            ? "注册未能完成，请检查账号名称和密码长度"
            : "账号或密码不正确，请重新输入",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sf-auth-card-inner">
      <div className="sf-auth-brand">
        <span className="sf-brand-mark">易</span>
        <div>
          <strong>易富路 · 源头批发清仓网</strong>
          <small>
            {headingContext === "storefront"
              ? "企业集采 · 门店进货 · 尾货清仓"
              : "卖家中心与平台运营工作台"}
          </small>
        </div>
      </div>

      {isDemoEnv && headingContext === "storefront" && (
        <button
          type="button"
          className="sf-demo-instant-btn"
          disabled={busy || instantBusy}
          onClick={() => void handleInstantDemoBuyer()}
        >
          <SfIcon name="spark" size={16} />
          <span>
            {instantBusy ? "正在创建体验买家号…" : "一键生成体验买家号并登录"}
          </span>
        </button>
      )}

      <div className="sf-auth-tabs" role="tablist" aria-label="登录与注册切换">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "login"}
          className={mode === "login" ? "is-active" : ""}
          onClick={() => switchMode("login")}
        >
          会员登录
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "register"}
          className={mode === "register" ? "is-active" : ""}
          onClick={() => switchMode("register")}
        >
          免费注册
        </button>
      </div>

      <form className="sf-auth-form" onSubmit={handleSubmit}>
        <label className="sf-auth-field">
          <span>账号名</span>
          <input
            type="text"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            autoComplete="username"
            required
            placeholder={
              mode === "register"
                ? "请设置 3 位以上字母或数字账号"
                : "请输入会员账号"
            }
          />
        </label>

        <label className="sf-auth-field">
          <span>{mode === "register" ? "设置登录密码（12位以上）" : "登录密码"}</span>
          <div className="sf-pwd-input-wrap">
            <input
              ref={passwordInputRef}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                mode === "register" ? "new-password" : "current-password"
              }
              required
              placeholder={
                mode === "register" ? "请输入至少 12 位密码" : "请输入登录密码"
              }
            />
            <button
              type="button"
              className="sf-pwd-eye-btn"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
            >
              <SfIcon name={showPassword ? "eyeOff" : "eye"} size={17} />
            </button>
          </div>
        </label>

        {mode === "register" && (
          <label className="sf-auth-field">
            <span>确认登录密码</span>
            <div className="sf-pwd-input-wrap">
              <input
                type={showConfirmPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                placeholder="请再次输入密码"
              />
              <button
                type="button"
                className="sf-pwd-eye-btn"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? "隐藏确认密码" : "显示确认密码"}
              >
                <SfIcon name={showConfirmPassword ? "eyeOff" : "eye"} size={17} />
              </button>
            </div>
          </label>
        )}

        {error && <div className="sf-inline-alert">{error}</div>}

        <button
          type="submit"
          className="sf-btn sf-btn-primary sf-btn-block sf-auth-submit"
          disabled={busy || instantBusy}
        >
          {busy
            ? mode === "register"
              ? "正在注册…"
              : "正在登录…"
            : mode === "register"
              ? "立即免费注册"
              : "立即登录"}
        </button>
      </form>

      {isDemoEnv && mode === "login" && (
        <div className="sf-demo-quick-box">
          <button
            type="button"
            className="sf-demo-quick-toggle"
            onClick={() => setShowQuickAccounts((prev) => !prev)}
          >
            <span>演示角色账号快捷填入</span>
            <span>{showQuickAccounts ? "收起 ▴" : "展开 ▾"}</span>
          </button>
          {showQuickAccounts && (
            <div className="sf-demo-quick-chips">
              {DEMO_QUICK_LOGINS.map((item) => (
                <button
                  key={item.login}
                  type="button"
                  className={`sf-demo-account-chip ${login === item.login ? "is-active" : ""}`}
                  onClick={() => {
                    setLogin(item.login);
                    setError("");
                    passwordInputRef.current?.focus();
                  }}
                >
                  <b>{item.role}</b>
                  <small>{item.login}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {onGoStorefront && (
        <div className="sf-auth-foot-link">
          <button
            type="button"
            className="sf-link-btn"
            onClick={onGoStorefront}
          >
            返回源头批发与清仓采购商城 &gt;
          </button>
        </div>
      )}
    </div>
  );
}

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

interface RejectedMerchantDraft {
  id: string;
  legalName: string;
  categories: string[];
  qualificationRef: string;
  reason: string;
}

function MerchantApplyFormCore({
  rejectedMerchantId,
  initialMerchantName = "",
  onApplied,
  onNotify,
}: {
  rejectedMerchantId?: string;
  initialMerchantName?: string;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const isResubmit = Boolean(rejectedMerchantId);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [legalName, setLegalName] = useState(initialMerchantName);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    "GENERAL",
  ]);
  const [existingQualificationRef, setExistingQualificationRef] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [loadingRejected, setLoadingRejected] = useState(isResubmit);
  const [qualificationFile, setQualificationFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .loadCategories()
      .then((items) => {
        if (items.length > 0) {
          setCategories(items);
          setSelectedCategories((prev) =>
            prev.length > 0 ? prev : [items[0].code],
          );
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!rejectedMerchantId) {
      setLoadingRejected(false);
      setExistingQualificationRef("");
      setRejectReason("");
      return;
    }
    let cancelled = false;
    setLoadingRejected(true);
    api
      .resource<Partial<RejectedMerchantDraft>>("merchants", rejectedMerchantId)
      .then((raw) => {
        if (cancelled || !raw) return;
        if (typeof raw.legalName === "string" && raw.legalName.trim()) {
          setLegalName(raw.legalName.trim());
        }
        if (Array.isArray(raw.categories) && raw.categories.length > 0) {
          setSelectedCategories(
            raw.categories.filter((c): c is string => typeof c === "string"),
          );
        }
        if (typeof raw.qualificationRef === "string") {
          setExistingQualificationRef(raw.qualificationRef);
        }
        if (typeof raw.reason === "string") {
          setRejectReason(raw.reason);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingRejected(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rejectedMerchantId]);

  const availableCategories =
    categories.length > 0
      ? categories
      : [
          { code: "GENERAL", name: "日用百货" },
          { code: "HARDWARE", name: "五金工具" },
          { code: "PACKAGING", name: "包装耗材" },
          { code: "OFFICE", name: "办公文具" },
          { code: "EQUIPMENT", name: "商用设备" },
        ];

  const toggleCategory = (code: string) => {
    setSelectedCategories((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isResubmit && !legalName.trim()) {
      setError("请填写营业执照上的企业或个体工商户名称");
      return;
    }
    if (selectedCategories.length === 0) {
      setError("请至少选择一个主营商品类目");
      return;
    }
    if (!qualificationFile && !existingQualificationRef) {
      setError("请上传清晰的营业执照照片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      let qualificationRef = existingQualificationRef;
      if (qualificationFile) {
        const proof = await api.uploadEvidence(
          qualificationFile,
          "QUALIFICATION",
        );
        qualificationRef = proof.id;
      }

      if (isResubmit && rejectedMerchantId) {
        await api.runCommand("merchant.resubmit", {
          merchantId: rejectedMerchantId,
          qualificationRef,
          categories: selectedCategories,
        });
        const updatedUser = await api.me();
        onNotify("入驻资料已重新提交审核，请留意审核结果", "success");
        onApplied(updatedUser);
      } else {
        await api.runCommand("merchant.apply", {
          legalName: legalName.trim(),
          qualificationRef,
          categories: selectedCategories,
        });
        const updatedUser = await api.me();
        onNotify("开店入驻申请已提交，审核通过后即可发布商品", "success");
        onApplied(updatedUser);
      }
    } catch (cause) {
      setError(
        translateStorefrontError(
          cause,
          isResubmit ? "重新提交入驻资料失败，请稍后重试" : "提交开店申请失败，请稍后重试",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sf-apply-form" onSubmit={handleSubmit}>
      {isResubmit && (
        <div className="sf-resubmit-banner" role="status">
          <b>上次入驻申请未通过审核，请核对修改后重新提交</b>
          <p>
            {loadingRejected
              ? "正在同步审核意见…"
              : rejectReason
                ? `审核意见：${rejectReason}`
                : "请补充或更换清晰的营业执照资质并确认经营类目。"}
          </p>
        </div>
      )}

      <label className="sf-auth-field">
        <span>企业 / 个体名称 {isResubmit ? "" : "*"}</span>
        <input
          type="text"
          value={legalName}
          disabled={isResubmit}
          onChange={(e) => setLegalName(e.target.value)}
          placeholder="例如：金华精工塑料包装制品厂"
          required={!isResubmit}
        />
      </label>

      <div className="sf-auth-field">
        <span>主营商品类目（可多选）*</span>
        <div className="sf-apply-cats" role="group" aria-label="主营类目选择">
          {availableCategories.map((cat) => {
            const active = selectedCategories.includes(cat.code);
            return (
              <button
                key={cat.code}
                type="button"
                role="checkbox"
                aria-checked={active}
                className={`sf-apply-cat-chip ${active ? "is-checked" : ""}`}
                onClick={() => toggleCategory(cat.code)}
              >
                {active && <SfIcon name="check" size={13} />}
                <span>{categoryNameOf(cat.code, availableCategories)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="sf-auth-field">
        <span>
          {isResubmit
            ? "营业执照照片（选填，不上传沿用原件）"
            : "营业执照照片 *"}
        </span>
        <SingleImageUploadCard
          file={qualificationFile}
          cardClassName="sf-upload-card"
          title={
            isResubmit
              ? "点击或拖拽上传新的营业执照照片"
              : "点击或拖拽上传营业执照照片"
          }
          hint={
            isResubmit && existingQualificationRef
              ? "支持 JPG / PNG（不超过 2MB），不上传将沿用原照片"
              : "支持 JPG / PNG，不超过 2MB"
          }
          onFileChange={(f) => {
            setQualificationFile(f);
            setError("");
          }}
        />
      </div>

      {error && <div className="sf-inline-alert">{error}</div>}

      <button
        type="submit"
        className="sf-btn sf-btn-primary sf-btn-block"
        disabled={busy || loadingRejected}
      >
        {busy
          ? isResubmit
            ? "正在重新提交…"
            : "正在提交入驻申请…"
          : isResubmit
            ? "重新提交开店审核"
            : "提交免费开店申请"}
      </button>
    </form>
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
