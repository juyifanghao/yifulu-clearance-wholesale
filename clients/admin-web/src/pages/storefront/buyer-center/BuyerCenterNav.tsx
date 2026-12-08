import type { BuyerCenterTab } from "../storefrontTypes";
import { SfIcon } from "../StorefrontIcons";

interface BuyerCenterNavProps {
  activeTab: BuyerCenterTab;
  clearanceEnabled?: boolean;
  pendingOrdersCount: number;
  pendingInquiriesCount: number;
  onTabChange: (tab: BuyerCenterTab) => void;
}

export function BuyerCenterNav({
  activeTab,
  clearanceEnabled = true,
  pendingOrdersCount,
  pendingInquiriesCount,
  onTabChange,
}: BuyerCenterNavProps) {
  return (
    <aside className="sf-center-nav">
      <h3>买家采购中心</h3>
      <button
        type="button"
        className={activeTab === "orders" ? "is-active" : ""}
        onClick={() => onTabChange("orders")}
      >
        <SfIcon name="truck" size={17} />
        <span>我的订单</span>
        {pendingOrdersCount > 0 && <em>{pendingOrdersCount}</em>}
      </button>
      {clearanceEnabled && (
        <button
          type="button"
          className={activeTab === "quotes" ? "is-active" : ""}
          onClick={() => onTabChange("quotes")}
        >
          <SfIcon name="gavel" size={17} />
          <span>议价与看货</span>
          {pendingInquiriesCount > 0 && <em>{pendingInquiriesCount}</em>}
        </button>
      )}
      <button
        type="button"
        className={activeTab === "aftersales" ? "is-active" : ""}
        onClick={() => onTabChange("aftersales")}
      >
        <SfIcon name="shield" size={17} />
        <span>售后与退款</span>
      </button>
      <button
        type="button"
        className={activeTab === "invoices" ? "is-active" : ""}
        onClick={() => onTabChange("invoices")}
      >
        <SfIcon name="invoice" size={17} />
        <span>我的发票</span>
      </button>
      <button
        type="button"
        className={activeTab === "addresses" ? "is-active" : ""}
        onClick={() => onTabChange("addresses")}
      >
        <SfIcon name="location" size={17} />
        <span>收货地址</span>
      </button>
    </aside>
  );
}
