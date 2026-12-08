import type { SavedBuyerAddress } from "../storefrontTypes";
import { SfIcon } from "../StorefrontIcons";
import { InlinePopconfirm } from "../StorefrontWidgets";

export interface AddressBookListProps {
  items: SavedBuyerAddress[];
  showEditor: boolean;
  onCreateFirst: () => void;
  onSetDefault: (item: SavedBuyerAddress) => void;
  onEdit: (item: SavedBuyerAddress) => void;
  onDelete: (item: SavedBuyerAddress) => void;
}

/**
 * 买家收货地址卡片列表与空态引导子组件（无状态展示）。
 */
export function AddressBookList({
  items,
  showEditor,
  onCreateFirst,
  onSetDefault,
  onEdit,
  onDelete,
}: AddressBookListProps) {
  if (items.length === 0) {
    return (
      <div className="sf-state-box">
        <h3>尚未保存常用收货地址</h3>
        <p>点击右上角「+ 新增收货地址」，下次快递采购可一键选中免重填</p>
        {!showEditor && (
          <button
            type="button"
            className="sf-btn sf-btn-primary"
            onClick={onCreateFirst}
          >
            + 新增第一条收货地址
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="sf-address-book-grid">
      {items.map((item) => (
        <article
          key={item.id}
          className={`sf-address-book-card ${item.isDefault ? "is-default" : ""}`}
        >
          <div className="sf-address-book-main">
            <div className="sf-address-book-head">
              <b>{item.receiver}</b>
              <span className="sf-address-book-phone">{item.phone}</span>
              {item.isDefault && (
                <span className="sf-tag sf-tag-brand">默认收货地址</span>
              )}
              {item.source === "history" && (
                <span className="sf-tag sf-tag-neutral">最近订单收货地址</span>
              )}
            </div>
            <p className="sf-address-book-line">
              <SfIcon name="location" size={14} />
              <span>{item.address}</span>
            </p>
          </div>
          <div className="sf-address-book-actions">
            {(!item.isDefault || item.source === "history") && (
              <button
                type="button"
                className="sf-btn sf-btn-outline sf-btn-sm"
                onClick={() => onSetDefault(item)}
              >
                {item.source === "history" ? "存入并设为默认" : "设为默认"}
              </button>
            )}
            <button
              type="button"
              className="sf-btn sf-btn-ghost sf-btn-sm"
              onClick={() => onEdit(item)}
            >
              {item.source === "history" ? "编辑并保存" : "编辑"}
            </button>
            {item.source !== "history" && (
              <InlinePopconfirm
                prompt="确认删除该地址？"
                triggerClassName="sf-cart-del-btn"
                onConfirm={() => onDelete(item)}
              >
                <SfIcon name="trash" size={14} />
                删除
              </InlinePopconfirm>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
