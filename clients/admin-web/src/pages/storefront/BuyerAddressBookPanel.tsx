import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { BuyerOrder, SavedBuyerAddress } from "./storefrontTypes";
import {
  addressStorageKeyOf,
  deleteUserAddress,
  mergeOrdersIntoAddresses,
  persistUserAddress,
  readUserAddressBook,
  setDefaultUserAddress,
} from "./buyerAddressBook";
import { SfIcon } from "./StorefrontIcons";
import { InlinePopconfirm } from "./StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { dispatchSessionCleared } from "../../services/sessionGuard";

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
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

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
          <h2>常用收货地址</h2>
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

      {userId && (
        <div className="sf-action-drawer">
          <div className="sf-panel-heading sf-panel-heading-flex">
            <div>
              <h3>账号安全与隐私注销</h3>
              <p className="sf-muted-note">
                无未完结订单、处理中售后退款、待处理发票及在营店铺/代发绑定时可自助永久注销账号；历史已完结订单依法脱敏留存备查。
              </p>
            </div>
            <button
              type="button"
              className="sf-btn sf-btn-outline sf-btn-sm"
              onClick={() => {
                setShowDeleteAccount((prev) => !prev);
                setDeleteConfirmText("");
                setDeleteError("");
              }}
            >
              {showDeleteAccount ? "收起注销面板" : "申请注销账号"}
            </button>
          </div>
          {showDeleteAccount && (
            <div>
              <label>
                <span>请输入大写 DELETE 确认永久注销当前账号 *</span>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="请输入 DELETE"
                />
              </label>
              {deleteError && <div className="sf-inline-alert">{deleteError}</div>}
              <div className="sf-action-drawer-foot">
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost sf-btn-sm"
                  disabled={deleteBusy}
                  onClick={() => {
                    setShowDeleteAccount(false);
                    setDeleteConfirmText("");
                    setDeleteError("");
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="sf-btn sf-btn-primary sf-btn-sm"
                  disabled={deleteBusy}
                  onClick={async () => {
                    if (deleteConfirmText.trim() !== "DELETE") {
                      setDeleteError("请在输入框中准确填写大写 DELETE 后再确认注销");
                      return;
                    }
                    setDeleteBusy(true);
                    setDeleteError("");
                    try {
                      await storefrontApi.deleteAccount("DELETE");
                      try {
                        localStorage.removeItem(addressStorageKeyOf(userId));
                      } catch {
                        // ignore localStorage removal errors
                      }
                      setSavedList([]);
                      onNotify("账号已完成永久注销，会话与进货单已清除", "info");
                      dispatchSessionCleared("account_deleted");
                    } catch (cause) {
                      setDeleteError(
                        translateStorefrontError(cause, "当前账号暂无法注销"),
                      );
                    } finally {
                      setDeleteBusy(false);
                    }
                  }}
                >
                  {deleteBusy ? "正在注销…" : "确认永久注销"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
