import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  Merchant,
  SellerType,
  ToastMessage,
} from "../../types";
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
  money,
  sellerTypeFullLabel,
} from "../../components/ui";
import {
  merchantStatusLabel,
} from "../../constants/domainLabels";

export function MerchantsPage({
  merchants,
  permissions,
  liveUserId,
  memberMerchantIds = [],
  onMerchantUpdated,
  onNotify,
}: {
  merchants: Merchant[];
  permissions?: string[];
  liveUserId?: string;
  memberMerchantIds?: string[];
  onMerchantUpdated?: (merchant: Merchant) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部商家");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("全部类目");
  const [detailMerchant, setDetailMerchant] = useState<Merchant | null>(null);

  // Review modal for APPLIED merchants
  const [reviewTarget, setReviewTarget] = useState<Merchant | null>(null);
  const [reviewApprove, setReviewApprove] = useState(true);
  const [reviewSellerType, setReviewSellerType] =
    useState<SellerType>("MERCHANT");
  const [reviewPayeeRef, setReviewPayeeRef] = useState("");
  const [reviewReason, setReviewReason] = useState("");

  // Governance modal for ACTIVE / SUSPENDED merchants
  const [govModal, setGovModal] = useState<{
    merchant: Merchant;
    action: "sellerType" | "suspend" | "restore";
  } | null>(null);
  const [govSellerType, setGovSellerType] = useState<SellerType>("FACTORY");
  const [govReason, setGovReason] = useState("");

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const canReviewMerchant =
    !permissions || permissions.includes("platform.merchant.review");

  const isSelfMerchant = (merchant: Merchant) =>
    Boolean(
      (liveUserId &&
        (merchant.ownerId === liveUserId || merchant.owner === liveUserId)) ||
        memberMerchantIds.includes(merchant.id),
    );

  const categories = Array.from(
    new Set(
      merchants
        .flatMap((merchant) => formatCategories(merchant.category).split(" / "))
        .map((item) => item.trim())
        .filter((item) => Boolean(item) && item !== "—"),
    ),
  );
  const visible = merchants.filter((merchant) => {
    const humanCat = formatCategories(merchant.category);
    return (
      (tab === "全部商家" ||
        (tab === "待审核" && merchant.status === "PENDING") ||
        (tab === "经营中" && merchant.status === "ACTIVE") ||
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
    setReviewSellerType(merchant.sellerType ?? "MERCHANT");
    setReviewPayeeRef(
      merchant.payeeRef || `mch_payee_${merchant.id.slice(-8)}`,
    );
    setReviewReason("");
    setReviewTarget(merchant);
  };

  const submitMerchantReview = async (event: FormEvent) => {
    event.preventDefault();
    if (!reviewTarget) return;
    if (!reviewReason.trim()) {
      setModalError("请填写审核意见与原因说明");
      return;
    }
    if (reviewApprove && !reviewPayeeRef.trim()) {
      setModalError("审核通过时请填写收款账户信息");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      let updated: Merchant;
      if (api.isLive()) {
        updated = await api.reviewMerchant({
          merchantId: reviewTarget.id,
          approve: reviewApprove,
          sellerType: reviewApprove ? reviewSellerType : null,
          payeeRef: reviewApprove ? reviewPayeeRef.trim() : "",
          reason: reviewReason.trim(),
        });
      } else {
        updated = {
          ...reviewTarget,
          status: reviewApprove ? "ACTIVE" : "REJECTED",
          rawState: reviewApprove ? "ACTIVE" : "REJECTED",
          sellerType: reviewApprove ? reviewSellerType : "MERCHANT",
          payeeRef: reviewApprove ? reviewPayeeRef.trim() : "",
          reason: reviewReason.trim(),
        };
      }
      onMerchantUpdated?.(updated);
      onNotify?.(
        reviewApprove
          ? `商家「${updated.name}」已准入通过（${sellerTypeFullLabel[updated.sellerType ?? "MERCHANT"]}）`
          : `商家「${updated.name}」申请已驳回`,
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
    const fallbackNext: SellerType =
      current === "MERCHANT"
        ? "FACTORY"
        : current === "FACTORY"
          ? "SELF_OPERATED"
          : "MERCHANT";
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
      setModalError("新卖家类型与当前类型一致，请选择需要变更的目标类型");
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
        title="商家准入与治理"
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
          <small>全平台主体</small>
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
          <span>待准入审核</span>
          <b>{pending}</b>
          <small className="warn-text">等待核验资质</small>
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
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option>全部类目</option>
          {categories.map((cat) => (
            <option key={cat}>{cat}</option>
          ))}
        </select>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部商家", "待审核", "经营中", "已暂停", "已驳回"].map((item) => (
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
                    : item === "经营中"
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
            <span>客服与账号</span>
            <span>核准类目</span>
            <span>商品规模</span>
            <span>累计成交</span>
            <span>状态</span>
            <span>履约能力</span>
            <span>操作</span>
          </div>
          {visible.map((merchant) => {
            const selfOwned = isSelfMerchant(merchant);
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
                  <b>{merchant.servicePhone || "已实名企业主体"}</b>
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
                  <small>{merchant.paidOrderCount ?? 0} 笔成交</small>
                </span>
                <span>
                  <StatusBadge status={merchantStatusLabel(merchant.status)} />
                  {merchant.reason && (
                    <small className="muted-text">{merchant.reason}</small>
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
                    查看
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
                      审核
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
                      title={
                        canReviewMerchant ? undefined : "需商家审核权限"
                      }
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
        {visible.length === 0 && <EmptyState title="没有找到商家" />}
      </div>

      {/* Merchant Detail Modal */}
      {detailMerchant && (
        <div
          className="modal-backdrop"
          onClick={() => setDetailMerchant(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>{detailMerchant.name}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setDetailMerchant(null)}
                aria-label="关闭商家详情"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
              <dl className="detail-kv-grid">
                <div>
                  <dt>商家编号</dt>
                  <dd>
                    <CopyId id={detailMerchant.id} />
                  </dd>
                </div>
                <div>
                  <dt>主账号</dt>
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
                  <dt>当前准入状态</dt>
                  <dd>
                    <StatusBadge
                      status={merchantStatusLabel(detailMerchant.status)}
                    />
                  </dd>
                </div>
                <div>
                  <dt>核准经营类目</dt>
                  <dd>{formatCategories(detailMerchant.category)}</dd>
                </div>
                <div>
                  <dt>客服电话</dt>
                  <dd>{detailMerchant.servicePhone || "未登记"}</dd>
                </div>
                <div>
                  <dt>结算账户标识</dt>
                  <dd>
                    {detailMerchant.payeeRef ? (
                      <CopyId id={detailMerchant.payeeRef} />
                    ) : (
                      "待准入核定"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>营业资质文件</dt>
                  <dd>
                    {detailMerchant.qualificationRef ? (
                      <CopyId id={detailMerchant.qualificationRef} />
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>在售商品 / 累计成交</dt>
                  <dd>
                    {detailMerchant.products} 款商品 ·{" "}
                    {money(detailMerchant.paidAmount)}
                  </dd>
                </div>
                <div>
                  <dt>自提网点</dt>
                  <dd>
                    {detailMerchant.pickupPointCount
                      ? `${detailMerchant.pickupPointCount} 家门店支持自提`
                      : "全国快递直发"}
                  </dd>
                </div>
                {detailMerchant.reason && (
                  <div className="full">
                    <dt>最近审核 / 治理备注</dt>
                    <dd>{detailMerchant.reason}</dd>
                  </div>
                )}
              </dl>
            </div>
            <div className="modal-footer">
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
                    前往审核
                  </button>
                )}
                {detailMerchant.status === "ACTIVE" && canReviewMerchant && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      const target = detailMerchant;
                      setDetailMerchant(null);
                      openGovModal(target, "sellerType");
                    }}
                  >
                    变更卖家类型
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
            </div>
          </div>
        </div>
      )}

      {/* Merchant Review Modal (merchant.review) */}
      {reviewTarget && (
        <div className="modal-backdrop" onClick={() => setReviewTarget(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>商家准入审核 · {reviewTarget.name}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setReviewTarget(null)}
                aria-label="关闭准入审核弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitMerchantReview}
            >
              {isSelfMerchant(reviewTarget) && (
                <div className="section-tip tip-orange">
                  <Icon name="alert" size={17} />
                  <span>
                    提示：当前登录账号属于该申请商家主体，不能自行审核，请由其他平台审核员处理。
                  </span>
                </div>
              )}
              <dl className="detail-kv-grid">
                <div>
                  <dt>商家编号</dt>
                  <dd>
                    <CopyId id={reviewTarget.id} />
                  </dd>
                </div>
                <div>
                  <dt>申请人账号</dt>
                  <dd>
                    {reviewTarget.ownerId ? (
                      <CopyId id={reviewTarget.ownerId} />
                    ) : (
                      reviewTarget.owner
                    )}
                  </dd>
                </div>
                <div>
                  <dt>申请经营类目</dt>
                  <dd>{formatCategories(reviewTarget.category)}</dd>
                </div>
                <div>
                  <dt>营业资质凭证</dt>
                  <dd>
                    {reviewTarget.qualificationRef ? (
                      <CopyId id={reviewTarget.qualificationRef} />
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
              </dl>

              <div className="segmented modal-segmented mt-18">
                <button
                  type="button"
                  className={reviewApprove ? "selected" : ""}
                  onClick={() => setReviewApprove(true)}
                >
                  审核通过
                </button>
                <button
                  type="button"
                  className={!reviewApprove ? "selected" : ""}
                  onClick={() => setReviewApprove(false)}
                >
                  驳回申请
                </button>
              </div>

              {reviewApprove && (
                <div className="form-grid mt-14">
                  <label className="form-field">
                    <span>
                      卖家身份类型 <em>*</em>
                    </span>
                    <select
                      value={reviewSellerType}
                      onChange={(e) =>
                        setReviewSellerType(e.target.value as SellerType)
                      }
                    >
                      <option value="SELF_OPERATED">平台自营</option>
                      <option value="FACTORY">源头工厂</option>
                      <option value="MERCHANT">认证商家</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>
                      结算收款账户 <em>*</em>
                    </span>
                    <input
                      value={reviewPayeeRef}
                      onChange={(e) => setReviewPayeeRef(e.target.value)}
                      placeholder="例如：mch_self_001"
                    />
                  </label>
                </div>
              )}

              <label className="form-field mt-14">
                <span>
                  {reviewApprove ? "审核通过备注" : "驳回原因说明"} <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  placeholder={
                    reviewApprove
                      ? "例如：营业执照与经营类目核验一致，准予开通"
                      : "请明确说明需补充或修正的准入材料"
                  }
                />
              </label>

              {modalError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setReviewTarget(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy
                    ? "提交中…"
                    : reviewApprove
                      ? "确认通过并生效"
                      : "确认驳回申请"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Merchant Governance Modal (sellerType / suspend / restore) */}
      {govModal && (
        <div className="modal-backdrop" onClick={() => setGovModal(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>
                  {govModal.action === "sellerType"
                    ? `变更卖家身份类型 · ${govModal.merchant.name}`
                    : govModal.action === "suspend"
                      ? `暂停商家经营 · ${govModal.merchant.name}`
                      : `恢复商家经营 · ${govModal.merchant.name}`}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setGovModal(null)}
                aria-label="关闭治理弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitGovAction}
            >
              {isSelfMerchant(govModal.merchant) && (
                <div className="section-tip tip-orange">
                  <Icon name="alert" size={17} />
                  <span>
                    提示：不能对本人或所属商家执行该操作，请由其他审核员处理。
                  </span>
                </div>
              )}
              {govModal.action === "sellerType" && (
                <label className="form-field mb-14">
                  <span>
                    目标卖家身份类型（当前：
                    {sellerTypeFullLabel[
                      govModal.merchant.sellerType ?? "MERCHANT"
                    ]}
                    ） <em>*</em>
                  </span>
                  <select
                    value={govSellerType}
                    onChange={(e) =>
                      setGovSellerType(e.target.value as SellerType)
                    }
                  >
                    <option value="SELF_OPERATED">平台自营</option>
                    <option value="FACTORY">源头工厂</option>
                    <option value="MERCHANT">认证商家</option>
                  </select>
                </label>
              )}
              <label className="form-field">
                <span>
                  变更原因 <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={govReason}
                  onChange={(e) => setGovReason(e.target.value)}
                  placeholder="请填写本次状态或身份变更的原因说明"
                />
              </label>
              {modalError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{modalError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setGovModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? "提交中…" : "确认执行"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
