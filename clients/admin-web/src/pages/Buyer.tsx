import { useEffect, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  CategoryOption,
  LiveUser,
  Product,
  ToastMessage,
  Workspace,
} from "../types";
import { categoryNameOf } from "./storefront/storefrontFormat";
import { translateStorefrontError } from "./storefront/storefrontApi";
import { SfIcon } from "./storefront/StorefrontIcons";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setMode(initialMode);
    setError("");
  }, [initialMode]);

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setError("");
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
        setError("为了保护交易安全，密码请至少设置 12 位");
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
          <strong>易富路 · 批发清仓网</strong>
          <small>
            {headingContext === "storefront"
              ? "一个账号通用采购进货与商家经营"
              : "商家中心与平台运营工作台"}
          </small>
        </div>
      </div>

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
          <input
            type="password"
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
        </label>

        {mode === "register" && (
          <label className="sf-auth-field">
            <span>确认登录密码</span>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
              placeholder="请再次输入密码"
            />
          </label>
        )}

        {error && <div className="sf-inline-alert">{error}</div>}

        <button
          type="submit"
          className="sf-btn sf-btn-primary sf-btn-block sf-auth-submit"
          disabled={busy}
        >
          {busy
            ? mode === "register"
              ? "正在创建账号…"
              : "正在安全登录…"
            : mode === "register"
              ? "立即免费注册"
              : "立即登录"}
        </button>
      </form>

      {onGoStorefront && (
        <div className="sf-auth-foot-link">
          <button
            type="button"
            className="sf-link-btn"
            onClick={onGoStorefront}
          >
            先不登录，直接逛源头批发与清仓大市场 &gt;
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

function MerchantApplyFormCore({
  onApplied,
  onNotify,
}: {
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [legalName, setLegalName] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    "GENERAL",
  ]);
  const [qualificationFile, setQualificationFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .loadCategories()
      .then((items) => {
        if (items.length > 0) {
          setCategories(items);
          setSelectedCategories([items[0].code]);
        }
      })
      .catch(() => undefined);
  }, []);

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
    if (!legalName.trim()) {
      setError("请填写营业执照上的企业或个体工商户名称");
      return;
    }
    if (selectedCategories.length === 0) {
      setError("请至少勾选一个主营商品类目");
      return;
    }
    if (!qualificationFile) {
      setError("请上传清晰的营业执照或主体资质照片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const proof = await api.uploadEvidence(
        qualificationFile,
        "QUALIFICATION",
      );
      await api.runCommand("merchant.apply", {
        legalName: legalName.trim(),
        qualificationRef: proof.id,
        categories: selectedCategories,
      });
      const updatedUser = await api.me();
      onNotify("开店入驻资料已提交，平台审核通过后即可上架供货", "success");
      onApplied(updatedUser);
    } catch (cause) {
      setError(translateStorefrontError(cause, "提交开店申请失败，请稍后重试"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sf-apply-form" onSubmit={handleSubmit}>
      <label className="sf-auth-field">
        <span>企业或个体工商户名称 *</span>
        <input
          value={legalName}
          onChange={(e) => setLegalName(e.target.value)}
          placeholder="例如：金华精工塑料包装制品厂"
          required
        />
      </label>

      <div className="sf-auth-field">
        <span>选择主营类目（可多选）*</span>
        <div className="sf-apply-cats">
          {availableCategories.map((cat) => {
            const active = selectedCategories.includes(cat.code);
            return (
              <label
                key={cat.code}
                className={`sf-apply-cat-chip ${active ? "is-checked" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => toggleCategory(cat.code)}
                />
                <span>{categoryNameOf(cat.code, availableCategories)}</span>
              </label>
            );
          })}
        </div>
      </div>

      <label className="sf-auth-field">
        <span>上传营业执照照片（JPG/PNG，不超过 2MB）*</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => setQualificationFile(e.target.files?.[0] ?? null)}
          required
        />
      </label>

      {error && <div className="sf-inline-alert">{error}</div>}

      <button
        type="submit"
        className="sf-btn sf-btn-primary sf-btn-block"
        disabled={busy}
      >
        {busy ? "正在提交入驻资料…" : "提交免费开店申请"}
      </button>
    </form>
  );
}

export function StorefrontOpenShopModal({
  open,
  onClose,
  onApplied,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  if (!open) return null;
  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal"
        role="dialog"
        aria-modal="true"
        aria-label="免费申请开店"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>源头工厂 / 批发商家免费入驻开店</h3>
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
          <p className="sf-modal-subtext">
            提交主体营业执照即可零门槛入驻易富路批发与清仓双频道，审核通过后立享商品发布与客户询盘能力。
          </p>
          <MerchantApplyFormCore onApplied={onApplied} onNotify={onNotify} />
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
          onGoStorefront={
            onGoStorefront ??
            (() => {
              window.location.hash = "#market";
            })
          }
        />
      </div>
    </div>
  );
}

export function LiveOnboarding({
  user,
  onRefreshUser,
  onLogout,
  onNotify,
  onGoStorefront,
}: {
  user: LiveUser;
  onRefreshUser: (next: LiveUser) => void;
  onLogout: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onGoStorefront?: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);

  const refreshAccess = async () => {
    setRefreshing(true);
    try {
      const next = await api.me();
      onRefreshUser(next);
      if (!next.permissions?.length && !next.merchants?.length) {
        onNotify("当前账号尚未开通卖家店铺，可直接去商城采购或提交开店资料", "info");
      }
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "状态刷新失败"), "warning");
    } finally {
      setRefreshing(false);
    }
  };

  const copyAccountId = () => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(user.id);
    }
    onNotify("员工授权识别码已复制，可发送给店铺或平台管理员", "success");
  };

  return (
    <div className="sf-standalone-auth">
      <div className="sf-standalone-card sf-standalone-onboarding">
        <div className="sf-onboarding-top">
          <div className="sf-auth-brand">
            <span className="sf-brand-mark">易</span>
            <div>
              <strong>欢迎您，{user.login}</strong>
              <small>采购进货立即可用 · 供货开店在线申请</small>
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

        <div className="sf-onboarding-market-cta">
          <div>
            <b>想要进货采购或捡漏清仓好货？</b>
            <p>您的买家权限已自动就绪，现在即可前往大市场选购商品、查看进货单与自提码。</p>
          </div>
          <button
            type="button"
            className="sf-btn sf-btn-primary"
            onClick={
              onGoStorefront ??
              (() => {
                window.location.hash = "#market";
              })
            }
          >
            前往采购商城
          </button>
        </div>

        <div className="sf-onboarding-staff-bar">
          <span>如果是企业员工需要管理员分配后台岗位：</span>
          <div className="sf-onboarding-staff-btns">
            <button
              type="button"
              className="sf-btn sf-btn-outline sf-btn-sm"
              onClick={copyAccountId}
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

        <div className="sf-onboarding-apply-section">
          <h2>申请免费入驻成为供货商家</h2>
          <MerchantApplyFormCore onApplied={onRefreshUser} onNotify={onNotify} />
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
          <h1>易富路批发与清仓商城（本地演示数据）</h1>
          <button
            type="button"
            className="sf-btn sf-btn-outline sf-btn-sm"
            onClick={() => onWorkspaceChange("merchant")}
          >
            切换商家工作台
          </button>
        </div>
        <p className="sf-shop-intro">
          共展示 {products.filter((p) => p.status === "PUBLISHED").length} 款样板货源。连接实时服务后将开启完整进货单、阶梯算价与门店自提功能。
        </p>
      </div>
    </div>
  );
}
