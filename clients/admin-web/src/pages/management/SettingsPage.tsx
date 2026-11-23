import type {
  LiveUser,
  ShopInfo,
  ToastMessage,
} from "../../types";
import {
  CopyId,
  PERMISSION_LABELS,
  PageTitle,
  Panel,
} from "../../components/ui";
import {
  ROLE_CODE_LABEL,
} from "../../constants/domainLabels";

export function SettingsPage({
  isPlatform = false,
  liveUser,
  merchantName,
  shopInfo,
}: {
  isPlatform?: boolean;
  liveUser?: LiveUser | null;
  merchantName?: string;
  shopInfo?: ShopInfo | null;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const displayShopName = isPlatform
    ? "易富路双板块交易平台"
    : shopInfo?.shopName || merchantName || "当前商家";
  const activeRoles = isPlatform
    ? (liveUser?.platformRoles ?? []).map((r) => ROLE_CODE_LABEL[r] ?? r)
    : (liveUser?.merchants[0]?.roles ?? []).map((r) => ROLE_CODE_LABEL[r] ?? r);
  const activePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (liveUser?.merchants[0]?.permissions ?? []);

  return (
    <div className="list-page">
      <PageTitle title={isPlatform ? "账号与系统信息" : "账号与店铺摘要"} />
      <div className="settings-grid">
        <Panel title={isPlatform ? "当前登录账号" : "当前店铺主体"}>
          <dl className="detail-kv-grid">
            <div>
              <dt>{isPlatform ? "工作台主体" : "店铺名称"}</dt>
              <dd>{displayShopName}</dd>
            </div>
            <div>
              <dt>登录账号</dt>
              <dd>{liveUser?.login || "当前会话"}</dd>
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
        <Panel title={`当前会话已开通权限（${activePermissions.length} 项）`}>
          {activePermissions.length === 0 ? (
            <div className="empty-inline">
              演示模式默认开放当前角色可见操作。
            </div>
          ) : (
            <div className="permission-pill-wrap">
              {activePermissions.map((perm) => (
                <span key={perm} className="tag tag-soft">
                  {PERMISSION_LABELS[perm] ?? perm}
                </span>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
