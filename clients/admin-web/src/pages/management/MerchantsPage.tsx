import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type { Merchant, SearchSeed, SellerType, ToastMessage } from "../../types";
import {
  Drawer, PresetReasonPills, SellerTypeRadioGroup,
} from "../../components/Overlays";
import { EvidenceImage } from "../../components/EvidenceImage";
import {
  Avatar, CopyId, EmptyState, Icon, PageTitle, SellerTypeBadge,
  StatusBadge, compactMoney, formatCategories, money, sellerTypeFullLabel,
} from "../../components/ui";
import {
  MERCHANT_APPROVE_PRESETS as APPROVE_PRESETS,
  MERCHANT_GOV_PRESETS as GOV_PRESETS,
  MERCHANT_REJECT_PRESETS as REJECT_PRESETS,
  formatPayeeAccount, humanizeMerchantReason, merchantStatusLabel,
} from "../../constants/domainLabels";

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

  // Review Drawer for APPLIED merchants
  const [reviewTarget, setReviewTarget] = useState<Merchant | null>(null);
  const [reviewApprove, setReviewApprove] = useState(true);
  const [reviewSellerType, setReviewSellerType] =
    useState<SellerType>("MERCHANT");
  const [reviewPayeeRef, setReviewPayeeRef] = useState("");
  const [showCustomPayee, setShowCustomPayee] = useState(false);
  const [reviewReason, setReviewReason] = useState("");

  // Governance Drawer for ACTIVE / SUSPENDED merchants
  const [govModal, setGovModal] = useState<{
    merchant: Merchant;
    action: "sellerType" | "suspend" | "restore";
  } | null>(null);
  const [govSellerType, setGovSellerType] = useState<SellerType>("FACTORY");
  const [govReason, setGovReason] = useState("");

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [allowedSellerTypes, setAllowedSellerTypes] = useState<SellerType[]>(["MERCHANT", "FACTORY", "SELF_OPERATED"]);

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    void api.health().then((h) => {
      if (!cancelled && Array.isArray(h?.allowedSellerTypes) && h.allowedSellerTypes.length > 0) {
        setAllowedSellerTypes(h.allowedSellerTypes);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (searchSeed?.section === "merchants") {
      setQuery(searchSeed.keyword);
      setTab("全部商家");
    }
  }, [searchSeed]);

  const canReviewMerchant =
    hasPermission(access, "platform.merchant.review");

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

  const openReviewModal = (merchant: Merchant) => {
    setModalError("");
    setReviewApprove(true);
    const preferredType =
      merchant.sellerType && allowedSellerTypes.includes(merchant.sellerType)
        ? merchant.sellerType
        : (allowedSellerTypes[0] ?? "MERCHANT");
    setReviewSellerType(preferredType);
    setReviewPayeeRef(
      merchant.payeeRef || `mch_payee_${merchant.id.slice(-8)}`,
    );
    setShowCustomPayee(false);
    setReviewReason(APPROVE_PRESETS[0]);
    setReviewTarget(merchant);
  };

  const submitMerchantReview = async (event: FormEvent) => {
    event.preventDefault();
    if (!reviewTarget) return;
    if (!reviewReason.trim()) {
      setModalError("请填写审核意见说明");
      return;
    }
    const effectivePayee =
      reviewPayeeRef.trim() || `mch_payee_${reviewTarget.id.slice(-8)}`;
    setBusy(true);
    setModalError("");
    try {
      let updated: Merchant;
      if (api.isLive()) {
        updated = await api.reviewMerchant({
          merchantId: reviewTarget.id,
          approve: reviewApprove,
          sellerType: reviewApprove ? reviewSellerType : null,
          payeeRef: reviewApprove ? effectivePayee : "",
          reason: reviewReason.trim(),
        });
      } else {
        updated = {
          ...reviewTarget,
          status: reviewApprove ? "ACTIVE" : "REJECTED",
          rawState: reviewApprove ? "ACTIVE" : "REJECTED",
          sellerType: reviewApprove ? reviewSellerType : "MERCHANT",
          payeeRef: reviewApprove ? effectivePayee : "",
          reason: reviewReason.trim(),
        };
      }
      onMerchantUpdated?.(updated);
      onNotify?.(
        reviewApprove
          ? `商家「${updated.name}」已准入开通（${sellerTypeFullLabel[updated.sellerType ?? "MERCHANT"]}）`
          : `商家「${updated.name}」入驻申请已驳回`,
        reviewApprove ? "success" : "info",
      );
      setReviewTarget(null);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "商家准入审核失败";
      setModalError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setBusy(false);
    }
  };

  const openGovModal = (
    merchant: Merchant,
    action: "sellerType" | "suspend" | "restore",
  ) => {
    setModalError("");
    const current = merchant.sellerType ?? "MERCHANT";
    const candidateOrder: SellerType[] =
      current === "MERCHANT"
        ? ["FACTORY", "SELF_OPERATED", "MERCHANT"]
        : current === "FACTORY"
          ? ["SELF_OPERATED", "MERCHANT", "FACTORY"]
          : ["MERCHANT", "FACTORY", "SELF_OPERATED"];
    const fallbackNext: SellerType =
      candidateOrder.find(
        (t) => t !== current && allowedSellerTypes.includes(t),
      ) ??
      allowedSellerTypes[0] ??
      "MERCHANT";
    setGovSellerType(fallbackNext);
    setGovReason("");
    setGovModal({ merchant, action });
  };

  const submitGovAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!govModal) return;
    const { merchant, action } = govModal;
    if (!govReason.trim()) {
      setModalError("请填写变更原因说明");
      return;
    }
    if (
      action === "sellerType" &&
      govSellerType === (merchant.sellerType ?? "MERCHANT")
    ) {
      setModalError("所选身份与当前类型一致，请选择需要变更的目标类型");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      let updated: Merchant;
      if (api.isLive()) {
        if (action === "sellerType") {
          updated = await api.changeMerchantSellerType({
            merchantId: merchant.id,
            sellerType: govSellerType,
            reason: govReason.trim(),
          });
        } else if (action === "suspend") {
          updated = await api.suspendMerchant({
            merchantId: merchant.id,
            reason: govReason.trim(),
          });
        } else {
          updated = await api.restoreMerchant({
            merchantId: merchant.id,
            reason: govReason.trim(),
          });
        }
      } else {
        updated = {
          ...merchant,
          status:
            action === "suspend"
              ? "SUSPENDED"
              : action === "restore"
                ? "ACTIVE"
                : merchant.status,
          sellerType:
            action === "sellerType" ? govSellerType : merchant.sellerType,
          reason: govReason.trim(),
        };
      }
      onMerchantUpdated?.(updated);
      onNotify?.(
        action === "sellerType"
          ? `已将「${updated.name}」卖家身份变更为 ${sellerTypeFullLabel[govSellerType]}`
          : action === "suspend"
            ? `已暂停「${updated.name}」经营权限`
            : `已恢复「${updated.name}」正常经营`,
        action === "suspend" ? "info" : "success",
      );
      setGovModal(null);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "商家治理操作失败";
      setModalError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setBusy(false);
    }
  };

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
                  {merchant.pickupPointCount && merchant.pickupPointCount > 0
                    ? `${merchant.pickupPointCount} 家自提门店`
                    : merchant.status === "ACTIVE"
                      ? "全国快递直发"
                      : "待准入开通"}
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
                      onClick={() => openReviewModal(merchant)}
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
                        onClick={() => openGovModal(merchant, "sellerType")}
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
                        onClick={() => openGovModal(merchant, "suspend")}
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
                      onClick={() => openGovModal(merchant, "restore")}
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

      {/* Merchant Detail Drawer */}
      <Drawer
        open={Boolean(detailMerchant)}
        width="lg"
        title={detailMerchant?.name ?? "商家详情"}
        badge={
          detailMerchant ? (
            <StatusBadge status={merchantStatusLabel(detailMerchant.status)} />
          ) : null
        }
        subtitle={
          detailMerchant ? (
            <span>
              {detailMerchant.sellerType
                ? sellerTypeFullLabel[detailMerchant.sellerType]
                : "待准入核定身份"}{" "}
              · 核准类目：{formatCategories(detailMerchant.category)}
            </span>
          ) : null
        }
        onClose={() => setDetailMerchant(null)}
        footer={
          detailMerchant ? (
            <>
              <div className="row-actions">
                {detailMerchant.status === "PENDING" && canReviewMerchant && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const target = detailMerchant;
                      setDetailMerchant(null);
                      openReviewModal(target);
                    }}
                  >
                    前往准入审核
                  </button>
                )}
                {detailMerchant.status === "ACTIVE" && canReviewMerchant && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        const target = detailMerchant;
                        setDetailMerchant(null);
                        openGovModal(target, "sellerType");
                      }}
                    >
                      变更卖家身份
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        const target = detailMerchant;
                        setDetailMerchant(null);
                        openGovModal(target, "suspend");
                      }}
                    >
                      暂停经营
                    </button>
                  </>
                )}
                {detailMerchant.status === "SUSPENDED" && canReviewMerchant && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const target = detailMerchant;
                      setDetailMerchant(null);
                      openGovModal(target, "restore");
                    }}
                  >
                    恢复正常经营
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailMerchant(null)}
              >
                关闭
              </button>
            </>
          ) : null
        }
      >
        {detailMerchant && (
          <>
            <EvidenceImage
              evidenceId={detailMerchant.qualificationRef}
              alt={`${detailMerchant.name} 营业资质证照`}
              label="企业营业执照与准入资质影印件"
              className="mb-14"
            />
            <dl className="detail-kv-grid">
              <div>
                <dt>商家主体编号</dt>
                <dd><CopyId id={detailMerchant.id} /></dd>
              </div>
              <div>
                <dt>企业主账号</dt>
                <dd>
                  {detailMerchant.ownerId ? (
                    <CopyId id={detailMerchant.ownerId} />
                  ) : (
                    detailMerchant.owner
                  )}
                </dd>
              </div>
              <div>
                <dt>卖家身份类型</dt>
                <dd className="inline-badge-dd">
                  <SellerTypeBadge sellerType={detailMerchant.sellerType} />
                  <span>
                    {detailMerchant.sellerType
                      ? sellerTypeFullLabel[detailMerchant.sellerType]
                      : "待准入核定"}
                  </span>
                </dd>
              </div>
              <div>
                <dt>客服联系电话</dt>
                <dd>{detailMerchant.servicePhone || "暂未登记"}</dd>
              </div>
              <div>
                <dt>核准经营类目</dt>
                <dd>{formatCategories(detailMerchant.category)}</dd>
              </div>
              <div>
                <dt>收款结算账户</dt>
                <dd className="inline-badge-dd">
                  <span>{formatPayeeAccount(detailMerchant.payeeRef)}</span>
                  {detailMerchant.payeeRef && <CopyId id={detailMerchant.payeeRef} />}
                </dd>
              </div>
              <div>
                <dt>商品规模与已付成交</dt>
                <dd>
                  在售 {detailMerchant.publishedProducts ?? detailMerchant.products} / 共{" "}
                  {detailMerchant.products} 款 · {money(detailMerchant.paidAmount)}（
                  {detailMerchant.paidOrderCount ?? 0} 笔）
                </dd>
              </div>
              <div>
                <dt>履约与自提网点</dt>
                <dd>
                  {detailMerchant.pickupPointCount
                    ? `${detailMerchant.pickupPointCount} 家自提门店`
                    : "全国快递物流直发"}
                </dd>
              </div>
              {detailMerchant.reason && (
                <div className="full">
                  <dt>审核与处理记录</dt>
                  <dd>{humanizeMerchantReason(detailMerchant.reason)}</dd>
                </div>
              )}
            </dl>
          </>
        )}
      </Drawer>

      {/* Merchant Review Drawer (merchant.review) */}
      <Drawer
        open={Boolean(reviewTarget)}
        width="lg"
        dirty={Boolean(
          reviewTarget &&
            (!reviewApprove ||
              showCustomPayee ||
              reviewReason.trim() !== APPROVE_PRESETS[0]),
        )}
        busy={busy}
        title={
          reviewTarget ? `商家准入审核 · ${reviewTarget.name}` : "商家准入审核"
        }
        subtitle={
          reviewTarget
            ? `申请经营类目：${formatCategories(reviewTarget.category)}`
            : undefined
        }
        onClose={() => !busy && setReviewTarget(null)}
        footer={
          reviewTarget ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setReviewTarget(null)}
              >
                取消
              </button>
              <button
                type="submit"
                form="merchant-review-form"
                className={`btn ${reviewApprove ? "btn-primary" : "btn-danger"}`}
                disabled={busy}
              >
                {busy
                  ? "提交中…"
                  : reviewApprove
                    ? "确认准入通过并生效"
                    : "确认驳回入驻申请"}
              </button>
            </>
          ) : null
        }
      >
        {reviewTarget && (
          <form id="merchant-review-form" onSubmit={submitMerchantReview}>
            {isSelfMerchant(reviewTarget) && (
              <div className="section-tip tip-orange">
                <Icon name="alert" size={17} />
                <span>
                  当前账号与申请商家为同一主体，请由其他审核员处理。
                </span>
              </div>
            )}

            <EvidenceImage
              evidenceId={reviewTarget.qualificationRef}
              alt={`${reviewTarget.name} 申请入驻营业资质`}
              label="营业执照与资质原件"
              className="mb-14"
            />

            <dl className="detail-kv-grid mb-14">
              <div><dt>申请主体名称</dt><dd>{reviewTarget.name}</dd></div>
              <div>
                <dt>申请人账号</dt>
                <dd>{reviewTarget.ownerId ? <CopyId id={reviewTarget.ownerId} /> : reviewTarget.owner}</dd>
              </div>
              <div className="full"><dt>申请经营类目</dt><dd>{formatCategories(reviewTarget.category)}</dd></div>
            </dl>

            <div className="segmented modal-segmented">
              <button
                type="button"
                className={reviewApprove ? "selected" : ""}
                onClick={() => {
                  setReviewApprove(true);
                  if (!reviewReason || REJECT_PRESETS.includes(reviewReason)) {
                    setReviewReason(APPROVE_PRESETS[0]);
                  }
                }}
              >
                核验通过（准予入驻）
              </button>
              <button
                type="button"
                className={!reviewApprove ? "selected" : ""}
                onClick={() => {
                  setReviewApprove(false);
                  if (APPROVE_PRESETS.includes(reviewReason)) {
                    setReviewReason("");
                  }
                }}
              >
                驳回补充材料
              </button>
            </div>

            {reviewApprove && (
              <>
                <div className="form-field mt-14">
                  <span>
                    核定卖家身份类型 <em>*</em>
                  </span>
                  <SellerTypeRadioGroup
                    value={reviewSellerType}
                    allowedTypes={allowedSellerTypes}
                    onChange={setReviewSellerType}
                  />
                </div>

                <div className="payee-collapse-box mt-12">
                  {!showCustomPayee ? (
                    <div className="payee-collapse-summary">
                      <span>收款结算户：自动分配</span>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => setShowCustomPayee(true)}
                      >
                        自定义
                      </button>
                    </div>
                  ) : (
                    <label className="form-field">
                      <span className="row-title">
                        <span>自定义收款结算户标识</span>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => {
                            setReviewPayeeRef(
                              reviewTarget.payeeRef ||
                                `mch_payee_${reviewTarget.id.slice(-8)}`,
                            );
                            setShowCustomPayee(false);
                          }}
                        >
                          恢复自动生成
                        </button>
                      </span>
                      <input
                        value={reviewPayeeRef}
                        onChange={(e) => setReviewPayeeRef(e.target.value)}
                        placeholder="例如：mch_payee_001"
                      />
                    </label>
                  )}
                </div>
              </>
            )}

            <div className="mt-14">
              <PresetReasonPills
                options={reviewApprove ? APPROVE_PRESETS : REJECT_PRESETS}
                value={reviewReason}
                onSelect={setReviewReason}
                label={
                  reviewApprove ? "常用核准备注：" : "常用驳回原因："
                }
              />
              <label className="form-field mt-10">
                <span>
                  {reviewApprove ? "准入核定备注" : "驳回修改说明"} <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  placeholder={
                    reviewApprove
                      ? "记录营业执照与类目核验结论"
                      : "请明确说明需重新上传或补充的资质材料"
                  }
                />
              </label>
            </div>

            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
          </form>
        )}
      </Drawer>

      {/* Merchant Governance Drawer (sellerType / suspend / restore) */}
      <Drawer
        open={Boolean(govModal)}
        width="md"
        dirty={Boolean(govReason.trim())}
        busy={busy}
        title={
          govModal
            ? govModal.action === "sellerType"
              ? `变更卖家身份 · ${govModal.merchant.name}`
              : govModal.action === "suspend"
                ? `暂停商家经营 · ${govModal.merchant.name}`
                : `恢复商家经营 · ${govModal.merchant.name}`
            : "商家管理"
        }
        subtitle={
          govModal
            ? `当前身份：${sellerTypeFullLabel[govModal.merchant.sellerType ?? "MERCHANT"]}`
            : undefined
        }
        onClose={() => !busy && setGovModal(null)}
        footer={
          govModal ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setGovModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                form="merchant-gov-form"
                className={`btn ${govModal.action === "suspend" ? "btn-danger" : "btn-primary"}`}
                disabled={busy}
              >
                {busy
                  ? "提交中…"
                  : govModal.action === "suspend"
                    ? "确认暂停经营"
                    : "确认提交变更"}
              </button>
            </>
          ) : null
        }
      >
        {govModal && (
          <form id="merchant-gov-form" onSubmit={submitGovAction}>
            {isSelfMerchant(govModal.merchant) && (
              <div className="section-tip tip-orange">
                <Icon name="alert" size={17} />
                <span>
                  不能操作本人或所属商家，请由其他审核员处理。
                </span>
              </div>
            )}

            {govModal.action === "sellerType" && (
              <div className="form-field mb-14">
                <span>
                  选择变更后的卖家身份 <em>*</em>
                </span>
                <SellerTypeRadioGroup
                  value={govSellerType}
                  currentValue={govModal.merchant.sellerType ?? "MERCHANT"}
                  allowedTypes={allowedSellerTypes}
                  onChange={setGovSellerType}
                />
              </div>
            )}

            <PresetReasonPills
              options={GOV_PRESETS[govModal.action]}
              value={govReason}
              onSelect={setGovReason}
              label="常用原因："
            />
            <label className="form-field mt-10">
              <span>
                变更原因说明 <em>*</em>
              </span>
              <textarea
                rows={3}
                value={govReason}
                onChange={(e) => setGovReason(e.target.value)}
                placeholder="请填写本次身份或经营状态变更的核查依据"
              />
            </label>

            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
          </form>
        )}
      </Drawer>
    </div>
  );
}
