import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  AfterSalesItem,
  LiveUser,
  Merchant,
  Order,
  PlatformSection,
  Product,
  Quote,
  SellerType,
  ShopInfo,
  ToastMessage,
} from "../types";
import {
  Avatar,
  EmptyState,
  Icon,
  PageTitle,
  Panel,
  SellerTypeBadge,
  StatusBadge,
  canSeeSection,
  compactMoney,
  modeLabel,
  money,
  sellerTypeFullLabel,
} from "../components/ui";
import { ProductThumb } from "../components/ProductThumb";

const exportOrderRows = (orders: Order[]) => {
  const rows = [
    ["订单号", "所属商家", "买家", "板块", "商品", "金额", "交付方式", "状态", "下单时间"],
    ...orders.map((order) => [
      order.id,
      order.merchant,
      order.buyer,
      modeLabel[order.mode],
      order.item,
      String(order.amount),
      order.delivery,
      order.status,
      order.createdAt,
    ]),
  ];
  const csv = rows
    .map((row) =>
      row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `订单列表-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

export function OrdersPage({
  orders,
  isPlatform,
}: {
  orders: Order[];
  isPlatform: boolean;
  merchantName?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部订单");
  const [query, setQuery] = useState("");
  const [scene, setScene] = useState("全部场景");
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const tabs = ["全部订单", "待付款", "待发货", "配送中", "售后中", "已完成"];
  const visible = orders.filter(
    (order) =>
      (tab === "全部订单" || order.status === tab) &&
      (scene === "全部场景" || modeLabel[order.mode] === scene) &&
      (!query ||
        `${order.id}${order.buyer}${order.merchant}${order.item}`.includes(
          query,
        )),
  );
  const pendingShipments = orders.filter(
    (order) => order.status === "待发货",
  ).length;
  const afterSales = orders.filter((order) => order.status === "售后中").length;
  const paidAmount = orders
    .filter((order) => order.status !== "待付款")
    .reduce((sum, order) => sum + order.amount, 0);
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="TRADE ORDERS"
        title={isPlatform ? "订单监管" : "交易订单"}
        desc={
          isPlatform
            ? "查看全平台交易状态，履约发货由所属商家独立执行。"
            : "跟进订单、发货和自提核销。"
        }
        action={
          <button
            className="btn btn-secondary"
            disabled={visible.length === 0}
            title={visible.length === 0 ? "当前没有可导出的订单" : undefined}
            onClick={() => exportOrderRows(visible)}
          >
            <Icon name="download" size={16} />
            导出订单
          </button>
        }
      />
      <div className="order-summary">
        <div>
          <span>订单总数</span>
          <b>{orders.length}</b>
          <em>已载入</em>
        </div>
        <div>
          <span>待发货</span>
          <b>{pendingShipments}</b>
          <em className="warn">需要关注</em>
        </div>
        <div>
          <span>售后中</span>
          <b>{afterSales}</b>
          <em className="danger">请及时跟进</em>
        </div>
        <div>
          <span>成交额</span>
          <b>{money(paidAmount)}</b>
          <em>按当前数据</em>
        </div>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索订单号、商家、买家或商品"
          />
        </div>
        <select value={scene} onChange={(e) => setScene(e.target.value)}>
          <option>全部场景</option>
          <option>企业清仓</option>
          <option>批发市场</option>
        </select>
        <button
          className="btn btn-light"
          disabled
          title="按时间区间筛选将在后续步骤提供"
        >
          <Icon name="calendar" size={16} />近 30 天
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {tabs.map((item) => (
            <button
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}
              <em>
                {item === "全部订单"
                  ? visible.length
                  : orders.filter((order) => order.status === item).length}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table orders-table">
          <div className="data-thead">
            <span>订单信息</span>
            <span>买家</span>
            <span>商品</span>
            <span>订单金额</span>
            <span>交付方式</span>
            <span>状态</span>
            <span>下单时间</span>
            <span>操作</span>
          </div>
          {visible.map((order) => (
            <div className="data-tr" key={order.id}>
              <span>
                <b>{order.id}</b>
                <small>
                  {modeLabel[order.mode]} · {order.merchant}
                </small>
              </span>
              <span className="buyer-cell">
                <Avatar text={order.buyer} />
                {order.buyer}
              </span>
              <span className="order-item-cell">{order.item}</span>
              <span>
                <strong className="price-text">{money(order.amount)}</strong>
              </span>
              <span>
                <span className="delivery-tag">
                  <Icon
                    name={order.delivery === "自提" ? "shop" : "truck"}
                    size={14}
                  />
                  {order.delivery}
                </span>
              </span>
              <span>
                <StatusBadge status={order.status} />
              </span>
              <span className="muted-text">{order.createdAt}</span>
              <span className="row-actions">
                <button
                  className="link-button"
                  onClick={() => setDetailOrder(order)}
                >
                  查看详情
                </button>
                {order.status === "待发货" && (
                  <button
                    className="link-button"
                    disabled
                    title="平台仅监管订单履约，实际发货由所属商家在商家工作台执行"
                  >
                    去发货
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && (
          <EmptyState title="没有匹配订单" desc="换个状态或关键词试试" />
        )}
      </div>
      {detailOrder && (
        <div className="modal-backdrop" onClick={() => setDetailOrder(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">ORDER DETAIL</span>
                <h2>订单详情 · {detailOrder.id}</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setDetailOrder(null)}
                aria-label="关闭订单详情"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
              <dl className="detail-kv-grid">
                <div>
                  <dt>订单编号</dt>
                  <dd>{detailOrder.id}</dd>
                </div>
                <div>
                  <dt>所属商家</dt>
                  <dd>{detailOrder.merchant}</dd>
                </div>
                <div>
                  <dt>买家标识</dt>
                  <dd>{detailOrder.buyer}</dd>
                </div>
                <div>
                  <dt>交易板块</dt>
                  <dd>{modeLabel[detailOrder.mode]}</dd>
                </div>
                <div>
                  <dt>订单状态</dt>
                  <dd>
                    <StatusBadge status={detailOrder.status} />
                  </dd>
                </div>
                <div>
                  <dt>支付状态</dt>
                  <dd>{detailOrder.paymentState || "—"}</dd>
                </div>
                <div>
                  <dt>订单总额</dt>
                  <dd>{money(detailOrder.amount)}</dd>
                </div>
                <div>
                  <dt>交付方式</dt>
                  <dd>{detailOrder.delivery}</dd>
                </div>
                <div>
                  <dt>收货人 / 电话</dt>
                  <dd>
                    {detailOrder.deliveryInfo?.receiver || "—"} ·{" "}
                    {detailOrder.deliveryInfo?.phone || "—"}
                  </dd>
                </div>
                <div>
                  <dt>收货或自提地址</dt>
                  <dd>{detailOrder.deliveryInfo?.address || "—"}</dd>
                </div>
                <div className="full">
                  <dt>商品明细</dt>
                  <dd>
                    {detailOrder.lines?.length
                      ? detailOrder.lines
                          .map(
                            (line) =>
                              `${line.title} × ${line.quantity}（已发 ${line.shipped} / 已收 ${line.received}，${money(line.amount)}）`,
                          )
                          .join("；")
                      : detailOrder.item}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailOrder(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const merchantStatusLabel = (status: Merchant["status"]) =>
  status === "ACTIVE"
    ? "经营中"
    : status === "PENDING"
      ? "待审核"
      : status === "SUSPENDED"
        ? "已暂停"
        : "已驳回";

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
      (liveUserId && merchant.owner === liveUserId) ||
        memberMerchantIds.includes(merchant.id),
    );

  const categories = Array.from(
    new Set(
      merchants
        .flatMap((merchant) => merchant.category.split(" / "))
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
  const visible = merchants.filter(
    (merchant) =>
      (tab === "全部商家" ||
        (tab === "待审核" && merchant.status === "PENDING") ||
        (tab === "经营中" && merchant.status === "ACTIVE") ||
        (tab === "已暂停" && merchant.status === "SUSPENDED") ||
        (tab === "已驳回" && merchant.status === "REJECTED")) &&
      (categoryFilter === "全部类目" ||
        merchant.category.includes(categoryFilter)) &&
      (!query ||
        `${merchant.name}${merchant.owner}${merchant.category}${merchant.id}`.includes(
          query,
        )),
  );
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
      setModalError("请填写审核意见与原因说明（reason）");
      return;
    }
    if (reviewApprove && !reviewPayeeRef.trim()) {
      setModalError("准入通过时必须填写收款账户引用（payeeRef）");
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
      setModalError("请填写治理变更原因说明（reason）");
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
        eyebrow="MERCHANTS"
        title="商家准入与卖家身份治理"
        desc="审核商家入驻资质、核定收款账户引用与卖家身份（自营 / 源头工厂 / 认证商家），并支持经营状态治理。"
        action={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setTab("待审核")}
          >
            <Icon name="filter" size={16} />
            筛选待审核（{pending}）
          </button>
        }
      />
      <div className="merchant-kpis">
        <div>
          <span>商家总数</span>
          <b>{merchants.length}</b>
          <small>按当前数据统计</small>
        </div>
        <div>
          <span>经营中</span>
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
          <small className="warn-text">需要准入核验</small>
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
            placeholder="搜索商家名称、ID、负责人或类目"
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
            <span>商家与卖家类型</span>
            <span>负责人</span>
            <span>经营类目</span>
            <span>商品数</span>
            <span>成交额</span>
            <span>状态</span>
            <span>入驻时间</span>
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
                      {merchant.id}
                      {merchant.payeeRef ? ` · ${merchant.payeeRef}` : ""}
                    </small>
                  </span>
                </span>
                <span>
                  {merchant.owner}
                  {selfOwned && (
                    <small className="warning-text">当前账号关联</small>
                  )}
                </span>
                <span>{merchant.category}</span>
                <span>{merchant.products}</span>
                <span>
                  <strong>{compactMoney(merchant.paidAmount)}</strong>
                </span>
                <span>
                  <StatusBadge status={merchantStatusLabel(merchant.status)} />
                  {merchant.reason && (
                    <small className="muted-text">{merchant.reason}</small>
                  )}
                </span>
                <span className="muted-text">{merchant.joinedAt}</span>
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
                          ? "需 platform.merchant.review 权限"
                          : selfOwned
                            ? "注意：当前账号属于该商家，服务端执行职责分离（SELF_APPROVAL_FORBIDDEN）"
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
                          canReviewMerchant
                            ? undefined
                            : "需 platform.merchant.review 权限"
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
                          canReviewMerchant
                            ? undefined
                            : "需 platform.merchant.review 权限"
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
                        canReviewMerchant
                          ? undefined
                          : "需 platform.merchant.review 权限"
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
                <span className="eyebrow">MERCHANT DETAIL</span>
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
                  <dt>商家主体 ID</dt>
                  <dd>{detailMerchant.id}</dd>
                </div>
                <div>
                  <dt>主账号 / 负责人</dt>
                  <dd>{detailMerchant.owner}</dd>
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
                  <dt>申请经营类目</dt>
                  <dd>{detailMerchant.category}</dd>
                </div>
                <div>
                  <dt>收款账户引用（payeeRef）</dt>
                  <dd>{detailMerchant.payeeRef || "未设定"}</dd>
                </div>
                <div>
                  <dt>资质证据引用（qualificationRef）</dt>
                  <dd>{detailMerchant.qualificationRef || "—"}</dd>
                </div>
                <div>
                  <dt>入驻日期</dt>
                  <dd>{detailMerchant.joinedAt}</dd>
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
                <span className="eyebrow">MERCHANT ONBOARDING REVIEW</span>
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
                    职责分离警告（Maker-Checker）：当前登录账号属于该申请商家主体，服务端将拒绝自审并返回 403 SELF_APPROVAL_FORBIDDEN，请切换独立平台审核员账号处理。
                  </span>
                </div>
              )}
              <dl className="detail-kv-grid">
                <div>
                  <dt>商家主体 ID</dt>
                  <dd>{reviewTarget.id}</dd>
                </div>
                <div>
                  <dt>申请人账号 ID</dt>
                  <dd>{reviewTarget.owner}</dd>
                </div>
                <div>
                  <dt>申请经营类目</dt>
                  <dd>{reviewTarget.category}</dd>
                </div>
                <div>
                  <dt>资质文件引用</dt>
                  <dd>{reviewTarget.qualificationRef || "—"}</dd>
                </div>
              </dl>

              <div className="segmented modal-segmented mt-18">
                <button
                  type="button"
                  className={reviewApprove ? "selected" : ""}
                  onClick={() => setReviewApprove(true)}
                >
                  准入通过（ACTIVE）
                </button>
                <button
                  type="button"
                  className={!reviewApprove ? "selected" : ""}
                  onClick={() => setReviewApprove(false)}
                >
                  驳回申请（REJECTED）
                </button>
              </div>

              {reviewApprove && (
                <div className="form-grid mt-14">
                  <label className="form-field">
                    <span>
                      核定卖家身份类型（sellerType） <em>*</em>
                    </span>
                    <select
                      value={reviewSellerType}
                      onChange={(e) =>
                        setReviewSellerType(e.target.value as SellerType)
                      }
                    >
                      <option value="SELF_OPERATED">
                        自营（SELF_OPERATED）
                      </option>
                      <option value="FACTORY">源头工厂（FACTORY）</option>
                      <option value="MERCHANT">认证商家（MERCHANT）</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>
                      收款账户引用（payeeRef） <em>*</em>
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
                  {reviewApprove ? "审核通过备注" : "驳回原因说明"}（reason）{" "}
                  <em>*</em>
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
                <span className="eyebrow">MERCHANT GOVERNANCE</span>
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
                    职责分离提示：不能对本人或所属商家执行治理操作（服务端校验 SELF_APPROVAL_FORBIDDEN）。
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
                    <option value="SELF_OPERATED">
                      自营（SELF_OPERATED）
                    </option>
                    <option value="FACTORY">源头工厂（FACTORY）</option>
                    <option value="MERCHANT">认证商家（MERCHANT）</option>
                  </select>
                </label>
              )}
              <label className="form-field">
                <span>
                  治理变更原因（reason） <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={govReason}
                  onChange={(e) => setGovReason(e.target.value)}
                  placeholder="请填写本次状态或身份类型变更的依据（写入不可变审核快照）"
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

export function QuotesPage({
  quotes,
}: {
  quotes: Quote[];
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部询价");
  const visible = quotes.filter(
    (quote) => tab === "全部询价" || quote.status === tab,
  );
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="QUOTES"
        title="询价与报价"
        desc="及时回复买家，报价不会自动锁定库存。"
        action={
          <button
            className="btn btn-secondary"
            disabled
            title="高级询价筛选将在后续步骤提供"
          >
            <Icon name="filter" size={16} />
            筛选
          </button>
        }
      />
      <div className="quote-banner">
        <div className="quote-banner-icon">
          <Icon name="clipboard" size={22} />
        </div>
        <div>
          <b>
            有 {quotes.filter((quote) => quote.status === "待回复").length}{" "}
            个询价等待回复
          </b>
          <span>建议在 24 小时内给出明确报价，买家接受后再进入下单。</span>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => setTab("待回复")}
        >
          筛选待回复
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部询价", "待回复", "已报价", "已接受"].map((item) => (
            <button
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}{" "}
              <em>
                {item === "全部询价"
                  ? quotes.length
                  : quotes.filter((q) => q.status === item).length}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table quotes-table">
          <div className="data-thead">
            <span>询价信息</span>
            <span>买家</span>
            <span>数量</span>
            <span>买家期望</span>
            <span>状态</span>
            <span>有效期</span>
            <span>操作</span>
          </div>
          {visible.map((quote) => (
            <div className="data-tr" key={quote.id}>
              <span>
                <b>{quote.product}</b>
                <small>{quote.id}</small>
              </span>
              <span className="buyer-cell">
                <Avatar text={quote.buyer} />
                {quote.buyer}
              </span>
              <span>{quote.quantity} 件</span>
              <span className="price-text">{money(quote.target)}</span>
              <span>
                <StatusBadge status={quote.status} />
              </span>
              <span className="muted-text">{quote.expires}</span>
              <span className="row-actions">
                <button
                  className="link-button"
                  disabled
                  title="询盘回复请由商家在商家工作台「客户询盘」中操作"
                >
                  {quote.status === "待回复" ? "去报价" : "查看"}
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function InventoryPage({
  products,
}: {
  products: Product[];
  merchantId?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");
  const warningLine = api.isLive() ? 5 : 100;
  const wholesale = products.filter((item) => item.mode === "wholesale");
  const visible = wholesale.filter((product) => {
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.id}`.includes(query)
    )
      return false;
    if (stockFilter === "库存预警" && product.stock > warningLine) return false;
    if (stockFilter === "库存充足" && product.stock <= warningLine)
      return false;
    return true;
  });
  const available = wholesale.reduce((sum, product) => sum + product.stock, 0);
  const warnings = wholesale.filter(
    (product) => product.stock <= warningLine,
  ).length;
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="INVENTORY"
        title="库存与价格"
        desc="查看当前商品库存状态；库存调整将在后续步骤提供，阶梯价维护请前往「商品与报价」。"
        action={
          <button
            className="btn btn-primary"
            disabled
            title="批量库存盘点将在后续步骤提供"
          >
            <Icon name="plus" size={16} />
            库存盘点
          </button>
        }
      />
      <div className="inventory-cards">
        <div>
          <span>可售库存总量</span>
          <b>{available.toLocaleString()}</b>
          <small>按当前商品统计</small>
        </div>
        <div>
          <span>库存预警</span>
          <b className="warn-text">{warnings}</b>
          <small>低于或等于预警线（{warningLine}）</small>
        </div>
        <div>
          <span>商品 SKU 数</span>
          <b>
            {wholesale.reduce(
              (sum, product) => sum + (product.skuCount ?? 0),
              0,
            )}
          </b>
          <small>当前可管理</small>
        </div>
        <div>
          <span>待审核改价</span>
          <b className="danger-text">
            {
              wholesale.filter((product) => product.status === "PENDING_REVIEW")
                .length
            }
          </b>
          <small>平台审核中</small>
        </div>
      </div>
      <div className="table-card">
        <div className="filter-bar inner-filter">
          <div className="filter-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索 SKU、商品名称"
            />
          </div>
          <select
            value={stockFilter}
            onChange={(event) => setStockFilter(event.target.value)}
          >
            <option>全部库存</option>
            <option>库存预警</option>
            <option>库存充足</option>
          </select>
          <button
            className="btn btn-light"
            disabled
            title="更多库存筛选将在后续步骤提供"
          >
            <Icon name="filter" size={16} />
            更多筛选
          </button>
        </div>
        <div className="data-table inventory-table">
          <div className="data-thead">
            <span>商品 / SKU</span>
            <span>当前价格</span>
            <span>起批 / 步进</span>
            <span>可售库存</span>
            <span>预警线</span>
            <span>更新时间</span>
            <span>操作</span>
          </div>
          {visible.map((product, index) => (
            <div className="data-tr" key={product.id}>
              <span className="product-info-cell">
                <ProductThumb product={product} />
                <span>
                  <b>{product.title}</b>
                  <small>
                    {product.skuCount} 个 SKU · {product.id}
                  </small>
                </span>
              </span>
              <span>
                <strong className="price-text">{money(product.price)}</strong>
                <small>基础价</small>
              </span>
              <span>
                ≥ {product.minOrderQty} / 每次 {product.purchaseStep}
              </span>
              <span>
                <b
                  className={
                    product.stock <= warningLine ? "warning-text" : ""
                  }
                >
                  {product.stock.toLocaleString()}
                </b>
                <small>已售 {product.sold.toLocaleString()}</small>
              </span>
              <span>{warningLine}</span>
              <span className="muted-text">
                {product.updatedAt || `第 ${index + 1} 条`}
              </span>
              <span className="row-actions">
                <button
                  className="link-button"
                  disabled
                  title="库存增减调整弹窗将在后续步骤提供"
                >
                  调整库存
                </button>
                <button
                  className="link-button link-blue"
                  disabled
                  title="请前往左侧导航「商品与报价」页面维护阶梯报价"
                >
                  改价格
                </button>
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && (
          <EmptyState title="没有匹配的库存商品" desc="调整关键词或库存筛选试试" />
        )}
      </div>
    </div>
  );
}

