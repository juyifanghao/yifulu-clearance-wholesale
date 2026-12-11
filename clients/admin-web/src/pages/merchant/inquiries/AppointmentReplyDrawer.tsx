import { useEffect, useRef, useState } from "react";
import { Alert, Button, Descriptions, Drawer, Form, Input, Space, Tag } from "antd";
import { CopyId } from "../../../components/primitives";
import {
  formatMerchantClientError,
  useReplyMerchantAppointmentMutation,
} from "../../../queries/merchantQueries";
import type { ToastMessage } from "../../../types";
import { shortCode } from "../../../utils/format";
import {
  APPOINTMENT_ACCEPT_PRESETS,
  APPOINTMENT_DECLINE_PRESETS,
  MAX_APPOINTMENT_REPLY_LENGTH,
  formatAppointmentTime,
  formatMerchantAppointmentReply,
  resolveMerchantAppointmentMeta,
  type EnrichedMerchantAppointmentItem,
} from "./inquiryHelpers";

const APT_TONE_COLOR: Readonly<
  Record<string, "warning" | "success" | "error" | "default">
> = {
  orange: "warning",
  green: "success",
  red: "error",
  gray: "default",
};

export interface AppointmentReplyDrawerProps {
  liveUserId?: string;
  merchantId?: string;
  appointment: EnrichedMerchantAppointmentItem;
  canReply: boolean;
  lotTitleMap: ReadonlyMap<string, string>;
  nowMs?: number;
  onReplied: (updated: EnrichedMerchantAppointmentItem) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function AppointmentReplyDrawer({
  liveUserId,
  merchantId,
  appointment,
  canReply,
  lotTitleMap,
  nowMs = Date.now(),
  onReplied,
  onNotify,
  onClose,
}: AppointmentReplyDrawerProps) {
  const meta = resolveMerchantAppointmentMeta(appointment, nowMs);
  const isRequested = meta.actionable;
  const [replyText, setReplyText] = useState(() => appointment.reply || "");
  const [busyMode, setBusyMode] = useState<"accept" | "decline" | null>(null);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const mountedRef = useRef(true);

  const effectiveMerchantId = merchantId || appointment.merchantId || "";
  const replyMutation = useReplyMerchantAppointmentMutation(
    liveUserId,
    effectiveMerchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dirty = Boolean(isRequested && replyText.trim().length > 0);
  const busy = busyMode !== null || replyMutation.isPending;

  const requestClose = () => {
    if (busy) return;
    if (dirty && !dirtyConfirmOpen) {
      setDirtyConfirmOpen(true);
      return;
    }
    setDirtyConfirmOpen(false);
    onClose();
  };

  const submitReply = async (accept: boolean) => {
    if (replyMutation.isPending) return;
    if (!canReply) {
      setError("当前岗位无看货预约接待回复权限");
      return;
    }
    if (!isRequested) {
      setError("该看货预约当前已不可回复接待");
      return;
    }
    const effectiveReply =
      replyText.trim() || (accept ? APPOINTMENT_ACCEPT_PRESETS[0] : "");
    if (!effectiveReply) {
      setError("婉拒或协商改期时请点选或填写说明原因，以便采购商调整行程");
      return;
    }
    if (effectiveReply.length > MAX_APPOINTMENT_REPLY_LENGTH) {
      setError(`回复说明不能超过 ${MAX_APPOINTMENT_REPLY_LENGTH} 字`);
      return;
    }
    setError("");
    setBusyMode(accept ? "accept" : "decline");
    try {
      const outcome = await replyMutation.submitAsync({
        payload: {
          appointmentId: appointment.id,
          accept,
          reply: effectiveReply,
        },
        lotTitleMap,
      });
      if (!outcome.executed || !mountedRef.current) return;
      onReplied(outcome.data);
      onNotify(
        accept ? "已确认接待该场实地看货预约" : "已回复采购商婉拒并建议改期",
        "success",
      );
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "提交看货预约回复失败"));
      }
    } finally {
      if (mountedRef.current) setBusyMode(null);
    }
  };

  return (
    <Drawer
      open
      size="default"
      destroyOnHidden
      onClose={requestClose}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            {isRequested ? "处理实地看货预约" : "看货预约详情"}
          </div>
          <div className="text-caption font-normal text-ink-muted">
            #{shortCode(appointment.id)} · {meta.label}
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={busy} onClick={requestClose}>
            关闭
          </Button>
          {isRequested && (
            <Space>
              <Button
                danger
                loading={busyMode === "decline"}
                disabled={!canReply || busy}
                onClick={() => void submitReply(false)}
              >
                {busyMode === "decline" ? "提交中…" : "婉拒改期"}
              </Button>
              <Button
                type="primary"
                loading={busyMode === "accept"}
                disabled={!canReply || busy}
                onClick={() => void submitReply(true)}
              >
                {busyMode === "accept" ? "确认中…" : "确认接待"}
              </Button>
            </Space>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {dirty && dirtyConfirmOpen && (
          <Alert
            type="warning"
            showIcon
            title="当前填写的预约回复内容尚未提交，确认放弃吗？"
            action={
              <Space size={6}>
                <Button size="small" onClick={() => setDirtyConfirmOpen(false)}>
                  继续编辑
                </Button>
                <Button
                  size="small"
                  danger
                  onClick={() => {
                    setDirtyConfirmOpen(false);
                    onClose();
                  }}
                >
                  放弃修改
                </Button>
              </Space>
            }
          />
        )}

        <Descriptions
          size="small"
          bordered
          column={1}
          items={[
            {
              key: "lotTitle",
              label: "清仓物资",
              children: <strong>{appointment.lotTitle}</strong>,
            },
            {
              key: "lotId",
              label: "清仓批次号",
              children: <CopyId id={appointment.lotId} />,
            },
            {
              key: "buyer",
              label: "预约客户",
              children: appointment.buyerDisplay,
            },
            {
              key: "requestedAt",
              label: "期望到场时间",
              children: (
                <strong>{formatAppointmentTime(appointment.requestedAt)}</strong>
              ),
            },
            {
              key: "state",
              label: "当前状态",
              children: (
                <Tag
                  color={APT_TONE_COLOR[meta.tone] ?? "default"}
                  className="m-0"
                >
                  {meta.label}
                </Tag>
              ),
            },
          ]}
        />

        <div className="space-y-1.5">
          <div className="text-dense font-semibold text-ink-primary">
            采购商预约留言与联系方式
          </div>
          <div className="rounded-lg border border-line bg-canvas-subtle p-3 text-dense text-ink-secondary">
            {appointment.message || "客户申请现场查验清仓实物"}
          </div>
        </div>

        {isRequested ? (
          <Form layout="vertical" component="div" className="space-y-3">
            <div className="text-console font-semibold text-ink-primary">
              安排现场接待或协商改期
            </div>

            <div className="space-y-1.5">
              <div className="text-caption text-ink-muted">
                确认接待常用回复：
              </div>
              <Space size={[6, 6]} wrap>
                {APPOINTMENT_ACCEPT_PRESETS.map((preset) => (
                  <Tag
                    key={preset}
                    color={replyText === preset ? "orange" : "default"}
                    className="m-0 cursor-pointer select-none whitespace-normal py-0.5"
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </Tag>
                ))}
              </Space>
            </div>

            <div className="space-y-1.5">
              <div className="text-caption text-ink-muted">
                婉拒 / 建议改期说明：
              </div>
              <Space size={[6, 6]} wrap>
                {APPOINTMENT_DECLINE_PRESETS.map((preset) => (
                  <Tag
                    key={preset}
                    color={replyText === preset ? "error" : "default"}
                    className="m-0 cursor-pointer select-none whitespace-normal py-0.5"
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </Tag>
                ))}
              </Space>
            </div>

            <Form.Item
              label={
                <span className="inline-flex items-center gap-2">
                  <span>接待指引 / 改期说明（采购商可见）</span>
                  <span className="text-caption font-normal text-ink-muted">
                    {replyText.length}/{MAX_APPOINTMENT_REPLY_LENGTH}
                  </span>
                </span>
              }
              required
              className="mb-0"
            >
              <Input.TextArea
                rows={3}
                maxLength={MAX_APPOINTMENT_REPLY_LENGTH}
                value={replyText}
                onChange={(event) => {
                  setError("");
                  setReplyText(event.target.value);
                }}
                placeholder="点选上方快捷回复，或填写仓库门岗指引、接待人电话及改期建议"
                aria-label="看货预约回复内容"
              />
            </Form.Item>
          </Form>
        ) : (
          <div className="space-y-1.5">
            <div className="text-dense font-semibold text-ink-primary">
              商家回复记录
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle p-3 text-dense text-ink-secondary">
              {formatMerchantAppointmentReply(appointment, nowMs)}
            </div>
          </div>
        )}

        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Drawer>
  );
}
