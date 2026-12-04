import { formatShanghaiDateTime } from "../../../domain/dateTime";
import { Icon, shortCode } from "../../../components/ui";
import { api } from "../../../services/api";
import type { MerchantShipment } from "../api/merchantShippingApi";
import {
  CARRIER_PILLS,
  type PickupExtensionState,
  type PickupVerifyState,
  type ShipmentTrackingState,
  type TrackingCorrectionState,
} from "./orderDrawerModel";

export function OrderShipmentList({
  orderShipments,
  canShip,
  canVerifyPickup,
  busy,
  trackingMap,
  extension,
  correction,
  pickupVerify,
  onLoadTracking,
  onExtensionChange,
  onConfirmExtension,
  onStartCorrection,
  onCorrectionChange,
  onCancelCorrection,
  onSubmitCorrection,
  onPickupCodeChange,
  onVerifyPickup,
}: {
  orderShipments: MerchantShipment[];
  canShip: boolean;
  canVerifyPickup: boolean;
  busy: boolean;
  trackingMap: Record<string, ShipmentTrackingState>;
  extension: PickupExtensionState;
  correction: TrackingCorrectionState;
  pickupVerify: PickupVerifyState;
  onLoadTracking: (shipmentId: string) => void;
  onExtensionChange: (patch: Partial<PickupExtensionState>) => void;
  onConfirmExtension: (shipment: MerchantShipment) => void;
  onStartCorrection: (shipment: MerchantShipment) => void;
  onCorrectionChange: (patch: Partial<TrackingCorrectionState>) => void;
  onCancelCorrection: () => void;
  onSubmitCorrection: (shipment: MerchantShipment) => void;
  onPickupCodeChange: (shipmentId: string, code: string) => void;
  onVerifyPickup: (shipment: MerchantShipment) => void;
}) {
  if (orderShipments.length === 0) return null;

  return (
    <>
      <div className="order-section-title">包裹与自提记录</div>
      <div className="merchant-shipment-list">
        {orderShipments.map((shipment) => {
          const isReadyPickup =
            shipment.method === "PICKUP" && shipment.state === "READY";
          const canCorrectExpress =
            shipment.method === "SHIP" &&
            shipment.state === "SHIPPED" &&
            (shipment.trackingCorrectionCount ?? 0) < 1 &&
            canShip;
          const isEditingCorrect = correction.shipmentId === shipment.id;
          const tracking = trackingMap[shipment.id];

          return (
            <div className="merchant-shipment-card" key={shipment.id}>
              <div className="merchant-shipment-head">
                <b>
                  {shipment.method === "PICKUP"
                    ? `门店自提单 #${shortCode(shipment.id)}`
                    : `${shipment.carrier} · ${shipment.trackingNo}`}
                </b>
                <div className="merchant-shipment-badges">
                  {shipment.method === "SHIP" && api.isLive() && (
                    <button
                      type="button"
                      className="copy-action-btn"
                      disabled={Boolean(tracking?.loading)}
                      onClick={() => onLoadTracking(shipment.id)}
                    >
                      {tracking?.loading
                        ? "查询中…"
                        : tracking
                          ? "刷新轨迹"
                          : "查看物流轨迹"}
                    </button>
                  )}
                  {canCorrectExpress && !isEditingCorrect && (
                    <button
                      type="button"
                      className="copy-action-btn"
                      onClick={() => onStartCorrection(shipment)}
                    >
                      更正单号
                    </button>
                  )}
                  <i
                    className={`supplier-status-pill ${
                      shipment.state === "RECEIVED"
                        ? "tone-green"
                        : isReadyPickup
                          ? "tone-orange"
                          : "tone-blue"
                    }`}
                  >
                    {shipment.state === "READY"
                      ? "待自提"
                      : shipment.state === "RECEIVED"
                        ? "已交接"
                        : "运输中"}
                  </i>
                </div>
              </div>

              {shipment.previousTrackingNo && (
                <small>
                  更正前原单号：{shipment.previousCarrier}{" "}
                  {shipment.previousTrackingNo}
                </small>
              )}

              {shipment.method === "SHIP" && tracking && (
                <div className="merchant-tracking-box">
                  {tracking.loading ? (
                    <small>正在查询物流轨迹节点…</small>
                  ) : tracking.error ? (
                    <small>{tracking.error}</small>
                  ) : (
                    <>
                      {tracking.provider === "SIMULATOR" && (
                        <div className="merchant-tracking-sandbox">
                          模拟物流沙箱轨迹（SIMULATOR）· 非真实快递数据
                        </div>
                      )}
                      <ul className="merchant-tracking-list">
                        {(tracking.events ?? []).map((ev, idx) => (
                          <li key={idx}>
                            {ev.description || "轨迹更新"}
                            <small>
                              {formatShanghaiDateTime(ev.time)}
                              {ev.location ? ` · ${ev.location}` : ""}
                            </small>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}

              {shipment.method === "PICKUP" && (
                <small>
                  自提门店：{shipment.pickupLocation || "门店自提处"} ·
                  有效期至 {formatShanghaiDateTime(shipment.pickupExpiresAt) || "—"}
                </small>
              )}

              {api.isLive() && canShip && isReadyPickup && (
                extension.shipmentId !== shipment.id ? (
                  <button
                    type="button"
                    onClick={() =>
                      onExtensionChange({
                        shipmentId: shipment.id,
                        expiresAt: "",
                        reason: "",
                      })
                    }
                  >
                    延长自提期限
                  </button>
                ) : (
                  <div className="merchant-pickup-verify-box">
                    <label>
                      新截止时间
                      <input
                        type="datetime-local"
                        value={extension.expiresAt}
                        onChange={(e) =>
                          onExtensionChange({ expiresAt: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      延期原因
                      <input
                        value={extension.reason}
                        onChange={(e) =>
                          onExtensionChange({ reason: e.target.value })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      disabled={
                        busy || !extension.reason.trim() || !extension.expiresAt
                      }
                      onClick={() => onConfirmExtension(shipment)}
                    >
                      确认延期
                    </button>
                  </div>
                )
              )}

              {isEditingCorrect && (
                <div className="merchant-pickup-verify-box">
                  <div className="quick-pill-bar">
                    {CARRIER_PILLS.map((pill) => (
                      <button
                        type="button"
                        key={pill}
                        className={`quick-pill ${
                          correction.carrier === pill ? "is-active" : ""
                        }`}
                        onClick={() => onCorrectionChange({ carrier: pill })}
                      >
                        {pill}
                      </button>
                    ))}
                  </div>
                  <div className="quote-field-grid">
                    <label className="supplier-form-field">
                      <span>快递公司 *</span>
                      <input
                        value={correction.carrier}
                        onChange={(e) =>
                          onCorrectionChange({ carrier: e.target.value })
                        }
                      />
                    </label>
                    <label className="supplier-form-field">
                      <span>新物流单号 *</span>
                      <input
                        value={correction.trackingNo}
                        onChange={(e) =>
                          onCorrectionChange({ trackingNo: e.target.value })
                        }
                      />
                    </label>
                    <label className="supplier-form-field supplier-field-span-2">
                      <span>更正原因 *</span>
                      <input
                        value={correction.reason}
                        onChange={(e) =>
                          onCorrectionChange({ reason: e.target.value })
                        }
                        placeholder="例如：重打面单更换运单号"
                      />
                    </label>
                  </div>
                  {correction.error && (
                    <div className="supplier-inline-error">
                      <Icon name="alert" size={15} />
                      {correction.error}
                    </div>
                  )}
                  <div className="merchant-action-pair">
                    <button
                      type="button"
                      className="supplier-outline-button supplier-btn-xs"
                      disabled={correction.busy}
                      onClick={onCancelCorrection}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="supplier-primary-button supplier-btn-xs"
                      disabled={correction.busy}
                      onClick={() => onSubmitCorrection(shipment)}
                    >
                      {correction.busy ? "保存中…" : "确认更正"}
                    </button>
                  </div>
                </div>
              )}

              {isReadyPickup && (
                <div className="merchant-pickup-verify-box">
                  <label className="supplier-form-field">
                    <span>8位提货码核销</span>
                    <div className="merchant-pickup-verify-row">
                      <input
                        value={pickupVerify.codes[shipment.id] ?? ""}
                        onChange={(e) =>
                          onPickupCodeChange(shipment.id, e.target.value)
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            onVerifyPickup(shipment);
                          }
                        }}
                        placeholder="输入提货码"
                        aria-label="核销提货码输入框"
                      />
                      <button
                        type="button"
                        className="supplier-primary-button"
                        disabled={
                          !canVerifyPickup ||
                          pickupVerify.verifyingShipmentId === shipment.id
                        }
                        title={
                          canVerifyPickup ? undefined : "当前岗位无自提核销权限"
                        }
                        onClick={() => onVerifyPickup(shipment)}
                      >
                        {pickupVerify.verifyingShipmentId === shipment.id
                          ? "核查中…"
                          : "核对交付数量"}
                      </button>
                    </div>
                  </label>
                  {pickupVerify.error && (
                    <div className="supplier-inline-error pickup-verify-error">
                      <Icon name="alert" size={15} />
                      {pickupVerify.error}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
