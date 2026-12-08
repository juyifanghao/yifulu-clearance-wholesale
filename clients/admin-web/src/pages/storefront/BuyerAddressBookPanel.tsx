import type { BuyerOrder } from "./storefrontTypes";
import { addressStorageKeyOf } from "./buyerAddressBook";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { dispatchSessionCleared } from "../../services/sessionGuard";
import { validateDeleteAccountConfirmation } from "./address-book/addressBookFormModel";
import { useBuyerAddressBook } from "./address-book/useBuyerAddressBook";
import { AddressBookForm } from "./address-book/AddressBookForm";
import { AddressBookList } from "./address-book/AddressBookList";
import { AccountDeleteSection } from "./address-book/AccountDeleteSection";

export interface BuyerAddressBookPanelProps {
  userId: string | undefined;
  orders: BuyerOrder[];
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

/**
 * PC 买家中心常用收货地址簿与账号安全注销瘦协调入口组件。
 */
export function BuyerAddressBookPanel({
  userId,
  orders,
  onNotify,
}: BuyerAddressBookPanelProps) {
  const {
    mergedList,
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
  } = useBuyerAddressBook({ userId, orders, onNotify });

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
      try {
        localStorage.removeItem(addressStorageKeyOf(userId));
      } catch {
        // 忽略本地存储清理异常
      }
      completeDeleteAccount();
      onNotify("账号已完成永久注销，会话与进货单已清除", "info");
      dispatchSessionCleared("account_deleted");
    } catch (cause) {
      failDeleteAccount(translateStorefrontError(cause, "当前账号暂无法注销"));
    }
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
          onClick={toggleCreateForm}
        >
          {editor.open && !editor.editingId ? "收起表单" : "+ 新增收货地址"}
        </button>
      </div>

      {editor.open && (
        <AddressBookForm
          editor={editor}
          onFieldChange={setEditorField}
          onMakeDefaultChange={setMakeDefault}
          onCancel={closeEditor}
          onSubmit={handleSave}
        />
      )}

      <AddressBookList
        items={mergedList}
        showEditor={editor.open}
        onCreateFirst={openCreate}
        onSetDefault={handleSetDefault}
        onEdit={openEdit}
        onDelete={handleDelete}
      />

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
