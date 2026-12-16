import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal, Segmented, Space, Tag } from "antd";
import { USER_STATUS_PRESETS } from "../../../constants/domainLabels";
import {
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  type MemberAccountMeta,
} from "../../../domain/permissionMembers";
import { usePlatformUserStatusMutation } from "../../../queries/platform/platformGovernanceQueries";
import type { ToastMessage } from "../../../types";

export interface UserStatusRequest {
  prefillUserId: string;
  enableAccount: boolean;
}

function formatUserStatusError(cause: unknown): string {
  const err = cause as { status?: number; code?: string } | undefined;
  if (err?.status === 404 || err?.code === "NOT_FOUND") {
    return "未找到对应的成员账号，请核对账号编号";
  }
  return cause instanceof Error ? cause.message : "账号状态变更失败";
}

export function UserStatusModal({
  request,
  isPlatform,
  liveUserId,
  manageableStatusAccounts,
  memberAccountIndex,
  onClose,
  onSaved,
  onNotify,
}: {
  request: UserStatusRequest | null;
  isPlatform: boolean;
  liveUserId?: string;
  manageableStatusAccounts: Array<[string, string]>;
  memberAccountIndex: Map<string, MemberAccountMeta>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [statusUserId, setStatusUserId] = useState("");
  const [statusEnabled, setStatusEnabled] = useState(false);
  const [statusReason, setStatusReason] = useState("");
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    if (!request) return;
    setStatusError("");
    setStatusUserId(request.prefillUserId);
    setStatusEnabled(request.enableAccount);
    setStatusReason(
      request.enableAccount
        ? USER_STATUS_PRESETS.enable[0]
        : USER_STATUS_PRESETS.disable[0],
    );
  }, [request]);

  const statusSelectedHint = useMemo(
    () => formatSelectedAccountHint(statusUserId, memberAccountIndex),
    [statusUserId, memberAccountIndex],
  );

  const statusMutation = usePlatformUserStatusMutation(liveUserId, {
    onSuccess: async (_res, vars) => {
      await onSaved();
      const targetLabel = formatMemberTargetLabel(
        vars.userId,
        memberAccountIndex,
      );
      onNotify(
        vars.enabled
          ? `账号 ${targetLabel} 已恢复`
          : `账号 ${targetLabel} 已停用`,
        vars.enabled ? "success" : "info",
      );
      onClose();
      setStatusUserId("");
    },
    onError: (cause) => {
      setStatusError(formatUserStatusError(cause));
    },
  });

  const submitUserStatusChange = (event: FormEvent) => {
    event.preventDefault();
    const targetUser = statusUserId.trim();
    const reasonText = statusReason.trim();
    if (!targetUser) {
      setStatusError("请选择或输入目标账号编号");
      return;
    }
    if (liveUserId && targetUser === liveUserId) {
      setStatusError("不能停用或变更当前正在登录的管理员账号");
      return;
    }
    if (!reasonText) {
      setStatusError("请填写账号状态变更的审计原因");
      return;
    }
    setStatusError("");
    statusMutation.submit({
      userId: targetUser,
      enabled: statusEnabled,
      reason: reasonText,
    });
  };

  const presets = statusEnabled
    ? USER_STATUS_PRESETS.enable
    : USER_STATUS_PRESETS.disable;

  return (
    <Modal
      open={Boolean(request && isPlatform)}
      title="停用 / 恢复账号"
      onCancel={() => !statusMutation.isPending && onClose()}
      footer={null}
      destroyOnHidden
    >
      <form className="space-y-4" onSubmit={submitUserStatusChange}>
        {manageableStatusAccounts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-dense text-ink-muted">快捷选择成员：</div>
            <Space size={[6, 6]} wrap>
              {manageableStatusAccounts.map(([uid, name]) => (
                <Tag
                  key={uid}
                  color={statusUserId === uid ? "blue" : "default"}
                  className="m-0 cursor-pointer"
                  onClick={() => {
                    setStatusUserId(uid);
                    setStatusError("");
                  }}
                >
                  {name}
                </Tag>
              ))}
            </Space>
          </div>
        )}

        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            目标账号 <span className="text-status-danger">*</span>
          </div>
          <Input
            value={statusUserId}
            onChange={(e) => {
              setStatusUserId(e.target.value);
              setStatusError("");
            }}
            placeholder="选择上方账号或输入用户账号 ID"
          />
          {statusSelectedHint && (
            <div className="mt-1 text-caption text-ink-muted">
              {statusSelectedHint}
            </div>
          )}
        </div>

        <Segmented<"disable" | "enable">
          block
          value={statusEnabled ? "enable" : "disable"}
          options={[
            { label: "停用账号", value: "disable" },
            { label: "恢复账号", value: "enable" },
          ]}
          onChange={(val) => {
            const nextEnabled = val === "enable";
            setStatusEnabled(nextEnabled);
            if (
              nextEnabled &&
              USER_STATUS_PRESETS.disable.includes(statusReason)
            ) {
              setStatusReason(USER_STATUS_PRESETS.enable[0]);
            } else if (
              !nextEnabled &&
              USER_STATUS_PRESETS.enable.includes(statusReason)
            ) {
              setStatusReason(USER_STATUS_PRESETS.disable[0]);
            }
          }}
        />

        <div className="space-y-2">
          <div className="text-dense text-ink-muted">常用原因：</div>
          <Space size={[6, 6]} wrap>
            {presets.map((preset) => (
              <Tag
                key={preset}
                color={statusReason.trim() === preset ? "blue" : "default"}
                className="m-0 cursor-pointer"
                onClick={() => {
                  setStatusReason(preset);
                  setStatusError("");
                }}
              >
                {preset}
              </Tag>
            ))}
          </Space>
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              变更原因 <span className="text-status-danger">*</span>
            </div>
            <Input.TextArea
              rows={3}
              value={statusReason}
              onChange={(e) => {
                setStatusReason(e.target.value);
                setStatusError("");
              }}
              placeholder="填写操作原因，将记入操作日志"
            />
          </div>
        </div>

        {statusError && <Alert type="error" showIcon title={statusError} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={statusMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger={!statusEnabled}
            htmlType="submit"
            loading={statusMutation.isPending}
          >
            {statusEnabled ? "确认恢复账号" : "确认停用账号"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
