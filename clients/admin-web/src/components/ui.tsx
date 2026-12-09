/**
 * 前端基础 UI 组件库统一导出入口（兼容全部既有导入路径，保持 100% API 签名一致）。
 */
export * from "../utils/format";
export { CopyId, Icon, PERMISSION_LABELS } from "./primitives";
export { canSeeSection } from "../domain/accessControl";
export {
  Avatar,
  inferStatusBadgeTone,
  SellerTypeBadge,
  sellerTypeFullLabel,
  sellerTypeLabel,
  StatusBadge,
  Toasts,
  type BadgeTone,
} from "./ui/StatusBadges";
export {
  isEditableElement,
  QuickSearchBar,
  type SearchHit,
} from "./ui/QuickSearchBar";
export {
  EmptyState,
  PageTitle,
  QueryErrorBanner,
} from "./ui/LayoutPrimitives";
