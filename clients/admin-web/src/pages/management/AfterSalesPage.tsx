import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  hasPermission,
} from "../../domain/accessControl";
import { useState } from "react";
import { api } from "../../services/api";
import type {
  AfterSalesItem,
  PlatformSection,
  ToastMessage,
} from "../../types";
import {
  Avatar,
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  canSeeSection,
  money,
} from "../../components/ui";
import { AfterSalesDetailDrawer } from "./aftersales/AfterSalesDetailDrawer";
import {
  MOCK_AFTERSALES_ITEMS,
  filterAfterSalesItems,
  summarizeAfterSalesItems,
} from "./aftersales/afterSalesListModel";

export function AfterSalesPage({
  isPlatform,
  items: liveItems,
  access = ANONYMOUS_ACCESS,
  liveUserId,
  memberMerchantIds = [],
  hasMoreAfterSales = false,
  loadingMoreAfterSales = false,
  onLoadMoreAfterSales,
  onAfterSalesUpdated,
  onNavigate,
  onNotify,
}: {
  isPlatform: boolean;
  items?: AfterSalesItem[];
  access?: AccessContext;
  liveUserId?: string;
  memberMerchantIds?: string[];
  hasMoreAfterSales?: boolean;
  loadingMoreAfterSales?: boolean;
  onLoadMoreAfterSales?: () => void;
  onAfterSalesUpdated?: (item: AfterSalesItem) => void;
  onNavigate?: (section: PlatformSection) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("全部类型");
  const [activeCase, setActiveCase] = useState<AfterSalesItem | null>(null);

  const items: AfterSalesItem[] = api.isLive()
    ? (liveItems ?? [])
    : MOCK_AFTERSALES_ITEMS;

  const canDecide = hasPermission(access, "platform.aftersales.decide");
  const canRequestPlatformRefund = hasPermission(
    access,
    "platform.payment.verify",
  );
  const canGoFinance = canSeeSection("platform", "finance", access);

  const isSelfArbitration = (item: AfterSalesItem) =>
    Boolean(
      (liveUserId && item.ownerId === liveUserId) ||
        (item.merchantId && memberMerchantIds.includes(item.merchantId)),
    );

  const { pending, disputed, inProgress, resolved, totalAmount } =
    summarizeAfterSalesItems(items);
  const visible = filterAfterSalesItems(items, tab, typeFilter, query);

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "售后与纠纷仲裁" : "售后服务"}
        action={
          isPlatform ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setTab("平台介入")}
            >
              <Icon name="shield" size={16} />
              待仲裁争议（{disputed}）
            </button>
          ) : undefined
        }
      />
      <div className="after-sales-cards">
        <div>
          <span>待商家初审</span>
          <b>{pending}</b>
        </div>
        <div>
          <span>平台介入待裁决</span>
          <b className={disputed > 0 ? "danger-text" : undefined}>{disputed}</b>
        </div>
        <div>
          <span>申请退款总额</span>
          <b>{totalAmount > 0 ? money(totalAmount) : "¥0"}</b>
        </div>
        <div>
          <span>处理中 / 已完结</span>
          <b>
            {inProgress} / {resolved}
          </b>
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索售后单号、订单号、买家或商品名称"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="按售后类型筛选"
        >
          <option value="全部类型">全部售后类型</option>
          <option value="仅退款">仅退款</option>
          <option value="退货退款">退货退款</option>
        </select>
      </div>

      <div className="table-card">
        <div className="table-tabs large-tabs">
          {[
            { label: "全部", count: items.length },
            { label: "待处理", count: pending },
            { label: "平台介入", count: disputed },
            { label: "处理中", count: inProgress },
            { label: "已处理", count: resolved },
          ].map((entry) => (
            <button
              type="button"
              key={entry.label}
              className={tab === entry.label ? "active" : ""}
              onClick={() => setTab(entry.label)}
            >
              {entry.label} <em>{entry.count}</em>
            </button>
          ))}
        </div>
        {visible.length === 0 ? (
          <EmptyState
            title="暂无匹配的售后工单"
            desc="调整状态标签或搜索关键词后再试"
          />
        ) : (
          <div className="data-table aftersales-table">
            <div className="data-thead">
              <span>售后单与类型</span>
              <span>收货买家 / 订单</span>
              <span>商品与退款额</span>
              <span>申请原因</span>
              <span>状态</span>
              <span>申请时间</span>
              <span>操作</span>
            </div>
            {visible.map((item) => (
              <div className="data-tr" key={item.id}>
                <span>
                  <CopyId id={item.id} />
                  <small>
                    {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
                  </small>
                </span>
                <span className="buyer-cell">
                  <Avatar text={item.buyer} />
                  <span>
                    <b>{item.buyer}</b>
                    <small>
                      <CopyId id={item.order} />
                    </small>
                  </span>
                </span>
                <span>
                  <b>{item.item}</b>
                  {item.amount != null && (
                    <small className="price-text">
                      申请退款：{money(item.amount)}
                    </small>
                  )}
                </span>
                <span>
                  {item.reason}
                  {item.decisionReason && (
                    <small className="muted-text">
                      裁决说明：{item.decisionReason}
                    </small>
                  )}
                </span>
                <span>
                  <StatusBadge status={item.status} />
                </span>
                <span className="muted-text">{item.time}</span>
                <span className="row-actions">
                  {isPlatform ? (
                    <button
                      type="button"
                      className={
                        item.rawState === "DISPUTED"
                          ? "link-button link-red"
                          : item.rawState === "APPROVED"
                            ? "link-button link-green"
                            : "link-button"
                      }
                      onClick={() => setActiveCase(item)}
                    >
                      {item.rawState === "DISPUTED"
                        ? "仲裁裁决"
                        : item.rawState === "APPROVED"
                          ? "发起退款"
                          : "查看工单"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setActiveCase(item)}
                    >
                      查看详情
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
        {hasMoreAfterSales && onLoadMoreAfterSales && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreAfterSales}
              onClick={onLoadMoreAfterSales}
            >
              {loadingMoreAfterSales ? "正在加载…" : "加载更多售后工单"}
            </button>
          </div>
        )}
      </div>

      <AfterSalesDetailDrawer
        activeCase={activeCase}
        isPlatform={isPlatform}
        access={access}
        canDecide={canDecide}
        canRequestPlatformRefund={canRequestPlatformRefund}
        canGoFinance={canGoFinance}
        isSelfArbitration={isSelfArbitration}
        onActiveCaseChange={setActiveCase}
        onAfterSalesUpdated={onAfterSalesUpdated}
        onNavigate={onNavigate}
        onNotify={onNotify}
      />
    </div>
  );
}
