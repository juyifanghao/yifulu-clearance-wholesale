import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  Popconfirm,
  Space,
  Tag,
} from "antd";
import { CopyId } from "../../../components/primitives";
import {
  formatMerchantClientError,
  useCancelMerchantAppointmentMutation,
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
  isMerchantActive?: boolean;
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
  isMerchantActive = true,
  lotTitleMap,
  nowMs = Date.now(),
  onReplied,
  onNotify,
  onClose,
}: AppointmentReplyDrawerProps) {
  const meta = resolveMerchantAppointmentMeta(appointment, nowMs);
  const isRequested = meta.actionable;
  const isAccepted =
    meta.effectiveState === "ACCEPTED" || meta.effectiveState === "CONFIRMED";
  const canPerformWrite = canReply && isMerchantActive;
  const isFormInteractive = isRequested && canPerformWrite;

  const [replyText, setReplyText] = useState(() => appointment.reply || "");
  const [busyMode, setBusyMode] = useState<
    "accept" | "decline" | "cancel" | null
  >(null);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const mountedRef = useRef(true);

  const effectiveMerchantId = merchantId || appointment.merchantId || "";
  const replyMutation = useReplyMerchantAppointmentMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const cancelMutation = useCancelMerchantAppointmentMutation(
    liveUserId,
    effectiveMerchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dirty = Boolean(isFormInteractive && replyText.trim().length > 0);
  const busy =
    busyMode !== null || replyMutation.isPending || cancelMutation.isPending;
  const controlsDisabled = !isFormInteractive || busy;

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
    if (busy) return;
    if (!isMerchantActive) {
      setError("当前店铺未处于营业状态，暂不可回复看货预约");
      return;
    }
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
        fallbackLotTitle: appointment._lotTitle || appointment.lotTitle,
      });
      if (!outcome.executed || !mountedRef.current) return;
      onReplied({
        ...outcome.data,
        _lotTitle: appointment._lotTitle,
      });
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

  const submitCancel = async () => {
    if (busy) return;
    if (!isMerchantActive) {
      setError("当前店铺未处于营业状态，暂不可取消看货预约");
      return;
    }
    if (!canReply) {
      setError("当前岗位无取消看货预约权限");
      return;
    }
    if (!isAccepted) {
      setError("仅已确认接待的看货预约支持取消");
      return;
    }
    setError("");
    setBusyMode("cancel");
    try {
      const outcome = await cancelMutation.submitAsync({
        appointmentId: appointment.id,
        lotTitleMap,
        fallbackLotTitle: appointment._lotTitle || appointment.lotTitle,
      });
      if (!outcome.executed || !mountedRef.current) return;
      onReplied({
        ...outcome.data,
        _lotTitle: appointment._lotTitle,
      });
      onNotify("已取消该场实地看货接待预约", "info");
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "取消看货预约失败"));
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
                disabled={!canPerformWrite || busy}
                onClick={() => void submitReply(false)}
              >
                {busyMode === "decline" ? "提交中…" : "婉拒改期"}
              </Button>
              <Button
                type="primary"
                loading={busyMode === "accept"}
                disabled={!canPerformWrite || busy}
                onClick={() => void submitReply(true)}
              >
                {busyMode === "accept" ? "确认中…" : "确认接待"}
              </Button>
            </Space>
          )}
          {isAccepted && (
            <Popconfirm
              title="确认取消该场已确认的看货接待预约？"
              description="取消后预约状态将变更为「已取消」，如需继续看货需由采购商重新提交预约。"
              okText="确认取消接待"
              cancelText="暂不取消"
              okButtonProps={{
                danger: true,
                loading: busyMode === "cancel",
              }}
              disabled={!canPerformWrite || busy}
              onConfirm={() => void submitCancel()}
            >
              <Button
                danger
                loading={busyMode === "cancel"}
                disabled={!canPerformWrite || busy}
              >
                {busyMode === "cancel" ? "取消中…" : "取消接待预约"}
              </Button>
            </Popconfirm>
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

        {(isRequested || isAccepted) && !isMerchantActive && (
          <Alert
            type="warning"
            showIcon
            title="当前店铺未处于营业状态，暂不可回复、确认、婉拒或取消看货预约"
          />
        )}

        {(isRequested || isAccepted) && isMerchantActive && !canReply && (
          <Alert
            type="info"
            showIcon
            title="当前岗位仅具备查看权限，无看货预约接待回复与取消权限"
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
                  <Button
                    key={preset}
                    size="small"
                    type={replyText === preset ? "primary" : "default"}
                    ghost={replyText === preset}
                    disabled={controlsDisabled}
                    className="h-auto whitespace-normal py-0.5 text-left"
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </Button>
                ))}
              </Space>
            </div>

            <div className="space-y-1.5">
              <div className="text-caption text-ink-muted">
                婉拒 / 建议改期说明：
              </div>
              <Space size={[6, 6]} wrap>
                {APPOINTMENT_DECLINE_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    size="small"
                    danger={replyText === preset}
                    disabled={controlsDisabled}
                    className="h-auto whitespace-normal py-0.5 text-left"
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </Button>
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
                disabled={controlsDisabled}
                readOnly={!isFormInteractive}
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
