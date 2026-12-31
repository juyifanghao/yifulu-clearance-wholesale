import { useEffect, useState } from "react";
import { InfoCircleOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { Alert, Button, Form, Input, Segmented, Space, Tag, Tooltip } from "antd";
import { ConsoleThemeProvider } from "../../components/theme/ConsoleThemeProvider";
import { BRAND_LOGO_SRC } from "../../constants/brandAssets";
import { BRAND } from "../../generated/brand";
import { api } from "../../services/api";
import type { HealthStatus, LiveUser } from "../../types";
import { translateStorefrontError } from "../storefront/storefrontApi";

const DEMO_QUICK_LOGINS: ReadonlyArray<{ login: string; role: string }> = [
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

interface AuthAntdFormValues {
  login: string;
  password: string;
  confirmPassword?: string;
}

export function AuthFormCore({
  initialMode = "login",
  headingContext = "storefront",
  allowRegister = true,
  onLoggedIn,
  onGoStorefront,
  onSubmittingChange,
}: {
  initialMode?: "login" | "register";
  headingContext?: "storefront" | "workspace";
  allowRegister?: boolean;
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  onGoStorefront?: () => void;
  onSubmittingChange?: (submitting: boolean) => void;
}) {
  const [form] = Form.useForm<AuthAntdFormValues>();
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [submitMode, setSubmitMode] = useState<"idle" | "form" | "instant">(
    "idle",
  );
  const [error, setError] = useState("");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [showQuickAccounts, setShowQuickAccounts] = useState(false);

  const busy = submitMode === "form";
  const instantBusy = submitMode === "instant";
  const submitting = busy || instantBusy;

  useEffect(() => {
    onSubmittingChange?.(submitting);
    return () => {
      onSubmittingChange?.(false);
    };
  }, [onSubmittingChange, submitting]);

  const storefrontDisabledOnWorkspace =
    headingContext === "workspace" && !onGoStorefront;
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
    api
      .health()
      .then(setHealth)
      .catch(() => undefined);
  }, []);

  const isDemoEnv = health?.liveMode === false;
  const watchedLogin = Form.useWatch("login", form) ?? "";

  const switchMode = (next: "login" | "register") => {
    if (submitting) return;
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

  const handleSubmit = async () => {
    const vals = form.getFieldsValue();
    const rawLogin = vals.login ?? "";
    const password = vals.password ?? "";
    const confirmPassword = vals.confirmPassword ?? "";
    const normalized = rawLogin.trim().toLowerCase();

    if (!normalized) {
      setError("请输入会员账号");
      return;
    }
    if (!password) {
      setError("请输入登录密码");
      return;
    }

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
      if (!password.trim()) {
        setError("密码不能全为空白字符");
        return;
      }
      if (password.length < 8) {
        setError("密码请至少设置 8 位字符（含字母、数字或符号至少两种组合）");
        return;
      }
      if (password.length > 200) {
        setError("密码不能为空且长度不能超过 200 位");
        return;
      }
      if (!hasAtLeastTwoCharClasses(password)) {
        setError("8 位以上密码请至少包含字母、数字、符号中的两种组合");
        return;
      }
      if (isWeakPassword(password)) {
        setError(
          "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度",
        );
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
    <ConsoleThemeProvider surface="merchant">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 overflow-hidden rounded-xl shadow-xs">
            <img
              src={BRAND_LOGO_SRC}
              alt=""
              width={40}
              height={40}
              decoding="async"
              className="h-full w-full object-cover"
            />
          </span>
          <strong className="text-base font-bold text-ink-primary">
            {headingContext === "workspace"
              ? `${BRAND.brandName}工作台`
              : `${BRAND.brandName} · 源头批发清仓网`}
          </strong>
        </div>

        {isDemoEnv && registrationAllowed && headingContext === "storefront" && (
          <Button
            block
            icon={<ThunderboltOutlined />}
            disabled={busy}
            loading={instantBusy}
            onClick={() => void handleInstantDemoBuyer()}
          >
            {instantBusy
              ? "正在创建体验买家号…"
              : "一键生成体验买家号并登录"}
          </Button>
        )}

        {registrationAllowed ? (
          <Segmented<"login" | "register">
            block
            disabled={submitting}
            value={effectiveMode}
            aria-label="登录与注册切换"
            options={[
              { label: "会员登录", value: "login" },
              { label: "免费注册", value: "register" },
            ]}
            onChange={(val) => switchMode(val)}
          />
        ) : (
          <div className="flex items-center justify-center gap-1.5 rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-center text-console font-semibold text-ink-primary">
            <span>会员登录</span>
            <Tooltip title="当前仅开放内部工作台登录，内部员工账号请联系管理员开通">
              <InfoCircleOutlined
                className="cursor-help text-ink-muted"
                style={{ fontSize: 14 }}
                aria-label="登录权限说明"
              />
            </Tooltip>
          </div>
        )}

        <Form<AuthAntdFormValues>
          form={form}
          layout="vertical"
          initialValues={{ login: "", password: "", confirmPassword: "" }}
          onValuesChange={() => setError("")}
          onFinish={() => void handleSubmit()}
        >
          <Form.Item name="login" label="账号名" required>
            <Input
              maxLength={80}
              autoComplete="username"
              aria-label="账号名"
              placeholder={
                effectiveMode === "register"
                  ? "3~80位字母或数字"
                  : "输入会员账号"
              }
            />
          </Form.Item>

          <Form.Item
            name="password"
            label={
              effectiveMode === "register"
                ? "设置登录密码（8位以上，至少两种字符组合）"
                : "登录密码"
            }
            required
          >
            <Input.Password
              maxLength={200}
              autoComplete={
                effectiveMode === "register"
                  ? "new-password"
                  : "current-password"
              }
              aria-label="登录密码"
              placeholder={
                effectiveMode === "register"
                  ? "8位以上字母数字组合"
                  : "输入登录密码"
              }
            />
          </Form.Item>

          {effectiveMode === "register" && (
            <Form.Item
              name="confirmPassword"
              label="确认登录密码"
              required
            >
              <Input.Password
                maxLength={200}
                autoComplete="new-password"
                aria-label="确认登录密码"
                placeholder="请再次输入密码"
              />
            </Form.Item>
          )}

          {error && (
            <div className="mb-3">
              <Alert type="error" showIcon title={error} />
            </div>
          )}

          <Button
            type="primary"
            htmlType="submit"
            block
            size="large"
            disabled={instantBusy}
            loading={busy}
          >
            {effectiveMode === "register" ? "立即免费注册" : "立即登录"}
          </Button>
        </Form>

        {isDemoEnv && effectiveMode === "login" && (
          <div className="rounded-lg border border-line bg-canvas-subtle p-3">
            <Button
              type="link"
              size="small"
              className="h-auto w-full justify-between p-0 text-dense"
              onClick={() => setShowQuickAccounts((prev) => !prev)}
            >
              <span>演示角色账号快捷填入</span>
              <span>{showQuickAccounts ? "收起 ▴" : "展开 ▾"}</span>
            </Button>
            {showQuickAccounts && (
              <Space size={[6, 6]} wrap className="mt-2.5">
                {DEMO_QUICK_LOGINS.map((item) => (
                  <Tag
                    key={item.login}
                    color={watchedLogin === item.login ? "orange" : "default"}
                    className="m-0 cursor-pointer select-none px-2 py-1"
                    onClick={() => {
                      form.setFieldsValue({ login: item.login });
                      setError("");
                    }}
                  >
                    <strong>{item.role}</strong> · {item.login}
                  </Tag>
                ))}
              </Space>
            )}
          </div>
        )}

        {onGoStorefront && (
          <div className="text-center">
            <Button type="link" size="small" onClick={onGoStorefront}>
              返回源头批发与清仓采购商城 &gt;
            </Button>
          </div>
        )}
      </div>
    </ConsoleThemeProvider>
  );
}
