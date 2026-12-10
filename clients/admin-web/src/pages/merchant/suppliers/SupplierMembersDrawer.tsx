import { useEffect, useRef, useState } from "react";
import { PlusOutlined } from "@ant-design/icons";
import { Alert, Button, Form, Input, Modal, Space, Tag } from "antd";
import {
  formatMerchantClientError,
  useSetMerchantSupplierMembersMutation,
} from "../../../queries/merchantQueries";
import type { SupplierItem, ToastMessage } from "../../../types";
import { parseMemberTokens } from "./supplierHelpers";

export interface SupplierMembersDrawerProps {
  liveUserId?: string;
  merchantId?: string;
  supplier: SupplierItem;
  onLiveSaved?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierMembersDrawer({
  liveUserId,
  merchantId,
  supplier,
  onLiveSaved,
  onNotify,
  onClose,
}: SupplierMembersDrawerProps) {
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
    const tokens = parseMemberTokens(rawText);
    if (tokens.length === 0) return;
    setMemberTags((prev) => Array.from(new Set([...prev, ...tokens])));
    setMemberDraft("");
  };

  const submitMembers = async () => {
    if (setMembersMutation.isPending) return;
    const pendingTokens = parseMemberTokens(memberDraft);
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
        setModalError(
          formatMerchantClientError(cause, "更新代发操作员失败"),
        );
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

        <Form.Item
          label="添加操作员账号 ID（支持逗号或空格批量粘贴）"
          className="mb-0"
        >
          <Space.Compact className="w-full">
            <Input
              value={memberDraft}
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