const afterSalesStateExplain: Record<string, string> = {
  APPLIED:
    "买家已提交售后申请（APPLIED），当前处于商家初审阶段；若商家驳回且买家发起争议申诉（DISPUTED），则由平台仲裁裁决。",
  REJECTED:
    "该售后申请已被驳回（REJECTED）；买家在申诉有效期内可提交补充说明升级为平台介入（DISPUTED）。",
  DISPUTED:
    "买家已提起争议申诉（DISPUTED），请平台售后专员/管理员核查证据并执行仲裁裁决（aftersales.review）。",
  RETURN_REQUIRED:
    "已裁决/同意退货退款（RETURN_REQUIRED），等待买家回填退货物流单号。",
  RETURN_IN_TRANSIT:
    "买家已寄出退货商品（RETURN_IN_TRANSIT），等待商家收货验货确认。",
  APPROVED:
    "售后申请已获批准（APPROVED），可生成退款申请单（refund.request）交由财务执行退款。",
  REFUNDING:
    "已生成退款单（REFUNDING），等待财务在「财务与对账」工作台执行原路或渠道退款确认。",
  REFUNDED: "渠道退款事实已确认，售后全流程已闭环（REFUNDED）。",
  CLOSED: "买家已主动撤回售后申请，预占退款额度已释放（CLOSED）。",
};

