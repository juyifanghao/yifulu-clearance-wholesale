import { useEffect, useState, type FormEvent } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Eye, EyeOff, Zap } from "lucide-react";
import { BRAND_LOGO_SRC } from "../../../constants/brandAssets";
import { BRAND } from "../../../generated/brand";
import { useStorefrontHealthQuery } from "../../../queries/storefrontQueries";
import type { LiveUser } from "../../../types";
import {
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_INPUT,
  StorefrontDialog,
} from "../StorefrontPrimitives";
import {
  isFactorySellerEnabled,
  isSelfOperatedOnly,
  resolveStorefrontCapabilities,
  type StorefrontCapabilities,
} from "../storefrontTypes";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";

const DEMO_QUICK_LOGINS: ReadonlyArray<{ login: string; role: string }> = [
  { login: "demo_buyer_shop", role: "门店买家" },
  { login: "demo_buyer_personal", role: "个体买家" },
  { login: "demo_seller_self", role: "自营卖家" },
  { login: "demo_seller_factory", role: "源头工厂" },
  { login: "demo_supplier_partner", role: "合作代发商" },
  { login: "market_admin", role: "平台管理" },
];

const RESERVED_LOGIN_NAMES = new Set([
  "admin",
  "market_admin",
  "root",
  "system",
]);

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
  if (!raw || !raw.trim() || new Set(raw).size <= 1) return true;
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

export function hasAtLeastTwoCharClasses(raw: string): boolean {
  const classes = [
    /[a-zA-Z]/.test(raw),
    /[0-9]/.test(raw),
    /[^a-zA-Z0-9]/.test(raw),
  ].filter(Boolean).length;
  return classes >= 2;
}

function validatePasswordWithMinLength(
  password: string,
  minLength: number,
): string {
  if (!password) {
    return "请输入登录密码";
  }
  if (!password.trim()) {
    return "密码不能全为空白字符";
  }
  if (password.length < minLength) {
    return `密码请至少设置 ${minLength} 位字符（含字母、数字或符号至少两种组合）`;
  }
  if (password.length > 200) {
    return "密码不能为空且长度不能超过 200 位";
  }
  if (!hasAtLeastTwoCharClasses(password)) {
    return `${minLength} 位以上密码请至少包含字母、数字、符号中的两种组合`;
  }
  if (isWeakPassword(password)) {
    return "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度";
  }
  return "";
}

/** 买家/普通账号密码校验（至少 8 位且含字母、数字或符号至少两种组合，与后端 Crypto.buyerPassword 对齐） */
export function validateBuyerPassword(password: string): string {
  return validatePasswordWithMinLength(password, 8);
}

/** 平台管理员/高权限岗位强密码校验（保持 12 位以上 + 至少两种字符组合） */
export function validateStrongPassword(password: string): string {
  return validatePasswordWithMinLength(password, 12);
}

export function validateBindableLoginInput(
  rawLogin: string,
  liveMode = true,
): { normalized: string; error: string } {
  const normalized = rawLogin.trim().toLowerCase();
  if (!normalized) {
    return { normalized, error: "请输入账号名" };
  }
  const isAlwaysReserved =
    normalized.startsWith("wx_") || normalized.startsWith("deleted_");
  const isLiveReserved =
    liveMode &&
    (normalized.startsWith("demo_") ||
      normalized.startsWith("buyer_demo_") ||
      RESERVED_LOGIN_NAMES.has(normalized));
  if (isAlwaysReserved || isLiveReserved) {
    return {
      normalized,
      error:
        "账号名不能使用系统保留前缀（wx_、deleted_、demo_ 等）或保留名称，请更换其他账号名",
    };
  }
  if (!/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(normalized)) {
    return {
      normalized,
      error:
        "账号名请使用 3~80 位字母、数字、下划线、点号或中划线（须以字母或数字开头）",
    };
  }
  return { normalized, error: "" };
}

