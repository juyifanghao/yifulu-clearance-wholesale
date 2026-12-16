import { Card, Descriptions, Empty, Space, Tag } from "antd";
import { CopyId, PERMISSION_LABELS } from "../../../components/primitives";
import type { LiveUser, ShopInfo } from "../../../types";
import { formatPermissionBadges } from "./settingsModel";

/** 当前账号/店铺摘要与已授权权限徽章面板（Ant Design v6 Card + Descriptions + Tag） */
export function AccountInfoPanel({
  isPlatform,
  liveUser,
  liveMode,
  shopInfo,
  displayShopName,
  activeRoles,
  activePermissions,
}: {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  liveMode?: boolean;
  shopInfo?: ShopInfo | null;
  displayShopName: string;
  activeRoles: readonly string[];
  activePermissions: readonly string[];
}) {
  const permissionBadges = formatPermissionBadges(
    activePermissions,
    PERMISSION_LABELS,
  );
  const isExplicitDemoFallback = liveMode === false && !liveUser;
  const fallbackAccountLabel = isExplicitDemoFallback
    ? "当前演示会话"
    : "当前已登录账号";
  const emptyPermissionsNotice = isExplicitDemoFallback
    ? "演示模式默认开放当前工作空间可见操作。"
    : "当前工作空间操作受平台角色与商家作用域权限控制。";

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card
        title={isPlatform ? "当前账号" : "当前店铺"}
        className="border-line shadow-card"
      >
        <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label={isPlatform ? "所属工作台" : "店铺名称"}>
            {displayShopName}
          </Descriptions.Item>
          <Descriptions.Item label="登录账号">
            {liveUser?.login || fallbackAccountLabel}
          </Descriptions.Item>
          {liveUser?.id && (
            <Descriptions.Item label="账号编号">
              <CopyId id={liveUser.id} />
            </Descriptions.Item>
          )}
          <Descriptions.Item label="生效岗位">
            {activeRoles.length ? activeRoles.join(" · ") : "标准成员"}
          </Descriptions.Item>
          {!isPlatform && shopInfo?.servicePhone && (
            <Descriptions.Item label="客服电话">
              {shopInfo.servicePhone}
            </Descriptions.Item>
          )}
          {!isPlatform && shopInfo?.pickupAddress && (
            <Descriptions.Item label="默认自提地址" span={2}>
              {shopInfo.pickupAddress}
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      <Card
        title={`已授权权限（${activePermissions.length} 项）`}
        className="border-line shadow-card"
      >
        {activePermissions.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={emptyPermissionsNotice}
          />
        ) : (
          <Space size={[6, 8]} wrap>
            {permissionBadges.map((badge) => (
              <Tag key={badge.code} className="m-0">
                {badge.label}
              </Tag>
            ))}
          </Space>
        )}
      </Card>
    </div>
  );
}
