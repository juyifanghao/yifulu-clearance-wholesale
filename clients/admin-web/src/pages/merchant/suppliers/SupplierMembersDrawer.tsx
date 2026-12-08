import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { SupplierItem, ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import { SupplierDrawer } from "../shared";
import { parseMemberTokens } from "./supplierHelpers";

export interface SupplierMembersDrawerProps {
  supplier: SupplierItem;
  onLiveSaved: () => Promise<void>;
  onMockUpdated: (supplierId: string, memberUserIds: string[]) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierMembersDrawer({
  supplier,
  onLiveSaved,
  onMockUpdated,
  onNotify,
  onClose,
}: SupplierMembersDrawerProps) {
  const [memberTags, setMemberTags] = useState<string[]>(() => [
    ...(supplier.memberUserIds ?? []),
  ]);
  const [memberDraft, setMemberDraft] = useState("");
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

  const addDraftMembers = (rawText: string) => {
    const tokens = parseMemberTokens(rawText);
    if (tokens.length === 0) return;
    setMemberTags((prev) => Array.from(new Set([...prev, ...tokens])));
    setMemberDraft("");
  };

  const membersDirty = Boolean(
    memberDraft.trim().length > 0 ||
      memberTags.join(",") !== (supplier.memberUserIds ?? []).join(","),
  );

  const submitMembers = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    const pendingTokens = parseMemberTokens(memberDraft);
    const finalIds = Array.from(new Set([...memberTags, ...pendingTokens]));
    submittingRef.current = true;
    setBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("supplier.setMembers", {
          supplierId: supplier.id,
          memberUserIds: finalIds,
        });
        if (!mountedRef.current) return;
        await onLiveSaved();
      } else {
        onMockUpdated(supplier.id, finalIds);
      }
      if (!mountedRef.current) return;
      onNotify("代发操作员账号绑定已保存", "success");
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setModalError(formatMerchantError(cause, "更新代发操作员失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title="绑定代发门户账号"
      subtitle={`${supplier.name} · 授权操作员登录代发门户录单发货`}
      dirty={membersDirty}
      busy={busy}
      onClose={onClose}
      className="quote-editor-drawer"
    >
      <form className="supplier-drawer-form" onSubmit={submitMembers}>
        <div className="quote-editor-scroll">
          <div className="supplier-readonly-note mb-12">
            <Icon name="shield" size={16} />
            <span>
              被授权账号仅可登录代发门户处理该厂家的派单，不可查看买家金额与店铺数据。
            </span>
          </div>

          <div className="supplier-form-field">
            <span>添加操作员账号 ID（支持批量粘贴）</span>
            <div className="tag-input-bar">
              <input
                value={memberDraft}
                onChange={(e) => setMemberDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addDraftMembers(memberDraft);
                  }
                }}
                placeholder="输入用户账号 ID，如 usr_xxx"
              />
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() => addDraftMembers(memberDraft)}
              >
                + 添加账号
              </button>
            </div>
          </div>

          <div className="order-section-title">
            已绑定账号（{memberTags.length}）
          </div>
          {memberTags.length === 0 ? (
            <div className="empty-tags-hint">
              当前未绑定任何门户操作员账号，保存后将清空授权列表
            </div>
          ) : (
            <div className="member-tag-list">
              {memberTags.map((uid) => (
                <span className="member-tag-chip" key={uid}>
                  <b title={uid}>{uid}</b>
                  <button
                    type="button"
                    onClick={() =>
                      setMemberTags((prev) =>
                        prev.filter((item) => item !== uid),
                      )
                    }
                    aria-label={`移除账号 ${uid}`}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </span>
              ))}
            </div>
          )}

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
            {busy ? "保存中…" : "保存授权绑定"}
          </button>
        </div>
      </form>
    </SupplierDrawer>
  );
}
