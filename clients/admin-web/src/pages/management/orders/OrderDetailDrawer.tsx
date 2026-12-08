import { Drawer } from "../../../components/Overlays";
import { ProductThumb } from "../../../components/ProductThumb";
import {
  CopyId,
  Icon,
  StatusBadge,
  modeLabel,
  money,
} from "../../../components/ui";
import type { Order, OrderLineItem, Product } from "../../../types";
import {
  resolveOrderPaymentStateLabel,
  resolveOrderRawStateLabel,
} from "./ordersPageModel";

export interface OrderDetailDrawerProps {
  detailOrder: Order | null;
  isLive: boolean;
  refreshingDetail: boolean;
  resolveThumbProduct: (order: Order, line?: OrderLineItem) => Product;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

/** 订单详情无状态抽屉子组件 */
export function OrderDetailDrawer({
  detailOrder,
  isLive,
  refreshingDetail,
  resolveThumbProduct,
  onRefresh,
  onClose,
}: OrderDetailDrawerProps) {
  return (
    <Drawer
      open={Boolean(detailOrder)}
      width="lg"
      title="订单详情"
      badge={detailOrder ? <StatusBadge status={detailOrder.status} /> : null}
      subtitle={
        detailOrder ? (
          <span>
            {modeLabel[detailOrder.mode]} · 所属店铺：{detailOrder.merchant} ·
            下单于 {detailOrder.createdAt}
          </span>
        ) : null
      }
      onClose={onClose}
      footer={
        <>
          {isLive && detailOrder ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={refreshingDetail}
              onClick={() => void onRefresh()}
            >
              <Icon name="refresh" size={14} />
              {refreshingDetail ? "同步中…" : "刷新最新状态"}
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      {detailOrder && (
        <>
          <dl className="detail-kv-grid">
            <div>
              <dt>订单编号</dt>
              <dd>
                <CopyId id={detailOrder.id} />
              </dd>
            </div>
            <div>
              <dt>所属店铺</dt>
              <dd>{detailOrder.merchant}</dd>
            </div>
            <div>
              <dt>订单阶段</dt>
              <dd>{resolveOrderRawStateLabel(detailOrder)}</dd>
            </div>
            <div>
              <dt>资金状态</dt>
              <dd>{resolveOrderPaymentStateLabel(detailOrder)}</dd>
            </div>
            <div>
              <dt>应付总额</dt>
              <dd>
                <strong className="price-text">
                  {money(detailOrder.amount)}
                </strong>
              </dd>
            </div>
            <div>
              <dt>交付方式</dt>
              <dd>
                {detailOrder.delivery === "自提" ? "门店自提" : "快递物流配送"}
              </dd>
            </div>
            <div>
              <dt>收货人与联系电话</dt>
              <dd>
                {detailOrder.deliveryInfo?.receiver || detailOrder.buyer}
                {detailOrder.deliveryInfo?.phone &&
                detailOrder.deliveryInfo.phone !== "—"
                  ? ` · ${detailOrder.deliveryInfo.phone}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>
                {detailOrder.delivery === "自提"
                  ? "自提门店与地址"
                  : "收货详细地址"}
              </dt>
              <dd>
                {detailOrder.deliveryInfo?.pickupPointName
                  ? `${detailOrder.deliveryInfo.pickupPointName} · ${detailOrder.deliveryInfo.address}`
                  : detailOrder.deliveryInfo?.address || "—"}
              </dd>
            </div>
            {detailOrder.deliveryInfo?.pickupPointHours && (
              <div className="full">
                <dt>门店营业时间与电话</dt>
                <dd>
                  {detailOrder.deliveryInfo.pickupPointHours}
                  {detailOrder.deliveryInfo.pickupPointPhone
                    ? ` · ${detailOrder.deliveryInfo.pickupPointPhone}`
                    : ""}
                </dd>
              </div>
            )}
          </dl>

          <div className="drawer-sub-section">
            <div className="form-section-title">
              订单商品明细（{detailOrder.lines?.length ?? 1} 项）
            </div>
            {detailOrder.lines && detailOrder.lines.length > 0 ? (
              <div className="drawer-line-table">
                <div className="drawer-line-head">
                  <span>商品信息</span>
                  <span>下单数</span>
                  <span>已发 / 已收</span>
                  <span>行小计</span>
                </div>
                {detailOrder.lines.map((line) => (
                  <div className="drawer-line-row" key={line.id}>
                    <span className="product-info-cell">
                      <ProductThumb
                        product={resolveThumbProduct(detailOrder, line)}
                      />
                      <span>
                        <b>{line.title}</b>
                        {line.listingId && (
                          <small>
                            <CopyId id={line.listingId} />
                          </small>
                        )}
                      </span>
                    </span>
                    <span>
                      <b>{line.quantity}</b>
                    </span>
                    <span>
                      已发 <b>{line.shipped}</b> / 已收 <b>{line.received}</b>
                    </span>
                    <strong className="price-text">{money(line.amount)}</strong>
                  </div>
                ))}
                <div className="drawer-line-foot">
                  <span>订单实付/应付合计</span>
                  <strong>{money(detailOrder.amount)}</strong>
                </div>
              </div>
            ) : (
              <div className="detail-kv-grid">
                <div className="full">
                  <dt>采购商品</dt>
                  <dd>{detailOrder.item}</dd>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </Drawer>
  );
}
