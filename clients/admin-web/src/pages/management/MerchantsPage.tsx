import { useEffect, useState } from "react";
import {
  Avatar,
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  SellerTypeBadge,
  StatusBadge,
  compactMoney,
  formatCategories,
} from "../../components/ui";
import {
  humanizeMerchantReason,
  merchantStatusLabel,
} from "../../constants/domainLabels";
import {
  ANONYMOUS_ACCESS,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { formatMerchantFulfillmentSummary } from "../../domain/managementConsole";
import { api } from "../../services/api";
import type { Merchant, SearchSeed, SellerType, ToastMessage } from "../../types";
import {
  MerchantDetailDrawer,
  type MerchantGovAction,
} from "./merchants/MerchantDetailDrawer";
import { MerchantGovernanceDrawer } from "./merchants/MerchantGovernanceDrawer";
import { MerchantReviewDrawer } from "./merchants/MerchantReviewDrawer";

export function MerchantsPage({
  merchants,
  access = ANONYMOUS_ACCESS,
  liveUserId,
  memberMerchantIds = [],
  searchSeed,
  hasMoreMerchants = false,
  loadingMoreMerchants = false,
  onLoadMoreMerchants,
  onMerchantUpdated,
  onNotify,
}: {
  merchants: Merchant[];
  access?: AccessContext;
  liveUserId?: string;
  memberMerchantIds?: string[];
  searchSeed?: SearchSeed | null;
  hasMoreMerchants?: boolean;
  loadingMoreMerchants?: boolean;
  onLoadMoreMerchants?: () => void;
  onMerchantUpdated?: (merchant: Merchant) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部商家");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("全部类目");
  const [detailMerchant, setDetailMerchant] = useState<Merchant | null>(null);
  const [reviewTarget, setReviewTarget] = useState<Merchant | null>(null);
  const [govModal, setGovModal] = useState<{
    merchant: Merchant;
    action: MerchantGovAction;
  } | null>(null);
  const [allowedSellerTypes, setAllowedSellerTypes] = useState<SellerType[]>([
    "MERCHANT",
    "FACTORY",
    "SELF_OPERATED",
  ]);

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    void api
      .health()
      .then((h) => {
        if (
          !cancelled &&
          Array.isArray(h?.allowedSellerTypes) &&
          h.allowedSellerTypes.length > 0
        ) {
          setAllowedSellerTypes(h.allowedSellerTypes);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (searchSeed?.section === "merchants") {
      setQuery(searchSeed.keyword);
      setTab("全部商家");
    }
  }, [searchSeed]);

  const canReviewMerchant = hasPermission(access, "platform.merchant.review");

  const isSelfMerchant = (merchant: Merchant) =>
    Boolean(
      (liveUserId &&
        (merchant.ownerId === liveUserId || merchant.owner === liveUserId)) ||
        memberMerchantIds.includes(merchant.id),
    );

  const categories = Array.from(
    new Set(
      merchants
        .flatMap((merchant) => formatCategories(merchant.category).split(" · "))
        .map((item) => item.trim())
        .filter((item) => Boolean(item) && item !== "—"),
    ),
  );
  const visible = merchants.filter((merchant) => {
    const humanCat = formatCategories(merchant.category);
    return (
      (tab === "全部商家" ||
        (tab === "待审核" && merchant.status === "PENDING") ||
        (tab === "营业中" && merchant.status === "ACTIVE") ||
        (tab === "已暂停" && merchant.status === "SUSPENDED") ||
        (tab === "已驳回" && merchant.status === "REJECTED")) &&
      (categoryFilter === "全部类目" || humanCat.includes(categoryFilter)) &&
      (!query ||
        `${merchant.name}${merchant.owner}${humanCat}${merchant.id}${merchant.servicePhone ?? ""}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()))
    );
  });
  const active = merchants.filter((m) => m.status === "ACTIVE").length;
  const pending = merchants.filter((m) => m.status === "PENDING").length;
  const suspended = merchants.filter((m) => m.status === "SUSPENDED").length;
  const rejected = merchants.filter((m) => m.status === "REJECTED").length;

  return (
    <div className="list-page">
      <PageTitle
        title="商家管理"
        action={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setTab("待审核")}
          >
            <Icon name="filter" size={16} />
            待审核商家（{pending}）
          </button>
        }
      />
      <div className="merchant-kpis">
        <div>
          <span>入驻商家数</span>
          <b>{merchants.length}</b>
        </div>
        <div>
          <span>营业中</span>
          <b>{active}</b>
          <small>
            占比{" "}
            <em>
              {merchants.length
                ? `${((active / merchants.length) * 100).toFixed(1)}%`
                : "0%"}
            </em>
          </small>
        </div>
        <div>
          <span>待审核</span>
          <b>{pending}</b>
        </div>
        <div>
          <span>已暂停 / 已驳回</span>
          <b>{suspended + rejected}</b>
          <small className="danger-text">
            暂停 {suspended} · 驳回 {rejected}
          </small>
        </div>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索店铺名称、商家编号、联系电话或经营类目"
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
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="按经营类目筛选"
        >
          <option value="全部类目">全部类目</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部商家", "待审核", "营业中", "已暂停", "已驳回"].map((item) => (
            <button
              type="button"
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}
              <em>
                {item === "全部商家"
                  ? merchants.length
                  : item === "待审核"
                    ? pending
                    : item === "营业中"
                      ? active
                      : item === "已暂停"
                        ? suspended
                        : rejected}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table merchants-table">
          <div className="data-thead">
            <span>店铺与身份</span>
            <span>联系与主账号</span>
            <span>核准类目</span>
            <span>商品规模</span>
            <span>累计成交</span>
            <span>状态</span>
            <span>配送与自提</span>
            <span>操作</span>
          </div>
          {visible.map((merchant) => {
            const selfOwned = isSelfMerchant(merchant);
            const cleanReason = humanizeMerchantReason(merchant.reason);
            return (
              <div className="data-tr" key={merchant.id}>
                <span className="merchant-cell">
                  <Avatar text={merchant.logo} />
                  <span>
                    <span className="merchant-title-row">
                      <b>{merchant.name}</b>
                      <SellerTypeBadge sellerType={merchant.sellerType} />
                    </span>
                    <small>
                      <CopyId id={merchant.id} />
                    </small>
                  </span>
                </span>
                <span>
                  <b>{merchant.servicePhone || "—"}</b>
                  {merchant.ownerId ? (
                    <small>
                      主账号 <CopyId id={merchant.ownerId} />
                    </small>
                  ) : (
                    <small>{merchant.owner}</small>
                  )}
                  {selfOwned && (
                    <small className="warning-text">当前登录关联</small>
                  )}
                </span>
                <span>{formatCategories(merchant.category)}</span>
                <span>
                  <b>{merchant.products} 款</b>
                  <small>
                    在售 {merchant.publishedProducts ?? merchant.products} 款
                  </small>
                </span>
                <span>
                  <strong className="price-text">
                    {compactMoney(merchant.paidAmount)}
                  </strong>
                  <small>{merchant.paidOrderCount ?? 0} 笔已付</small>
                </span>
                <span>
                  <StatusBadge status={merchantStatusLabel(merchant.status)} />
                  {(merchant.status === "REJECTED" ||
                    merchant.status === "SUSPENDED") &&
                    cleanReason && (
                      <small className="warning-text">{cleanReason}</small>
                    )}
                </span>
                <span className="muted-text">
                  {formatMerchantFulfillmentSummary(merchant).label}
                </span>
                <span className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setDetailMerchant(merchant)}
                  >
                    档案详情
                  </button>
                  {merchant.status === "PENDING" && (
                    <button
                      type="button"
                      className="link-button link-green"
                      disabled={!canReviewMerchant}
                      title={
                        !canReviewMerchant
                          ? "需商家审核权限"
                          : selfOwned
                            ? "当前账号与申请商家为同一主体，需由其他审核员处理"
                            : undefined
                      }
                      onClick={() => setReviewTarget(merchant)}
                    >
                      审核准入
                    </button>
                  )}
                  {merchant.status === "ACTIVE" && (
                    <>
                      <button
                        type="button"
                        className="link-button link-blue"
                        disabled={!canReviewMerchant}
                        title={
                          canReviewMerchant ? undefined : "需商家审核权限"
                        }
                        onClick={() =>
                          setGovModal({ merchant, action: "sellerType" })
                        }
                      >
                        变更类型
                      </button>
                      <button
                        type="button"
                        className="link-button link-red"
                        disabled={!canReviewMerchant}
                        title={
                          canReviewMerchant ? undefined : "需商家审核权限"
                        }
                        onClick={() =>
                          setGovModal({ merchant, action: "suspend" })
                        }
                      >
                        暂停
                      </button>
                    </>
                  )}
                  {merchant.status === "SUSPENDED" && (
                    <button
                      type="button"
                      className="link-button link-green"
                      disabled={!canReviewMerchant}
                      title={canReviewMerchant ? undefined : "需商家审核权限"}
                      onClick={() =>
                        setGovModal({ merchant, action: "restore" })
                      }
                    >
                      恢复经营
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {visible.length === 0 && <EmptyState title="没有找到匹配的商家主体" />}
        {hasMoreMerchants && onLoadMoreMerchants && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreMerchants}
              onClick={onLoadMoreMerchants}
            >
              {loadingMoreMerchants ? "正在加载…" : "加载更多商家"}
            </button>
          </div>
        )}
      </div>

      <MerchantDetailDrawer
        detailMerchant={detailMerchant}
        canReviewMerchant={canReviewMerchant}
        onClose={() => setDetailMerchant(null)}
        onOpenReview={setReviewTarget}
        onOpenGovernance={(merchant, action) =>
          setGovModal({ merchant, action })
        }
      />

      {reviewTarget && (
        <MerchantReviewDrawer
          key={reviewTarget.id}
          merchant={reviewTarget}
          allowedSellerTypes={allowedSellerTypes}
          isSelfMerchant={isSelfMerchant(reviewTarget)}
          onClose={() => setReviewTarget(null)}
          onMerchantUpdated={onMerchantUpdated}
          onNotify={onNotify}
        />
      )}

      {govModal && (
        <MerchantGovernanceDrawer
          key={`${govModal.action}:${govModal.merchant.id}`}
          merchant={govModal.merchant}
          action={govModal.action}
          allowedSellerTypes={allowedSellerTypes}
          isSelfMerchant={isSelfMerchant(govModal.merchant)}
          onClose={() => setGovModal(null)}
          onMerchantUpdated={onMerchantUpdated}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
