import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { SupplierItem, ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import { SupplierDrawer } from "../shared";

export interface SupplierFormDrawerProps {
  mode: "create" | "edit";
  item?: SupplierItem;
  merchantId?: string;
  effectiveMerchantId: string;
  onLiveSaved: () => Promise<void>;
  onMockCreated: (item: SupplierItem) => void;
  onMockUpdated: (
    supplierId: string,
    patch: Pick<SupplierItem, "name" | "contactName" | "contactPhone" | "note">,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierFormDrawer({
  mode,
  item,
  merchantId,
  effectiveMerchantId,
  onLiveSaved,
  onMockCreated,
  onMockUpdated,
  onNotify,
  onClose,
}: SupplierFormDrawerProps) {
  const [formName, setFormName] = useState(() =>
    mode === "edit" ? (item?.name ?? "") : "",
  );
  const [formContact, setFormContact] = useState(() =>
    mode === "edit" ? (item?.contactName ?? "") : "",
  );
  const [formPhone, setFormPhone] = useState(() =>
    mode === "edit" ? (item?.contactPhone ?? "") : "",
  );
  const [formNote, setFormNote] = useState(() =>
    mode === "edit" ? (item?.note ?? "") : "",
  );
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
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
      ? Boolean(
          formName.trim() ||
            formContact.trim() ||
            formPhone.trim() ||
            formNote.trim(),
        )
      : Boolean(
          item &&
            (formName !== item.name ||
              formContact !== (item.contactName ?? "") ||
              formPhone !== (item.contactPhone ?? "") ||
              formNote !== (item.note ?? "")),
        );

  const submitSupplierForm = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    if (!formName.trim()) {
      setModalError("请填写代发供应商名称");
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        if (!merchantId) throw new Error("缺少当前商家标识");
        if (mode === "create") {
          await api.runCommand("supplier.create", {
            merchantId,
            name: formName.trim(),
            contactName: formContact.trim() || null,
            contactPhone: formPhone.trim() || null,
            note: formNote.trim() || null,
          });
        } else if (item) {
          await api.runCommand("supplier.update", {
            supplierId: item.id,
            name: formName.trim(),
            contactName: formContact.trim() || null,
            contactPhone: formPhone.trim() || null,
            note: formNote.trim() || null,
          });
        }
        if (!mountedRef.current) return;
        await onLiveSaved();
      } else if (mode === "create") {
        onMockCreated({
          id: `sup_${Date.now()}`,
          version: 0,
          merchantId: effectiveMerchantId,
          name: formName.trim(),
          contactName: formContact.trim() || null,
          contactPhone: formPhone.trim() || null,
          state: "ACTIVE",
          memberUserIds: [],
          note: formNote.trim() || null,
        });
      } else if (item) {
        onMockUpdated(item.id, {
          name: formName.trim(),
          contactName: formContact.trim() || null,
          contactPhone: formPhone.trim() || null,
          note: formNote.trim() || null,
        });
      }
      if (!mountedRef.current) return;
      onNotify(
        mode === "create" ? "代发供应商已建档" : "代发供应商资料已更新",
        "success",
      );
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setModalError(formatMerchantError(cause, "保存代发供应商失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title={mode === "create" ? "新增代发供应商" : "编辑代发供应商资料"}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      className="quote-editor-drawer"
    >
      <form className="supplier-drawer-form" onSubmit={submitSupplierForm}>
        <div className="quote-editor-scroll">
          <div className="quote-field-grid">
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                供应商名称 <em>*</em>
              </span>
              <input
                value={formName}
                data-autofocus="true"
                onChange={(e) => setFormName(e.target.value)}
                placeholder="例如：义乌源头日百直发一厂"
                required
              />
            </label>
            <label className="supplier-form-field">
              <span>对接联系人</span>
              <input
                value={formContact}
                onChange={(e) => setFormContact(e.target.value)}
                placeholder="选填，如：陈厂长"
              />
            </label>
            <label className="supplier-form-field">
              <span>联系电话</span>
              <input
                value={formPhone}
                onChange={(e) => setFormPhone(e.target.value)}
                placeholder="选填，如：13800138000"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>发货截单与合作备注</span>
              <textarea
                className="merchant-textarea"
                rows={3}
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                placeholder="例如：每日 16:00 截单，默认发中通/顺丰，月结对账"
              />
            </label>
          </div>
          {modalError && (
            <div className="supplier-inline-error">
              <Icon name="alert" size={15} />
              {modalError}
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
            type="submit"
            className="supplier-primary-button"
            disabled={busy}
          >
            {busy ? "保存中…" : "确认保存"}
          </button>
        </div>
      </form>
    </SupplierDrawer>
  );
}