export function StorefrontAuthModal({
  open,
  capabilities,
  initialMode = "login",
  promptText = "",
  onClose,
  onLoggedIn,
}: {
  open: boolean;
  capabilities?: StorefrontCapabilities;
  initialMode?: "login" | "register";
  promptText?: string;
  onClose: () => void;
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
}) {
  const healthQuery = useStorefrontHealthQuery();
  const health = healthQuery.data ?? null;
  const effectiveCapabilities =
    capabilities ?? resolveStorefrontCapabilities(health);
  const factoryEnabled = isFactorySellerEnabled(effectiveCapabilities);
  const selfOpOnly = isSelfOperatedOnly(effectiveCapabilities);
  const registrationAllowed = health?.pcStorefrontEnabled !== false;
  const isDemoEnv = health?.liveMode === false;

  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showQuickAccounts, setShowQuickAccounts] = useState(false);
  const [submitMode, setSubmitMode] = useState<"idle" | "form" | "instant">(
    "idle",
  );
  const [error, setError] = useState("");

  const effectiveMode: "login" | "register" = registrationAllowed
    ? mode
    : "login";
  const busy = submitMode === "form";
  const instantBusy = submitMode === "instant";
  const submitting = busy || instantBusy;

  useEffect(() => {
    if (!open) return;
    setMode(registrationAllowed ? initialMode : "login");
    setError("");
  }, [initialMode, open, registrationAllowed]);

  const handleInstantDemoBuyer = async () => {
    setError("");
    setSubmitMode("instant");
    try {
      const generated = createDemoBuyerCredentials();
      await storefrontApi.register(generated.login, generated.password);
      onLoggedIn(await storefrontApi.me(), true);
    } catch (cause) {
      setError(translateStorefrontError(cause, "生成体验账号失败，请重试"));
    } finally {
      setSubmitMode("idle");
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = login.trim().toLowerCase();
    if (!normalized) {
      setError("请输入会员账号");
      return;
    }
    if (!password) {
      setError("请输入登录密码");
      return;
    }

    if (effectiveMode === "register") {
      const loginCheck = validateBindableLoginInput(
        login,
        health?.liveMode !== false,
      );
      if (loginCheck.error) {
        setError(loginCheck.error);
        return;
      }
      const passwordError = validateBuyerPassword(password);
      if (passwordError) {
        setError(passwordError);
        return;
      }
      if (password !== confirmPassword) {
        setError("两次输入的密码不一致，请核对后再试");
        return;
      }
    }

    setError("");
    setSubmitMode("form");
    try {
      if (effectiveMode === "register") {
        await storefrontApi.register(normalized, password);
        onLoggedIn(await storefrontApi.me(), true);
      } else {
        await storefrontApi.login(normalized, password);
        onLoggedIn(await storefrontApi.me(), false);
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
    <StorefrontDialog
      open={open}
      onClose={onClose}
      disableDismiss={submitting}
      ariaLabel="会员登录与注册"
      title="会员登录与注册"
      closeLabel="关闭登录窗口"
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4 overflow-y-auto p-5">
        {promptText && <div className={SF_ALERT_NOTICE}>{promptText}</div>}

        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 overflow-hidden rounded-xl shadow-xs">
            <img
              src={BRAND_LOGO_SRC}
              alt=""
              className="h-full w-full object-cover"
            />
          </span>
          <div>
            <strong className="block text-base font-bold text-ink-storefront">
              {effectiveCapabilities.wholesaleEnabled &&
              effectiveCapabilities.clearanceEnabled
                ? factoryEnabled
                  ? `${BRAND.brandName} · 源头批发清仓网`
                  : `${BRAND.brandName} · 自营批发清仓网`
                : effectiveCapabilities.wholesaleEnabled
                  ? selfOpOnly
                    ? `${BRAND.brandName} · 自营批发采购网`
                    : factoryEnabled
                      ? `${BRAND.brandName} · 源头批发采购网`
                      : `${BRAND.brandName} · 优选批发采购网`
                  : `${BRAND.brandName} · 企业清仓专场`}
            </strong>
            <span className="text-caption text-ink-muted">
              {effectiveCapabilities.wholesaleEnabled &&
              effectiveCapabilities.clearanceEnabled
                ? "企业集采 · 门店进货 · 尾货清仓"
                : effectiveCapabilities.wholesaleEnabled
                  ? "企业集采 · 门店进货 · 阶梯批价"
                  : "企业清仓 · 现场看货 · 阶梯议价"}
            </span>
          </div>
        </div>

        {isDemoEnv && registrationAllowed && (
          <button
            type="button"
            disabled={busy || instantBusy}
            className={`${SF_BTN_OUTLINE} w-full`}
            onClick={() => void handleInstantDemoBuyer()}
          >
            <Zap size={15} className="text-brand-storefront" />
            {instantBusy
              ? "正在创建体验买家号…"
              : "一键生成体验买家号并登录"}
          </button>
        )}

        {registrationAllowed ? (
          <Tabs.Root
            value={effectiveMode}
            onValueChange={(val) => {
              if (submitting) return;
              if (val === "login" || val === "register") {
                setMode(val);
                setError("");
              }
            }}
          >
            <Tabs.List
              aria-label="登录与注册切换"
              className="grid grid-cols-2 gap-1 rounded-xl bg-canvas-storefront p-1"
            >
              <Tabs.Tab
                value="login"
                disabled={submitting}
                className={`h-8 rounded-lg text-dense font-semibold transition-colors ${
                  effectiveMode === "login"
                    ? "bg-surface text-brand-storefront shadow-xs"
                    : "text-ink-muted hover:text-ink-storefront"
                }`}
              >
                会员登录
              </Tabs.Tab>
              <Tabs.Tab
                value="register"
                disabled={submitting}
                className={`h-8 rounded-lg text-dense font-semibold transition-colors ${
                  effectiveMode === "register"
                    ? "bg-surface text-brand-storefront shadow-xs"
                    : "text-ink-muted hover:text-ink-storefront"
                }`}
              >
                免费注册
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.Root>
        ) : (
          <div className="rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-center text-console font-semibold text-ink-storefront">
            会员登录
          </div>
        )}

        <form className="space-y-3.5" onSubmit={(e) => void handleSubmit(e)}>
          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              账号名 *
            </span>
            <input
              type="text"
              maxLength={80}
              autoComplete="username"
              aria-label="账号名"
              value={login}
              onChange={(e) => {
                setLogin(e.target.value);
                setError("");
              }}
              className={SF_INPUT}
              placeholder={
                effectiveMode === "register"
                  ? "请设置 3~80 位字母、数字、_ . - 账号"
                  : "请输入会员账号"
              }
            />
          </label>

          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              {effectiveMode === "register"
                ? "设置登录密码（8位以上，至少两种字符组合） *"
                : "登录密码 *"}
            </span>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                maxLength={200}
                autoComplete={
                  effectiveMode === "register"
                    ? "new-password"
                    : "current-password"
                }
                aria-label="登录密码"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError("");
                }}
                className={`${SF_INPUT} pr-9`}
                placeholder={
                  effectiveMode === "register"
                    ? "请输入至少 8 位密码（字母、数字或符号至少两种）"
                    : "请输入登录密码"
                }
              />
              <button
                type="button"
                className="absolute inset-y-0 right-2 inline-flex items-center text-ink-muted hover:text-ink-storefront"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>

          {effectiveMode === "register" && (
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                确认登录密码 *
              </span>
              <input
                type={showPassword ? "text" : "password"}
                maxLength={200}
                autoComplete="new-password"
                aria-label="确认登录密码"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setError("");
                }}
                className={SF_INPUT}
                placeholder="请再次输入密码"
              />
            </label>
          )}

          {error && (
            <div className={SF_ALERT_ERROR} role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || instantBusy}
            className={`${SF_BTN_PRIMARY} h-10 w-full`}
          >
            {busy
              ? "正在提交…"
              : effectiveMode === "register"
                ? "立即免费注册"
                : "立即登录"}
          </button>
        </form>

        {isDemoEnv && effectiveMode === "login" && (
          <div className="rounded-xl border border-line bg-canvas-subtle p-3">
            <button
              type="button"
              className="flex w-full items-center justify-between text-dense font-medium text-brand-storefront"
              onClick={() => setShowQuickAccounts((prev) => !prev)}
            >
              <span>演示角色账号快捷填入</span>
              <span>{showQuickAccounts ? "收起 ▴" : "展开 ▾"}</span>
            </button>
            {showQuickAccounts && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {DEMO_QUICK_LOGINS.map((item) => {
                  const active = login === item.login;
                  return (
                    <button
                      key={item.login}
                      type="button"
                      className={`rounded-md border px-2 py-1 text-caption transition-colors ${
                        active
                          ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                          : "border-line bg-surface text-ink-secondary hover:border-brand-storefront"
                      }`}
                      onClick={() => {
                        setLogin(item.login);
                        setError("");
                      }}
                    >
                      <strong>{item.role}</strong> · {item.login}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </StorefrontDialog>
  );
}
