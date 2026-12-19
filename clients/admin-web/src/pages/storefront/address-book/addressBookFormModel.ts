import type { SavedBuyerAddress } from "../storefrontTypes";

export interface AddressEditorState {
  open: boolean;
  editingId: string;
  receiver: string;
  phone: string;
  address: string;
  makeDefault: boolean;
  formError: string;
}

export interface DeleteAccountState {
  open: boolean;
  confirmText: string;
  busy: boolean;
  error: string;
}

export interface AddressBookPanelState {
  editor: AddressEditorState;
  deleteAccount: DeleteAccountState;
}

export type AddressEditorTextField = "receiver" | "phone" | "address";

export type AddressBookAction =
  | { type: "OPEN_CREATE"; makeDefault: boolean }
  | { type: "TOGGLE_CREATE"; makeDefault: boolean }
  | { type: "OPEN_EDIT"; item: SavedBuyerAddress }
  | { type: "CLOSE_EDITOR" }
  | { type: "SET_EDITOR_FIELD"; field: AddressEditorTextField; value: string }
  | { type: "SET_MAKE_DEFAULT"; value: boolean }
  | { type: "SET_FORM_ERROR"; error: string }
  | { type: "TOGGLE_DELETE_ACCOUNT" }
  | { type: "CLOSE_DELETE_ACCOUNT" }
  | { type: "SET_DELETE_CONFIRM_TEXT"; value: string }
  | { type: "SET_DELETE_ERROR"; error: string }
  | { type: "DELETE_ACCOUNT_START" }
  | { type: "DELETE_ACCOUNT_SUCCEEDED" }
  | { type: "DELETE_ACCOUNT_FAILED"; error: string };

export interface ValidatedAddressDraft {
  receiver: string;
  phone: string;
  address: string;
}

export type AddressValidationResult =
  | { ok: true; value: ValidatedAddressDraft }
  | { ok: false; error: string };

const INITIAL_EDITOR_STATE: AddressEditorState = {
  open: false,
  editingId: "",
  receiver: "",
  phone: "",
  address: "",
  makeDefault: true,
  formError: "",
};

const INITIAL_DELETE_ACCOUNT_STATE: DeleteAccountState = {
  open: false,
  confirmText: "",
  busy: false,
  error: "",
};

export const MAX_SAVED_ADDRESSES = 12;
export const MAX_SAVED_ADDRESSES_MESSAGE =
  "最多保存 12 条常用收货地址，请先删除不再使用的地址";

export const ADDRESS_RECEIVER_MAX_LENGTH = 80;
export const ADDRESS_PHONE_MAX_LENGTH = 40;
export const ADDRESS_DETAIL_MAX_LENGTH = 500;

const PHONE_CHAR_PATTERN = /^[0-9+\-\s()]{7,40}$/;

/**
 * 统一联系电话格式校验（#474 / #554）：
 * 去首尾空格后长度 7-40，仅允许数字、+、-、空格与括号，且数字位数不少于 7 位。
 */
export function isValidContactPhone(rawPhone: string): boolean {
  const cleanPhone = rawPhone.trim();
  if (!PHONE_CHAR_PATTERN.test(cleanPhone)) {
    return false;
  }
  const phoneDigits = cleanPhone.replace(/\D/g, "");
  return phoneDigits.length >= 7;
}

export function addressFingerprint(a: {
  receiver: string;
  phone: string;
  address: string;
}): string {
  return `${a.receiver.trim()}|${a.phone.trim()}|${a.address.trim()}`;
}

export function createInitialAddressBookState(): AddressBookPanelState {
  return {
    editor: { ...INITIAL_EDITOR_STATE },
    deleteAccount: { ...INITIAL_DELETE_ACCOUNT_STATE },
  };
}

/**
 * 校验收货地址表单草稿并返回清洗后的字段值或中文错误提示。
 */
