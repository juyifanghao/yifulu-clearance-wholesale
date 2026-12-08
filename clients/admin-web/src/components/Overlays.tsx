/**
 * 全局弹层、抽屉、上传卡片与权限矩阵组件统一导出入口（保持 100% 既有签名兼容）。
 */
export { hasOpenOverlay, useOverlayLayer } from "./overlayStack";
export {
  DirtyCloseConfirmBar,
  Drawer,
  ImageLightbox,
  ModalDialog,
} from "./overlays/DrawerAndModal";
export {
  CopyTextButton,
  Popconfirm,
  PresetReasonPills,
} from "./overlays/PopconfirmAndActions";
export {
  AccountQuickPickBar,
  PdfUploadCard,
  PermissionMatrix,
  SellerTypeRadioGroup,
} from "./overlays/FormWidgets";
