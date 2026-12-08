import type { LiveUser, ShopInfo } from "../../../types";
import { CopyId, PERMISSION_LABELS, Panel } from "../../../components/ui";
import { formatPermissionBadges } from "./settingsModel";

/**
 * 当前账号/店铺摘要与已授权权限徽章面板（无状态展示组件）。
 */
export function AccountInfoPanel({
  isPlatform,
  liveUser,
  shopInfo,
  displayShopName,
  activeRoles,
  activePermissions,
}: {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  shopInfo?: ShopInfo | null;
  displayShopName: string;
  activeRoles: readonly string[];
  activePermissions: readonly string[];
}) {
  const permissionBadges = formatPermissionBadges(
    activePermissions,
    PERMISSION_LABELS,
  );

  return (
    <div className="settings-grid">
      <Panel title={isPlatform ? "当前账号" : "当前店铺"}>
        <dl className="detail-kv-grid">
          <div>
            <dt>{isPlatform ? "所属工作台" : "店铺名称"}</dt>
            <dd>{displayShopName}</dd>
          </div>
          <div>
            <dt>登录账号</dt>
            <dd>{liveUser?.login || "当前演示会话"}</dd>
          </div>
          {liveUser?.id && (
            <div>
              <dt>账号编号</dt>
              <dd>
                <CopyId id={liveUser.id} />
              </dd>
            </div>
          )}
          <div>
            <dt>生效岗位</dt>
            <dd>{activeRoles.length ? activeRoles.join(" · ") : "标准成员"}</dd>
          </div>
          {!isPlatform && shopInfo?.servicePhone && (
            <div>
              <dt>客服电话</dt>
              <dd>{shopInfo.servicePhone}</dd>
            </div>
          )}
          {!isPlatform && shopInfo?.pickupAddress && (
            <div className="full">
              <dt>默认自提地址</dt>
              <dd>{shopInfo.pickupAddress}</dd>
            </div>
          )}
        </dl>
      </Panel>
      <Panel title={`已授权权限（${activePermissions.length} 项）`}>
        {activePermissions.length === 0 ? (
          <div className="empty-inline">
            演示模式默认开放当前工作空间可见操作。
          </div>
        ) : (
          <div className="permission-pill-wrap">
            {permissionBadges.map((badge) => (
              <span key={badge.code} className="tag tag-soft">
                {badge.label}
              </span>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
