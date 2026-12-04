import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { HealthStatus, Order, OrderLineItem } from "../../../types";
import { WaybillPreviewCard } from "../shared";
import { availableToShip } from "./shippingHelpers";
import { CARRIER_PILLS, type OrderShipFormState } from "./orderDrawerModel";

export function OrderShipForm({
  order,
  lines,
  remaining,
  canShip,
  health,
  shipForm,
  onPatchForm,
  onToggleSplitShipping,
  onQuantityChange,
  onIssueWaybill,
}: {
  order: Order;
  lines: OrderLineItem[];
  remaining: number;
  canShip: boolean;
  health?: HealthStatus | null;
  shipForm: OrderShipFormState;
  onPatchForm: (patch: Partial<OrderShipFormState>) => void;
  onToggleSplitShipping: () => void;
  onQuantityChange: (lineId: string, value: number) => void;
  onIssueWaybill: () => void;
}) {
  return (
    <>
      {order.delivery === "物流" ? (
        <>
          <div className="shipment-carrier-section">
            <div className="order-section-title">物流公司</div>
            <div className="quick-pill-bar mb-10">
              {CARRIER_PILLS.map((pill) => (
                <button
                  type="button"
                  key={pill}
                  className={`quick-pill ${
                    shipForm.carrier === pill ? "is-active" : ""
                  }`}
                  onClick={() => onPatchForm({ carrier: pill })}
                >
                  {pill}
                </button>
              ))}
            </div>
            <label className="supplier-form-field">
              <span>
                快递物流公司 <em>*</em>
              </span>
              <input
                value={shipForm.carrier}
                onChange={(event) =>
                  onPatchForm({ carrier: event.target.value })
                }
                placeholder="输入快递或快运公司名称"
              />
            </label>
          </div>

          <div className="shipment-logistics">
            <label className="supplier-form-field">
              <span>
                物流运单号 <em>*</em>
              </span>
              <input
                value={shipForm.trackingNo}
                data-autofocus="true"
                onChange={(event) =>
                  onPatchForm({ trackingNo: event.target.value })
                }
                placeholder="请填写真实物流单号"
              />
            </label>
            {api.isLive() && health?.waybillConfigured && canShip && (
              <div className="waybill-action-row">
                <span>
                  {health.waybillProvider === "SIMULATOR"
                    ? "模拟电子面单沙箱"
                    : "在线电子面单"}
                </span>
                <button
                  type="button"
                  className="supplier-outline-button supplier-btn-xs"
                  disabled={shipForm.waybillBusy || shipForm.busy}
                  onClick={onIssueWaybill}
                >
                  {shipForm.waybillBusy
                    ? "取号中…"
                    : health.waybillProvider === "SIMULATOR"
                      ? "一键获取模拟电子面单"
                      : "一键获取电子面单"}
                </button>
              </div>
            )}
            {shipForm.issuedWaybill && (
              <WaybillPreviewCard waybill={shipForm.issuedWaybill} />
            )}
          </div>
        </>
      ) : (
        <div className="supplier-form-grid-2 mt-12">
          <label className="supplier-form-field">
            <span>自提门店地点</span>
            <input
              value={shipForm.pickupLocation}
              onChange={(event) =>
                onPatchForm({ pickupLocation: event.target.value })
              }
            />
          </label>
          <label className="supplier-form-field">
            <span>自提有效期（默认7天）</span>
            <input
              type="datetime-local"
              value={shipForm.pickupExpiresAt}
              onChange={(event) =>
                onPatchForm({ pickupExpiresAt: event.target.value })
              }
            />
          </label>
        </div>
      )}

      <div className="split-ship-box">
        <div className="split-ship-summary">
          <span>
            本次可发：共 <b>{remaining.toLocaleString()}</b> 件
          </span>
          <button
            type="button"
            className="copy-action-btn"
            onClick={onToggleSplitShipping}
          >
            {shipForm.splitShipping ? "收起分批设置" : "拆单分批发货"}
          </button>
        </div>
        {shipForm.splitShipping && (
          <div className="shipment-quantity-list mt-10">
            {lines.map((line) => {
              const max = availableToShip(line);
              return (
                <label key={line.id}>
                  <span>
                    <b>{line.title}</b>
                    <small>待发 {max.toLocaleString()} 件</small>
                  </span>
                  <div className="supplier-suffix-input">
                    <input
                      value={shipForm.quantities[line.id] ?? 0}
                      inputMode="numeric"
                      aria-label={`${line.title}本次发货数量`}
                      onChange={(event) =>
                        onQuantityChange(line.id, Number(event.target.value))
                      }
                    />
                    <i>件</i>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {shipForm.error && (
        <div className="supplier-inline-error">
          <Icon name="alert" size={15} />
          {shipForm.error}
        </div>
      )}
    </>
  );
}
