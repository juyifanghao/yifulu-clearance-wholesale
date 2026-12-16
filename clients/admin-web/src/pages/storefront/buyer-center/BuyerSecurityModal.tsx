import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import type { IdentityMeResponseDTO } from "../../../generated/contracts";
import type { ApiClientError } from "../../../services/apiBoundary";
import { httpClient } from "../../../services/httpClient";
import { translateStorefrontError } from "../storefrontApi";
import {
  validateBindableLoginInput,
  validateStrongPassword,
} from "../modals/StorefrontAuthModal";
import {
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_INPUT,
  SF_SPINNER,
  StorefrontDialog,
} from "../StorefrontPrimitives";

export function BuyerSecurityModal({
  open,
  accountLogin,
  onClose,
  onCompleted,
  onNotify,
}: {
  open: boolean;
  accountLogin?: string;
  onClose: () => void;
  onCompleted?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [resolvedLogin, setResolvedLogin] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [bindLogin, setBindLogin] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const loadAccountLogin = useCallback(async () => {
    setProfileLoading(true);
    setProfileError("");
    try {
      const me: IdentityMeResponseDTO = await httpClient.request(
        "/api/me",
        {},
        { surface: "buyer" },
      );
      setResolvedLogin(typeof me.login === "string" ? me.login.trim() : "");
    } catch (cause) {
      setResolvedLogin("");
      setProfileError(
        translateStorefrontError(cause, "读取当前账号安全状态失败，请稍后重试"),
      );
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBindLogin("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setError("");
    setProfileError("");
    const presetLogin = accountLogin?.trim() ?? "";
    if (presetLogin) {
      setResolvedLogin(presetLogin);
      setProfileLoading(false);
      return;
    }
    let active = true;
    setProfileLoading(true);
    httpClient
      .request("/api/me", {}, { surface: "buyer" })
      .then((me: IdentityMeResponseDTO) => {
        if (!active) return;
        setResolvedLogin(typeof me.login === "string" ? me.login.trim() : "");
      })
      .catch((cause) => {
        if (!active) return;
        setResolvedLogin("");
        setProfileError(
          translateStorefrontError(
            cause,
            "读取当前账号安全状态失败，请稍后重试",
          ),
        );
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountLogin, open]);

  const isWechatUnbound = resolvedLogin.startsWith("wx_");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || profileLoading || !resolvedLogin) return;

    if (isWechatUnbound) {
      const loginCheck = validateBindableLoginInput(bindLogin, true);
      if (loginCheck.error) {
        setError(loginCheck.error);
        return;
      }
      const passwordError = validateStrongPassword(newPassword);
      if (passwordError) {
        setError(passwordError);
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("两次输入的密码不一致，请核对后再试");
        return;
      }
      setError("");
      setSubmitting(true);
      try {
        const updated = await httpClient.bindCredentials(
          {
            login: loginCheck.normalized,
            password: newPassword,
          },
          { surface: "buyer" },
        );
        const boundName = updated.login?.trim() || loginCheck.normalized;
        setResolvedLogin(boundName);
        onNotify(
          `已成功绑定 PC 登录账号 ${boundName}，现在可使用该账号密码在网页端登录`,
          "success",
        );
        onCompleted?.();
        onClose();
      } catch (cause) {
        const code = (cause as ApiClientError | undefined)?.code;
        if (code === "UNIQUE_CLAIM_CONFLICT") {
          setError("当前账号已绑定过登录凭证，请改用修改密码功能");
        } else {
          setError(
            translateStorefrontError(
              cause,
              "绑定登录账号未能完成，请检查后重试",
            ),
          );
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!currentPassword) {
      setError("请输入当前登录密码");
      return;
    }
    const passwordError = validateStrongPassword(newPassword);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (newPassword === currentPassword) {
      setError("新密码不能与当前密码相同，请更换新密码");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致，请核对后再试");
      return;
    }

    setError("");
    setSubmitting(true);
    try {
      await httpClient.changePassword(
        {
          currentPassword,
          newPassword,
        },
        { surface: "buyer" },
      );
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onNotify("登录密码已修改，其它设备登录会话已自动下线", "success");
      onCompleted?.();
      onClose();
    } catch (cause) {
      const code = (cause as ApiClientError | undefined)?.code;
      if (code === "INVALID_CREDENTIALS") {
        setError("当前登录密码不正确，请核对后重试");
      } else {
        setError(
          translateStorefrontError(cause, "修改密码未能完成，请核对输入后重试"),
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <StorefrontDialog
      open={open}
      onClose={onClose}
      disableDismiss={submitting}
      ariaLabel="账号安全设置"
      title={isWechatUnbound ? "绑定 PC 登录账号与密码" : "账号安全 · 修改密码"}
      closeLabel="关闭账号安全窗口"
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4 overflow-y-auto p-5">
        {profileLoading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-8 text-center">
            <div className={SF_SPINNER} />
            <p className="text-console text-ink-muted">
              正在确认当前账号安全状态…
            </p>
          </div>
        ) : profileError ? (
          <div className="space-y-3">
            <div className={SF_ALERT_ERROR} role="alert">
              {profileError}
            </div>
            <button
              type="button"
              className={`${SF_BTN_OUTLINE} w-full`}
              onClick={() => void loadAccountLogin()}
            >
              重新加载账号信息
            </button>
          </div>
        ) : (
          <>
            {isWechatUnbound ? (
              <div className={SF_ALERT_NOTICE}>
                <div className="flex items-start gap-2">
                  <KeyRound
                    size={16}
                    className="mt-0.5 shrink-0 text-brand-storefront"
                  />
                  <div>
                    当前账号通过微信小程序注册（临时标识：
                    <strong className="font-semibold text-ink-storefront">
                      {resolvedLogin}
                    </strong>
                    ）。绑定永久登录名与强密码后，可跨网页端与小程序互通登录，订单、发票与地址完整保留。
                  </div>
                </div>
              </div>
            ) : (
              <div className={SF_ALERT_NOTICE}>
                <div className="flex items-start gap-2">
                  <ShieldCheck
                    size={16}
                    className="mt-0.5 shrink-0 text-brand-storefront"
                  />
                  <div>
                    当前登录账号：
                    <strong className="font-semibold text-ink-storefront">
                      {resolvedLogin}
                    </strong>
                    。修改密码成功后，原有会话与其它已登录设备将自动下线，当前窗口会自动续签最新凭证。
                  </div>
                </div>
              </div>
            )}

            <form
              className="space-y-3.5"
              onSubmit={(event) => void handleSubmit(event)}
            >
              {isWechatUnbound ? (
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    绑定登录账号名 *
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    autoComplete="username"
                    aria-label="绑定账号名"
                    value={bindLogin}
                    onChange={(e) => {
                      setBindLogin(e.target.value);
                      setError("");
                    }}
                    className={SF_INPUT}
                    placeholder="3~80 位字母、数字、_ . -（不能使用 wx_ 前缀）"
                  />
                </label>
              ) : (
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    当前登录密码 *
                  </span>
                  <input
                    type={showPassword ? "text" : "password"}
                    maxLength={200}
                    autoComplete="current-password"
                    aria-label="当前登录密码"
                    value={currentPassword}
                    onChange={(e) => {
                      setCurrentPassword(e.target.value);
                      setError("");
                    }}
                    className={SF_INPUT}
                    placeholder="请输入当前正在使用的登录密码"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  {isWechatUnbound
                    ? "设置登录密码（12位以上，至少两种字符组合） *"
                    : "设置新密码（12位以上，至少两种字符组合） *"}
                </span>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    maxLength={200}
                    autoComplete="new-password"
                    aria-label="新登录密码"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      setError("");
                    }}
                    className={`${SF_INPUT} pr-9`}
                    placeholder="至少 12 位，包含字母、数字或符号中的至少两种"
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

              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  确认新密码 *
                </span>
                <input
                  type={showPassword ? "text" : "password"}
                  maxLength={200}
                  autoComplete="new-password"
                  aria-label="确认新登录密码"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setError("");
                  }}
                  className={SF_INPUT}
                  placeholder="请再次输入新密码"
                />
              </label>

              {error && (
                <div className={SF_ALERT_ERROR} role="alert">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  className={SF_BTN_OUTLINE}
                  onClick={onClose}
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={SF_BTN_PRIMARY}
                >
                  {submitting
                    ? "正在提交…"
                    : isWechatUnbound
                      ? "确认绑定"
                      : "确认修改密码"}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </StorefrontDialog>
  );
}
