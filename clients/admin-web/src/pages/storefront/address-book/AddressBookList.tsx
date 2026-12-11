import { MapPin, Trash2 } from "lucide-react";
import {
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import type { SavedBuyerAddress } from "../storefrontTypes";

export interface AddressBookListProps {
  items: SavedBuyerAddress[];
  showEditor: boolean;
  onCreateFirst: () => void;
  onSetDefault: (item: SavedBuyerAddress) => void;
  onEdit: (item: SavedBuyerAddress) => void;
  onDelete: (item: SavedBuyerAddress) => void;
}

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
      <div className={SF_STATE_BOX}>
        <h3 className="text-base font-bold text-ink-storefront">
          尚未保存常用收货地址
        </h3>
        <p className="text-console text-ink-muted">
          点击右上角「+ 新增收货地址」，下次快递采购可一键选中免重填
        </p>
        {!showEditor && (
          <button
            type="button"
            className={SF_BTN_PRIMARY}
            onClick={onCreateFirst}
          >
            + 新增第一条收货地址
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {items.map((item) => (
        <article
          key={item.id}
          className={`flex flex-col justify-between gap-3 rounded-2xl border bg-surface p-4 shadow-card ${
            item.isDefault ? "border-brand-storefront" : "border-line"
          }`}
        >
          <div className="min-w-0 space-y-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <b className="min-w-0 break-all text-console font-bold text-ink-storefront">
                {item.receiver}
              </b>
              <span className="break-all text-dense text-ink-muted tabular-nums">
                {item.phone}
              </span>
              {item.isDefault && (
                <span className="shrink-0 rounded bg-brand-storefront px-1.5 py-0.5 text-2xs font-bold text-white">
                  默认收货地址
                </span>
              )}
              {item.source === "history" && (
                <span className="shrink-0 rounded bg-canvas-storefront px-1.5 py-0.5 text-2xs font-medium text-ink-muted">
                  最近订单收货地址
                </span>
              )}
            </div>
            <p className="flex min-w-0 items-start gap-1.5 text-dense text-ink-secondary">
              <MapPin
                size={14}
                className="mt-0.5 shrink-0 text-brand-storefront"
              />
              <span className="min-w-0 break-all">{item.address}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-2.5">
            {(!item.isDefault || item.source === "history") && (
              <button
                type="button"
                className={SF_BTN_OUTLINE_SM}
                onClick={() => onSetDefault(item)}
              >
                {item.source === "history" ? "存入并设为默认" : "设为默认"}
              </button>
            )}
            <button
              type="button"
              className={SF_BTN_GHOST_SM}
              onClick={() => onEdit(item)}
            >
              {item.source === "history" ? "编辑并保存" : "编辑"}
            </button>
            {item.source !== "history" && (
              <InlinePopconfirm
                prompt="确认删除该地址？"
                triggerClassName="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-caption font-medium text-ink-muted transition-colors hover:bg-status-danger-soft hover:text-status-danger"
                onConfirm={() => onDelete(item)}
              >
                <Trash2 size={13} />
                删除
              </InlinePopconfirm>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
