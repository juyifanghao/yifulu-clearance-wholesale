import { useEffect, useRef, useState } from "react";
import { PlusOutlined } from "@ant-design/icons";
import { Alert, Button, Form, Input, Modal, Space, Tag } from "antd";
import {
  formatMerchantClientError,
  useSetMerchantSupplierMembersMutation,
} from "../../../queries/merchantQueries";
import type { SupplierItem, ToastMessage } from "../../../types";
import { parseMemberTokens } from "./supplierHelpers";

function formatMembersError(cause: unknown): string {
  if (cause && typeof cause === "object") {
    const err = cause as { status?: unknown; code?: unknown };
    const code =
      typeof err.code === "string" ? err.code.trim().toUpperCase() : "";
    if (
      code === "NOT_FOUND" ||
      (err.status === 404 && code !== "SUPPLIER_NOT_FOUND")
    ) {
      return "未找到对应的用户账号，请核对账号 ID 后重试";
    }
  }
  return formatMerchantClientError(cause, "更新代发操作员失败");
}

export interface SupplierMembersDrawerProps {
  liveUserId?: string;
  merchantId?: string;
  supplier: SupplierItem;
  allowAddMember?: boolean;
  onLiveSaved?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierMembersDrawer({
  liveUserId,
  merchantId,
  supplier,
  allowAddMember = true,
  onLiveSaved,
  onNotify,
  onClose,
}: SupplierMembersDrawerProps) {
  const removeOnly = !allowAddMember;
  const [memberTags, setMemberTags] = useState<string[]>(() => [
    ...(supplier.memberUserIds ?? []),
  ]);
  const [memberDraft, setMemberDraft] = useState("");
  const [modalError, setModalError] = useState("");
  const mountedRef = useRef(true);

  const effectiveMerchantId = merchantId || supplier.merchantId || "";
  const setMembersMutation = useSetMerchantSupplierMembersMutation(
    liveUserId,
    effectiveMerchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const addDraftMembers = (rawText: string) => {
    if (removeOnly) return;
    const tokens = parseMemberTokens(rawText);
    if (tokens.length === 0) return;
    setMemberTags((prev) => Array.from(new Set([...prev, ...tokens])));
    setMemberDraft("");
  };

  const submitMembers = async () => {
    if (setMembersMutation.isPending) return;
    const pendingTokens = removeOnly ? [] : parseMemberTokens(memberDraft);
    const finalIds = Array.from(new Set([...memberTags, ...pendingTokens]));
    setModalError("");
    try {
      const outcome = await setMembersMutation.submitAsync({
        supplierId: supplier.id,
        memberUserIds: finalIds,
      });
      if (!outcome.executed || !mountedRef.current) return;
      await onLiveSaved?.();
      if (!mountedRef.current) return;
      onNotify("代发操作员账号绑定已保存", "success");
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setModalError(formatMembersError(cause));
      }
    }
  };

  return (
    <Modal
      open
      width={560}
      destroyOnHidden
      mask={{ closable: !setMembersMutation.isPending }}
      closable={!setMembersMutation.isPending}
      title={`绑定代发门户账号 · ${supplier.name}`}
      onCancel={() => !setMembersMutation.isPending && onClose()}
      footer={
        <Space>
          <Button disabled={setMembersMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            loading={setMembersMutation.isPending}
            onClick={() => void submitMembers()}
          >
            {setMembersMutation.isPending ? "保存中…" : "保存授权绑定"}
          </Button>
        </Space>
      }
    >
      <Form layout="vertical" component="div" className="space-y-3.5 pt-1">
        <Alert
          type="info"
          showIcon
          title="被授权账号仅可登录代发门户处理该厂家的派单，不可查看买家金额与店铺数据。"
        />

        {removeOnly && (
          <Alert
            type="warning"
            showIcon
            title="当前店铺处于停用态，仅允许移除已绑定代发操作员止损，暂不支持新增绑定。"
          />
        )}

        <Form.Item
          label="添加操作员账号 ID（支持逗号或空格批量粘贴）"
          className="mb-0"
        >
          <Space.Compact className="w-full">
            <Input
              value={memberDraft}
              disabled={removeOnly || setMembersMutation.isPending}
              onChange={(e) => setMemberDraft(e.target.value)}
              onPressEnter={(e) => {
                e.preventDefault();
                addDraftMembers(memberDraft);
              }}
              placeholder="输入用户账号 ID，如 usr_xxx"
              aria-label="添加操作员账号 ID"
            />
            <Button
              icon={<PlusOutlined />}
              disabled={removeOnly || setMembersMutation.isPending}
              onClick={() => addDraftMembers(memberDraft)}
            >
              添加账号
            </Button>
          </Space.Compact>
        </Form.Item>

        <div className="space-y-2">
          <div className="text-dense font-semibold text-ink-primary">
            已绑定账号（{memberTags.length}）
          </div>
          {memberTags.length === 0 ? (
            <div className="rounded-md border border-dashed border-line bg-canvas-subtle p-3 text-caption text-ink-muted">
              当前未绑定任何门户操作员账号，保存后将清空授权列表
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 rounded-md border border-line bg-canvas-subtle p-3">
              {memberTags.map((uid) => (
                <Tag
                  key={uid}
                  closable
                  className="m-0 font-mono"
                  onClose={(e) => {
                    e.preventDefault();
                    setMemberTags((prev) => prev.filter((item) => item !== uid));
                  }}
                >
                  {uid}
                </Tag>
              ))}
            </div>
          )}
        </div>

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </Form>
    </Modal>
  );
}
