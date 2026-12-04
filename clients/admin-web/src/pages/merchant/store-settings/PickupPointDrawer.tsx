import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import { formatMerchantError } from "../merchantApi";
import {
  createMerchantPickupPoint,
  updateMerchantPickupPoint,
  type PickupPointItem,
} from "../api/merchantStoreApi";
import { SupplierDrawer } from "../shared";

const BUSINESS_HOURS_PILLS = [
  "09:00-21:00",
  "08:30-18:00",
  "09:00-19:00",
  "全天 24 小时",
];

export function PickupPointDrawer({
  merchantId,
  mode,
  initial,
  onClose,
  onSaved,
}: {
  merchantId: string;
  mode: "create" | "edit";
  initial?: PickupPointItem;
  onClose: () => void;
  onSaved: (item: PickupPointItem) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [contactPhone, setContactPhone] = useState(initial?.contactPhone ?? "");
  const [businessHours, setBusinessHours] = useState(
    initial?.businessHours ?? "09:00-21:00",
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dirty =
    mode === "create"
      ? Boolean(name.trim() || address.trim() || contactPhone.trim())
      : Boolean(
          initial &&
            (name !== initial.name ||
              address !== initial.address ||
              contactPhone !== initial.contactPhone ||
              businessHours !== initial.businessHours ||
              enabled !== initial.enabled),
        );

  const submit = async () => {
    if (submittingRef.current) return;
    if (!name.trim()) {
      setError("请填写门店或自提网点名称");
      return;
    }
    if (!address.trim()) {
      setError("请填写详细提货地址");
      return;
    }
    if (!contactPhone.trim()) {
      setError("请填写门店联系电话");
      return;
    }
    submittingRef.current = true;
    setError("");
    setBusy(true);
    try {
      if (mode === "create") {
        const created = api.isLive()
          ? await createMerchantPickupPoint({
              merchantId,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
            })
          : {
              id: `pp_${Date.now()}`,
              version: 0,
              merchantId,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
              enabled: true,
              updatedAt: new Date().toISOString(),
            };
        if (!mountedRef.current) return;
        onSaved(created);
      } else if (initial) {
        const updated = api.isLive()
          ? await updateMerchantPickupPoint({
              pickupPointId: initial.id,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
              enabled,
            })
          : {
              ...initial,
              version: initial.version + 1,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
              enabled,
              updatedAt: new Date().toISOString(),
            };
        if (!mountedRef.current) return;
        onSaved(updated);
      }
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "保存自提网点失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <SupplierDrawer
      title={mode === "create" ? "新增自提门店网点" : "编辑自提门店网点"}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      className="quote-editor-drawer pickup-point-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              门店 / 自提点名称 <em>*</em>
            </span>
            <input
              value={name}
              data-autofocus="true"
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：深圳福田华强北一店 / 龙岗平湖二店"
              aria-label="自提网点名称"
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              详细自提地址 <em>*</em>
            </span>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="请填写省市区街道门牌及提货窗口说明"
              aria-label="自提网点地址"
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              门店联系电话 <em>*</em>
            </span>
            <input
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="例如：0755-83001122"
              aria-label="自提网点电话"
            />
          </label>
          <div className="supplier-form-field supplier-field-span-2">
            <span>营业与提货时间</span>
            <div className="quick-pill-bar">
              {BUSINESS_HOURS_PILLS.map((pill) => (
                <button
                  type="button"
                  key={pill}
                  className={`quick-pill ${
                    businessHours === pill ? "is-active" : ""
                  }`}
                  onClick={() => setBusinessHours(pill)}
                >
                  {pill}
                </button>
              ))}
            </div>
            <input
              value={businessHours}
              onChange={(e) => setBusinessHours(e.target.value)}
              placeholder="例如：09:00-21:00"
              aria-label="营业时间"
            />
          </div>
        </div>

        {mode === "edit" && (
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>启用该自提门店（停用后新订单不可选，不影响已生成订单）</span>
          </label>
        )}

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busy}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? "保存中…" : mode === "create" ? "确认创建门店" : "保存门店修改"}
        </button>
      </div>
    </SupplierDrawer>
  );
}
