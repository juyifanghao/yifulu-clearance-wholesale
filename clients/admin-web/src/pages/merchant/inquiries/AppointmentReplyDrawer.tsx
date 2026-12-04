import { useEffect, useRef, useState } from "react";
import { CopyId, Icon, shortCode } from "../../../components/ui";
import { api } from "../../../services/api";
import type { ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import {
  replyMerchantAppointment,
  type MerchantAppointmentItem,
} from "../api/merchantClearanceApi";
import { SupplierDrawer } from "../shared";
import {
  APPOINTMENT_ACCEPT_PRESETS,
  APPOINTMENT_DECLINE_PRESETS,
  APPOINTMENT_STATE_META,
  formatAppointmentTime,
} from "./inquiryHelpers";

export interface AppointmentReplyDrawerProps {
  appointment: MerchantAppointmentItem;
  canReply: boolean;
  lotTitleMap: Map<string, string>;
  onReplied: (updated: MerchantAppointmentItem) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function AppointmentReplyDrawer({
  appointment,
  canReply,
  lotTitleMap,
  onReplied,
  onNotify,
  onClose,
}: AppointmentReplyDrawerProps) {
  const isRequested = appointment.state === "REQUESTED";
  const [replyText, setReplyText] = useState(() => appointment.reply || "");
  const [busyMode, setBusyMode] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const meta =
    APPOINTMENT_STATE_META[appointment.state] ??
    APPOINTMENT_STATE_META.REQUESTED;
  const dirty = Boolean(isRequested && replyText.trim().length > 0);

  const submitReply = async (accept: boolean) => {
    if (submittingRef.current) return;
    if (!canReply) {
      setError("当前岗位无看货预约接待回复权限");
      return;
    }
    const effectiveReply =
      replyText.trim() || (accept ? APPOINTMENT_ACCEPT_PRESETS[0] : "");
    if (!effectiveReply) {
      setError("婉拒或协商改期时请点选或填写说明原因，以便采购商调整行程");
      return;
    }
    submittingRef.current = true;
    setError("");
    setBusyMode(accept ? "accept" : "decline");
    try {
      let updated: MerchantAppointmentItem;
      if (api.isLive()) {
        updated = await replyMerchantAppointment(
          {
            appointmentId: appointment.id,
            accept,
            reply: effectiveReply,
          },
          lotTitleMap,
        );
      } else {
        updated = {
          ...appointment,
          version: appointment.version + 1,
          state: accept ? "ACCEPTED" : "DECLINED",
          reply: effectiveReply,
        };
      }
      if (!mountedRef.current) return;
      onReplied(updated);
      onNotify(
        accept ? "已确认接待该场实地看货预约" : "已回复采购商婉拒并建议改期",
        "success",
      );
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "提交看货预约回复失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusyMode(null);
    }
  };

  return (
    <SupplierDrawer
      title={isRequested ? "处理实地看货预约" : "看货预约详情"}
      subtitle={`#${shortCode(appointment.id)} · ${meta.label}`}
      dirty={dirty}
      busy={busyMode !== null}
      onClose={onClose}
      className="inquiry-reply-drawer appointment-reply-drawer"
    >
      <div className="inquiry-reply-scroll">
        <dl className="order-info-list">
          <div>
            <dt>清仓物资</dt>
            <dd>
              <b>{appointment.lotTitle}</b>
            </dd>
          </div>
          <div>
            <dt>清仓批次号</dt>
            <dd>
              <CopyId id={appointment.lotId} />
            </dd>
          </div>
          <div>
            <dt>预约客户</dt>
            <dd>{appointment.buyerDisplay}</dd>
          </div>
          <div>
            <dt>期望到场时间</dt>
            <dd>
              <b>{formatAppointmentTime(appointment.requestedAt)}</b>
            </dd>
          </div>
          <div>
            <dt>当前状态</dt>
            <dd>
              <i className={`supplier-status-pill tone-${meta.tone}`}>
                {meta.label}
              </i>
            </dd>
          </div>
        </dl>

        <div className="order-section-title">采购商预约留言与联系方式</div>
        <div className="merchant-reason-box">
          <p>{appointment.message || "客户申请现场查验清仓实物"}</p>
        </div>

        {isRequested ? (
          <div className="inquiry-form-section">
            <h3>安排现场接待或协商改期</h3>

            <div className="preset-chip-section">
              <small>确认接待常用回复：</small>
              <div className="quick-pill-bar">
                {APPOINTMENT_ACCEPT_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill ${
                      replyText === preset ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="preset-chip-section">
              <small>婉拒 / 建议改期说明：</small>
              <div className="quick-pill-bar">
                {APPOINTMENT_DECLINE_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill is-reject-pill ${
                      replyText === preset ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <label className="supplier-form-field">
              <span>
                接待指引 / 改期说明（采购商可见） <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={3}
                value={replyText}
                onChange={(event) => {
                  setError("");
                  setReplyText(event.target.value);
                }}
                placeholder="点选上方快捷回复，或填写仓库门岗指引、接待人电话及改期建议"
                aria-label="看货预约回复内容"
              />
            </label>
          </div>
        ) : (
          <>
            <div className="order-section-title">商家回复记录</div>
            <div className="merchant-reason-box">
              <p>{appointment.reply || "—"}</p>
            </div>
          </>
        )}

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer inquiry-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busyMode !== null}
          onClick={onClose}
        >
          关闭
        </button>
        {isRequested && (
          <>
            <button
              type="button"
              className="supplier-outline-button is-danger-outline"
              disabled={!canReply || busyMode !== null}
              onClick={() => void submitReply(false)}
            >
              {busyMode === "decline" ? "提交中…" : "婉拒改期"}
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canReply || busyMode !== null}
              onClick={() => void submitReply(true)}
            >
              {busyMode === "accept" ? "确认中…" : "确认接待"}
            </button>
          </>
        )}
      </div>
    </SupplierDrawer>
  );
}
