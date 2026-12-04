import { CopyId, EmptyState, Icon, QueryErrorBanner } from "../../../components/ui";
import type { ToastMessage } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type { MerchantAppointmentItem } from "../api/merchantClearanceApi";
import {
  SupplierKpiStrip,
  SupplierTableSkeleton,
  SupplierTabs,
} from "../shared";
import { AppointmentReplyDrawer } from "./AppointmentReplyDrawer";
import {
  APPOINTMENT_STATE_META,
  type AppointmentTab,
  formatAppointmentTime,
} from "./inquiryHelpers";

export interface ViewingAppointmentsPanelProps {
  aptTab: AppointmentTab;
  query: string;
  appointments: MerchantAppointmentItem[];
  filteredAppointments: MerchantAppointmentItem[];
  aptCounts: Record<AppointmentTab, number>;
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: QueryErrorInfo | null;
  selectedAppointment: MerchantAppointmentItem | null;
  canReply: boolean;
  lotTitleMap: Map<string, string>;
  onTabChange: (tab: AppointmentTab) => void;
  onQueryChange: (query: string) => void;
  onSelectAppointment: (id: string | null) => void;
  onReload: () => Promise<void> | void;
  onLoadMore: () => Promise<void> | void;
  onReplied: (updated: MerchantAppointmentItem) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ViewingAppointmentsPanel({
  aptTab,
  query,
  appointments,
  filteredAppointments,
  aptCounts,
  nextCursor,
  loading,
  loadingMore,
  error,
  selectedAppointment,
  canReply,
  lotTitleMap,
  onTabChange,
  onQueryChange,
  onSelectAppointment,
  onReload,
  onLoadMore,
  onReplied,
  onNotify,
}: ViewingAppointmentsPanelProps) {
  return (
    <>
      <SupplierKpiStrip
        className="inquiry-kpis"
        items={[
          {
            label: "全部看货预约",
            value: error ? "—" : aptCounts.ALL,
            active: aptTab === "ALL",
            onClick: () => onTabChange("ALL"),
          },
          {
            label: "待确认接待",
            value: error ? "—" : aptCounts.REQUESTED,
            dot: !error && aptCounts.REQUESTED > 0 ? "orange" : "gray",
            active: aptTab === "REQUESTED",
            onClick: () => onTabChange("REQUESTED"),
          },
          {
            label: "已确认接待",
            value: error ? "—" : aptCounts.CONFIRMED,
            dot: "green",
            active: aptTab === "CONFIRMED",
            onClick: () => onTabChange("CONFIRMED"),
          },
          {
            label: "已婉拒 / 已改期",
            value: error ? "—" : aptCounts.DECLINED,
            dot: "gray",
            active: aptTab === "DECLINED",
            onClick: () => onTabChange("DECLINED"),
          },
        ]}
      />
      <div className="inquiry-workspace">
        <section className="supplier-table-card inquiry-table-card">
          <SupplierTabs
            value={aptTab}
            onChange={onTabChange}
            items={[
              { value: "ALL", label: "全部", count: aptCounts.ALL },
              { value: "REQUESTED", label: "待确认接待", count: aptCounts.REQUESTED },
              { value: "CONFIRMED", label: "已确认接待", count: aptCounts.CONFIRMED },
              { value: "DECLINED", label: "已婉拒改期", count: aptCounts.DECLINED },
            ]}
          />
          <div className="inquiry-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="搜索清仓物资名称 / 批次号 / 预约客户 / 联系电话 / 备注"
                aria-label="搜索实地看货预约"
              />
            </label>
            {query && (
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() => onQueryChange("")}
              >
                清空搜索
              </button>
            )}
          </div>
          {error && (
            <div className="supplier-card-error-pad">
              <QueryErrorBanner error={error} onRetry={() => void onReload()} />
            </div>
          )}
          {loading ? (
            <SupplierTableSkeleton rows={5} />
          ) : error ? null : (
            <>
              <div className="supplier-table appointments-table">
                <div className="supplier-table-head">
                  <span>预约单 / 批次</span>
                  <span>预约清仓商品与备注</span>
                  <span>预约客户与电话</span>
                  <span>期望到场时间</span>
                  <span>接待状态</span>
                  <span>商家接待回复</span>
                  <span>操作</span>
                </div>
                {filteredAppointments.map((apt) => {
                  const meta =
                    APPOINTMENT_STATE_META[apt.state] ??
                    APPOINTMENT_STATE_META.REQUESTED;
                  return (
                    <div
                      className={`supplier-table-row ${
                        selectedAppointment?.id === apt.id ? "is-selected" : ""
                      }`}
                      key={apt.id}
                      onClick={() => onSelectAppointment(apt.id)}
                    >
                      <span>
                        <CopyId id={apt.id} />
                        <small>
                          批次 <CopyId id={apt.lotId} />
                        </small>
                      </span>
                      <span className="inquiry-product">
                        <b>{apt.lotTitle}</b>
                        <small>{apt.message || "申请现场查验清仓实物"}</small>
                      </span>
                      <span>
                        <b>{apt.buyerDisplay}</b>
                      </span>
                      <span>
                        <b>{formatAppointmentTime(apt.requestedAt)}</b>
                      </span>
                      <span>
                        <i className={`supplier-status-pill tone-${meta.tone}`}>
                          {meta.label}
                        </i>
                      </span>
                      <span>
                        <small>{apt.reply || "等待商家确认回复"}</small>
                      </span>
                      <span className="inquiry-row-action">
                        <button
                          type="button"
                          className={
                            apt.state === "REQUESTED" ? "is-primary" : ""
                          }
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectAppointment(apt.id);
                          }}
                        >
                          {apt.state === "REQUESTED" ? "回复接待" : "查看详情"}
                        </button>
                      </span>
                    </div>
                  );
                })}
                {filteredAppointments.length === 0 && (
                  <EmptyState
                    title="当前没有匹配的实地看货预约"
                    desc="采购商在清仓商品详情页发起现场看货预约后，将实时同步至此处"
                  />
                )}
              </div>
              {(appointments.length > 0 || nextCursor) && (
                <div className="supplier-table-footer">
                  <div>
                    <span>已加载 {appointments.length} 条预约记录</span>
                  </div>
                  <div className="supplier-pagination">
                    <span>当前筛选 {filteredAppointments.length} 条</span>
                    {nextCursor && (
                      <button
                        type="button"
                        className="supplier-outline-button"
                        disabled={loadingMore}
                        onClick={() => void onLoadMore()}
                      >
                        {loadingMore ? "加载中…" : "加载更多"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {selectedAppointment && (
          <AppointmentReplyDrawer
            key={`${selectedAppointment.id}-${selectedAppointment.state}-${selectedAppointment.version}`}
            appointment={selectedAppointment}
            canReply={canReply}
            lotTitleMap={lotTitleMap}
            onReplied={onReplied}
            onNotify={onNotify}
            onClose={() => onSelectAppointment(null)}
          />
        )}
      </div>
    </>
  );
}
