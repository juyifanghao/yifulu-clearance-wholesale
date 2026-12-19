import { useCallback, useMemo, useReducer, useRef, useState, type FormEvent } from "react";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import { useStorefrontAddressesQuery } from "../../../queries/storefrontQueries";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import type { SavedBuyerAddress } from "../storefrontTypes";
import {
  addressBookReducer,
  createInitialAddressBookState,
  MAX_SAVED_ADDRESSES,
  MAX_SAVED_ADDRESSES_MESSAGE,
  validateAddressDraft,
  type AddressEditorTextField,
} from "./addressBookFormModel";

export interface UseBuyerAddressBookOptions {
  userId: string | undefined;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

/**
 * 封装云端加密收货地址簿查询、增删改默认切换与表单状态管理（唯一真源为 React Query 缓存）。
 */
export function useBuyerAddressBook({
  userId,
  onNotify,
}: UseBuyerAddressBookOptions) {
  const queryClient = useAppQueryClient();
  const addressesQuery = useStorefrontAddressesQuery(userId);
  const [state, dispatch] = useReducer(
    addressBookReducer,
    undefined,
    createInitialAddressBookState,
  );
  const [saving, setSaving] = useState(false);
  const [mutating, setMutating] = useState(false);
  const busyRef = useRef(false);

  const addresses = useMemo<SavedBuyerAddress[]>(
    () =>
      (addressesQuery.data ?? []).map((item) => ({
        id: item.id,
        receiver: item.receiver,
        phone: item.phone,
        address: item.address,
        isDefault: Boolean(item.isDefault),
        source: "saved" as const,
      })),
    [addressesQuery.data],
  );

  const invalidateAddresses = useCallback(async () => {
    const activeUserId = (userId ?? "").trim();
    if (!activeUserId) return;
    await queryClient.invalidateQueries({
      queryKey: queryKeys.buyer.resource(activeUserId, "addresses"),
    });
  }, [queryClient, userId]);

  const openCreate = () =>
    dispatch({ type: "OPEN_CREATE", makeDefault: addresses.length === 0 });
  const toggleCreateForm = () =>
    dispatch({ type: "TOGGLE_CREATE", makeDefault: addresses.length === 0 });
  const openEdit = (item: SavedBuyerAddress) =>
    dispatch({ type: "OPEN_EDIT", item });
  const closeEditor = () => dispatch({ type: "CLOSE_EDITOR" });
  const setEditorField = (field: AddressEditorTextField, value: string) =>
    dispatch({ type: "SET_EDITOR_FIELD", field, value });
  const setMakeDefault = (value: boolean) =>
    dispatch({ type: "SET_MAKE_DEFAULT", value });

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    const validation = validateAddressDraft(state.editor);
    if (!validation.ok) {
      dispatch({ type: "SET_FORM_ERROR", error: validation.error });
      return;
    }
    if (!userId) {
      dispatch({ type: "SET_FORM_ERROR", error: "请先登录后再保存常用收货地址" });
      return;
    }
    const { editingId, makeDefault } = state.editor;
    if (!editingId && addresses.length >= MAX_SAVED_ADDRESSES) {
      dispatch({ type: "SET_FORM_ERROR", error: MAX_SAVED_ADDRESSES_MESSAGE });
      return;
    }

    busyRef.current = true;
    setSaving(true);
    try {
      await storefrontApi.saveBuyerAddress({
        id: editingId || "",
        receiver: validation.value.receiver,
        phone: validation.value.phone,
        address: validation.value.address,
        isDefault: makeDefault,
      });
      await invalidateAddresses();
      dispatch({ type: "CLOSE_EDITOR" });
      onNotify(editingId ? "常用收货地址已更新" : "常用收货地址已保存", "success");
    } catch (cause) {
      dispatch({
        type: "SET_FORM_ERROR",
        error: translateStorefrontError(cause, "收货地址保存失败，请稍后重试"),
      });
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const handleSetDefault = async (item: SavedBuyerAddress) => {
    if (!userId || busyRef.current) return;
    busyRef.current = true;
    setMutating(true);
    try {
      await storefrontApi.saveBuyerAddress({
        id: item.id,
        receiver: item.receiver,
        phone: item.phone,
        address: item.address,
        isDefault: true,
      });
      await invalidateAddresses();
      onNotify("已设为默认收货地址", "success");
    } catch (cause) {
      onNotify(
        translateStorefrontError(cause, "设置默认地址失败，请稍后重试"),
        "warning",
      );
    } finally {
      busyRef.current = false;
      setMutating(false);
    }
  };

  const handleDelete = async (item: SavedBuyerAddress) => {
    if (!userId || busyRef.current) return;
    busyRef.current = true;
    setMutating(true);
    try {
      await storefrontApi.deleteBuyerAddress(item.id);
      await invalidateAddresses();
      onNotify("收货地址已删除", "info");
    } catch (cause) {
      onNotify(
        translateStorefrontError(cause, "删除收货地址失败，请稍后重试"),
        "warning",
      );
    } finally {
      busyRef.current = false;
      setMutating(false);
    }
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
    addresses,
    savedCount: addresses.length,
    isLoading: Boolean(userId) && addressesQuery.isPending,
    isError: addressesQuery.isError,
    errorMessage: addressesQuery.isError
      ? translateStorefrontError(addressesQuery.error, "收货地址加载失败")
      : "",
    refetch: () => void addressesQuery.refetch(),
    saving,
    busy: saving || mutating,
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
