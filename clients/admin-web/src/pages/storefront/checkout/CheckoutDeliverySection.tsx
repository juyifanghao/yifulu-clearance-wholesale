import type {
  PickupPointItem,
  SavedBuyerAddress,
} from "../storefrontTypes";
import { SfIcon } from "../StorefrontIcons";

export interface CheckoutDeliverySectionProps {
  canShip: boolean;
  canPickup: boolean;
  deliveryConflict?: boolean;
  method: "SHIP" | "PICKUP";
  pickupPoints: PickupPointItem[];
  pickupPointId: string;
  shopPickupAddress?: string;
  addressBook: SavedBuyerAddress[];
  selectedAddressId: string;
  receiver: string;
  phone: string;
  address: string;
  isDemoEnv: boolean;
  onMethodChange: (method: "SHIP" | "PICKUP") => void;
  onPickupPointChange: (pickupPointId: string) => void;
  onSelectSavedAddress: (item: SavedBuyerAddress) => void;
  onResetNewAddress: () => void;
  onFillDemoAddress: () => void;
  onReceiverChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onBlurPreview: () => void;
  onReturnToCart?: (message: string) => void;
  onClose?: () => void;
}

export function CheckoutDeliverySection({
  canShip,
  canPickup,
  deliveryConflict = false,
  method,
  pickupPoints,
  pickupPointId,
  shopPickupAddress,
  addressBook,
  selectedAddressId,
  receiver,
  phone,
  address,
  isDemoEnv,
  onMethodChange,
  onPickupPointChange,
  onSelectSavedAddress,
  onResetNewAddress,
  onFillDemoAddress,
  onReceiverChange,
  onPhoneChange,
  onAddressChange,
  onBlurPreview,
  onReturnToCart,
  onClose,
}: CheckoutDeliverySectionProps) {
  if (deliveryConflict) {
    const conflictMessage =
      "所选商品配送方式冲突（仅支持快递寄送与仅支持门店自提的商品不可合单结算），请返回进货单分批勾选结算";
    return (
      <div
        className="sf-inline-alert"
        role="alert"
        data-testid="checkout-delivery-conflict"
      >
        <div>
          <strong>配送方式冲突，无法合单结算</strong>
          <p>{conflictMessage}</p>
          <div className="sf-foot-btn-pair">
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={() =>
                onReturnToCart ? onReturnToCart(conflictMessage) : onClose?.()
              }
            >
              返回进货单拆分结算
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="sf-delivery-toggle-wrap">
        <span className="sf-section-label">配送方式</span>
        <div className="sf-delivery-toggle" role="tablist">
          {canShip && (
            <button
              type="button"
              role="tab"
              aria-selected={method === "SHIP"}
              className={`sf-delivery-tab ${method === "SHIP" ? "is-active" : ""}`}
              onClick={() => onMethodChange("SHIP")}
            >
              <SfIcon name="truck" size={18} />
              <div>
                <b>快递寄送</b>
                <small>送货上门 · 物流可查</small>
              </div>
            </button>
          )}
          {canPickup && (
            <button
              type="button"
              role="tab"
              aria-selected={method === "PICKUP"}
              className={`sf-delivery-tab ${method === "PICKUP" ? "is-active" : ""}`}
              onClick={() => onMethodChange("PICKUP")}
            >
              <SfIcon name="location" size={18} />
              <div>
                <b>门店自提</b>
                <small>凭提货码到店取货</small>
              </div>
              <em className="sf-free-badge">免运费</em>
            </button>
          )}
        </div>
      </div>

      {method === "PICKUP" ? (
        <div className="sf-pickup-selector">
          {pickupPoints.length > 0 ? (
            <>
              <span className="sf-section-label">
                选择自提门店（{pickupPoints.length} 家）
              </span>
              <div className="sf-store-cards">
                {pickupPoints.map((pt) => {
                  const selected = pickupPointId === pt.id;
                  return (
                    <button
                      key={pt.id}
                      type="button"
                      className={`sf-store-card ${selected ? "is-selected" : ""}`}
                      onClick={() => onPickupPointChange(pt.id)}
                    >
                      <div className="sf-store-card-top">
                        <span className="sf-store-idx">自提点</span>
                        <b>{pt.name}</b>
                        {selected && (
                          <span className="sf-store-check">
                            <SfIcon name="check" size={14} />
                          </span>
                        )}
                      </div>
                      <p>{pt.address}</p>
                      <small>
                        {pt.businessHours
                          ? `营业 ${pt.businessHours}`
                          : "支持预约自提"}
                        {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                      </small>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="sf-legacy-pickup-note">
              <SfIcon name="location" size={16} />
              <span>
                自提地址：
                {shopPickupAddress || "下单后凭提货码前往店铺仓库提货"}
              </span>
            </div>
          )}

          <div className="sf-address-section-head">
            <span className="sf-section-label">提货联系人</span>
            {!receiver && !phone && isDemoEnv && (
              <button
                type="button"
                className="sf-demo-fill-chip"
                onClick={onFillDemoAddress}
              >
                填入示例提货人
              </button>
            )}
          </div>

          <div className="sf-contact-inline">
            <label>
              <span>提货人姓名 *</span>
              <input
                type="text"
                maxLength={80}
                value={receiver}
                onChange={(e) => onReceiverChange(e.target.value)}
                onBlur={onBlurPreview}
                placeholder="请输入提货人姓名"
              />
            </label>
            <label>
              <span>联系手机 *</span>
              <input
                type="tel"
                maxLength={40}
                value={phone}
                onChange={(e) => onPhoneChange(e.target.value)}
                onBlur={onBlurPreview}
                placeholder="用于接收备货通知"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="sf-ship-address-box">
          <div className="sf-address-section-head">
            <span className="sf-section-label">收货地址</span>
            <div className="sf-address-head-actions">
              {addressBook.length > 0 && selectedAddressId !== "NEW" && (
                <button
                  type="button"
                  className="sf-link-btn"
                  onClick={onResetNewAddress}
                >
                  + 使用新地址
                </button>
              )}
              {addressBook.length === 0 && isDemoEnv && (
                <button
                  type="button"
                  className="sf-demo-fill-chip"
                  onClick={onFillDemoAddress}
                >
                  填入示例收货地址
                </button>
              )}
            </div>
          </div>

          {addressBook.length > 0 && (
            <div className="sf-saved-addr-grid">
              {addressBook.map((item) => {
                const active = selectedAddressId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`sf-saved-addr-card ${active ? "is-selected" : ""}`}
                    onClick={() => onSelectSavedAddress(item)}
                  >
                    <div className="sf-saved-addr-top">
                      <b>{item.receiver}</b>
                      <span>{item.phone}</span>
                      {item.isDefault && <em>默认</em>}
                    </div>
                    <p>{item.address}</p>
                  </button>
                );
              })}
            </div>
          )}

          {(addressBook.length === 0 || selectedAddressId === "NEW") && (
            <div className="sf-new-addr-fields">
              <div className="sf-contact-inline">
                <label>
                  <span>收货人姓名 *</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={receiver}
                    onChange={(e) => onReceiverChange(e.target.value)}
                    onBlur={onBlurPreview}
                    placeholder="请输入收货人姓名"
                  />
                </label>
                <label>
                  <span>联系电话 *</span>
                  <input
                    type="tel"
                    maxLength={40}
                    value={phone}
                    onChange={(e) => onPhoneChange(e.target.value)}
                    onBlur={onBlurPreview}
                    placeholder="请输入手机或固话号码"
                  />
                </label>
              </div>
              <label className="sf-address-full">
                <span>详细收货地址 *</span>
                <input
                  type="text"
                  maxLength={500}
                  value={address}
                  onChange={(e) => onAddressChange(e.target.value)}
                  onBlur={onBlurPreview}
                  placeholder="省 / 市 / 区 / 街道门牌号"
                />
              </label>
            </div>
          )}
        </div>
      )}
    </>
  );
}
