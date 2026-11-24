import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { BuyerOrder, SavedBuyerAddress } from "./storefrontTypes";
import {
  deleteUserAddress,
  mergeOrdersIntoAddresses,
  persistUserAddress,
  readUserAddressBook,
  setDefaultUserAddress,
} from "./buyerAddressBook";
import { SfIcon } from "./StorefrontIcons";
import { InlinePopconfirm } from "./StorefrontWidgets";

export function BuyerAddressBookPanel({
  userId,
  orders,
  onNotify,
}: {
  userId: string | undefined;
  orders: BuyerOrder[];
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [savedList, setSavedList] = useState<SavedBuyerAddress[]>(() =>
    readUserAddressBook(userId),
  );
  const [editingId, setEditingId] = useState("");
  const [showEditor, setShowEditor] = useState(false);
  const [receiver, setReceiver] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [makeDefault, setMakeDefault] = useState(true);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setSavedList(readUserAddressBook(userId));
  }, [userId]);

  const mergedList = useMemo(
    () => mergeOrdersIntoAddresses(savedList, orders),
    [savedList, orders],
  );

  const openCreate = () => {
    setEditingId("");
    setReceiver("");
    setPhone("");
    setAddress("");
    setMakeDefault(savedList.length === 0);
    setFormError("");
    setShowEditor(true);
  };

  const openEdit = (item: SavedBuyerAddress) => {
    setEditingId(item.source === "history" ? "" : item.id);
    setReceiver(item.receiver);
    setPhone(item.phone);
    setAddress(item.address);
    setMakeDefault(Boolean(item.isDefault));
    setFormError("");
    setShowEditor(true);
  };

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    const cleanReceiver = receiver.trim();
    const cleanPhone = phone.trim();
    const cleanAddress = address.trim();
    if (!cleanReceiver) {
      setFormError("请填写收货人姓名");
      return;
    }
    if (!/^[0-9+\-\s]{7,20}$/.test(cleanPhone)) {
      setFormError("请填写有效的收货人联系电话");
      return;
    }
    if (cleanAddress.length < 5) {
      setFormError("请填写完整的省市区及详细门牌地址");
      return;
    }
    const next = persistUserAddress(
      userId,
      {
        id: editingId || undefined,
        receiver: cleanReceiver,
        phone: cleanPhone,
        address: cleanAddress,
        makeDefault,
      },
      savedList,
    );
    setSavedList(next);
    setShowEditor(false);
    setEditingId("");
    onNotify(editingId ? "常用收货地址已更新" : "常用收货地址已保存", "success");
  };

  const handleSetDefault = (item: SavedBuyerAddress) => {
    if (item.source === "history") {
      const next = persistUserAddress(
        userId,
        {
          receiver: item.receiver,
          phone: item.phone,
          address: item.address,
          makeDefault: true,
        },
        savedList,
      );
      setSavedList(next);
      onNotify("已保存为默认收货地址", "success");
      return;
    }
    const next = setDefaultUserAddress(userId, item.id, savedList);
    setSavedList(next);
    onNotify("已设为默认收货地址", "success");
  };

  const handleDelete = (item: SavedBuyerAddress) => {
    const next = deleteUserAddress(userId, item.id, savedList);
    setSavedList(next);
    onNotify("收货地址已删除", "info");
  };

  return (
    <section className="sf-center-panel">
      <div className="sf-panel-heading sf-panel-heading-flex">
        <div>
          <h2>常用收货地址簿</h2>
          <p>
            快递寄送结算时自动带出默认收货地址，当前设备按登录账号独立隔离保存
          </p>
        </div>
        <button
          type="button"
          className="sf-btn sf-btn-primary sf-btn-sm"
          onClick={() => {
            if (showEditor && !editingId) {
              setShowEditor(false);
            } else {
              openCreate();
            }
          }}
        >
          {showEditor && !editingId ? "收起表单" : "+ 新增收货地址"}
        </button>
      </div>

      {showEditor && (
        <form
          className="sf-action-drawer sf-address-editor-form"
          onSubmit={handleSave}
        >
          <div className="sf-form-row-2">
            <label>
              <span>收货人姓名 *</span>
              <input
                type="text"
                value={receiver}
                onChange={(e) => setReceiver(e.target.value)}
                placeholder="如：王主管 / 采购仓管"
                required
              />
            </label>
            <label>
              <span>联系电话 *</span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="13800138000"
                required
              />
            </label>
          </div>

          <label>
            <span>省市区及详细收货地址 *</span>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="如：浙江省杭州市上城区九堡四季青服装交易中心 A 区 208 室"
              required
            />
          </label>

          <label className="sf-af-freight-toggle">
            <input
              type="checkbox"
              checked={makeDefault}
              onChange={(e) => setMakeDefault(e.target.checked)}
            />
            <span>设为下单默认收货地址</span>
          </label>

          {formError && <div className="sf-inline-alert">{formError}</div>}

          <div className="sf-action-drawer-foot">
            <button
              type="button"
              className="sf-btn sf-btn-ghost sf-btn-sm"
              onClick={() => {
                setShowEditor(false);
                setEditingId("");
              }}
            >
              取消
            </button>
            <button type="submit" className="sf-btn sf-btn-primary sf-btn-sm">
              {editingId ? "保存修改" : "保存收货地址"}
            </button>
          </div>
        </form>
      )}

      {mergedList.length === 0 ? (
        <div className="sf-state-box">
          <h3>尚未保存常用收货地址</h3>
          <p>点击右上角「+ 新增收货地址」，下次快递采购可一键选中免重填</p>
          {!showEditor && (
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={openCreate}
            >
              + 新增第一条收货地址
            </button>
          )}
        </div>
      ) : (
        <div className="sf-address-book-grid">
          {mergedList.map((item) => (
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
                    <span className="sf-tag sf-tag-neutral">
                      最近订单收货地址
                    </span>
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
                    onClick={() => handleSetDefault(item)}
                  >
                    {item.source === "history" ? "存入并设为默认" : "设为默认"}
                  </button>
                )}
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost sf-btn-sm"
                  onClick={() => openEdit(item)}
                >
                  {item.source === "history" ? "编辑并保存" : "编辑"}
                </button>
                {item.source !== "history" && (
                  <InlinePopconfirm
                    prompt="确认删除该地址？"
                    triggerClassName="sf-cart-del-btn"
                    onConfirm={() => handleDelete(item)}
                  >
                    <SfIcon name="trash" size={14} />
                    删除
                  </InlinePopconfirm>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
