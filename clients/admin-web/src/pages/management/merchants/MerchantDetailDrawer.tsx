import { EvidenceImage } from "../../../components/EvidenceImage";
import { Drawer } from "../../../components/Overlays";
import {
  CopyId,
  SellerTypeBadge,
  StatusBadge,
  formatCategories,
  money,
  sellerTypeFullLabel,
} from "../../../components/ui";
import {
  formatPayeeAccount,
  humanizeMerchantReason,
  merchantStatusLabel,
} from "../../../constants/domainLabels";
import { formatMerchantFulfillmentSummary } from "../../../domain/managementConsole";
import type { Merchant } from "../../../types";

export type MerchantGovAction = "sellerType" | "suspend" | "restore";

export function MerchantDetailDrawer({
  detailMerchant,
  canReviewMerchant,
  onClose,
  onOpenReview,
  onOpenGovernance,
}: {
  detailMerchant: Merchant | null;
  canReviewMerchant: boolean;
  onClose: () => void;
  onOpenReview: (merchant: Merchant) => void;
  onOpenGovernance: (merchant: Merchant, action: MerchantGovAction) => void;
}) {
  return (
    <Drawer
      open={Boolean(detailMerchant)}
      width="lg"
      title={detailMerchant?.name ?? "商家详情"}
      badge={
        detailMerchant ? (
          <StatusBadge status={merchantStatusLabel(detailMerchant.status)} />
        ) : null
      }
      subtitle={
        detailMerchant ? (
          <span>
            {detailMerchant.sellerType
              ? sellerTypeFullLabel[detailMerchant.sellerType]
              : "待准入核定身份"}{" "}
            · 核准类目：{formatCategories(detailMerchant.category)}
          </span>
        ) : null
      }
      onClose={onClose}
      footer={
        detailMerchant ? (
          <>
            <div className="row-actions">
              {detailMerchant.status === "PENDING" && canReviewMerchant && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const target = detailMerchant;
                    onClose();
                    onOpenReview(target);
                  }}
                >
                  前往准入审核
                </button>
              )}
              {detailMerchant.status === "ACTIVE" && canReviewMerchant && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      const target = detailMerchant;
                      onClose();
                      onOpenGovernance(target, "sellerType");
                    }}
                  >
                    变更卖家身份
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      const target = detailMerchant;
                      onClose();
                      onOpenGovernance(target, "suspend");
                    }}
                  >
                    暂停经营
                  </button>
                </>
              )}
              {detailMerchant.status === "SUSPENDED" && canReviewMerchant && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const target = detailMerchant;
                    onClose();
                    onOpenGovernance(target, "restore");
                  }}
                >
                  恢复正常经营
                </button>
              )}
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
            >
              关闭
            </button>
          </>
        ) : null
      }
    >
      {detailMerchant && (
        <>
          <EvidenceImage
            evidenceId={detailMerchant.qualificationRef}
            alt={`${detailMerchant.name} 营业资质证照`}
            label="企业营业执照与准入资质影印件"
            className="mb-14"
          />
          <dl className="detail-kv-grid">
            <div>
              <dt>商家主体编号</dt>
              <dd>
                <CopyId id={detailMerchant.id} />
              </dd>
            </div>
            <div>
              <dt>企业主账号</dt>
              <dd>
                {detailMerchant.ownerId ? (
                  <CopyId id={detailMerchant.ownerId} />
                ) : (
                  detailMerchant.owner
                )}
              </dd>
            </div>
            <div>
              <dt>卖家身份类型</dt>
              <dd className="inline-badge-dd">
                <SellerTypeBadge sellerType={detailMerchant.sellerType} />
                <span>
                  {detailMerchant.sellerType
                    ? sellerTypeFullLabel[detailMerchant.sellerType]
                    : "待准入核定"}
                </span>
              </dd>
            </div>
            <div>
              <dt>客服联系电话</dt>
              <dd>{detailMerchant.servicePhone || "暂未登记"}</dd>
            </div>
            <div>
              <dt>核准经营类目</dt>
              <dd>{formatCategories(detailMerchant.category)}</dd>
            </div>
            <div>
              <dt>收款结算账户</dt>
              <dd className="inline-badge-dd">
                <span>{formatPayeeAccount(detailMerchant.payeeRef)}</span>
                {detailMerchant.payeeRef && (
                  <CopyId id={detailMerchant.payeeRef} />
                )}
              </dd>
            </div>
            <div>
              <dt>商品规模与已付成交</dt>
              <dd>
                在售 {detailMerchant.publishedProducts ?? detailMerchant.products}{" "}
                / 共 {detailMerchant.products} 款 ·{" "}
                {money(detailMerchant.paidAmount)}（
                {detailMerchant.paidOrderCount ?? 0} 笔）
              </dd>
            </div>
            <div>
              <dt>履约与自提网点</dt>
              <dd>{formatMerchantFulfillmentSummary(detailMerchant).label}</dd>
            </div>
            {detailMerchant.reason && (
              <div className="full">
                <dt>审核与处理记录</dt>
                <dd>{humanizeMerchantReason(detailMerchant.reason)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </Drawer>
  );
}
