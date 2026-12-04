import { useState } from "react";
import { Drawer, ImageLightbox } from "../../components/Overlays";
import { ProductThumb } from "../../components/ProductThumb";
import {
  CopyId,
  Icon,
  SellerTypeBadge,
  StatusBadge,
  formatCategory,
  modeLabel,
  money,
} from "../../components/ui";
import { formatMoneyFromCents } from "../../domain/money";
import type { Product } from "../../types";
import { formatConditionText, formatDeliveryMethods } from "./productHelpers";

export function ProductInspectionDrawer({
  detailProduct,
  isPlatform,
  memberMerchantIds,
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
  canReviewProduct: (product: Product) => boolean;
  canSuspendProduct: (product: Product) => boolean;
  onClose: () => void;
  onApprove: (product: Product) => void;
  onOpenReject: (product: Product) => void;
  onOpenSuspend: (product: Product) => void;
}) {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  return (
    <>
      <Drawer
        open={Boolean(detailProduct)}
        width="lg"
        title={detailProduct?.title ?? "商品详情"}
        badge={
          detailProduct ? <StatusBadge status={detailProduct.status} /> : null
        }
        subtitle={
          detailProduct ? (
            <span>
              {modeLabel[detailProduct.mode]} ·{" "}
              {formatCategory(detailProduct.category)} ·{" "}
              {detailProduct.merchantName}
            </span>
          ) : null
        }
        onClose={onClose}
        footer={
          detailProduct ? (
            <>
              <div className="row-actions">
                {isPlatform && detailProduct.status === "PENDING_REVIEW" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!canReviewProduct(detailProduct)}
                      title={
                        memberMerchantIds.includes(detailProduct.merchantId)
                          ? "不能审核所属商家的商品"
                          : !canReviewProduct(detailProduct)
                            ? "当前账号无对应板块商品审核权限"
                            : undefined
                      }
                      onClick={() => {
                        onApprove(detailProduct);
                        onClose();
                      }}
                    >
                      <Icon name="check" size={15} />
                      {detailProduct.conditionReviewRequired
                        ? "确认已核实找回件成色并上架"
                        : "审核通过并上架"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={!canReviewProduct(detailProduct)}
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
                    </button>
                  </>
                )}
                {isPlatform && detailProduct.status === "PUBLISHED" && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={!canSuspendProduct(detailProduct)}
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
        {detailProduct && (
          <>
            <div className="detail-product-hero">
              <ProductThumb
                product={detailProduct}
                large
                onZoom={setLightboxUrl}
              />
              <div className="detail-hero-meta">
                <h3>{detailProduct.title}</h3>
                <p>
                  <span>{detailProduct.merchantName}</span>
                  <SellerTypeBadge sellerType={detailProduct.sellerType} />
                </p>
                <div className="detail-hero-price">
                  <strong>{money(detailProduct.price)}</strong>
                  <small>
                    {detailProduct.mode === "clearance"
                      ? detailProduct.saleMode === "TAKE_ALL"
                        ? "整批买断总价"
                        : "按件清仓单价"
                      : `${detailProduct.minOrderQty ?? 1}${detailProduct.unit ?? "件"}起批`}
                  </small>
                </div>
              </div>
            </div>

            <dl className="detail-kv-grid">
              <div>
                <dt>商品发布编号</dt>
                <dd>
                  <CopyId id={detailProduct.listingId || detailProduct.id} />
                </dd>
              </div>
              <div>
                <dt>所属类目</dt>
                <dd>{formatCategory(detailProduct.category)}</dd>
              </div>
              <div>
                <dt>可售库存 / 累计已售</dt>
                <dd>
                  {detailProduct.stockRestricted
                    ? "无库存读取权限"
                    : `${detailProduct.stock.toLocaleString()} / ${detailProduct.sold.toLocaleString()} ${detailProduct.unit ?? "件"}`}
                </dd>
              </div>
              <div>
                <dt>履约与交付方式</dt>
                <dd>
                  {detailProduct.stockSource === "DROPSHIP"
                    ? "合作供应商代发"
                    : "商家自营仓发"}{" "}
                  · {formatDeliveryMethods(detailProduct.deliveryMethods)}
                </dd>
              </div>
              {detailProduct.deliveryFeeCents != null && (
                <div>
                  <dt>基础运费标准</dt>
                  <dd>
                    {detailProduct.deliveryFeeCents === 0
                      ? "包邮 / 自提免运费"
                      : formatMoneyFromCents(detailProduct.deliveryFeeCents)}
                  </dd>
                </div>
              )}
              <div>
                <dt>最近更新时间</dt>
                <dd>{detailProduct.updatedAt}</dd>
              </div>
              {detailProduct.mode === "clearance" ? (
                <>
                  <div>
                    <dt>售卖方式</dt>
                    <dd>
                      {detailProduct.saleMode === "TAKE_ALL"
                        ? "整批打包转让"
                        : "按件拆分销售"}
                    </dd>
                  </div>
                  <div>
                    <dt>物资成色</dt>
                    <dd>{formatConditionText(detailProduct.condition)}</dd>
                  </div>
                  {detailProduct.publicLocation && (
                    <div>
                      <dt>所在地区</dt>
                      <dd>{detailProduct.publicLocation}</dd>
                    </div>
                  )}
                  {detailProduct.expiresAt && (
                    <div>
                      <dt>批次有效期至</dt>
                      <dd>{detailProduct.expiresAt}</dd>
                    </div>
                  )}
                  {detailProduct.defects && (
                    <div className="full">
                      <dt>瑕疵与使用情况披露</dt>
                      <dd>{detailProduct.defects}</dd>
                    </div>
                  )}
                  {detailProduct.handoverTerms && (
                    <div className="full">
                      <dt>交接与提货说明</dt>
                      <dd>{detailProduct.handoverTerms}</dd>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <dt>起批与加购步进</dt>
                    <dd>
                      {detailProduct.minOrderQty ?? 1}
                      {detailProduct.unit ?? "件"}起批 · 每次递增{" "}
                      {detailProduct.purchaseStep ?? 1}
                      {detailProduct.unit ?? "件"}
                    </dd>
                  </div>
                  <div>
                    <dt>商家货号与规格</dt>
                    <dd>
                      {detailProduct.skuCode || "标准统规"}
                      {detailProduct.specs ? ` · ${detailProduct.specs}` : ""}
                    </dd>
                  </div>
                  {detailProduct.description && (
                    <div className="full">
                      <dt>商品采购说明</dt>
                      <dd>{detailProduct.description}</dd>
                    </div>
                  )}
                </>
              )}
              {detailProduct.reason && (
                <div className="full">
                  <dt>审核与处理记录</dt>
                  <dd>{detailProduct.reason}</dd>
                </div>
              )}
            </dl>

            {detailProduct.mode === "wholesale" &&
              detailProduct.tiers &&
              detailProduct.tiers.length > 0 && (
                <div className="drawer-sub-section">
                  <div className="form-section-title">阶梯批发报价表</div>
                  <div className="tier-table">
                    <div className="tier-row tier-head tier-row-2">
                      <span>起订量</span>
                      <span>阶梯单价</span>
                    </div>
                    {detailProduct.tiers.map((tier, idx) => (
                      <div
                        className="tier-row tier-row-2"
                        key={`${tier.threshold}-${idx}`}
                      >
                        <b>
                          ≥ {tier.threshold} {detailProduct.unit ?? "件"}
                        </b>
                        <strong className="price-text">
                          {money(tier.unitPrice)}
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {detailProduct.mode === "clearance" &&
              detailProduct.assets &&
              detailProduct.assets.length > 0 && (
                <div className="drawer-sub-section">
                  <div className="form-section-title">清仓批次物资明细</div>
                  <div className="tier-table">
                    <div className="tier-row tier-head">
                      <span>物资名称</span>
                      <span>核定数量</span>
                      <span>计价单位</span>
                    </div>
                    {detailProduct.assets.map((asset, idx) => (
                      <div className="tier-row" key={`${asset.name}-${idx}`}>
                        <b>{asset.name}</b>
                        <span>{asset.quantity.toLocaleString()}</span>
                        <span>{asset.unit}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
          </>
        )}
      </Drawer>

      <ImageLightbox
        src={lightboxUrl}
        alt={detailProduct?.title ?? "商品主图"}
        onClose={() => setLightboxUrl(null)}
      />
    </>
  );
}
