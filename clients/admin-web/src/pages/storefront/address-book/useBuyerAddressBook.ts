import { useEffect, useMemo, useReducer, type FormEvent } from "react";
import type { BuyerOrder, SavedBuyerAddress } from "../storefrontTypes";
import {
  deleteUserAddress,
  mergeOrdersIntoAddresses,
  readUserAddressBook,
  setDefaultUserAddress,
  tryPersistUserAddress,
} from "../buyerAddressBook";
import {
  addressBookReducer,
  createInitialAddressBookState,
  validateAddressDraft,
  type AddressEditorTextField,
} from "./addressBookFormModel";

export interface UseBuyerAddressBookOptions {
  userId: string | undefined;
  orders: BuyerOrder[];
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

/**
 * 封装买家地址簿持久化、跨账号隔离同步、默认地址切换与表单 Reducer 状态管理。
 */
export function useBuyerAddressBook({
  userId,
  orders,
  onNotify,
}: UseBuyerAddressBookOptions) {
  const [state, dispatch] = useReducer(
    addressBookReducer,
    userId,
    (initialUserId) =>
      createInitialAddressBookState(readUserAddressBook(initialUserId)),
  );

  useEffect(() => {
    dispatch({
      type: "SYNC_USER_BOOK",
      savedList: readUserAddressBook(userId),
    });
  }, [userId]);

  const mergedList = useMemo(
    () => mergeOrdersIntoAddresses(state.savedList, orders),
    [state.savedList, orders],
  );

  const openCreate = () => dispatch({ type: "OPEN_CREATE" });
  const toggleCreateForm = () => dispatch({ type: "TOGGLE_CREATE" });
  const openEdit = (item: SavedBuyerAddress) =>
    dispatch({ type: "OPEN_EDIT", item });
  const closeEditor = () => dispatch({ type: "CLOSE_EDITOR" });
  const setEditorField = (field: AddressEditorTextField, value: string) =>
    dispatch({ type: "SET_EDITOR_FIELD", field, value });
  const setMakeDefault = (value: boolean) =>
    dispatch({ type: "SET_MAKE_DEFAULT", value });

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    const validation = validateAddressDraft(state.editor);
    if (!validation.ok) {
      dispatch({ type: "SET_FORM_ERROR", error: validation.error });
      return;
    }
    const { editingId, makeDefault } = state.editor;
    const result = tryPersistUserAddress(
      userId,
      {
        id: editingId || undefined,
        receiver: validation.value.receiver,
        phone: validation.value.phone,
        address: validation.value.address,
        makeDefault,
      },
      state.savedList,
    );
    if (!result.ok) {
      dispatch({ type: "SET_FORM_ERROR", error: result.error });
      return;
    }
    dispatch({
      type: "SET_SAVED_LIST",
      savedList: result.list,
      closeEditor: true,
    });
    onNotify(editingId ? "常用收货地址已更新" : "常用收货地址已保存", "success");
  };

  const handleSetDefault = (item: SavedBuyerAddress) => {
    if (item.source === "history") {
      const result = tryPersistUserAddress(
        userId,
        {
          receiver: item.receiver,
          phone: item.phone,
          address: item.address,
          makeDefault: true,
        },
        state.savedList,
      );
      if (!result.ok) {
        onNotify(result.error, "warning");
        return;
      }
      dispatch({ type: "SET_SAVED_LIST", savedList: result.list });
      onNotify("已保存为默认收货地址", "success");
      return;
    }
    const next = setDefaultUserAddress(userId, item.id, state.savedList);
    dispatch({ type: "SET_SAVED_LIST", savedList: next });
    onNotify("已设为默认收货地址", "success");
  };

  const handleDelete = (item: SavedBuyerAddress) => {
    const next = deleteUserAddress(userId, item.id, state.savedList);
    dispatch({ type: "SET_SAVED_LIST", savedList: next });
    onNotify("收货地址已删除", "info");
  };

  const toggleDeleteAccount = () =>
    dispatch({ type: "TOGGLE_DELETE_ACCOUNT" });
  const closeDeleteAccount = () => dispatch({ type: "CLOSE_DELETE_ACCOUNT" });
  const setDeleteConfirmText = (value: string) =>
    dispatch({ type: "SET_DELETE_CONFIRM_TEXT", value });
  const setDeleteError = (error: string) =>
    dispatch({ type: "SET_DELETE_ERROR", error });
  const beginDeleteAccount = () => dispatch({ type: "DELETE_ACCOUNT_START" });
  const completeDeleteAccount = () =>
    dispatch({ type: "DELETE_ACCOUNT_SUCCEEDED" });
  const failDeleteAccount = (error: string) =>
    dispatch({ type: "DELETE_ACCOUNT_FAILED", error });

  return {
    savedCount: state.savedList.length,
    mergedList,
    editor: state.editor,
    deleteAccount: state.deleteAccount,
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
  };
}
