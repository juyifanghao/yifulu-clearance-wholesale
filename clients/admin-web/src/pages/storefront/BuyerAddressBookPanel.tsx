import { dispatchSessionCleared } from "../../services/sessionGuard";
import { AccountDeleteSection } from "./address-book/AccountDeleteSection";
import { AddressBookForm } from "./address-book/AddressBookForm";
import { AddressBookList } from "./address-book/AddressBookList";
import {
  MAX_SAVED_ADDRESSES,
  validateDeleteAccountConfirmation,
} from "./address-book/addressBookFormModel";
import { useBuyerAddressBook } from "./address-book/useBuyerAddressBook";
import {
  SF_ALERT_ERROR,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SF_SPINNER,
  SF_STATE_BOX,
} from "./StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";

export interface BuyerAddressBookPanelProps {
  userId: string | undefined;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function BuyerAddressBookPanel({
  userId,
  onNotify,
}: BuyerAddressBookPanelProps) {
  const {
    addresses,
    savedCount,
    isLoading,
    isError,
    errorMessage,
    refetch,
    saving,
    busy,
    editor,
    deleteAccount,
    openCreate,
    toggleCreateForm,
    openEdit,
    closeEditor,
    setEditorField,
    setMakeDefault,
    handleSave,
    handleSetDefault,
    handleDelete,
    toggleDeleteAccount,
    closeDeleteAccount,
    setDeleteConfirmText,
    setDeleteError,
    beginDeleteAccount,
    completeDeleteAccount,
    failDeleteAccount,
  } = useBuyerAddressBook({ userId, onNotify });

  const handleConfirmDeleteAccount = async () => {
    if (!userId) return;
    const confirmError = validateDeleteAccountConfirmation(
      deleteAccount.confirmText,
    );
    if (confirmError) {
      setDeleteError(confirmError);
      return;
    }
    beginDeleteAccount();
    try {
      await storefrontApi.deleteAccount("DELETE");
      completeDeleteAccount();
      onNotify("账号已完成永久注销，会话与进货单已清除", "info");
      dispatchSessionCleared("account_deleted");
    } catch (cause) {
      failDeleteAccount(translateStorefrontError(cause, "当前账号暂无法注销"));
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-base font-bold text-ink-storefront">
            常用收货地址
          </h2>
          <span className="rounded-full bg-canvas-storefront px-2.5 py-0.5 text-caption font-medium text-ink-muted tabular-nums">
            已保存 {savedCount} / {MAX_SAVED_ADDRESSES} 条
          </span>
        </div>
        <button
          type="button"
          className={SF_BTN_PRIMARY_SM}
          onClick={toggleCreateForm}
        >
          {editor.open && !editor.editingId ? "收起表单" : "+ 新增收货地址"}
        </button>
      </div>

      {editor.open && (
        <AddressBookForm
          editor={editor}
          saving={saving}
          onFieldChange={setEditorField}
          onMakeDefaultChange={setMakeDefault}
          onCancel={closeEditor}
          onSubmit={(event) => void handleSave(event)}
        />
      )}

      {isLoading ? (
        <div className={SF_STATE_BOX}>
          <div className={SF_SPINNER} />
          <p className="text-console text-ink-muted">正在加载云端收货地址…</p>
        </div>
      ) : isError ? (
        <div className={`${SF_ALERT_ERROR} flex flex-wrap items-center justify-between gap-2`}>
          <span>{errorMessage}</span>
          <button type="button" className={SF_BTN_OUTLINE_SM} onClick={refetch}>
            重新加载
          </button>
        </div>
      ) : (
        <AddressBookList
          items={addresses}
          showEditor={editor.open}
          busy={busy}
          onCreateFirst={openCreate}
          onSetDefault={(item) => void handleSetDefault(item)}
          onEdit={openEdit}
          onDelete={(item) => void handleDelete(item)}
        />
      )}

      {userId && (
        <AccountDeleteSection
          state={deleteAccount}
          onToggle={toggleDeleteAccount}
          onCancel={closeDeleteAccount}
          onConfirmTextChange={setDeleteConfirmText}
          onConfirmDelete={() => void handleConfirmDeleteAccount()}
        />
      )}
    </section>
  );
}
