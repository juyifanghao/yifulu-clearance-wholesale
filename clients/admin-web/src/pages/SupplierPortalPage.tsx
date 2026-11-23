import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  FulfillmentDispatchItem,
  LiveUser,
  SupplierShipmentItem,
  ToastMessage,
  Workspace,
} from "../types";
import {
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  formatBuyerContact,
} from "../components/ui";

const dispatchStateText: Record<string, string> = {
  PENDING: "待发货",
  PARTIAL: "部分发货",
  SHIPPED: "已发完",
  CANCELLED: "已取消",
};

const trackingSourceText: Record<string, string> = {
  SUPPLIER_PORTAL: "供应商门户录入",
  SUPPLIER_API: "ERP 自动回传",
  OPS_MANUAL: "运营录入",
};

const CARRIER_PRESETS = [
  "顺丰速运",
  "中通快运",
  "德邦快递",
  "安能物流",
  "京东物流",
];

export function SupplierPortalPage({
  liveUser,
  availableWorkspaces,
  onWorkspaceChange,
  onLogout,
  onNotify,
}: {
  liveUser: LiveUser;
  availableWorkspaces: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onLogout?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const suppliers = useMemo(() => liveUser.suppliers ?? [], [liveUser.suppliers]);
  const [selectedSupplierId, setSelectedSupplierId] = useState(
    () => suppliers[0]?.id ?? "",
  );
  const [tab, setTab] = useState<"dispatches" | "shipments">("dispatches");
  const [loading, setLoading] = useState(false);
  const [dispatches, setDispatches] = useState<FulfillmentDispatchItem[]>([]);
  const [shipments, setShipments] = useState<SupplierShipmentItem[]>([]);

  const [shipModal, setShipModal] = useState<FulfillmentDispatchItem | null>(
    null,
  );
  const [carrier, setCarrier] = useState("顺丰速运");
  const [trackingNo, setTrackingNo] = useState("");
  const [lineQtys, setLineQtys] = useState<Record<string, string>>({});

  const [correctModal, setCorrectModal] = useState<SupplierShipmentItem | null>(
    null,
  );
  const [correctCarrier, setCorrectCarrier] = useState("");
  const [correctTrackingNo, setCorrectTrackingNo] = useState("");
  const [correctReason, setCorrectReason] = useState("");

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  useEffect(() => {
    if (
      suppliers.length > 0 &&
      !suppliers.some((s) => s.id === selectedSupplierId)
    ) {
      setSelectedSupplierId(suppliers[0].id);
    }
  }, [selectedSupplierId, suppliers]);

  const loadPortalData = useCallback(async () => {
    if (!api.isLive() || !selectedSupplierId) return;
    setLoading(true);
    try {
      const [dispRes, shipRes] = await Promise.allSettled([
        api.query<FulfillmentDispatchItem>(
          "dispatches",
          "supplier",
          undefined,
          undefined,
          selectedSupplierId,
        ),
        api.query<SupplierShipmentItem>(
          "shipments",
          "supplier",
          undefined,
          undefined,
          selectedSupplierId,
        ),
      ]);
      setDispatches(dispRes.status === "fulfilled" ? dispRes.value.items : []);
      setShipments(shipRes.status === "fulfilled" ? shipRes.value.items : []);
    } finally {
      setLoading(false);
    }
  }, [selectedSupplierId]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  const openShipModal = (item: FulfillmentDispatchItem) => {
    setModalError("");
    setCarrier("顺丰速运");
    setTrackingNo("");
    const defaults: Record<string, string> = {};
    for (const line of item.lines) {
      const shipped = item.shipped?.[line.lineId] ?? 0;
      const remaining = Math.max(0, line.quantity - shipped);
      defaults[line.lineId] = String(remaining);
    }
    setLineQtys(defaults);
    setShipModal(item);
  };

  const submitShip = async (event: FormEvent) => {
    event.preventDefault();
    if (!shipModal) return;
    if (!carrier.trim() || !trackingNo.trim()) {
      setModalError("请选择快递公司并填写运单号");
      return;
    }
    const quantities: Record<string, number> = {};
    for (const line of shipModal.lines) {
      const val = Number(lineQtys[line.lineId] ?? 0);
      if (Number.isInteger(val) && val > 0) {
        quantities[line.lineId] = val;
      }
    }
    if (Object.keys(quantities).length === 0) {
      setModalError("请至少填写一条大于 0 的发货数量");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      await api.runCommand("dispatch.ship", {
        dispatchId: shipModal.id,
        carrier: carrier.trim(),
        trackingNo: trackingNo.trim(),
        quantities,
      });
      onNotify("代发包裹已录入并发货", "success");
      setShipModal(null);
      await loadPortalData();
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "代发录单发货失败",
      );
    } finally {
      setBusy(false);
    }
  };

  const openCorrectModal = (item: SupplierShipmentItem) => {
    setModalError("");
    setCorrectCarrier(item.carrier);
    setCorrectTrackingNo(item.trackingNo);
    setCorrectReason("");
    setCorrectModal(item);
  };

  const submitCorrectTracking = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctModal) return;
    if (
      !correctCarrier.trim() ||
      !correctTrackingNo.trim() ||
      !correctReason.trim()
    ) {
      setModalError("请填写快递公司、新运单号及更正原因");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      await api.runCommand("shipment.correctTracking", {
        shipmentId: correctModal.id,
        carrier: correctCarrier.trim(),
        trackingNo: correctTrackingNo.trim(),
        reason: correctReason.trim(),
      });
      onNotify("物流单号更正成功", "success");
      setCorrectModal(null);
      await loadPortalData();
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "更正物流单号失败",
      );
    } finally {
      setBusy(false);
    }
  };

  const currentSupplier = suppliers.find((s) => s.id === selectedSupplierId);

  return (
    <div className="supplier-portal-shell">
      <header className="supplier-portal-header">
        <div className="supplier-portal-brand">
          <div className="brand-mark">易</div>
          <div>
            <b>易富路 · 代发供应商门户</b>
            <small>{currentSupplier?.name ?? "供应商代发履约中心"}</small>
          </div>
        </div>
        <div className="supplier-portal-actions">
          <a href="#market" className="storefront-jump-link">
            <Icon name="cart" size={15} />
            <span>逛采购商城</span>
          </a>
          {suppliers.length > 1 && (
            <select
              value={selectedSupplierId}
              onChange={(e) => setSelectedSupplierId(e.target.value)}
              aria-label="选择代发供应商"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {availableWorkspaces.length > 1 && (
            <select
              value="supplier"
              onChange={(e) => onWorkspaceChange(e.target.value as Workspace)}
              aria-label="切换工作空间"
            >
              <option value="supplier">代发供应商门户</option>
              {availableWorkspaces.includes("platform") && (
                <option value="platform">平台管理端</option>
              )}
              {availableWorkspaces.includes("merchant") && (
                <option value="merchant">商家工作台</option>
              )}
            </select>
          )}
          {onLogout && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onLogout}
            >
              <Icon name="logout" size={15} />
              退出登录
            </button>
          )}
        </div>
      </header>

      <main className="supplier-portal-main">
        <PageTitle
          title={
            currentSupplier ? `${currentSupplier.name} · 代发工作台` : "代发工作台"
          }
          action={
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loading}
              onClick={() => void loadPortalData()}
            >
              <Icon name="refresh" size={15} />
              {loading ? "同步中…" : "刷新派单"}
            </button>
          }
        />

        <div className="table-card">
          <div className="table-tabs large-tabs">
            <button
              type="button"
              className={tab === "dispatches" ? "active" : ""}
              onClick={() => setTab("dispatches")}
            >
              待发派单 <em>{dispatches.length}</em>
            </button>
            <button
              type="button"
              className={tab === "shipments" ? "active" : ""}
              onClick={() => setTab("shipments")}
            >
              已发包裹 <em>{shipments.length}</em>
            </button>
          </div>

          {tab === "dispatches" && (
            <div className="data-table supplier-portal-dispatch-table">
              <div className="data-thead">
                <span>派单 / 订单</span>
                <span>收件信息</span>
                <span>待发商品明细</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {dispatches.map((d) => {
                const canShip = d.state === "PENDING" || d.state === "PARTIAL";
                return (
                  <div className="data-tr" key={d.id}>
                    <span>
                      <CopyId id={d.id} />
                      <small>
                        订单 <CopyId id={d.orderId} />
                      </small>
                    </span>
                    <span>
                      <b>
                        {formatBuyerContact(d.receiver, d.phone, "收件客户")}
                      </b>
                      <small>{d.address || "—"}</small>
                    </span>
                    <span>
                      {d.lines.map((l) => {
                        const shipped = d.shipped?.[l.lineId] ?? 0;
                        return (
                          <small key={l.lineId}>
                            {l.title}
                            {l.supplierSkuCode ? ` (${l.supplierSkuCode})` : ""}
                            ：已发 {shipped} / {l.quantity}
                          </small>
                        );
                      })}
                    </span>
                    <span>
                      <StatusBadge
                        status={dispatchStateText[d.state] ?? d.state}
                      />
                    </span>
                    <span className="row-actions">
                      {canShip ? (
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => openShipModal(d)}
                        >
                          录单发货
                        </button>
                      ) : (
                        <small className="muted-inline">已发完</small>
                      )}
                    </span>
                  </div>
                );
              })}
              {dispatches.length === 0 && (
                <EmptyState
                  title="暂无待处理代发派单"
                  desc="分配到当前供应商的订单付款后会自动推送至此"
                />
              )}
            </div>
          )}

          {tab === "shipments" && (
            <div className="data-table supplier-portal-shipment-table">
              <div className="data-thead">
                <span>包裹 / 订单</span>
                <span>快递公司 / 运单号</span>
                <span>录入方式</span>
                <span>发货 / 签收件数</span>
                <span>操作</span>
              </div>
              {shipments.map((sh) => {
                const totalShipped = Object.values(sh.quantities ?? {}).reduce(
                  (a, b) => a + b,
                  0,
                );
                const totalReceived = Object.values(sh.received ?? {}).reduce(
                  (a, b) => a + b,
                  0,
                );
                const alreadyCorrected = (sh.trackingCorrectionCount ?? 0) >= 1;
                const canCorrect = totalReceived === 0 && !alreadyCorrected;
                return (
                  <div className="data-tr" key={sh.id}>
                    <span>
                      <CopyId id={sh.id} />
                      <small>
                        订单 <CopyId id={sh.orderId} />
                      </small>
                    </span>
                    <span>
                      <b>
                        {sh.carrier} · {sh.trackingNo}
                      </b>
                      {sh.previousTrackingNo && (
                        <small>原单号：{sh.previousTrackingNo}</small>
                      )}
                    </span>
                    <span>
                      <b>
                        {trackingSourceText[sh.trackingSource ?? ""] ??
                          sh.trackingSource ??
                          "—"}
                      </b>
                    </span>
                    <span>
                      <b>
                        已发 {totalShipped} 件 / 签收 {totalReceived} 件
                      </b>
                    </span>
                    <span className="row-actions">
                      {canCorrect ? (
                        <button
                          type="button"
                          className="link-button link-orange"
                          onClick={() => openCorrectModal(sh)}
                        >
                          更正单号
                        </button>
                      ) : (
                        <small className="muted-inline">
                          {totalReceived > 0 ? "已签收" : "已更正"}
                        </small>
                      )}
                    </span>
                  </div>
                );
              })}
              {shipments.length === 0 && (
                <EmptyState
                  title="暂无已发包裹记录"
                  desc="录入快递单号后将在此显示物流包裹"
                />
              )}
            </div>
          )}
        </div>
      </main>

      {shipModal && (
        <div
          className="modal-backdrop"
          onClick={() => !busy && setShipModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>代发录单发货</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => !busy && setShipModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitShip}
            >
              <div className="quick-pill-bar">
                {CARRIER_PRESETS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`quick-pill ${carrier === item ? "is-selected" : ""}`}
                    onClick={() => setCarrier(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>快递公司 *</span>
                  <input
                    value={carrier}
                    onChange={(e) => setCarrier(e.target.value)}
                    placeholder="选择或输入快递公司"
                    required
                  />
                </label>
                <label className="form-field">
                  <span>快递运单号 *</span>
                  <input
                    value={trackingNo}
                    onChange={(e) => setTrackingNo(e.target.value)}
                    placeholder="输入运单号"
                    required
                  />
                </label>
              </div>
              <div className="form-section-title">本次发货数量</div>
              {shipModal.lines.map((line) => {
                const shipped = shipModal.shipped?.[line.lineId] ?? 0;
                const remaining = Math.max(0, line.quantity - shipped);
                return (
                  <label className="form-field" key={line.lineId}>
                    <span>
                      {line.title}（待发 {remaining} 件）
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={remaining}
                      value={lineQtys[line.lineId] ?? "0"}
                      onChange={(e) =>
                        setLineQtys((prev) => ({
                          ...prev,
                          [line.lineId]: e.target.value,
                        }))
                      }
                    />
                  </label>
                );
              })}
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
                  disabled={busy}
                  onClick={() => setShipModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? "提交中…" : "确认发货"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {correctModal && (
        <div
          className="modal-backdrop"
          onClick={() => !busy && setCorrectModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>更正物流单号</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => !busy && setCorrectModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitCorrectTracking}
            >
              <div className="quick-pill-bar">
                {CARRIER_PRESETS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`quick-pill ${correctCarrier === item ? "is-selected" : ""}`}
                    onClick={() => setCorrectCarrier(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>快递公司 *</span>
                  <input
                    value={correctCarrier}
                    onChange={(e) => setCorrectCarrier(e.target.value)}
                    required
                  />
                </label>
                <label className="form-field">
                  <span>新运单号 *</span>
                  <input
                    value={correctTrackingNo}
                    onChange={(e) => setCorrectTrackingNo(e.target.value)}
                    required
                  />
                </label>
              </div>
              <label className="form-field mt-12">
                <span>更正原因 *</span>
                <textarea
                  rows={2}
                  value={correctReason}
                  onChange={(e) => setCorrectReason(e.target.value)}
                  placeholder="例如：面单重打更换运单号"
                  required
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
                  disabled={busy}
                  onClick={() => setCorrectModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? "提交中…" : "确认更正单号"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