export function validateAddressDraft(draft: {
  receiver: string;
  phone: string;
  address: string;
}): AddressValidationResult {
  const cleanReceiver = draft.receiver.trim();
  const cleanPhone = draft.phone.trim();
  const cleanAddress = draft.address.trim();

  if (!cleanReceiver) {
    return { ok: false, error: "请填写收货人姓名" };
  }
  if (cleanReceiver.length > ADDRESS_RECEIVER_MAX_LENGTH) {
    return {
      ok: false,
      error: `收货人姓名不能超过 ${ADDRESS_RECEIVER_MAX_LENGTH} 个字符`,
    };
  }
  if (cleanPhone.length > ADDRESS_PHONE_MAX_LENGTH) {
    return {
      ok: false,
      error: `联系电话不能超过 ${ADDRESS_PHONE_MAX_LENGTH} 个字符`,
    };
  }
  if (!isValidContactPhone(cleanPhone)) {
    return { ok: false, error: "请填写有效的收货人联系电话" };
  }
  if (cleanAddress.length < 5) {
    return { ok: false, error: "请填写完整的省市区及详细门牌地址" };
  }
  if (cleanAddress.length > ADDRESS_DETAIL_MAX_LENGTH) {
    return {
      ok: false,
      error: `详细收货地址不能超过 ${ADDRESS_DETAIL_MAX_LENGTH} 个字符`,
    };
  }
  return {
    ok: true,
    value: {
      receiver: cleanReceiver,
      phone: cleanPhone,
      address: cleanAddress,
    },
  };
}

/**
 * 校验账号永久注销确认口令（必须严格输入大写 DELETE）。
 */
export function validateDeleteAccountConfirmation(
  confirmText: string,
): string | null {
  if (confirmText.trim() !== "DELETE") {
    return "请在输入框中准确填写大写 DELETE 后再确认注销";
  }
  return null;
}

/**
 * 地址簿与账号注销面板的结构化状态机 Reducer（地址列表唯一真源为云端 Query 缓存）。
 */
export function addressBookReducer(
  state: AddressBookPanelState,
  action: AddressBookAction,
): AddressBookPanelState {
  switch (action.type) {
    case "OPEN_CREATE":
      return {
        ...state,
        editor: {
          open: true,
          editingId: "",
          receiver: "",
          phone: "",
          address: "",
          makeDefault: action.makeDefault,
          formError: "",
        },
      };

    case "TOGGLE_CREATE":
      if (state.editor.open && !state.editor.editingId) {
        return {
          ...state,
          editor: { ...state.editor, open: false, formError: "" },
        };
      }
      return {
        ...state,
        editor: {
          open: true,
          editingId: "",
          receiver: "",
          phone: "",
          address: "",
          makeDefault: action.makeDefault,
          formError: "",
        },
      };

    case "OPEN_EDIT":
      return {
        ...state,
        editor: {
          open: true,
          editingId: action.item.id,
          receiver: action.item.receiver,
          phone: action.item.phone,
          address: action.item.address,
          makeDefault: Boolean(action.item.isDefault),
          formError: "",
        },
      };

    case "CLOSE_EDITOR":
      return {
        ...state,
        editor: { ...state.editor, open: false, editingId: "", formError: "" },
      };

    case "SET_EDITOR_FIELD":
      return {
        ...state,
        editor: {
          ...state.editor,
          [action.field]: action.value,
          formError: "",
        },
      };

    case "SET_MAKE_DEFAULT":
      return {
        ...state,
        editor: { ...state.editor, makeDefault: action.value, formError: "" },
      };

    case "SET_FORM_ERROR":
      return {
        ...state,
        editor: { ...state.editor, formError: action.error },
      };

    case "TOGGLE_DELETE_ACCOUNT":
      return {
        ...state,
        deleteAccount: {
          ...state.deleteAccount,
          open: !state.deleteAccount.open,
          confirmText: "",
          error: "",
        },
      };

    case "CLOSE_DELETE_ACCOUNT":
      return {
        ...state,
        deleteAccount: {
          ...state.deleteAccount,
          open: false,
          confirmText: "",
          error: "",
        },
      };

    case "SET_DELETE_CONFIRM_TEXT":
      return {
        ...state,
        deleteAccount: {
          ...state.deleteAccount,
          confirmText: action.value,
          error: "",
        },
      };

    case "SET_DELETE_ERROR":
      return {
        ...state,
        deleteAccount: {
          ...state.deleteAccount,
          error: action.error,
        },
      };

    case "DELETE_ACCOUNT_START":
      return {
        ...state,
        deleteAccount: {
          ...state.deleteAccount,
          busy: true,
          error: "",
        },
      };

    case "DELETE_ACCOUNT_SUCCEEDED":
      return {
        ...state,
        deleteAccount: { ...INITIAL_DELETE_ACCOUNT_STATE },
      };

    case "DELETE_ACCOUNT_FAILED":
      return {
        ...state,
        deleteAccount: {
          ...state.deleteAccount,
          busy: false,
          error: action.error,
        },
      };
  }
}
