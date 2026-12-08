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

const RESERVED_LOGIN_NAMES = new Set([
  "admin",
  "market_admin",
  "root",
  "system",
]);

function isCyclicStepOne(value: string, baseCode: number, mod: number): boolean {
  let asc = true;
  let desc = true;
  for (let i = 1; i < value.length; i += 1) {
    const prev = value.charCodeAt(i - 1) - baseCode;
    const cur = value.charCodeAt(i) - baseCode;
    if ((prev + 1) % mod !== cur) asc = false;
    if ((prev + mod - 1) % mod !== cur) desc = false;
  }
  return asc || desc;
}

export function isWeakPassword(raw: string): boolean {
  if (!raw || new Set(raw).size <= 1) return true;
  let asciiAsc = true;
  let asciiDesc = true;
  for (let i = 1; i < raw.length; i += 1) {
    const diff = raw.charCodeAt(i) - raw.charCodeAt(i - 1);
    if (diff !== 1) asciiAsc = false;
    if (diff !== -1) asciiDesc = false;
  }
  if (asciiAsc || asciiDesc) return true;
  if (/^[0-9]+$/.test(raw) && isCyclicStepOne(raw, 48, 10)) return true;
  const lower = raw.toLowerCase();
  return /^[a-z]+$/.test(lower) && isCyclicStepOne(lower, 97, 26);
}

export function AuthFormCore({
  initialMode = "login",
  headingContext = "storefront",
  allowRegister = true,
  onLoggedIn,
  onGoStorefront,
}: {
  initialMode?: "login" | "register";
  headingContext?: "storefront" | "workspace";
  allowRegister?: boolean;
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

  const storefrontDisabledOnWorkspace =
    headingContext === "workspace" && !onGoStorefront && api.isLive();
  const registrationAllowed =
    allowRegister &&
    !storefrontDisabledOnWorkspace &&
    health?.pcStorefrontEnabled !== false;
  const effectiveMode: "login" | "register" = registrationAllowed
    ? mode
    : "login";

  useEffect(() => {
    setMode(registrationAllowed ? initialMode : "login");
    setError("");
  }, [initialMode, registrationAllowed]);

  useEffect(() => {
    if (!api.isLive()) return;
    api
      .health()
      .then(setHealth)
      .catch(() => undefined);
  }, []);

  const isDemoEnv = health?.liveMode === false;

  const switchMode = (next: "login" | "register") => {
    if (next === "register" && !registrationAllowed) return;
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
    if (effectiveMode === "register") {
      const isAlwaysReserved =
        normalized.startsWith("wx_") || normalized.startsWith("deleted_");
      const isLiveReserved =
        health?.liveMode !== false &&
        (normalized.startsWith("demo_") ||
          normalized.startsWith("buyer_demo_") ||
          RESERVED_LOGIN_NAMES.has(normalized));
      if (isAlwaysReserved || isLiveReserved) {
        setError(
          "账号名不能使用系统保留前缀（wx_、deleted_、demo_ 等）或保留名称，请更换其他账号名",
        );
        return;
      }
      if (!/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(normalized)) {
        setError(
          "账号名请使用 3~80 位字母、数字、下划线、点号或中划线（须以字母或数字开头）",
        );
        return;
      }
      if (creds.password.length < 12) {
        setError("密码请至少设置 12 位字符");
        return;
      }
      if (creds.password.length > 200) {
        setError("密码不能为空且长度不能超过 200 位");
        return;
      }
      if (isWeakPassword(creds.password)) {
        setError(
          "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度",
        );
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
      if (effectiveMode === "register") {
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
          effectiveMode === "register"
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

      {isDemoEnv && registrationAllowed && headingContext === "storefront" && (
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

      <div
        className="sf-auth-tabs"
        role="tablist"
        aria-label={registrationAllowed ? "登录与注册切换" : "会员登录"}
        style={registrationAllowed ? undefined : { gridTemplateColumns: "1fr" }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={effectiveMode === "login"}
          className={effectiveMode === "login" ? "is-active" : ""}
          onClick={() => switchMode("login")}
        >
          会员登录
        </button>
        {registrationAllowed && (
          <button
            type="button"
            role="tab"
            aria-selected={effectiveMode === "register"}
            className={effectiveMode === "register" ? "is-active" : ""}
            onClick={() => switchMode("register")}
          >
            免费注册
          </button>
        )}
      </div>

      <form className="sf-auth-form" onSubmit={handleSubmit}>
        <label className="sf-auth-field">
          <span>账号名</span>
          <input
            type="text"
            value={creds.login}
            maxLength={80}
            onChange={(e) => {
              setCreds((prev) => ({ ...prev, login: e.target.value }));
              setError("");
            }}
            autoComplete="username"
            required
            placeholder={
              effectiveMode === "register"
                ? "请设置 3~80 位字母、数字、_ . - 账号"
                : "请输入会员账号"
            }
          />
        </label>

        <label className="sf-auth-field">
          <span>
            {effectiveMode === "register"
              ? "设置登录密码（12位以上）"
              : "登录密码"}
          </span>
          <div className="sf-pwd-input-wrap">
            <input
              ref={passwordInputRef}
              type={visibility.password ? "text" : "password"}
              value={creds.password}
              maxLength={200}
              onChange={(e) => {
                setCreds((prev) => ({ ...prev, password: e.target.value }));
                setError("");
              }}
              autoComplete={
                effectiveMode === "register"
                  ? "new-password"
                  : "current-password"
              }
              required
              placeholder={
                effectiveMode === "register"
                  ? "请输入至少 12 位密码"
                  : "请输入登录密码"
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

        {effectiveMode === "register" && (
          <label className="sf-auth-field">
            <span>确认登录密码</span>
            <div className="sf-pwd-input-wrap">
              <input
                type={visibility.confirm ? "text" : "password"}
                value={creds.confirmPassword}
                maxLength={200}
                onChange={(e) => {
                  setCreds((prev) => ({
                    ...prev,
                    confirmPassword: e.target.value,
                  }));
                  setError("");
                }}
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
            ? effectiveMode === "register"
              ? "正在注册…"
              : "正在登录…"
            : effectiveMode === "register"
              ? "立即免费注册"
              : "立即登录"}
        </button>
      </form>

      {!registrationAllowed && (
        <div className="sf-inline-notice" role="status">
          当前仅开放内部工作台登录，内部员工账号请联系管理员开通
        </div>
      )}

      {isDemoEnv && effectiveMode === "login" && (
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
