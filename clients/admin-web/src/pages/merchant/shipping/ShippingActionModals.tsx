import { BatchWaybillImportModal } from "../../../components/console/BatchWaybillImportModal";
import { resolveCarrierCode } from "../../../constants/trackingSources";
import type { MerchantShipment } from "../../../queries/merchantQueries";
import { httpClient } from "../../../services/httpClient";
import type {
  HealthStatus,
  Order,
  Product,
  ToastMessage,
  WechatShippingSyncItem,
} from "../../../types";
import type { QueryErrorInfo } from "../../../utils/queryError";
import { OrderDrawer } from "./OrderDrawer";
import { WechatShippingSyncModal } from "./WechatShippingSyncModal";
import { availableToShip, quantityToShip, warehouseLines } from "./shippingHelpers";
import type { ShippingDrawerState } from "./shippingPageModel";

export interface ShippingActionModalsProps {
  liveUserId?: string;
  merchantId: string;
  drawer: ShippingDrawerState;
  selectedOrder: Order | null;
  selectedProduct: Product | null;
  shipmentsByOrder: Map<string, MerchantShipment[]>;
  wechatSyncByShipment: Map<string, WechatShippingSyncItem>;
  canShip: boolean;
  canQuoteFreight: boolean;
  canVerifyPickup: boolean;
  health?: HealthStatus | null;
  mergedOrders: Order[];
  batchImportOpen: boolean;
  wechatModalOpen: boolean;
  wechatSyncItems: WechatShippingSyncItem[];
  wechatLoading: boolean;
  wechatShippingError: QueryErrorInfo | null;
  wechatHasMore: boolean;
  wechatLoadingMore: boolean;
  onDrawerModeChange: (mode: ShippingDrawerState["mode"]) => void;
  onFreightQuoted: (updated: Order) => void;
  onShipmentCreated: (updated: Order) => void;
  onPickupLookup: (shipment: MerchantShipment, code: string) => Promise<void>;
  onReloadFulfillment: () => Promise<boolean>;
  onCloseDrawer: () => void;
  onCloseBatchImport: () => void;
  onReloadWechat: () => void;
  onLoadMoreWechat: () => void;
  onCloseWechatModal: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ShippingActionModals({
  liveUserId,
  merchantId,
  drawer,
  selectedOrder,
  selectedProduct,
  shipmentsByOrder,
  wechatSyncByShipment,
  canShip,
  canQuoteFreight,
  canVerifyPickup,
  health,
  mergedOrders,
  batchImportOpen,
  wechatModalOpen,
  wechatSyncItems,
  wechatLoading,
  wechatShippingError,
  wechatHasMore,
  wechatLoadingMore,
  onDrawerModeChange,
  onFreightQuoted,
  onShipmentCreated,
  onPickupLookup,
  onReloadFulfillment,
  onCloseDrawer,
  onCloseBatchImport,
  onReloadWechat,
  onLoadMoreWechat,
  onCloseWechatModal,
  onNotify,
}: ShippingActionModalsProps) {
  return (
    <>
      {selectedOrder && selectedProduct && (
        <OrderDrawer
          key={`${selectedOrder.id}-${drawer.mode}-${drawer.editorKey}`}
          liveUserId={liveUserId}
          merchantId={merchantId}
          order={selectedOrder}
          product={selectedProduct}
          orderShipments={shipmentsByOrder.get(selectedOrder.id) ?? []}
          wechatSyncByShipment={wechatSyncByShipment}
          mode={drawer.mode}
          canShip={canShip}
          canQuoteFreight={canQuoteFreight}
          canVerifyPickup={canVerifyPickup}
          health={health}
          onModeChange={onDrawerModeChange}
          onFreightQuoted={onFreightQuoted}
          onShipmentCreated={onShipmentCreated}
          onShipmentUpdated={() => {}}
          onPickupLookup={onPickupLookup}
          onOrderMutated={() => void onReloadFulfillment()}
          onNotify={onNotify}
          onClose={onCloseDrawer}
        />
      )}

      <BatchWaybillImportModal
        open={batchImportOpen}
        mode="order"
        title="商家批量导入快递运单（CSV）"
        resolveMatch={(orderId) => {
          const ord = mergedOrders.find((o) => o.id === orderId);
          if (!ord) {
            return { matched: false, hint: "未找到对应订单" };
          }
          if (ord.delivery === "自提") {
            return { matched: false, hint: "该单为到店自提单，无需导入快递运单" };
          }
          const rem = warehouseLines(ord).reduce(
            (sum, line) => sum + availableToShip(line),
            0,
          );
          if (rem <= 0) {
            return { matched: false, hint: "该单已发完或暂不可发货" };
          }
          return {
            matched: true,
            hint: `匹配订单 ${ord.id}（将发 ${rem} 件）`,
          };
        }}
        onExecuteRow={async (row) => {
          const ord = mergedOrders.find((o) => o.id === row.targetId);
          if (!ord) throw new Error("未找到匹配订单");
          const quantities: Record<string, number> = {};
          for (const line of warehouseLines(ord)) {
            const q = quantityToShip(line);
            if (q > 0) quantities[line.id] = q;
          }
          if (Object.keys(quantities).length === 0) {
            throw new Error("该订单暂无可发商品");
          }
          await httpClient.command(
            "shipment.create",
            {
              orderId: ord.id,
              carrier: row.carrier,
              carrierCode: resolveCarrierCode(row.carrier) || null,
              trackingNo: row.trackingNo,
              quantities,
              pickupExpiresAt: "",
            },
            { surface: "merchant" },
          );
        }}
        onCompleted={({ succeeded, failed }) => {
          void onReloadFulfillment();
          onNotify(
            `批量录单发货完成：成功 ${succeeded} 单${failed > 0 ? `，失败 ${failed} 单` : ""}`,
            failed > 0 ? "warning" : "success",
          );
        }}
        onClose={onCloseBatchImport}
      />

      <WechatShippingSyncModal
        open={wechatModalOpen}
        items={wechatSyncItems}
        loading={wechatLoading}
        error={wechatShippingError}
        hasMore={wechatHasMore}
        loadingMore={wechatLoadingMore}
        health={health}
        onReload={onReloadWechat}
        onLoadMore={onLoadMoreWechat}
        onClose={onCloseWechatModal}
      />
    </>
  );
}
