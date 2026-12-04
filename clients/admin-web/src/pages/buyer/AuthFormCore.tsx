import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type { HealthStatus, LiveUser } from "../../types";
import { translateStorefrontError } from "../storefront/storefrontApi";
import { SfIcon } from "../storefront/StorefrontIcons";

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

export function AuthFormCore({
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
  const [creds, setCreds] = useState({
    login: "",
    password: "",
    confirmPassword: "",
  });
  const [visibility, setVisibility] = useState({
    password: false,
    confirm: false,
  });
  const [submitMode, setSubmitMode] = useState<"idle" | "form" | "instant">(
    "idle",
  );
  const [error, setError] = useState("");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [showQuickAccounts, setShowQuickAccounts] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const busy = submitMode === "form";
  const instantBusy = submitMode === "instant";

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
    setSubmitMode("instant");
    try {
      const generated = createDemoBuyerCredentials();
      await api.register(generated.login, generated.password);
      onLoggedIn(await api.me(), true);
    } catch (cause) {
      setError(translateStorefrontError(cause, "生成体验账号失败，请重试"));
    } finally {
      setSubmitMode("idle");
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = creds.login.trim().toLowerCase();
    if (mode === "register") {
      if (
        !/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(normalized) ||
        normalized.startsWith("wx_")
      ) {
        setError("账号名请使用 3~80 位字母、数字或下划线");
        return;
      }
      if (creds.password.length < 12) {
        setError("密码请至少设置 12 位字符");
        return;
      }
      if (creds.password !== creds.confirmPassword) {
        setError("两次输入的密码不一致，请核对后再试");
        return;
      }
    }
    setError("");
    setSubmitMode("form");
    try {
      if (mode === "register") {
        await api.register(normalized, creds.password);
        onLoggedIn(await api.me(), true);
      } else {
        await api.login(normalized, creds.password);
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
      setSubmitMode("idle");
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
            value={creds.login}
            onChange={(e) =>
              setCreds((prev) => ({ ...prev, login: e.target.value }))
            }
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
          <span>
            {mode === "register" ? "设置登录密码（12位以上）" : "登录密码"}
          </span>
          <div className="sf-pwd-input-wrap">
            <input
              ref={passwordInputRef}
              type={visibility.password ? "text" : "password"}
              value={creds.password}
              onChange={(e) =>
                setCreds((prev) => ({ ...prev, password: e.target.value }))
              }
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
              onClick={() =>
                setVisibility((prev) => ({ ...prev, password: !prev.password }))
              }
              aria-label={visibility.password ? "隐藏密码" : "显示密码"}
            >
              <SfIcon name={visibility.password ? "eyeOff" : "eye"} size={17} />
            </button>
          </div>
        </label>

        {mode === "register" && (
          <label className="sf-auth-field">
            <span>确认登录密码</span>
            <div className="sf-pwd-input-wrap">
              <input
                type={visibility.confirm ? "text" : "password"}
                value={creds.confirmPassword}
                onChange={(e) =>
                  setCreds((prev) => ({
                    ...prev,
                    confirmPassword: e.target.value,
                  }))
                }
                autoComplete="new-password"
                required
                placeholder="请再次输入密码"
              />
              <button
                type="button"
                className="sf-pwd-eye-btn"
                onClick={() =>
                  setVisibility((prev) => ({ ...prev, confirm: !prev.confirm }))
                }
                aria-label={visibility.confirm ? "隐藏确认密码" : "显示确认密码"}
              >
                <SfIcon
                  name={visibility.confirm ? "eyeOff" : "eye"}
                  size={17}
                />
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
                  className={`sf-demo-account-chip ${creds.login === item.login ? "is-active" : ""}`}
                  onClick={() => {
                    setCreds((prev) => ({ ...prev, login: item.login }));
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