export function AfterSalesPage({
  isPlatform,
  items: liveItems,
  permissions,
  liveUserId,
  memberMerchantIds = [],
  onAfterSalesUpdated,
  onNavigate,
  onNotify,
}: {
  isPlatform: boolean;
  items?: AfterSalesItem[];
  permissions?: string[];
  liveUserId?: string;
  memberMerchantIds?: string[];
  onAfterSalesUpdated?: (item: AfterSalesItem) => void;
  onNavigate?: (section: PlatformSection) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部");
  const [activeCase, setActiveCase] = useState<AfterSalesItem | null>(null);
  const [decisionApprove, setDecisionApprove] = useState(true);
  const [decisionReason, setDecisionReason] = useState("");
  const [caseBusy, setCaseBusy] = useState(false);
  const [caseError, setCaseError] = useState("");
  const [evidenceUrls, setEvidenceUrls] = useState<string[]>([]);

  const items: AfterSalesItem[] = api.isLive()
    ? (liveItems ?? [])
    : [
        {
          id: "AS-20261116003",
          order: "YL202611150021",
          buyer: "宁波拾光便利店",
          item: "不锈钢操作台与货架整批",
          reason: "与描述不符",
          status: "待处理",
          time: "今天 10:20",
          rawState: "APPLIED",
          type: "REFUND_ONLY",
          amount: 320,
        },
        {
          id: "AS-20261115008",
          order: "YL202611130006",
          buyer: "青岛麦田咖啡",
          item: "二手立式冰柜 500L",
          reason: "商品有运输损伤",
          status: "平台介入",
          time: "昨天 16:42",
          rawState: "DISPUTED",
          type: "REFUND_ONLY",
          amount: 150,
        },
        {
          id: "AS-20261114002",
          order: "YL202611140009",
          buyer: "王女士",
          item: "黑色展示架",
          reason: "少发 2 件",
          status: "已处理",
          time: "11-14 11:30",
          rawState: "REFUNDED",
          type: "REFUND_ONLY",
          amount: 88,
        },
      ];

  useEffect(() => {
    if (!activeCase || !api.isLive() || !activeCase.evidenceIds?.length) {
      setEvidenceUrls([]);
      return;
    }
    let cancelled = false;
    const urls: string[] = [];
    Promise.all(
      activeCase.evidenceIds.map((id) =>
        api.fetchEvidenceObjectUrl(id).catch(() => ""),
      ),
    ).then((loaded) => {
      const valid = loaded.filter(Boolean);
      urls.push(...valid);
      if (!cancelled) setEvidenceUrls(valid);
      else valid.forEach((u) => URL.revokeObjectURL(u));
    });
    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [activeCase]);

  const canDecide =
    !permissions || permissions.includes("platform.aftersales.decide");
  const canRequestPlatformRefund =
    !permissions || permissions.includes("platform.payment.verify");
  const canGoFinance = canSeeSection("platform", "finance", permissions);

  const isSelfArbitration = (item: AfterSalesItem) =>
    Boolean(
      (liveUserId && item.ownerId === liveUserId) ||
        (item.merchantId && memberMerchantIds.includes(item.merchantId)),
    );

  const pending = items.filter((item) => item.status === "待处理").length;
  const disputed = items.filter((item) => item.status === "平台介入").length;
  const inProgress = items.filter((item) => item.status === "处理中").length;
  const resolved = items.filter((item) => item.status === "已处理").length;
  const totalAmount = items.reduce((sum, item) => sum + (item.amount ?? 0), 0);
  const visible = items.filter(
    (item) => tab === "全部" || item.status === tab,
  );

  const openCaseModal = (item: AfterSalesItem) => {
    setCaseError("");
    setDecisionApprove(true);
    setDecisionReason("");
    setActiveCase(item);
  };

  const submitPlatformArbitration = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeCase) return;
    if (!decisionReason.trim()) {
      setCaseError("请填写平台争议裁决意见（reason）");
      return;
    }
    setCaseBusy(true);
    setCaseError("");
    try {
      let updated: AfterSalesItem;
      if (api.isLive()) {
        const raw = await api.runCommand<"aftersales.review", any>(
          "aftersales.review",
          {
            afterSalesId: activeCase.id,
            approve: decisionApprove,
            reason: decisionReason.trim(),
          },
        );
        const mapped = api.mapAfterSalesRecord(raw);
        updated = {
          ...mapped,
          item: activeCase.item,
        };
      } else {
        const nextState = decisionApprove
          ? activeCase.type === "RETURN_REFUND"
            ? "RETURN_REQUIRED"
            : "APPROVED"
          : "REJECTED";
        updated = {
          ...activeCase,
          rawState: nextState,
          status: "处理中",
          decisionReason: decisionReason.trim(),
        };
      }
      setActiveCase(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.(
        decisionApprove
          ? updated.rawState === "APPROVED"
            ? "平台仲裁通过（APPROVED），现可发起退款单"
            : "平台仲裁通过（RETURN_REQUIRED），待买家退货"
          : "平台仲裁已驳回该争议申诉",
        decisionApprove ? "success" : "info",
      );
      setDecisionReason("");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "售后争议裁决失败";
      setCaseError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setCaseBusy(false);
    }
  };

  const submitRequestRefund = async () => {
    if (!activeCase) return;
    setCaseBusy(true);
    setCaseError("");
    try {
      let updated: AfterSalesItem;
      if (api.isLive()) {
        await api.runCommand("refund.request", {
          afterSalesId: activeCase.id,
        });
        const refreshed = await api
          .resource<any>("aftersales", activeCase.id)
          .catch(() => null);
        updated = refreshed
          ? { ...api.mapAfterSalesRecord(refreshed), item: activeCase.item }
          : { ...activeCase, rawState: "REFUNDING", status: "处理中" };
      } else {
        updated = { ...activeCase, rawState: "REFUNDING", status: "处理中" };
      }
      setActiveCase(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.(
        "退款申请单（refund.request）已生成，请财务执行退款出账",
        "success",
      );
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "生成退款单失败";
      setCaseError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setCaseBusy(false);
    }
  };

  return (
    <div className="list-page">
      <PageTitle
        eyebrow="AFTER-SALES"
        title={isPlatform ? "售后与纠纷仲裁" : "售后服务"}
        desc={
          isPlatform
            ? "核查交易证据与沟通记录，对升级为平台介入（DISPUTED）的争议案件执行裁决，并衔接退款单生成。"
            : "查看买家售后申请与当前处理状态。"
        }
        action={
          isPlatform ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setTab("平台介入")}
            >
              <Icon name="shield" size={16} />
              筛选平台介入（{disputed}）
            </button>
          ) : undefined
        }
      />
      <div className="after-sales-cards">
        <div>
          <span>待商家初审</span>
          <b>{pending}</b>
          <small>APPLIED 阶段</small>
        </div>
        <div>
          <span>平台介入待裁决</span>
          <b className={disputed > 0 ? "danger-text" : undefined}>{disputed}</b>
          <small>DISPUTED 争议案件</small>
        </div>
        <div>
          <span>涉及退款预占额</span>
          <b>{totalAmount > 0 ? money(totalAmount) : "¥0"}</b>
          <small>按当前加载案件汇总</small>
        </div>
        <div>
          <span>处理中 / 已闭环</span>
          <b>
            {inProgress} / {resolved}
          </b>
          <small>含退货中、退款中与已完结</small>
        </div>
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
            title="暂无售后数据"
            desc={
              api.isLive()
                ? "当前筛选条件下没有售后案件"
                : "暂无演示案件"
            }
          />
        ) : (
          <div className="data-table aftersales-table">
            <div className="data-thead">
              <span>售后单 / 类型</span>
              <span>订单 / 买家</span>
              <span>商品与预占额</span>
              <span>申请原因</span>
              <span>状态</span>
              <span>申请时间</span>
              <span>操作</span>
            </div>
            {visible.map((item) => (
              <div className="data-tr" key={item.id}>
                <span>
                  <b>{item.id}</b>
                  <small>
                    {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"} ·{" "}
                    {item.rawState || item.status}
                  </small>
                </span>
                <span className="buyer-cell">
                  <Avatar text={item.buyer} />
                  <span>
                    <b>{item.buyer}</b>
                    <small>{item.order}</small>
                  </span>
                </span>
                <span>
                  <b>{item.item}</b>
                  {item.amount != null && (
                    <small className="price-text">
                      预占退款：{money(item.amount)}
                    </small>
                  )}
                </span>
                <span>
                  {item.reason}
                  {item.decisionReason && (
                    <small className="muted-text">
                      最新意见：{item.decisionReason}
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
                      onClick={() => openCaseModal(item)}
                    >
                      {item.rawState === "DISPUTED" ||
                      item.rawState === "APPROVED"
                        ? "去处理"
                        : "查看"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => openCaseModal(item)}
                    >
                      查看详情
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Platform After-Sales Arbitration & Detail Modal */}
      {activeCase && (
        <div className="modal-backdrop" onClick={() => setActiveCase(null)}>
          <div
            className="editor-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">AFTER-SALES CASE & ARBITRATION</span>
                <h2>
                  售后单详情 · {activeCase.id}（
                  {activeCase.rawState || activeCase.status}）
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setActiveCase(null)}
                aria-label="关闭售后处理弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body">
              <div className="section-tip">
                <Icon name="shield" size={17} />
                <span>
                  {afterSalesStateExplain[activeCase.rawState ?? ""] ??
                    "查看当前售后单状态、退款额度与操作轨迹。"}
                </span>
              </div>

              <dl className="detail-kv-grid">
                <div>
                  <dt>售后单 ID</dt>
                  <dd>{activeCase.id}</dd>
                </div>
                <div>
                  <dt>关联交易订单</dt>
                  <dd>{activeCase.order}</dd>
                </div>
                <div>
                  <dt>售后类型</dt>
                  <dd>
                    {activeCase.type === "RETURN_REFUND"
                      ? "退货退款（RETURN_REFUND）"
                      : "仅退款（REFUND_ONLY）"}
                  </dd>
                </div>
                <div>
                  <dt>预占退款金额</dt>
                  <dd>
                    {activeCase.amount != null ? money(activeCase.amount) : "—"}
                  </dd>
                </div>
                <div>
                  <dt>买家诉求原因</dt>
                  <dd>{activeCase.reason}</dd>
                </div>
                <div>
                  <dt>最近审核 / 申诉说明</dt>
                  <dd>{activeCase.decisionReason || "—"}</dd>
                </div>
                {activeCase.returnTracking && (
                  <div className="full">
                    <dt>买家退货物流</dt>
                    <dd>
                      {activeCase.returnCarrier} · {activeCase.returnTracking}
                    </dd>
                  </div>
                )}
                {evidenceUrls.length > 0 && (
                  <div className="full">
                    <dt>售后举证图片</dt>
                    <dd className="voucher-preview-row">
                      {evidenceUrls.map((url, idx) => (
                        <img
                          key={url}
                          src={url}
                          alt={`售后举证 ${idx + 1}`}
                          className="voucher-preview-img"
                        />
                      ))}
                    </dd>
                  </div>
                )}
              </dl>

              {isPlatform && activeCase.rawState === "DISPUTED" && (
                <form
                  className="arbitration-box"
                  onSubmit={submitPlatformArbitration}
                >
                  <div className="form-section-title section-title-top">
                    平台争议仲裁裁决（aftersales.review）
                  </div>
                  {isSelfArbitration(activeCase) && (
                    <div className="section-tip tip-orange">
                      <Icon name="alert" size={17} />
                      <span>
                        职责分离限制：当前账号为该笔交易买家或所属商家成员，服务端禁止自裁决（SELF_ARBITRATION_FORBIDDEN）。
                      </span>
                    </div>
                  )}
                  <div className="segmented modal-segmented">
                    <button
                      type="button"
                      className={decisionApprove ? "selected" : ""}
                      onClick={() => setDecisionApprove(true)}
                    >
                      支持买家诉求（裁决通过）
                    </button>
                    <button
                      type="button"
                      className={!decisionApprove ? "selected" : ""}
                      onClick={() => setDecisionApprove(false)}
                    >
                      驳回争议申诉（维持驳回）
                    </button>
                  </div>
                  <label className="form-field mt-12">
                    <span>
                      平台裁决依据与处理意见 <em>*</em>
                    </span>
                    <textarea
                      rows={3}
                      value={decisionReason}
                      onChange={(e) => setDecisionReason(e.target.value)}
                      placeholder="请填写核查举证材料后的明确裁决理由（最多 1000 字）"
                    />
                  </label>
                  <div className="category-form-actions">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={caseBusy || !canDecide}
                      title={
                        canDecide
                          ? undefined
                          : "需 platform.aftersales.decide 权限方可裁决争议"
                      }
                    >
                      {caseBusy
                        ? "提交裁决中…"
                        : decisionApprove
                          ? "确认裁决通过"
                          : "确认驳回争议"}
                    </button>
                  </div>
                </form>
              )}

              {isPlatform && activeCase.rawState === "APPROVED" && (
                <div className="arbitration-box">
                  <div className="form-section-title section-title-top">
                    衔接退款执行（refund.request）
                  </div>
                  <p className="arbitration-desc">
                    当前售后案件已处于获批状态（APPROVED）。平台具备资金核验权限（platform.payment.verify）的账号可直接生成退款申请单，随后在「财务与对账」工作台执行原路或渠道退款。
                  </p>
                  <div className="category-form-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        caseBusy ||
                        !canRequestPlatformRefund ||
                        isSelfArbitration(activeCase)
                      }
                      title={
                        !canRequestPlatformRefund
                          ? "当前客服账号无 platform.payment.verify 权限；请由所属商家、财务核验员或平台管理员生成并执行退款单"
                          : isSelfArbitration(activeCase)
                            ? "职责分离限制（MAKER_CHECKER_REQUIRED）：不能为本人或所属商家生成平台退款单"
                            : undefined
                      }
                      onClick={() => void submitRequestRefund()}
                    >
                      {caseBusy ? "生成中…" : "生成退款申请单（refund.request）"}
                    </button>
                  </div>
                </div>
              )}

              {isPlatform && activeCase.rawState === "REFUNDING" && (
                <div className="arbitration-box">
                  <div className="form-section-title section-title-top">
                    退款单已生成（REFUNDING）
                  </div>
                  <p className="arbitration-desc">
                    退款单（refund_{activeCase.id}）已就绪，请由财务核验员在「财务与对账」模块执行模拟微信退款或渠道退款确认。
                  </p>
                  {onNavigate && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!canGoFinance}
                      title={
                        canGoFinance
                          ? undefined
                          : "需财务权限（platform.payment.verify）方可进入财务与对账工作台"
                      }
                      onClick={() => {
                        setActiveCase(null);
                        onNavigate("finance");
                      }}
                    >
                      前往财务与对账工作台
                    </button>
                  )}
                </div>
              )}

              {caseError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{caseError}</span>
                </div>
              )}

              {activeCase.timeline && activeCase.timeline.length > 0 && (
                <>
                  <div className="form-section-title">售后处理轨迹（Timeline）</div>
                  <div className="timeline-list">
                    {activeCase.timeline.map((entry, idx) => (
                      <div className="timeline-item" key={idx}>
                        <span className="timeline-dot" />
                        <div>
                          <b>
                            [{entry.actorRole}] {entry.action} →{" "}
                            {entry.targetState}
                          </b>
                          {entry.note && <span>{entry.note}</span>}
                          <small>
                            {entry.occurredAt} · 操作人：{entry.actorId}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setActiveCase(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const PLATFORM_PERMISSION_CODES = [
  "platform.merchant.review",
  "platform.clearance.review",
  "platform.wholesale.review",
  "platform.catalog.manage",
  "platform.order.read",
  "platform.aftersales.decide",
  "platform.payment.verify",
  "platform.reconciliation.read",
  "platform.role.manage",
  "platform.audit.read",
];

const MERCHANT_PERMISSION_CODES = [
  "merchant.clearance.create",
  "merchant.clearance.edit",
  "merchant.wholesale.create",
  "merchant.wholesale.edit",
  "merchant.inventory.read",
  "merchant.inventory.adjust",
  "merchant.quote.read",
  "merchant.quote.reply",
  "merchant.order.read",
  "merchant.order.ship",
  "merchant.pickup.verify",
  "merchant.aftersales.read",
  "merchant.aftersales.review",
  "merchant.refund.request",
  "merchant.staff.manage",
  "merchant.shop.edit",
];

const PLATFORM_PRESET_OPTIONS = [
  {
    code: "REVIEWER",
    label: "准入与商品审核员（REVIEWER）",
    desc: "商家准入、清仓/批发商品审核与类目字典维护",
  },
  {
    code: "FINANCE",
    label: "财务核验员（FINANCE）",
    desc: "TEST/银行收款核验、微信/模拟退款执行与渠道对账",
  },
  {
    code: "SUPPORT",
    label: "售后与客服专员（SUPPORT）",
    desc: "全平台订单监管查阅与争议售后裁决",
  },
];

interface RemoteRoleItem {
  id: string;
  code: string;
  name: string;
  scopeType: string;
  scopeId: string;
  permissions: string[];
  enabled: boolean;
}

interface RemoteBindingItem {
  id: string;
  ownerId: string;
  scopeType: string;
  scopeId: string;
  roleId: string;
  enabled: boolean;
}

export function PermissionsPage({
  isPlatform,
  liveUser,
  onNotify,
}: {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [roleModal, setRoleModal] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(() =>
    isPlatform ? ["platform.catalog.manage"] : ["merchant.inventory.adjust"],
  );
  const [roleBusy, setRoleBusy] = useState(false);

  // Grant preset platform roles modal (platform.roles)
  const [grantModal, setGrantModal] = useState(false);
  const [grantUserId, setGrantUserId] = useState("");
  const [grantRoles, setGrantRoles] = useState<string[]>(["REVIEWER"]);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantError, setGrantError] = useState("");

  // Bind custom role modal (role.binding)
  const [bindModal, setBindModal] = useState(false);
  const [bindUserId, setBindUserId] = useState("");
  const [bindScopeType, setBindScopeType] = useState<"PLATFORM" | "MERCHANT">(
    isPlatform ? "PLATFORM" : "MERCHANT",
  );
  const [bindScopeId, setBindScopeId] = useState("");
  const [bindRoleId, setBindRoleId] = useState("");
  const [bindEnabled, setBindEnabled] = useState(true);
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState("");

  const [remoteRoles, setRemoteRoles] = useState<RemoteRoleItem[]>([]);
  const [remoteBindings, setRemoteBindings] = useState<RemoteBindingItem[]>([]);

  const merchantId = liveUser?.merchants[0]?.id ?? "";
  const liveRoles = isPlatform
    ? (liveUser?.platformRoles ?? [])
    : (liveUser?.merchants[0]?.roles ?? []);
  const livePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (liveUser?.merchants[0]?.permissions ?? []);
  const isAdmin = !api.isLive()
    ? true
    : Boolean(liveUser?.platformRoles?.includes("ADMIN"));
  const canManageRoles = !api.isLive()
    ? true
    : isPlatform
      ? Boolean(livePermissions.includes("platform.role.manage"))
      : Boolean(livePermissions.includes("merchant.staff.manage"));

  const loadGovernanceRoles = useCallback(async () => {
    if (!api.isLive() || !canManageRoles) {
      setRemoteRoles([]);
      setRemoteBindings([]);
      return;
    }
    const scope = isPlatform ? "platform" : "merchant";
    const targetMerchant = isPlatform ? undefined : merchantId;
    const [rolesRes, bindingsRes] = await Promise.allSettled([
      api.query<any>("roles", scope, targetMerchant),
      api.query<any>("roleBindings", scope, targetMerchant),
    ]);
    if (rolesRes.status === "fulfilled") {
      setRemoteRoles(
        rolesRes.value.items.map((item: any) => ({
          id: String(item.id ?? ""),
          code: String(item.code ?? item.id ?? ""),
          name: String(item.name ?? item.code ?? "自定义角色"),
          scopeType: String(
            item.scopeType ?? (isPlatform ? "PLATFORM" : "MERCHANT"),
          ),
          scopeId: String(item.scopeId ?? ""),
          permissions: Array.isArray(item.permissions) ? item.permissions : [],
          enabled: item.enabled !== false,
        })),
      );
    } else {
      setRemoteRoles([]);
    }
    if (bindingsRes.status === "fulfilled") {
      setRemoteBindings(
        bindingsRes.value.items.map((item: any) => ({
          id: String(item.id ?? ""),
          ownerId: String(item.ownerId ?? ""),
          scopeType: String(item.scopeType ?? ""),
          scopeId: String(item.scopeId ?? ""),
          roleId: String(item.roleId ?? ""),
          enabled: Boolean(item.enabled),
        })),
      );
    } else {
      setRemoteBindings([]);
    }
  }, [isPlatform, merchantId, canManageRoles]);

  useEffect(() => {
    void loadGovernanceRoles();
  }, [loadGovernanceRoles]);

  const roleById = new Map(remoteRoles.map((r) => [r.id, r]));
  const activeCountByRole = new Map<string, number>();
  for (const b of remoteBindings) {
    if (b.enabled) {
      activeCountByRole.set(b.roleId, (activeCountByRole.get(b.roleId) ?? 0) + 1);
    }
  }

  const scopeLabel = isPlatform
    ? "平台"
    : (liveUser?.merchants[0]?.name ?? "当前商家");
  const roles = api.isLive()
    ? [
        {
          id: "session-self",
          name: liveRoles.length ? liveRoles.join(" / ") : "当前登录身份",
          scope: `${scopeLabel} · 当前会话`,
          members: 1,
          permissions: livePermissions.length,
          color: "blue",
          bindableRoleId: "",
        },
        ...remoteRoles.map((item, idx) => ({
          id: item.id || item.code,
          name: `${item.name} (${item.code})`,
          scope: `${scopeLabel} · ${item.id}`,
          members: activeCountByRole.get(item.id) ?? 0,
          permissions: item.permissions.length,
          color: ["purple", "orange", "green"][idx % 3],
          bindableRoleId: item.id,
        })),
      ]
    : isPlatform
      ? [
          {
            id: "demo-admin",
            name: "平台管理员",
            scope: "平台",
            members: 2,
            permissions: 10,
            color: "blue",
            bindableRoleId: "role_demo_admin",
          },
          {
            id: "demo-reviewer",
            name: "商品审核员",
            scope: "平台",
            members: 4,
            permissions: 4,
            color: "purple",
            bindableRoleId: "role_demo_reviewer",
          },
          {
            id: "demo-finance",
            name: "财务核验员",
            scope: "平台",
            members: 2,
            permissions: 2,
            color: "orange",
            bindableRoleId: "role_demo_finance",
          },
          {
            id: "demo-support",
            name: "售后专员",
            scope: "平台",
            members: 3,
            permissions: 2,
            color: "green",
            bindableRoleId: "role_demo_support",
          },
        ]
      : [
          {
            id: "m-owner",
            name: "店铺负责人",
            scope: "演示商家",
            members: 1,
            permissions: 16,
            color: "blue",
            bindableRoleId: "",
          },
        ];

  const toggleCreatePermission = (code: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const createRole = async (event: FormEvent) => {
    event.preventDefault();
    if (!roleName.trim() || !roleCode.trim()) {
      onNotify("请填写角色名称和编码", "warning");
      return;
    }
    if (selectedPermissions.length === 0) {
      onNotify("请至少勾选一项受控权限码", "warning");
      return;
    }
    setRoleBusy(true);
    try {
      const normalizedCode = roleCode.trim().toUpperCase();
      if (api.isLive()) {
        await api.runCommand("role.create", {
          scopeType: isPlatform ? "PLATFORM" : "MERCHANT",
          scopeId: isPlatform ? "" : merchantId,
          code: normalizedCode,
          name: roleName.trim(),
          permissions: selectedPermissions,
        });
        await loadGovernanceRoles();
        onNotify("自定义角色已创建并写入服务端", "success");
      } else onNotify("演示角色已创建", "success");
      setRoleModal(false);
      setRoleName("");
      setRoleCode("");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "角色创建失败",
        "warning",
      );
    } finally {
      setRoleBusy(false);
    }
  };

  const toggleGrantPreset = (code: string) => {
    setGrantRoles((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const submitGrantPlatformRoles = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = grantUserId.trim();
    if (!targetUser) {
      setGrantError("请填写目标账号的 User ID（例如 usr_...）");
      return;
    }
    setGrantBusy(true);
    setGrantError("");
    try {
      if (api.isLive()) {
        await api.runCommand("platform.roles", {
          userId: targetUser,
          roles: grantRoles,
        });
        await loadGovernanceRoles();
      }
      onNotify(
        grantRoles.length > 0
          ? `已向账号 ${targetUser} 授予平台角色：${grantRoles.join(" / ")}`
          : `已清空账号 ${targetUser} 的平台预置角色`,
        "success",
      );
      setGrantModal(false);
      setGrantUserId("");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "授予平台角色失败";
      setGrantError(msg);
    } finally {
      setGrantBusy(false);
    }
  };

  const openBindModal = (prefillRoleId?: string, prefillUserId?: string) => {
    setBindError("");
    const defaultScope = isPlatform ? "PLATFORM" : "MERCHANT";
    setBindScopeType(defaultScope);
    setBindScopeId(defaultScope === "MERCHANT" ? merchantId : "");
    setBindRoleId(prefillRoleId || remoteRoles[0]?.id || "");
    setBindUserId(prefillUserId || "");
    setBindEnabled(true);
    setBindModal(true);
  };

  const submitRoleBinding = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = bindUserId.trim();
    const targetRole = bindRoleId.trim();
    const effectiveScopeId =
      bindScopeType === "PLATFORM" ? "" : bindScopeId.trim();
    if (!targetUser) {
      setBindError("请填写目标用户 ID（例如 usr_...）");
      return;
    }
    if (!targetRole) {
      setBindError("请选择或输入要绑定的角色 ID（roleId）");
      return;
    }
    if (bindScopeType === "MERCHANT" && !effectiveScopeId) {
      setBindError("商家作用域绑定必须填写商家主体 ID（scopeId）");
      return;
    }
    setBindBusy(true);
    setBindError("");
    try {
      if (api.isLive()) {
        await api.runCommand("role.binding", {
          userId: targetUser,
          roleId: targetRole,
          scopeType: bindScopeType,
          scopeId: effectiveScopeId,
          enabled: bindEnabled,
        });
        await loadGovernanceRoles();
      }
      onNotify(
        bindEnabled
          ? `已将角色 ${targetRole} 绑定至用户 ${targetUser}`
          : `已解除用户 ${targetUser} 的角色绑定 ${targetRole}`,
        "success",
      );
      setBindModal(false);
      setBindUserId("");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "角色绑定变更失败";
      setBindError(msg);
    } finally {
      setBindBusy(false);
    }
  };

  const toggleExistingBinding = async (binding: RemoteBindingItem) => {
    if (!api.isLive()) return;
    try {
      await api.runCommand("role.binding", {
        userId: binding.ownerId,
        roleId: binding.roleId,
        scopeType: binding.scopeType,
        scopeId: binding.scopeType === "PLATFORM" ? "" : binding.scopeId,
        enabled: !binding.enabled,
      });
      await loadGovernanceRoles();
      onNotify(
        !binding.enabled ? "角色绑定已恢复启用" : "角色绑定已停用解绑",
        "info",
      );
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "切换绑定状态失败",
        "warning",
      );
    }
  };

  const permissionChoices = isPlatform
    ? PLATFORM_PERMISSION_CODES
    : MERCHANT_PERMISSION_CODES;

  return (
    <div className="list-page">
      <PageTitle
        eyebrow="ACCESS CONTROL"
        title={isPlatform ? "角色与权限治理" : "员工与权限"}
        desc={
          isPlatform
            ? "基于 PermissionCatalog 动态分配平台预置岗位（REVIEWER / FINANCE / SUPPORT）与自定义角色成员绑定，变更实时递增权限版本。"
            : "给员工分配岗位，只能看到需要处理的内容。"
        }
        action={
          <div className="page-title-actions">
            {isPlatform && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!isAdmin}
                title={
                  isAdmin
                    ? undefined
                    : "仅平台管理员（ADMIN）可执行授予平台角色（platform.roles）"
                }
                onClick={() => {
                  setGrantError("");
                  setGrantModal(true);
                }}
              >
                <Icon name="shield" size={16} />
                授予平台角色
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canManageRoles}
              title={canManageRoles ? undefined : "当前账号无角色绑定权限"}
              onClick={() => openBindModal()}
            >
              <Icon name="users" size={16} />
              绑定自定义角色
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canManageRoles}
              title={canManageRoles ? undefined : "当前账号无角色管理权限"}
              onClick={() => {
                setSelectedPermissions(
                  isPlatform
                    ? ["platform.catalog.manage"]
                    : ["merchant.inventory.adjust"],
                );
                setRoleModal(true);
              }}
            >
              <Icon name="plus" size={16} />
              新建角色
            </button>
          </div>
        }
      />
      <div className="permission-notice">
        <div className="notice-icon">
          <Icon name="shield" size={18} />
        </div>
        <div>
          <b>权限调整会立即在服务端生效</b>
          <span>
            菜单仅作导航可见性过滤，所有命令与查询均由服务端校验 Bearer 会话与动态 RoleBinding；新注册用户可在登录后的引导卡片复制自己的 User ID（usr_...）交由管理员授权。
          </span>
        </div>
      </div>
      <div className="role-grid">
        {roles.map((role) => (
          <div className="role-card" key={role.id}>
            <div className={`role-avatar role-${role.color}`}>
              <Icon name="users" size={21} />
            </div>
            <div className="role-body">
              <div className="role-title">
                <b>{role.name}</b>
              </div>
              <span className="role-scope">{role.scope}</span>
              <div className="role-meta">
                <span>
                  <b>{role.members}</b> 绑定人员
                </span>
                <span>
                  <b>{role.permissions}</b> 项权限
                </span>
              </div>
              {role.bindableRoleId ? (
                <button
                  type="button"
                  className="role-edit"
                  disabled={!canManageRoles}
                  title={
                    canManageRoles ? undefined : "当前账号无角色绑定管理权限"
                  }
                  onClick={() => openBindModal(role.bindableRoleId)}
                >
                  绑定成员到此角色 <Icon name="arrow" size={14} />
                </button>
              ) : (
                <span className="role-scope role-scope-note">
                  当前登录会话实时权限摘要
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <Panel
        title="已登记角色成员绑定（RoleBinding）"
        action={
          api.isLive() && canManageRoles ? (
            <button
              type="button"
              className="link-button"
              onClick={() => void loadGovernanceRoles()}
            >
              <Icon name="refresh" size={14} /> 刷新绑定列表
            </button>
          ) : undefined
        }
      >
        {!api.isLive() ? (
          <div className="audit-list">
            <div>
              <Avatar text="管" />
              <span>
                <b>平台管理员</b> 授予演示账号 <strong>REVIEWER / FINANCE</strong>{" "}
                岗位权限<small>演示模式 · 实时环境将展示真实 RoleBinding 列表</small>
              </span>
            </div>
          </div>
        ) : !canManageRoles ? (
          <div className="empty-inline">
            当前账号无角色管理读取权限（需 {isPlatform ? "platform.role.manage" : "merchant.staff.manage"}）。
          </div>
        ) : remoteBindings.length === 0 ? (
          <div className="empty-inline">
            暂无角色绑定记录，点击右上角「授予平台角色」或「绑定自定义角色」即可完成成员授权。
          </div>
        ) : (
          <div className="data-table role-bindings-table">
            <div className="data-thead">
              <span>被授权用户 ID（ownerId）</span>
              <span>绑定角色（编码 / ID）</span>
              <span>作用域</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {remoteBindings.map((binding) => {
              const role = roleById.get(binding.roleId);
              const isAdminRole = role?.code === "ADMIN";
              return (
                <div className="data-tr" key={binding.id}>
                  <span>
                    <b>{binding.ownerId}</b>
                    <small>{binding.id}</small>
                  </span>
                  <span>
                    <b>
                      {role ? `${role.name} (${role.code})` : binding.roleId}
                    </b>
                    <small>{binding.roleId}</small>
                  </span>
                  <span>
                    {binding.scopeType}
                    {binding.scopeId ? ` · ${binding.scopeId}` : ""}
                  </span>
                  <span>
                    <StatusBadge
                      status={binding.enabled ? "启用中" : "已停用"}
                    />
                  </span>
                  <span className="row-actions">
                    <button
                      type="button"
                      className="link-button"
                      disabled={isAdminRole}
                      title={
                        isAdminRole
                          ? "系统管理员（ADMIN）绑定受保护，不可在此处停用"
                          : undefined
                      }
                      onClick={() => void toggleExistingBinding(binding)}
                    >
                      {binding.enabled ? "解除绑定" : "恢复绑定"}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/* Grant Preset Platform Roles Modal (platform.roles) */}
      {grantModal && isPlatform && (
        <div className="modal-backdrop" onClick={() => setGrantModal(false)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">GRANT PLATFORM ROLES</span>
                <h2>授予平台预置角色（platform.roles）</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setGrantModal(false)}
                aria-label="关闭授予平台角色弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitGrantPlatformRoles}
            >
              <div className="section-tip">
                <Icon name="shield" size={17} />
                <span>
                  该操作将目标用户的平台预置岗位替换为下方所选集合（自定义角色不受影响；全不选则收回全部预置岗位）。
                </span>
              </div>
              <label className="form-field">
                <span>
                  目标用户 ID（userId） <em>*</em>
                </span>
                <input
                  value={grantUserId}
                  onChange={(e) => setGrantUserId(e.target.value)}
                  placeholder="输入已注册账号的 User ID，例如 usr_..."
                />
              </label>
              <div className="form-field mt-14">
                <span>勾选要授予的平台岗位（可多选）</span>
                <div className="preset-role-checklist">
                  {PLATFORM_PRESET_OPTIONS.map((opt) => (
                    <label className="preset-role-option" key={opt.code}>
                      <input
                        type="checkbox"
                        checked={grantRoles.includes(opt.code)}
                        onChange={() => toggleGrantPreset(opt.code)}
                      />
                      <div>
                        <b>{opt.label}</b>
                        <small>{opt.desc}</small>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
              {grantError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{grantError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setGrantModal(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={grantBusy}
                >
                  {grantBusy ? "授权提交中…" : "确认授予平台角色"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bind Custom Role Modal (role.binding) */}
      {bindModal && (
        <div className="modal-backdrop" onClick={() => setBindModal(false)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">ROLE BINDING</span>
                <h2>绑定自定义角色（role.binding）</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setBindModal(false)}
                aria-label="关闭绑定自定义角色弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitRoleBinding}
            >
              <div className="form-grid">
                <label className="form-field full">
                  <span>
                    目标用户 ID（userId） <em>*</em>
                  </span>
                  <input
                    value={bindUserId}
                    onChange={(e) => setBindUserId(e.target.value)}
                    placeholder="输入目标用户 ID，例如 usr_..."
                  />
                </label>
                <label className="form-field">
                  <span>
                    作用域类型（scopeType） <em>*</em>
                  </span>
                  <select
                    value={bindScopeType}
                    onChange={(e) => {
                      const next = e.target.value as "PLATFORM" | "MERCHANT";
                      setBindScopeType(next);
                      if (next === "PLATFORM") setBindScopeId("");
                      else if (!bindScopeId) setBindScopeId(merchantId);
                    }}
                  >
                    <option value="PLATFORM">PLATFORM（平台作用域）</option>
                    <option value="MERCHANT">MERCHANT（商家作用域）</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>
                    作用域主体 ID（scopeId）
                    {bindScopeType === "MERCHANT" && <em> *</em>}
                  </span>
                  <input
                    value={bindScopeType === "PLATFORM" ? "" : bindScopeId}
                    disabled={bindScopeType === "PLATFORM"}
                    onChange={(e) => setBindScopeId(e.target.value)}
                    placeholder={
                      bindScopeType === "PLATFORM"
                        ? "平台作用域自动为空"
                        : "输入商家 ID，例如 mer_..."
                    }
                  />
                </label>
                <label className="form-field full">
                  <span>
                    选择或输入角色 ID（roleId） <em>*</em>
                  </span>
                  {remoteRoles.length > 0 ? (
                    <select
                      value={bindRoleId}
                      onChange={(e) => setBindRoleId(e.target.value)}
                    >
                      <option value="">-- 请选择已创建的角色 --</option>
                      {remoteRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.code}) · {r.id}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={bindRoleId}
                      onChange={(e) => setBindRoleId(e.target.value)}
                      placeholder="请先创建自定义角色或输入 role_..."
                    />
                  )}
                </label>
                <div className="form-field full">
                  <span>绑定生效状态（enabled）</span>
                  <div className="check-group">
                    <label>
                      <input
                        type="checkbox"
                        checked={bindEnabled}
                        onChange={(e) => setBindEnabled(e.target.checked)}
                      />
                      启用该角色绑定（取消勾选则解除绑定）
                    </label>
                  </div>
                </div>
              </div>
              {bindError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{bindError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setBindModal(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={bindBusy}
                >
                  {bindBusy ? "保存中…" : "确认提交绑定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Role Modal (role.create) */}
      {roleModal && (
        <div className="modal-backdrop" onClick={() => setRoleModal(false)}>
          <div
            className="editor-modal role-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">ROLE MANAGEMENT</span>
                <h2>新建自定义角色（role.create）</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setRoleModal(false)}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form className="editor-body" onSubmit={createRole}>
              <div className="form-grid">
                <label className="form-field">
                  <span>
                    角色名称 <em>*</em>
                  </span>
                  <input
                    value={roleName}
                    onChange={(event) => setRoleName(event.target.value)}
                    placeholder="例如：商品巡检专员"
                  />
                </label>
                <label className="form-field">
                  <span>
                    角色编码 <em>*</em>
                  </span>
                  <input
                    value={roleCode}
                    onChange={(event) => setRoleCode(event.target.value)}
                    placeholder="例如：CATALOG_AUDITOR"
                  />
                </label>
              </div>
              <div className="form-field mt-14">
                <span>
                  勾选角色包含的受控权限码（PermissionCatalog） <em>*</em>
                </span>
                <div className="permission-code-grid">
                  {permissionChoices.map((permission) => (
                    <label key={permission} className="live-category-chip">
                      <input
                        type="checkbox"
                        checked={selectedPermissions.includes(permission)}
                        onChange={() => toggleCreatePermission(permission)}
                      />
                      <span>{permission}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="section-tip mt-16">
                <Icon name="shield" size={17} />
                <span>
                  权限码由服务端 PermissionCatalog 严格受控；创建后可通过「绑定自定义角色」将该角色授予指定用户。
                </span>
              </div>
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRoleModal(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={roleBusy}
                >
                  {roleBusy ? "保存中…" : "创建角色"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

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
  const displayPhone = isPlatform
    ? "平台内控工作台"
    : shopInfo?.servicePhone || "暂未设置客服电话";
  const displayIntro = isPlatform
    ? `当前登录账号：${liveUser?.login ?? "平台账号"}（角色：${liveUser?.platformRoles?.join(" / ") || "平台岗位"}）`
    : shopInfo?.intro ||
      (shopInfo?.pickupAddress
        ? `默认自提地址：${shopInfo.pickupAddress}`
        : "暂未设置店铺简介与自提地址，店铺资料编辑将在后续步骤开放。");
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="SETTINGS"
        title={isPlatform ? "系统设置" : "企业设置"}
        desc="当前展示已生效账号与主体资料；店铺资料编辑与通知偏好保存将在后续步骤提供。"
      />
      <div className="settings-grid">
        <Panel title={isPlatform ? "平台账号信息" : "店铺与主体资料"}>
          <div className="settings-form">
            <label className="form-field">
              <span>{isPlatform ? "工作台主体" : "店铺 / 企业名称"}</span>
              <input value={displayShopName} readOnly />
            </label>
            <label className="form-field">
              <span>{isPlatform ? "工作台类型" : "客服电话"}</span>
              <input value={displayPhone} readOnly />
            </label>
            <label className="form-field full">
              <span>{isPlatform ? "当前会话角色说明" : "店铺简介 / 自提地址"}</span>
              <textarea value={displayIntro} readOnly rows={4} />
            </label>
            <button
              className="btn btn-primary"
              disabled
              title="店铺资料编辑保存将在后续步骤（D2）提供"
            >
              保存修改（后续步骤提供）
            </button>
          </div>
        </Panel>
        <Panel title="通知设置（后续步骤提供）">
          <div className="toggle-list">
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>新订单提醒</b>
                <small>有买家下单时通知店铺负责人</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>询价提醒</b>
                <small>有买家发起询价时通知报价人员</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>售后提醒</b>
                <small>有新的售后申请时通知售后人员</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>库存预警</b>
                <small>库存低于安全线时通知库存人员</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
          </div>
        </Panel>
      </div>
    </div>
  );
}
