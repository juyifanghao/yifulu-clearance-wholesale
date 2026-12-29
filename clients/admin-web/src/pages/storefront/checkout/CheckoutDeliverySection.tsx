import type { RefObject } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Check, MapPin, Truck } from "lucide-react";
import {
  SF_ALERT_ERROR,
  SF_BTN_PRIMARY,
  SF_INPUT,
} from "../StorefrontPrimitives";
import type {
  PickupPointItem,
  SavedBuyerAddress,
} from "../storefrontTypes";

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
  receiverInputRef?: RefObject<HTMLInputElement | null>;
  phoneInputRef?: RefObject<HTMLInputElement | null>;
  addressInputRef?: RefObject<HTMLInputElement | null>;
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
  receiverInputRef,
  phoneInputRef,
  addressInputRef,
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
        className={`${SF_ALERT_ERROR} space-y-2.5 p-4`}
        role="alert"
        data-testid="checkout-delivery-conflict"
      >
        <strong className="block text-console font-bold text-status-danger">
          配送方式冲突，无法合单结算
        </strong>
        <p className="text-dense text-status-danger">{conflictMessage}</p>
        <div>
          <button
            type="button"
            className={SF_BTN_PRIMARY}
            onClick={() =>
              onReturnToCart ? onReturnToCart(conflictMessage) : onClose?.()
            }
          >
            返回进货单拆分结算
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <span className="block text-dense font-bold text-ink-storefront">
          配送方式
        </span>
        <Tabs.Root
          value={method}
          onValueChange={(val) => {
            if (val === "SHIP" || val === "PICKUP") onMethodChange(val);
          }}
        >
          <Tabs.List
            aria-label="配送方式"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            {canShip && (
              <Tabs.Tab
                value="SHIP"
                className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                  method === "SHIP"
                    ? "border-brand-storefront bg-brand-storefront-soft text-ink-storefront shadow-xs"
                    : "border-line bg-surface text-ink-secondary hover:border-brand-storefront-border"
                }`}
              >
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    method === "SHIP"
                      ? "bg-brand-storefront text-white"
                      : "bg-canvas-storefront text-ink-muted"
                  }`}
                >
                  <Truck size={18} />
                </span>
                <div>
                  <b className="block text-console font-bold">快递寄送</b>
                  <small className="text-caption text-ink-muted">
                    送货上门 · 物流可查
                  </small>
                </div>
              </Tabs.Tab>
            )}
            {canPickup && (
              <Tabs.Tab
                value="PICKUP"
                className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                  method === "PICKUP"
                    ? "border-brand-storefront bg-brand-storefront-soft text-ink-storefront shadow-xs"
                    : "border-line bg-surface text-ink-secondary hover:border-brand-storefront-border"
                }`}
              >
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    method === "PICKUP"
                      ? "bg-brand-storefront text-white"
                      : "bg-canvas-storefront text-ink-muted"
                  }`}
                >
                  <MapPin size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <b className="block text-console font-bold">门店自提</b>
                  <small className="text-caption text-ink-muted">
                    凭提货码到店取货
                  </small>
                </div>
                <em className="shrink-0 rounded-md bg-status-success-soft px-2 py-0.5 text-2xs font-bold text-status-success-ink not-italic">
                  免运费
                </em>
              </Tabs.Tab>
            )}
          </Tabs.List>
        </Tabs.Root>
      </div>

      {method === "PICKUP" ? (
        <div className="space-y-3 rounded-xl border border-line bg-canvas-subtle p-4">
          {pickupPoints.length > 0 ? (
            <div className="space-y-2">
              <span className="block text-dense font-bold text-ink-storefront">
                选择自提门店（{pickupPoints.length} 家）
              </span>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {pickupPoints.map((pt) => {
                  const selected = pickupPointId === pt.id;
                  return (
                    <button
                      key={pt.id}
                      type="button"
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                        selected
                          ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                          : "border-line bg-surface hover:border-brand-storefront-border"
                      }`}
                      onClick={() => onPickupPointChange(pt.id)}
                    >
                      <div className="flex w-full items-center gap-2">
                        <span className="rounded bg-brand-storefront/15 px-1.5 py-0.5 text-2xs font-bold text-brand-storefront">
                          自提点
                        </span>
                        <b className="min-w-0 flex-1 truncate text-console font-bold text-ink-storefront">
                          {pt.name}
                        </b>
                        {selected && (
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-storefront text-white">
                            <Check size={12} strokeWidth={3} />
                          </span>
                        )}
                      </div>
                      <p className="text-dense text-ink-secondary">
                        {pt.address}
                      </p>
                      <small className="text-caption text-ink-muted">
                        {pt.businessHours
                          ? `营业 ${pt.businessHours}`
                          : "支持预约自提"}
                        {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                      </small>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-dense text-ink-secondary">
              <MapPin size={16} className="shrink-0 text-brand-storefront" />
              <span>
                自提地址：
                {shopPickupAddress || "下单后凭提货码前往店铺仓库提货"}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-dense font-bold text-ink-storefront">
              提货联系人
            </span>
            {!receiver && !phone && isDemoEnv && (
              <button
                type="button"
                className="rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-1 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                onClick={onFillDemoAddress}
              >
                填入示例提货人
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                提货人姓名 *
              </span>
              <input
                ref={receiverInputRef}
                type="text"
                maxLength={80}
                value={receiver}
                onChange={(e) => onReceiverChange(e.target.value)}
                onBlur={onBlurPreview}
                className={SF_INPUT}
                placeholder="请输入提货人姓名"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                联系手机 *
              </span>
              <input
                ref={phoneInputRef}
                type="tel"
                maxLength={40}
                value={phone}
                onChange={(e) => onPhoneChange(e.target.value)}
                onBlur={onBlurPreview}
                className={SF_INPUT}
                placeholder="用于接收备货通知"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-line bg-canvas-subtle p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-dense font-bold text-ink-storefront">
              收货地址
            </span>
            <div className="flex items-center gap-2">
              {addressBook.length > 0 && selectedAddressId !== "NEW" && (
                <button
                  type="button"
                  className="text-dense font-semibold text-brand-storefront hover:underline"
                  onClick={onResetNewAddress}
                >
                  + 使用新地址
                </button>
              )}
              {addressBook.length === 0 && isDemoEnv && (
                <button
                  type="button"
                  className="rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-1 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                  onClick={onFillDemoAddress}
                >
                  填入示例收货地址
                </button>
              )}
            </div>
          </div>

          {addressBook.length > 0 && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {addressBook.map((item) => {
                const active = selectedAddressId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`flex w-full min-w-0 flex-col items-start gap-1 overflow-hidden rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                        : "border-line bg-surface hover:border-brand-storefront-border"
                    }`}
                    onClick={() => onSelectSavedAddress(item)}
                  >
                    <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
                      <b className="max-w-full truncate text-console font-bold text-ink-storefront">
                        {item.receiver}
                      </b>
                      <span className="max-w-full truncate text-dense text-ink-muted tabular-nums">
                        {item.phone}
                      </span>
                      {item.isDefault && (
                        <em className="shrink-0 rounded bg-brand-storefront px-1.5 py-0.5 text-2xs font-bold text-white not-italic">
                          默认
                        </em>
                      )}
                    </div>
                    <p className="line-clamp-2 w-full break-all text-dense text-ink-secondary">
                      {item.address}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {(addressBook.length === 0 || selectedAddressId === "NEW") && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    收货人姓名 *
                  </span>
                  <input
                    ref={receiverInputRef}
                    type="text"
                    maxLength={80}
                    value={receiver}
                    onChange={(e) => onReceiverChange(e.target.value)}
                    onBlur={onBlurPreview}
                    className={SF_INPUT}
                    placeholder="请输入收货人姓名"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    联系电话 *
                  </span>
                  <input
                    ref={phoneInputRef}
                    type="tel"
                    maxLength={40}
                    value={phone}
                    onChange={(e) => onPhoneChange(e.target.value)}
                    onBlur={onBlurPreview}
                    className={SF_INPUT}
                    placeholder="请输入手机或固话号码"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  详细收货地址 *
                </span>
                <input
                  ref={addressInputRef}
                  type="text"
                  maxLength={500}
                  value={address}
                  onChange={(e) => onAddressChange(e.target.value)}
                  onBlur={onBlurPreview}
                  className={SF_INPUT}
                  placeholder="省市区及街道门牌号"
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
