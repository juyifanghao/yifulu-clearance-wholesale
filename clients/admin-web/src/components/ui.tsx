/**
 * 前端基础 UI 组件库统一导出入口（兼容全部既有导入路径，保持 100% API 签名一致）。
 */
import { Icon } from "./primitives";
import { Shell as ShellLayout, type ShellProps } from "./ui/Shell";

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
  Panel,
  QueryErrorBanner,
  StatCard,
} from "./ui/LayoutPrimitives";
export type { ShellProps } from "./ui/Shell";

function StorefrontJumpLink() {
  return (
    <a href="#market" className="storefront-jump-link">
      <Icon name="cart" size={15} />
      <span>逛采购商城</span>
    </a>
  );
}

/** 平台管理端与商家工作台共用导航壳层（注入顶部采购商城直达入口） */
export function Shell(props: ShellProps) {
  return (
    <ShellLayout
      {...props}
      storefrontLink={props.storefrontLink ?? <StorefrontJumpLink />}
    />
  );
}
