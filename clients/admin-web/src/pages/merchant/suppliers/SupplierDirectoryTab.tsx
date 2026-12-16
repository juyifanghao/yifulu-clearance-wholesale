import { useState } from "react";
import {
  Button,
  Empty,
  Popconfirm,
  Space,
  Table,
  Tag,
  type TableProps,
} from "antd";
import { CopyId } from "../../../components/primitives";
import {
  formatMerchantClientError,
  useRevokeMerchantSupplierApiKeyMutation,
  useRotateMerchantSupplierApiKeyMutation,
} from "../../../queries/merchantQueries";
import type { SupplierItem, ToastMessage } from "../../../types";
import type { IssuedSupplierKeyInfo } from "./SupplierApiKeyModal";
import { formatSupplierOperators } from "./supplierHelpers";

export interface SupplierDirectoryTabProps {
  liveUserId?: string;
  effectiveMerchantId: string;
  suppliers: ReadonlyArray<SupplierItem>;
  loading?: boolean;
  canManageSuppliers: boolean;
  canRevokeSupplierAccess?: boolean;
  onEdit: (item: SupplierItem) => void;
  onManageMembers: (item: SupplierItem) => void;
  onToggleState: (item: SupplierItem) => void;
  onKeyIssued: (info: IssuedSupplierKeyInfo) => void;
  onLiveMutated?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function SupplierDirectoryTab({
  liveUserId,
  effectiveMerchantId,
  suppliers,
  loading = false,
  canManageSuppliers,
  canRevokeSupplierAccess = false,
  onEdit,
  onManageMembers,
  onToggleState,
  onKeyIssued,
  onLiveMutated,
  onNotify,
}: SupplierDirectoryTabProps) {
  const canStopLoss = canManageSuppliers || canRevokeSupplierAccess;
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [activeKeyId, setActiveKeyId] = useState<string | null>(null);

  const rotateKeyMutation = useRotateMerchantSupplierApiKeyMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const revokeKeyMutation = useRevokeMerchantSupplierApiKeyMutation(
    liveUserId,
    effectiveMerchantId,
  );

  const busy = rotateKeyMutation.isPending || revokeKeyMutation.isPending;

  const handleRotateKey = async (item: SupplierItem) => {
    if (busy) return;
    setActiveKeyId(item.id);
    try {
      const outcome = await rotateKeyMutation.submitAsync({
        supplierId: item.id,
      });
      if (!outcome.executed) return;
      const issued = outcome.data;
      onKeyIssued({
        supplierName: item.name,
        supplierId: issued.supplierId,
        apiKey: issued.apiKey,
        apiKeyPrefix: issued.apiKeyPrefix,
      });
      await onLiveMutated?.();
      onNotify("已签发新的打单回调密钥，请立即复制保存", "success");
    } catch (cause) {
      onNotify(
        formatMerchantClientError(cause, "签发回调密钥失败"),
        "warning",
      );
    } finally {
      setActiveKeyId(null);
    }
  };

  const handleRevokeKey = async (item: SupplierItem) => {
    if (busy) return;
    setActiveKeyId(item.id);
    try {
      const outcome = await revokeKeyMutation.submitAsync({
        supplierId: item.id,
      });
      if (!outcome.executed) return;
      setConfirmRevokeId(null);
      await onLiveMutated?.();
      onNotify("已吊销该供应商的打单回调密钥", "info");
    } catch (cause) {
      onNotify(
        formatMerchantClientError(cause, "吊销回调密钥失败"),
        "warning",
      );
    } finally {
      setActiveKeyId(null);
    }
  };

  const columns: TableProps<SupplierItem>["columns"] = [
    {
      title: "供应商名称与备注",
      key: "name",
      width: 260,
      render: (_, item) => (
        <div className="max-w-xs space-y-0.5">
          <strong
            className="block truncate text-console font-semibold text-ink-primary"
            title={item.name}
          >
            {item.name}
          </strong>
          <div className="flex items-center gap-1.5 text-caption text-ink-muted">
            <span className="shrink-0">
              <CopyId id={item.id} />
            </span>
            {item.note && (
              <span className="min-w-0 truncate" title={item.note}>
                · {item.note}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      title: "联系人",
      key: "contact",
      render: (_, item) => (
        <div className="space-y-0.5">
          <div className="text-dense font-medium text-ink-primary">
            {item.contactName || "未填联系人"}
          </div>
          <div className="text-caption text-ink-muted">
            {item.contactPhone || "未留电话"}
          </div>
        </div>
      ),
    },
    {
      title: "授权门户账号",
      key: "members",
      render: (_, item) => {
        const operators = formatSupplierOperators(item.memberUserIds);
        return (
          <div className="space-y-0.5">
            <div className="text-dense font-medium text-ink-primary">
              {item.memberUserIds?.length ?? 0} 个操作员
            </div>
            <div
              className="text-caption text-ink-muted"
              title={operators.title}
            >
              {operators.text}
            </div>
          </div>
        );
      },
    },
    {
      title: "打单接口密钥",
      key: "apiKey",
      render: (_, item) =>
        item.apiKeyPrefix ? (
          <Tag color="blue" className="m-0 font-mono">
            {item.apiKeyPrefix}••••
          </Tag>
        ) : (
          <span className="text-caption text-ink-muted">未签发</span>
        ),
    },
    {
      title: "合作状态",
      key: "state",
      render: (_, item) => (
        <Tag
          color={item.state === "ACTIVE" ? "success" : "default"}
          className="m-0"
        >
          {item.state === "ACTIVE" ? "正常合作" : "已停用"}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, item) => (
        <Space size={6} wrap onClick={(e) => e.stopPropagation()}>
          <Button
            size="small"
            disabled={!canManageSuppliers || busy}
            onClick={() => onEdit(item)}
          >
            编辑
          </Button>
          <Button
            size="small"
            disabled={!canStopLoss || busy}
            onClick={() => onManageMembers(item)}
          >
            绑定账号
          </Button>
          {item.apiKeyPrefix ? (
            <Popconfirm
              title="确认轮换打单接口密钥？"
              description="轮换后原密钥将立即失效，已接入的外部 ERP/打单系统需同步更新新密钥。"
              okText="确认轮换"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              disabled={!canManageSuppliers || busy || item.state !== "ACTIVE"}
              onConfirm={() => void handleRotateKey(item)}
            >
              <Button
                size="small"
                type="primary"
                ghost
                loading={rotateKeyMutation.isPending && activeKeyId === item.id}
                disabled={!canManageSuppliers || busy || item.state !== "ACTIVE"}
              >
                轮换密钥
              </Button>
            </Popconfirm>
          ) : (
            <Button
              size="small"
              type="primary"
              ghost
              loading={rotateKeyMutation.isPending && activeKeyId === item.id}
              disabled={!canManageSuppliers || busy || item.state !== "ACTIVE"}
              onClick={() => void handleRotateKey(item)}
            >
              签发密钥
            </Button>
          )}
          {item.apiKeyPrefix &&
            (confirmRevokeId === item.id ? (
              <Space size={4}>
                <Button
                  size="small"
                  danger
                  type="primary"
                  loading={
                    revokeKeyMutation.isPending && activeKeyId === item.id
                  }
                  disabled={busy}
                  onClick={() => void handleRevokeKey(item)}
                >
                  确认吊销
                </Button>
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() => setConfirmRevokeId(null)}
                >
                  取消
                </Button>
              </Space>
            ) : (
              <Button
                size="small"
                danger
                disabled={!canStopLoss || busy}
                onClick={() => setConfirmRevokeId(item.id)}
              >
                吊销
              </Button>
            ))}
          <Button
            size="small"
            danger={item.state === "ACTIVE"}
            disabled={!canManageSuppliers || busy}
            onClick={() => onToggleState(item)}
          >
            {item.state === "ACTIVE" ? "停用" : "启用"}
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <Table<SupplierItem>
      columns={columns}
      dataSource={[...suppliers]}
      rowKey="id"
      loading={loading}
      pagination={false}
      scroll={{ x: "max-content" }}
      locale={{
        emptyText: (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <div className="space-y-1 py-2">
                <div className="text-console font-medium text-ink-secondary">
                  暂无代发供应商
                </div>
                <div className="text-dense text-ink-muted">
                  新增供应商后，可在商品发布或编辑页开启厂家一件代发
                </div>
              </div>
            }
          />
        ),
      }}
    />
  );
}
