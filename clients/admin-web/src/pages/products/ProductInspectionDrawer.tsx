import { useState } from "react";
import { CheckOutlined } from "@ant-design/icons";
import {
  Button,
  Descriptions,
  Drawer,
  Image,
  Space,
  Table,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { CopyId } from "../../components/primitives";
import { ProductThumb } from "../../components/ProductThumb";
import { SellerTypeBadge } from "../../components/ui/StatusBadges";
import { resolveClearanceLotState } from "../../domain/clearanceValidity";
import { formatMoneyFromCents } from "../../domain/money";
import type { PriceTier, Product } from "../../types";
import { formatCategory, modeLabel, money } from "../../utils/format";
import { formatConditionText, formatDeliveryMethods } from "./productHelpers";

export function ProductInspectionDrawer({
  detailProduct,
  isPlatform,
  memberMerchantIds,
  approving = false,
  canReviewProduct,
  canSuspendProduct,
  onClose,
  onApprove,
  onOpenReject,
  onOpenSuspend,
}: {
  detailProduct: Product | null;
  isPlatform: boolean;
  memberMerchantIds: string[];
  approving?: boolean;
  canReviewProduct: (product: Product) => boolean;
  canSuspendProduct: (product: Product) => boolean;
  onClose: () => void;
  onApprove: (product: Product) => boolean | void | Promise<boolean | void>;
  onOpenReject: (product: Product) => void;
  onOpenSuspend: (product: Product) => void;
}) {
  const [submittingApprove, setSubmittingApprove] = useState(false);
  const approveBusy = approving || submittingApprove;
  const isExpiredPendingClearance = Boolean(
    detailProduct &&
      detailProduct.mode === "clearance" &&
      detailProduct.status === "PENDING_REVIEW" &&
      resolveClearanceLotState({
        listingState: detailProduct.status,
        effectiveState: detailProduct.effectiveState,
        expired: detailProduct.expired,
        expiresAtIso: detailProduct.expiresAtIso,
        expiresAt: detailProduct.expiresAt,
      }).expired,
  );
  const sortedTiers =
    detailProduct?.mode === "wholesale" &&
    detailProduct.tiers &&
    detailProduct.tiers.length > 0
      ? [...detailProduct.tiers].sort((a, b) => a.threshold - b.threshold)
      : [];
  const firstTier = sortedTiers[0];
  const lowestTierPrice =
    sortedTiers.length > 0
      ? Math.min(...sortedTiers.map((tier) => tier.unitPrice))
      : null;
  const hasTierSpread =
    firstTier != null &&
    lowestTierPrice != null &&
    lowestTierPrice < firstTier.unitPrice;
  const tierColumns: TableProps<PriceTier>["columns"] = detailProduct
    ? [
        {
          title: "起订量",
          dataIndex: "threshold",
          key: "threshold",
          render: (threshold: number) => (
            <strong>
              ≥ {threshold} {detailProduct.unit ?? "件"}
            </strong>
          ),
        },
        {
          title: "阶梯单价",
          dataIndex: "unitPrice",
          key: "unitPrice",
          align: "right",
          render: (unitPrice: number) => (
            <strong className="font-semibold text-ink-primary">
              {money(unitPrice)}
            </strong>
          ),
        },
      ]
    : [];

  return (
    <Drawer
      open={Boolean(detailProduct)}
      size="large"
      destroyOnHidden
      title={detailProduct?.title ?? "商品详情"}
      closable={!approveBusy}
      keyboard={!approveBusy}
      mask={{ closable: !approveBusy }}
      extra={
        detailProduct ? (
          <Space size={6}>
            <ConsoleStatusTag domain="product" code={detailProduct.status} />
            {isExpiredPendingClearance && (
              <Tag color="error" className="m-0">
                已过有效期
              </Tag>
            )}
          </Space>
        ) : null
      }
      onClose={() => !approveBusy && onClose()}
      footer={
        detailProduct ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Space size={8} wrap>
              {isPlatform && detailProduct.status === "PENDING_REVIEW" && (
                <>
                  <Button
                    type="primary"
                    icon={<CheckOutlined />}
                    loading={approveBusy}
                    disabled={
                      !canReviewProduct(detailProduct) ||
                      isExpiredPendingClearance ||
                      approveBusy
                    }
                    title={
                      isExpiredPendingClearance
                        ? "该清仓批次已超过截止有效期，无法审核通过，请驳回"
                        : memberMerchantIds.includes(detailProduct.merchantId)
                          ? "不能审核所属商家的商品"
                          : !canReviewProduct(detailProduct)
                            ? "当前账号无对应板块商品审核权限"
                            : undefined
                    }
                    onClick={async () => {
                      setSubmittingApprove(true);
                      try {
                        const result = await onApprove(detailProduct);
                        if (result !== false) {
                          onClose();
                        }
                      } finally {
                        setSubmittingApprove(false);
                      }
                    }}
                  >
                    审核通过并上架
                  </Button>
                  <Button
                    danger
                    disabled={!canReviewProduct(detailProduct) || approveBusy}
                    title={
                      memberMerchantIds.includes(detailProduct.merchantId)
                        ? "不能驳回所属商家的商品"
                        : !canReviewProduct(detailProduct)
                          ? "当前账号无对应板块商品审核权限"
                          : undefined
                    }
                    onClick={() => {
                      const target = detailProduct;
                      onClose();
                      onOpenReject(target);
                    }}
                  >
                    驳回修改
                  </Button>
                </>
              )}
              {isPlatform && detailProduct.status === "PUBLISHED" && (
                <Button
                  danger
                  disabled={!canSuspendProduct(detailProduct) || approveBusy}
                  title={
                    !canSuspendProduct(detailProduct)
                      ? "当前账号不可强制下架该商品"
                      : undefined
                  }
                  onClick={() => {
                    const target = detailProduct;
                    onClose();
                    onOpenSuspend(target);
                  }}
                >
                  强制下架
                </Button>
              )}
            </Space>
            <Button disabled={approveBusy} onClick={onClose}>
              关闭
            </Button>
          </div>
        ) : null
      }
    >
      {detailProduct && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start gap-4 rounded-xl border border-line bg-canvas-subtle p-4">
            {detailProduct.imageUrl ? (
              <Image
                src={detailProduct.imageUrl}
                alt={detailProduct.title}
                width={96}
                height={96}
                className="rounded-lg object-cover"
              />
            ) : (
              <ProductThumb product={detailProduct} large />
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="text-dense text-ink-muted">
                {modeLabel[detailProduct.mode]} ·{" "}
                {formatCategory(detailProduct.category)}
              </div>
              <h3 className="m-0 text-base font-bold text-ink-primary">
                {detailProduct.title}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-console text-ink-secondary">
                <span>{detailProduct.merchantName}</span>
                <SellerTypeBadge sellerType={detailProduct.sellerType} />
              </div>
              <div className="flex flex-wrap items-baseline gap-2 pt-1">
                <strong className="text-lg font-bold text-brand-platform">
                  {hasTierSpread && lowestTierPrice != null
                    ? `${money(lowestTierPrice)} 起`
                    : money(detailProduct.price)}
                </strong>
                <span className="text-caption text-ink-muted">
                  {detailProduct.mode === "clearance"
                    ? detailProduct.saleMode === "TAKE_ALL"
                      ? "整批买断总价"
                      : "按件清仓单价"
                    : hasTierSpread && firstTier
                      ? `${detailProduct.minOrderQty ?? firstTier.threshold}${detailProduct.unit ?? "件"}起批 · 首档 ${money(firstTier.unitPrice)}/${detailProduct.unit ?? "件"}`
                      : `${detailProduct.minOrderQty ?? 1}${detailProduct.unit ?? "件"}起批`}
                </span>
              </div>
            </div>
          </div>

          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="商品发布编号">
              <CopyId id={detailProduct.listingId || detailProduct.id} />
            </Descriptions.Item>
            <Descriptions.Item label="所属类目">
              {formatCategory(detailProduct.category)}
            </Descriptions.Item>
            <Descriptions.Item label="可售库存 / 累计已售">
              {detailProduct.stockRestricted
                ? "无库存读取权限"
                : `${detailProduct.stock.toLocaleString()} / ${detailProduct.sold.toLocaleString()} ${detailProduct.unit ?? "件"}`}
            </Descriptions.Item>
            <Descriptions.Item label="履约与交付方式">
              {detailProduct.stockSource === "DROPSHIP"
                ? "合作供应商代发"
                : "商家自营仓发"}{" "}
              · {formatDeliveryMethods(detailProduct.deliveryMethods)}
            </Descriptions.Item>
            {detailProduct.deliveryFeeCents != null && (
              <Descriptions.Item label="基础运费标准">
                {detailProduct.deliveryFeeCents === 0
                  ? "包邮 / 自提免运费"
                  : formatMoneyFromCents(detailProduct.deliveryFeeCents)}
              </Descriptions.Item>
            )}
            <Descriptions.Item label="最近更新时间">
              {detailProduct.updatedAt}
            </Descriptions.Item>

            {(detailProduct.baseUnit ||
              (detailProduct.unitsPerPackage ?? 1) > 1) && (
              <Descriptions.Item label="包装换算规格">
                1 {detailProduct.unit ?? "件"} ={" "}
                {detailProduct.unitsPerPackage ?? 1}{" "}
                {detailProduct.baseUnit || detailProduct.unit || "件"}
              </Descriptions.Item>
            )}

            {detailProduct.mode === "clearance" ? (
              <>
                <Descriptions.Item label="售卖方式">
                  {detailProduct.saleMode === "TAKE_ALL"
                    ? "整批打包转让"
                    : "按件拆分销售"}
                </Descriptions.Item>
                <Descriptions.Item label="物资成色">
                  {formatConditionText(detailProduct.condition)}
                </Descriptions.Item>
                {detailProduct.publicLocation && (
                  <Descriptions.Item label="所在地区">
                    {detailProduct.publicLocation}
                  </Descriptions.Item>
                )}
                {detailProduct.expiresAt && (
                  <Descriptions.Item label="批次有效期至">
                    {detailProduct.expiresAt}
                  </Descriptions.Item>
                )}
                {detailProduct.defects && (
                  <Descriptions.Item label="瑕疵与使用情况披露" span={2}>
                    {detailProduct.defects}
                  </Descriptions.Item>
                )}
                {detailProduct.handoverTerms && (
                  <Descriptions.Item label="交接与提货说明" span={2}>
                    {detailProduct.handoverTerms}
                  </Descriptions.Item>
                )}
              </>
            ) : (
              <>
                <Descriptions.Item label="起批与加购步进">
                  {detailProduct.minOrderQty ?? 1}
                  {detailProduct.unit ?? "件"}起批 · 每次递增{" "}
                  {detailProduct.purchaseStep ?? 1}
                  {detailProduct.unit ?? "件"}
                </Descriptions.Item>
                <Descriptions.Item label="拿样采购策略">
                  {detailProduct.sampleUnitPriceCents != null &&
                  detailProduct.sampleUnitPriceCents > 0
                    ? `支持拿样 · ${formatMoneyFromCents(detailProduct.sampleUnitPriceCents)}/${detailProduct.baseUnit || detailProduct.unit || "件"}${detailProduct.maxSampleQty != null ? ` · 限购 ${detailProduct.maxSampleQty} ${detailProduct.baseUnit || detailProduct.unit || "件"}` : ""}`
                    : "不支持拿样"}
                </Descriptions.Item>
                <Descriptions.Item label="商家货号与规格">
                  {detailProduct.skuCode || "标准统规"}
                  {detailProduct.specs ? ` · ${detailProduct.specs}` : ""}
                </Descriptions.Item>
                {detailProduct.description && (
                  <Descriptions.Item label="商品采购说明" span={2}>
                    {detailProduct.description}
                  </Descriptions.Item>
                )}
              </>
            )}

            {detailProduct.reason && (
              <Descriptions.Item label="审核与处理记录" span={2}>
                {detailProduct.reason}
              </Descriptions.Item>
            )}
          </Descriptions>

          {detailProduct.mode === "wholesale" &&
            detailProduct.tiers &&
            detailProduct.tiers.length > 0 && (
              <div className="space-y-2">
                <div className="text-console font-semibold text-ink-primary">
                  阶梯批发报价表
                </div>
                <Table<PriceTier>
                  columns={tierColumns}
                  dataSource={detailProduct.tiers}
                  rowKey={(tier) => `${tier.threshold}-${tier.unitPrice}`}
                  size="small"
                  pagination={false}
                />
              </div>
            )}

          {detailProduct.mode === "clearance" &&
            detailProduct.assets &&
            detailProduct.assets.length > 0 && (
              <div className="space-y-2">
                <div className="text-console font-semibold text-ink-primary">
                  清仓批次物资明细
                </div>
                <Table<{ name: string; quantity: number; unit: string }>
                  columns={[
                    { title: "物资名称", dataIndex: "name", key: "name" },
                    {
                      title: "核定数量",
                      dataIndex: "quantity",
                      key: "quantity",
                      align: "right",
                      render: (qty: number) => qty.toLocaleString(),
                    },
                    { title: "计价单位", dataIndex: "unit", key: "unit" },
                  ]}
                  dataSource={detailProduct.assets}
                  rowKey={(asset, idx) => `${asset.name}-${idx}`}
                  size="small"
                  pagination={false}
                />
              </div>
            )}
        </div>
      )}
    </Drawer>
  );
}
