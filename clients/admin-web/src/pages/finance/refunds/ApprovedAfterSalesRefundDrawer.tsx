import { useMemo, useState } from "react";
import { Alert, Button, Card, Empty, Space } from "antd";
import { ConsoleDrawer } from "../../../components/console/ConsoleDrawer";
import { ConsoleEvidencePreviewGroup } from "../../../components/console/ConsoleEvidenceUpload";
import { CopyId } from "../../../components/ui";
import { isForbiddenQueryError } from "../../../queries/financeQueries";
import {
  usePlatformAfterSalesQuery,
  useRequestAfterSalesRefundMutation,
} from "../../../queries/platform/platformAfterSalesQueries";
import { flattenInfinitePages } from "../../../queries/supplierQueries";
import type { AfterSalesItem, ToastMessage } from "../../../types";
import { money } from "../../../utils/format";

export function ApprovedAfterSalesRefundDrawer({
  open,
  userId,
  canVerify,
  isMakerCheckerBlocked,
  onClose,
  onFinanceMutated,
  onNotify,
}: {
  open: boolean;
  userId?: string;
  canVerify: boolean;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onClose: () => void;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [expandedEvidenceId, setExpandedEvidenceId] = useState<string | null>(
    null,
  );

  const afterSalesQuery = usePlatformAfterSalesQuery(userId, open && canVerify);
  const allCases = useMemo(
    () => flattenInfinitePages(afterSalesQuery.data?.pages),
    [afterSalesQuery.data?.pages],
  );
  const approvedCases = useMemo(
    () => allCases.filter((item) => item.rawState === "APPROVED"),
    [allCases],
  );

  const requestRefundMutation = useRequestAfterSalesRefundMutation(userId, {
    onSuccess: () => {
      setSubmittingId(null);
      setActionError("");
      onFinanceMutated?.();
      onNotify("退款申请单已生成，现可在退款执行列表完成打款", "success");
    },
    onError: (cause) => {
      setSubmittingId(null);
      setActionError(
        cause instanceof Error ? cause.message : "生成退款单失败，请稍后重试",
      );
    },
  });

  const handleRequestRefund = (item: AfterSalesItem) => {
    setActionError("");
    setSubmittingId(item.id);
    requestRefundMutation.submit(item);
  };

  const loadError =
    afterSalesQuery.error && !isForbiddenQueryError(afterSalesQuery.error)
      ? afterSalesQuery.error
      : null;

  return (
    <ConsoleDrawer
      open={open}
      size="large"
      destroyOnHidden
      busy={requestRefundMutation.isPending}
      title="待发起退款的已批售后单"
      onClose={onClose}
      extra={
        <Button
          size="small"
          loading={afterSalesQuery.isFetching}
          onClick={() => void afterSalesQuery.refetch()}
        >
          刷新
        </Button>
      }
    >
      <div className="space-y-3.5">
        <Alert
          type="info"
          showIcon
          title="此处展示已审核/仲裁通过、尚未生成正式退款单的售后工单。独立财务可直接核对商品与举证图后生成退款单。"
        />

        {loadError && (
          <Alert
            type="error"
            showIcon
            title="读取已批售后单失败"
            description={
              loadError instanceof Error ? loadError.message : "请稍后重试"
            }
          />
        )}

        {actionError && <Alert type="error" showIcon title={actionError} />}

        {!afterSalesQuery.isLoading && approvedCases.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="当前暂无待发起退款的已批售后单"
          />
        ) : (
          <div className="space-y-3">
            {approvedCases.map((item) => {
              const blocked = isMakerCheckerBlocked(
                item.ownerId ?? "",
                item.merchantId ?? "",
              );
              const isBusy =
                requestRefundMutation.isPending && submittingId === item.id;
              const hasEvidence = Boolean(item.evidenceIds?.length);
              const evidenceOpen = expandedEvidenceId === item.id;

              return (
                <Card
                  key={item.id}
                  size="small"
                  className="border-line bg-surface"
                  title={
                    <Space size={8} wrap>
                      <CopyId id={item.id} />
                      <span className="text-dense font-normal text-ink-muted">
                        订单 <CopyId id={item.order} />
                      </span>
                    </Space>
                  }
                  extra={
                    <Button
                      size="small"
                      type="primary"
                      loading={isBusy}
                      disabled={
                        !canVerify ||
                        blocked ||
                        requestRefundMutation.isPending
                      }
                      title={
                        !canVerify
                          ? "需财务核验权限"
                          : blocked
                            ? "不能为本人或所属商家生成平台退款单，请由独立财务处理"
                            : undefined
                      }
                      onClick={() => handleRequestRefund(item)}
                    >
                      生成退款单
                    </Button>
                  }
                >
                  <div className="space-y-1.5 text-dense text-ink-secondary">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink-primary">
                        {item.item}
                      </span>
                      {item.amount != null && (
                        <strong className="text-status-danger">
                          应退：{money(item.amount)}
                        </strong>
                      )}
                    </div>
                    <div>买家：{item.buyer}</div>
                    <div>申请原因：{item.reason}</div>
                    {item.decisionReason && (
                      <div className="text-caption text-ink-muted">
                        审核 / 裁决说明：{item.decisionReason}
                      </div>
                    )}
                    {hasEvidence && (
                      <div className="pt-1">
                        <Button
                          type="link"
                          size="small"
                          className="px-0"
                          onClick={() =>
                            setExpandedEvidenceId(evidenceOpen ? null : item.id)
                          }
                        >
                          {evidenceOpen
                            ? "收起买家举证图"
                            : `查看买家举证图（${item.evidenceIds?.length ?? 0} 张）`}
                        </Button>
                        {evidenceOpen && item.evidenceIds && (
                          <div className="mt-2">
                            <ConsoleEvidencePreviewGroup
                              evidenceIds={item.evidenceIds}
                              labelPrefix="售后举证凭证"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {afterSalesQuery.hasNextPage && (
          <div className="flex justify-center pt-1">
            <Button
              size="small"
              loading={afterSalesQuery.isFetchingNextPage}
              onClick={() => void afterSalesQuery.fetchNextPage()}
            >
              加载更多售后单
            </Button>
          </div>
        )}
      </div>
    </ConsoleDrawer>
  );
}
