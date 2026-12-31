import { Button, Descriptions, Drawer, Space } from "antd";
import { ConsoleEvidencePreviewGroup } from "../../../components/console/ConsoleEvidenceUpload";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { CopyId } from "../../../components/primitives";
import {
  SellerTypeBadge,
  sellerTypeFullLabel,
} from "../../../components/ui/StatusBadges";
import {
  formatPayeeAccount,
  humanizeMerchantReason,
} from "../../../constants/domainLabels";
import { formatMerchantFulfillmentSummary } from "../../../domain/managementConsole";
import type { Merchant } from "../../../types";
import { formatCategories, money } from "../../../utils/format";

export type MerchantGovAction = "sellerType" | "suspend" | "restore";

export function MerchantDetailDrawer({
  detailMerchant,
  canReviewMerchant,
  canReadOrders = true,
  onClose,
  onOpenReview,
  onOpenGovernance,
}: {
  detailMerchant: Merchant | null;
  canReviewMerchant: boolean;
  canReadOrders?: boolean;
  onClose: () => void;
  onOpenReview: (merchant: Merchant) => void;
  onOpenGovernance: (merchant: Merchant, action: MerchantGovAction) => void;
}) {
  return (
    <Drawer
      open={Boolean(detailMerchant)}
      size="large"
      destroyOnHidden
      title={detailMerchant?.name ?? "商家详情"}
      extra={
        detailMerchant ? (
          <ConsoleStatusTag domain="merchant" code={detailMerchant.status} />
        ) : null
      }
      onClose={onClose}
      footer={
        detailMerchant ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Space size={8} wrap>
              {detailMerchant.status === "PENDING" && canReviewMerchant && (
                <Button
                  type="primary"
                  onClick={() => {
                    const target = detailMerchant;
                    onClose();
                    onOpenReview(target);
                  }}
                >
                  前往准入审核
                </Button>
              )}
              {detailMerchant.status === "ACTIVE" && canReviewMerchant && (
                <>
                  <Button
                    onClick={() => {
                      const target = detailMerchant;
                      onClose();
                      onOpenGovernance(target, "sellerType");
                    }}
                  >
                    变更卖家身份
                  </Button>
                  <Button
                    danger
                    onClick={() => {
                      const target = detailMerchant;
                      onClose();
                      onOpenGovernance(target, "suspend");
                    }}
                  >
                    暂停经营
                  </Button>
                </>
              )}
              {detailMerchant.status === "SUSPENDED" && canReviewMerchant && (
                <Button
                  type="primary"
                  onClick={() => {
                    const target = detailMerchant;
                    onClose();
                    onOpenGovernance(target, "restore");
                  }}
                >
                  恢复正常经营
                </Button>
              )}
            </Space>
            <Button onClick={onClose}>关闭</Button>
          </div>
        ) : null
      }
    >
      {detailMerchant && (
        <div className="space-y-4">
          <div className="text-dense text-ink-muted">
            {detailMerchant.sellerType
              ? sellerTypeFullLabel[detailMerchant.sellerType]
              : "待准入核定身份"}{" "}
            · 核准类目：{formatCategories(detailMerchant.category)}
          </div>

          {detailMerchant.qualificationRef && (
            <ConsoleEvidencePreviewGroup
              evidenceIds={[detailMerchant.qualificationRef]}
              labelPrefix="企业营业执照与准入资质影印件"
            />
          )}

          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="商家主体编号">
              <CopyId id={detailMerchant.id} />
            </Descriptions.Item>
            <Descriptions.Item label="企业主账号">
              {detailMerchant.ownerId ? (
                <CopyId id={detailMerchant.ownerId} />
              ) : (
                detailMerchant.owner
              )}
            </Descriptions.Item>
            <Descriptions.Item label="卖家身份类型">
              <Space size={6}>
                <SellerTypeBadge sellerType={detailMerchant.sellerType} />
                <span>
                  {detailMerchant.sellerType
                    ? sellerTypeFullLabel[detailMerchant.sellerType]
                    : "待准入核定"}
                </span>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="客服联系电话">
              {detailMerchant.servicePhone || "暂未登记"}
            </Descriptions.Item>
            <Descriptions.Item label="核准经营类目">
              {formatCategories(detailMerchant.category)}
            </Descriptions.Item>
            <Descriptions.Item label="收款结算账户">
              <Space size={6} wrap>
                <span>{formatPayeeAccount(detailMerchant.payeeRef)}</span>
                {detailMerchant.payeeRef && (
                  <CopyId id={detailMerchant.payeeRef} />
                )}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="商品规模与已付成交">
              在售 {detailMerchant.publishedProducts ?? detailMerchant.products}{" "}
              / 共 {detailMerchant.products} 款 ·{" "}
              {canReadOrders ? (
                <>
                  {money(detailMerchant.paidAmount)}（
                  {detailMerchant.paidOrderCount ?? 0} 笔）
                </>
              ) : (
                <span
                  className="text-ink-muted"
                  title="当前角色无订单读取权限，成交额已脱敏隐藏"
                >
                  —（无订单读取权限）
                </span>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="履约与自提网点">
              {formatMerchantFulfillmentSummary(detailMerchant).label}
            </Descriptions.Item>
            {detailMerchant.reason && (
              <Descriptions.Item label="审核与处理记录" span={2}>
                {humanizeMerchantReason(detailMerchant.reason)}
              </Descriptions.Item>
            )}
          </Descriptions>
        </div>
      )}
    </Drawer>
  );
}
