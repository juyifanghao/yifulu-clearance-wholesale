import { EmptyState, Icon, QueryErrorBanner } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type { PickupPointItem } from "../api/merchantStoreApi";

export function PickupPointsSection({
  pickupPoints,
  canReadPickupPoints,
  canManagePickupPoints,
  isMerchantActive,
  loadingPoints,
  pointsLoadError,
  togglingPointId,
  copiedPointId,
  onReload,
  onCreatePoint,
  onEditPoint,
  onCopyPoint,
  onTogglePoint,
}: {
  pickupPoints: PickupPointItem[];
  canReadPickupPoints: boolean;
  canManagePickupPoints: boolean;
  isMerchantActive: boolean;
  loadingPoints: boolean;
  pointsLoadError: QueryErrorInfo | null;
  togglingPointId: string | null;
  copiedPointId: string | null;
  onReload: () => void;
  onCreatePoint: () => void;
  onEditPoint: (item: PickupPointItem) => void;
  onCopyPoint: (item: PickupPointItem) => void;
  onTogglePoint: (item: PickupPointItem) => void;
}) {
  return (
    <section className="supplier-table-card merchant-settings-card">
      <div className="merchant-card-head">
        <div>
          <h2>
            自提门店（{pointsLoadError ? "—" : pickupPoints.length}）
          </h2>
        </div>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={!canManagePickupPoints || !isMerchantActive}
          title={
            !canManagePickupPoints
              ? "当前岗位无自提网点维护权限"
              : !isMerchantActive
                ? "商家需处于正常营业状态才可新增网点"
                : undefined
          }
          onClick={onCreatePoint}
        >
          <Icon name="plus" size={15} />
          新增自提门店
        </button>
      </div>

      <div className="merchant-card-body">
        {!canReadPickupPoints ? (
          <EmptyState
            title="无网点读取权限"
            desc="当前岗位未授权读取自提网点列表"
          />
        ) : loadingPoints ? (
          <div>正在加载自提门店…</div>
        ) : pointsLoadError ? (
          <QueryErrorBanner
            error={pointsLoadError}
            onRetry={onReload}
            title="自提网点读取失败"
          />
        ) : pickupPoints.length === 0 ? (
          <EmptyState
            title="暂未配置自提门店"
            desc="点击右上角「新增自提门店」可添加直营门店或分仓提货点"
          />
        ) : (
          <div className="merchant-pickup-list">
            {pickupPoints.map((pt, index) => (
              <div className="merchant-pickup-card" key={pt.id}>
                <span className="pickup-store-index">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="merchant-pickup-main">
                  <div>
                    <b>{pt.name}</b>
                    <i
                      className={`supplier-status-pill ${
                        pt.enabled ? "tone-green" : "tone-gray"
                      }`}
                    >
                      {pt.enabled ? "营业自提中" : "已暂停"}
                    </i>
                  </div>
                  <p>{pt.address}</p>
                  <small>
                    电话：{pt.contactPhone}
                    {pt.businessHours
                      ? ` · 提货时间：${pt.businessHours}`
                      : ""}
                  </small>
                </div>
                <div className="offer-actions">
                  <button
                    type="button"
                    onClick={() => onCopyPoint(pt)}
                  >
                    {copiedPointId === pt.id ? "已复制" : "复制"}
                  </button>
                  <button
                    type="button"
                    disabled={!canManagePickupPoints || !isMerchantActive}
                    onClick={() => onEditPoint(pt)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={pt.enabled ? "is-danger" : ""}
                    disabled={
                      !canManagePickupPoints ||
                      !isMerchantActive ||
                      togglingPointId === pt.id
                    }
                    onClick={() => onTogglePoint(pt)}
                  >
                    {togglingPointId === pt.id
                      ? "处理中…"
                      : pt.enabled
                        ? "停用"
                        : "启用"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
