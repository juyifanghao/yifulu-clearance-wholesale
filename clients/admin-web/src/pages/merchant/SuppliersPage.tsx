import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  FulfillmentDispatchItem,
  SupplierItem,
  SupplierReconciliationReport,
  ToastMessage,
} from "../../types";
import { CopyId, EmptyState, Icon, PageTitle, StatusBadge, money } from "../../components/ui";

const dispatchStateText: Record<string, string> = {
  PENDING: "待代发",
  PARTIAL: "部分发货",
  SHIPPED: "已发完",
  CANCELLED: "已取消",
};

export function SuppliersPage({
  merchantId,
  permissions,
  onNotify,
}: {
  merchantId?: string;
  permissions?: string[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<"suppliers" | "dispatches" | "reconciliation">(
    "suppliers",
  );
  const [loading, setLoading] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [dispatches, setDispatches] = useState<FulfillmentDispatchItem[]>([]);
  const [report, setReport] = useState<SupplierReconciliationReport | null>(
    null,
  );
  const [filterSupplierId, setFilterSupplierId] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);

  const [editModal, setEditModal] = useState<{
    mode: "create" | "edit";
    item?: SupplierItem;
  } | null>(null);
  const [formName, setFormName] = useState("");
  const [formContact, setFormContact] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formNote, setFormNote] = useState("");

  const [membersModal, setMembersModal] = useState<SupplierItem | null>(null);
  const [membersInput, setMembersInput] = useState("");

  const [stateModal, setStateModal] = useState<{
    item: SupplierItem;
    nextState: "ACTIVE" | "DISABLED";
  } | null>(null);
  const [stateReason, setStateReason] = useState("");

  const [issuedKeyModal, setIssuedKeyModal] = useState<{
    supplierName: string;
    supplierId: string;
    apiKey: string;
    apiKeyPrefix: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const canManageSuppliers =
    !permissions || permissions.includes("merchant.staff.manage");
  const canReadDispatches =
    !permissions ||
    permissions.includes("merchant.order.read") ||
    permissions.includes("merchant.order.ship");

  const supplierNames = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const loadAll = useCallback(async () => {
    if (!api.isLive() || !merchantId) return;
    setLoading(true);
    try {
      const [supRes, dispRes, reconRes] = await Promise.allSettled([
        api.query<SupplierItem>("suppliers", "merchant", merchantId),
        canReadDispatches
          ? api.query<FulfillmentDispatchItem>("dispatches", "merchant", merchantId)
          : Promise.resolve({ items: [] as FulfillmentDispatchItem[] }),
        canReadDispatches
          ? api.loadSupplierReconciliation(
              merchantId,
              filterSupplierId || undefined,
            )
          : Promise.resolve(null),
      ]);
      setSuppliers(supRes.status === "fulfilled" ? supRes.value.items : []);
      setDispatches(dispRes.status === "fulfilled" ? dispRes.value.items : []);
      setReport(reconRes.status === "fulfilled" ? reconRes.value : null);
    } finally {
      setLoading(false);
    }
  }, [canReadDispatches, filterSupplierId, merchantId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCreateModal = () => {
    setModalError("");
    setFormName("");
    setFormContact("");
    setFormPhone("");
    setFormNote("");
    setEditModal({ mode: "create" });
  };

  const openEditModal = (item: SupplierItem) => {
    setModalError("");
    setFormName(item.name);
    setFormContact(item.contactName ?? "");
    setFormPhone(item.contactPhone ?? "");
    setFormNote(item.note ?? "");
    setEditModal({ mode: "edit", item });
  };

  const submitSupplierForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!editModal || !merchantId) return;
    if (!formName.trim()) {
      setModalError("请填写代发供应商名称");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      if (editModal.mode === "create") {
        await api.runCommand("supplier.create", {
          merchantId,
          name: formName.trim(),
          contactName: formContact.trim() || null,
          contactPhone: formPhone.trim() || null,
          note: formNote.trim() || null,
        });
        onNotify("代发供应商已创建", "success");
      } else if (editModal.item) {
        await api.runCommand("supplier.update", {
          supplierId: editModal.item.id,
          name: formName.trim(),
          contactName: formContact.trim() || null,
          contactPhone: formPhone.trim() || null,
          note: formNote.trim() || null,
        });
        onNotify("代发供应商资料已更新", "success");
      }
      setEditModal(null);
      await loadAll();
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "保存代发供应商失败",
      );
    } finally {
      setBusy(false);
    }
  };

  const openMembersModal = (item: SupplierItem) => {
    setModalError("");
    setMembersInput((item.memberUserIds ?? []).join("\n"));
    setMembersModal(item);
  };

  const submitMembers = async (event: FormEvent) => {
    event.preventDefault();
    if (!membersModal) return;
    const userIds = Array.from(
      new Set(
        membersInput
          .split(/[\s,，;；]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    );
    setBusy(true);
    setModalError("");
    try {
      await api.runCommand("supplier.setMembers", {
        supplierId: membersModal.id,
        memberUserIds: userIds,
      });
      onNotify("代发操作员绑定已更新", "success");
      setMembersModal(null);
      await loadAll();
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "更新代发操作员失败",
      );
    } finally {
      setBusy(false);
    }
  };

  const submitStateChange = async (event: FormEvent) => {
    event.preventDefault();
    if (!stateModal) return;
    if (!stateReason.trim()) {
      setModalError("请填写状态变更原因");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      await api.runCommand("supplier.setState", {
        supplierId: stateModal.item.id,
        state: stateModal.nextState,
        reason: stateReason.trim(),
      });
      onNotify(
        stateModal.nextState === "ACTIVE"
          ? "代发供应商已恢复启用"
          : "代发供应商已停用",
        "info",
      );
      setStateModal(null);
      await loadAll();
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "变更供应商状态失败",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRotateKey = async (item: SupplierItem) => {
    setBusy(true);
    try {
      const issued = await api.rotateSupplierApiKey(item.id);
      setIssuedKeyModal({
        supplierName: item.name,
        supplierId: issued.supplierId,
        apiKey: issued.apiKey,
        apiKeyPrefix: issued.apiKeyPrefix,
      });
      await loadAll();
      onNotify("已签发新的 ERP 回调密钥，请立即复制保存", "success");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "签发回调密钥失败",
        "warning",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async (item: SupplierItem) => {
    setBusy(true);
    try {
      await api.runCommand("supplier.revokeApiKey", { supplierId: item.id });
      await loadAll();
      onNotify("已吊销该供应商的 ERP 回调密钥", "info");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "吊销回调密钥失败",
        "warning",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = async () => {
    if (!merchantId) return;
    setCsvBusy(true);
    try {
      await api.downloadSupplierReconciliationCsv(
        merchantId,
        filterSupplierId || undefined,
      );
      onNotify("供应商代发对账 CSV 已开始下载", "success");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "导出对账 CSV 失败",
        "warning",
      );
    } finally {
      setCsvBusy(false);
    }
  };

  return (
    <div className="list-page">
      <PageTitle
        title="代发供应商与对账"
        action={
          <div className="page-title-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loading}
              onClick={() => void loadAll()}
            >
              <Icon name="refresh" size={15} />
              {loading ? "刷新中…" : "刷新"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canManageSuppliers || !merchantId}
              title={canManageSuppliers ? undefined : "需商家成员管理权限"}
              onClick={openCreateModal}
            >
              <Icon name="plus" size={16} />
              新增代发供应商
            </button>
          </div>
        }
      />

      <div className="order-summary">
        <div>
          <span>合作代发供应商</span>
          <b>{suppliers.length}</b>
          <em>启用 {suppliers.filter((s) => s.state === "ACTIVE").length} 家</em>
        </div>
        <div>
          <span>代发派单数</span>
          <b>{dispatches.length}</b>
          <em>
            待发{" "}
            {
              dispatches.filter(
                (d) => d.state === "PENDING" || d.state === "PARTIAL",
              ).length
            }{" "}
            单
          </em>
        </div>
        <div>
          <span>累计已发参考成本</span>
          <b>{money((report?.summary.estimatedShippedCostCents ?? 0) / 100)}</b>
          <em>已发 {report?.summary.shippedQty ?? 0} 件</em>
        </div>
        <div>
          <span>累计已收参考成本</span>
          <b>{money((report?.summary.estimatedReceivedCostCents ?? 0) / 100)}</b>
          <em>含退款订单 {report?.summary.refundedOrderCount ?? 0} 单</em>
        </div>
      </div>

      <div className="table-card">
        <div className="table-tabs large-tabs">
          <button
            type="button"
            className={tab === "suppliers" ? "active" : ""}
            onClick={() => setTab("suppliers")}
          >
            代发供应商 <em>{suppliers.length}</em>
          </button>
          <button
            type="button"
            className={tab === "dispatches" ? "active" : ""}
            onClick={() => setTab("dispatches")}
          >
            代发派单 <em>{dispatches.length}</em>
          </button>
          <button
            type="button"
            className={tab === "reconciliation" ? "active" : ""}
            onClick={() => setTab("reconciliation")}
          >
            线下对账明细 <em>{report?.rows.length ?? 0}</em>
          </button>
        </div>

        {tab === "suppliers" && (
          <div className="data-table supplier-list-table">
            <div className="data-thead">
              <span>供应商名称 / ID</span>
              <span>联系人 / 电话</span>
              <span>授权操作员</span>
              <span>ERP 回调密钥</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {suppliers.map((item) => (
              <div className="data-tr" key={item.id}>
                <span>
                  <b>{item.name}</b>
                  <small>
                    <CopyId id={item.id} />
                  </small>
                  {item.note && <small>备注：{item.note}</small>}
                </span>
                <span>
                  <b>{item.contactName || "未填联系人"}</b>
                  <small>{item.contactPhone || "未填电话"}</small>
                </span>
                <span>
                  <b>{item.memberUserIds?.length ?? 0} 名成员</b>
                  <small>
                    {(item.memberUserIds ?? []).slice(0, 2).join(", ") ||
                      "暂未绑定代发账号"}
                  </small>
                </span>
                <span>
                  <b>
                    {item.apiKeyPrefix ? `${item.apiKeyPrefix}***` : "未签发"}
                  </b>
                  <small>仅用于外部打单回传单号</small>
                </span>
                <span>
                  <StatusBadge
                    status={item.state === "ACTIVE" ? "正常合作" : "已停用"}
                  />
                </span>
                <span className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    disabled={!canManageSuppliers || busy}
                    onClick={() => openEditModal(item)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    disabled={!canManageSuppliers || busy}
                    onClick={() => openMembersModal(item)}
                  >
                    绑定成员
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    disabled={
                      !canManageSuppliers || busy || item.state !== "ACTIVE"
                    }
                    onClick={() => void handleRotateKey(item)}
                  >
                    {item.apiKeyPrefix ? "轮换密钥" : "签发密钥"}
                  </button>
                  {item.apiKeyPrefix && (
                    <button
                      type="button"
                      className="link-button link-red"
                      disabled={!canManageSuppliers || busy}
                      onClick={() => void handleRevokeKey(item)}
                    >
                      吊销密钥
                    </button>
                  )}
                  <button
                    type="button"
                    className={
                      item.state === "ACTIVE"
                        ? "link-button link-orange"
                        : "link-button"
                    }
                    disabled={!canManageSuppliers || busy}
                    onClick={() => {
                      setModalError("");
                      setStateReason("");
                      setStateModal({
                        item,
                        nextState:
                          item.state === "ACTIVE" ? "DISABLED" : "ACTIVE",
                      });
                    }}
                  >
                    {item.state === "ACTIVE" ? "停用" : "启用"}
                  </button>
                </span>
              </div>
            ))}
            {suppliers.length === 0 && (
              <EmptyState
                title="暂无代发供应商"
                desc="点击右上角「新增代发供应商」建档后，可在商品发布时选择供应商代发履约"
              />
            )}
          </div>
        )}

        {tab === "dispatches" && (
          <div className="data-table supplier-dispatch-table">
            <div className="data-thead">
              <span>派单号 / 订单号</span>
              <span>代发供应商</span>
              <span>收件信息</span>
              <span>商品明细与进度</span>
              <span>状态</span>
            </div>
            {dispatches.map((d) => {
              const totalQty = d.lines.reduce((sum, l) => sum + l.quantity, 0);
              const shippedQty = d.lines.reduce(
                (sum, l) => sum + (d.shipped?.[l.lineId] ?? 0),
                0,
              );
              return (
                <div className="data-tr" key={d.id}>
                  <span>
                    <CopyId id={d.id} />
                    <small>
                      订单 <CopyId id={d.orderId} />
                    </small>
                  </span>
                  <span>
                    <b>{supplierNames.get(d.supplierId) ?? d.supplierId}</b>
                    <small>
                      <CopyId id={d.supplierId} />
                    </small>
                  </span>
                  <span>
                    <b>
                      {d.receiver || "未填收件人"} {d.phone || ""}
                    </b>
                    <small>{d.address || "—"}</small>
                  </span>
                  <span>
                    <b>
                      已发 {shippedQty} / 共 {totalQty} 件
                    </b>
                    <small>
                      {d.lines
                        .map((l) => `${l.title}×${l.quantity}`)
                        .join("；")}
                    </small>
                  </span>
                  <span>
                    <StatusBadge
                      status={dispatchStateText[d.state] ?? d.state}
                    />
                  </span>
                </div>
              );
            })}
            {dispatches.length === 0 && (
              <EmptyState
                title="暂无代发派单"
                desc="买家购买绑定了代发供应商的商品并完成付款后，系统将自动拆分生成代发派单"
              />
            )}
          </div>
        )}

        {tab === "reconciliation" && (
          <>
            <div className="filter-bar supplier-recon-toolbar">
              <select
                value={filterSupplierId}
                onChange={(e) => setFilterSupplierId(e.target.value)}
                aria-label="按供应商筛选对账"
              >
                <option value="">全部代发供应商</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-primary"
                disabled={csvBusy || !canReadDispatches || !merchantId}
                onClick={() => void handleDownloadCsv()}
              >
                <Icon name="download" size={15} />
                {csvBusy ? "导出中…" : "导出 CSV 对账单"}
              </button>
            </div>
            <div className="data-table supplier-recon-table">
              <div className="data-thead">
                <span>订单 / 派单</span>
                <span>供应商 / 商品</span>
                <span>下单 / 已发 / 已收</span>
                <span>已发参考成本</span>
                <span>已收参考成本</span>
                <span>物流与退款标注</span>
              </div>
              {(report?.rows ?? []).map((row) => (
                <div
                  className="data-tr"
                  key={`${row.dispatchId}-${row.lineId}`}
                >
                  <span>
                    <CopyId id={row.orderId} />
                    <small>
                      派单 <CopyId id={row.dispatchId} />
                    </small>
                  </span>
                  <span>
                    <b>{row.supplierName || row.supplierId}</b>
                    <small>
                      {row.title}
                      {row.supplierSkuCode ? ` (${row.supplierSkuCode})` : ""}
                    </small>
                  </span>
                  <span>
                    <b>
                      {row.orderedQty} / {row.shippedQty} / {row.receivedQty}
                    </b>
                    <small>
                      派单：
                      {dispatchStateText[row.dispatchState] ??
                        row.dispatchState}
                    </small>
                  </span>
                  <span>
                    <b>
                      {row.shippedCostCents != null
                        ? money(row.shippedCostCents / 100)
                        : "未填底价"}
                    </b>
                  </span>
                  <span>
                    <b>
                      {row.receivedCostCents != null
                        ? money(row.receivedCostCents / 100)
                        : "未填底价"}
                    </b>
                  </span>
                  <span>
                    <b>{row.trackingSummary || "暂无单号"}</b>
                    {(row.refundedCents > 0 || row.heldRefundCents > 0) && (
                      <small>
                        已退 {money(row.refundedCents / 100)} / 冻结{" "}
                        {money(row.heldRefundCents / 100)}
                      </small>
                    )}
                  </span>
                </div>
              ))}
              {(report?.rows.length ?? 0) === 0 && (
                <EmptyState
                  title="暂无供应商代发对账明细"
                  desc="产生代发订单后，可在此核对参考采购成本并导出 CSV 用于线下结算"
                />
              )}
            </div>
          </>
        )}
      </div>

      {editModal && (
        <div
          className="modal-backdrop"
          onClick={() => !busy && setEditModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">DROPSHIP SUPPLIER</span>
                <h2>
                  {editModal.mode === "create"
                    ? "新增代发供应商"
                    : "编辑代发供应商"}
                </h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => !busy && setEditModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitSupplierForm}
            >
              <label className="form-field">
                <span>供应商名称 *</span>
                <input
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="例如：义乌日百直发一厂"
                  required
                />
              </label>
              <div className="form-grid">
                <label className="form-field">
                  <span>联系人</span>
                  <input
                    value={formContact}
                    onChange={(e) => setFormContact(e.target.value)}
                    placeholder="选填"
                  />
                </label>
                <label className="form-field">
                  <span>联系电话</span>
                  <input
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="选填"
                  />
                </label>
              </div>
              <label className="form-field">
                <span>合作备注</span>
                <textarea
                  rows={3}
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="发货截单时间、默认快递或对账周期说明"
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
                  onClick={() => setEditModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? "保存中…" : "确认保存"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {membersModal && (
        <div
          className="modal-backdrop"
          onClick={() => !busy && setMembersModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">SUPPLIER ACCESS</span>
                <h2>绑定代发操作员 · {membersModal.name}</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => !busy && setMembersModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitMembers}
            >
              <div className="section-tip">
                <Icon name="shield" size={15} />
                <span>
                  绑定的账号登录后可进入「代发供应商门户」，仅能查看并处理分配给该供应商的代发单，无法看到付款金额或商家其他数据。
                </span>
              </div>
              <label className="form-field">
                <span>操作员用户 ID（每行一个，留空则清空绑定）</span>
                <textarea
                  rows={4}
                  value={membersInput}
                  onChange={(e) => setMembersInput(e.target.value)}
                  placeholder="例如：usr_xxxxxxxx"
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
                  onClick={() => setMembersModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? "保存中…" : "保存成员绑定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {stateModal && (
        <div
          className="modal-backdrop"
          onClick={() => !busy && setStateModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">SUPPLIER STATE</span>
                <h2>
                  {stateModal.nextState === "ACTIVE"
                    ? "恢复启用供应商"
                    : "停用代发供应商"}{" "}
                  · {stateModal.item.name}
                </h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => !busy && setStateModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitStateChange}
            >
              <label className="form-field">
                <span>变更原因 *</span>
                <textarea
                  rows={3}
                  value={stateReason}
                  onChange={(e) => setStateReason(e.target.value)}
                  placeholder="请填写启用或停用说明，将记录到审计日志"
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
                  onClick={() => setStateModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? "提交中…" : "确认变更"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {issuedKeyModal && (
        <div
          className="modal-backdrop"
          onClick={() => setIssuedKeyModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">ONE-TIME API KEY</span>
                <h2>ERP 回调密钥已签发 · {issuedKeyModal.supplierName}</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setIssuedKeyModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
              <div className="section-tip tip-orange">
                <Icon name="alert" size={15} />
                <span>
                  该明文密钥仅本次展示一次，系统不保存明文。请立即复制并配置到打单/ERP 系统的请求头 X-Supplier-Id 与 X-Supplier-Key。
                </span>
              </div>
              <div className="api-key-box">
                <div>
                  <span>X-Supplier-Id</span>
                  <code>{issuedKeyModal.supplierId}</code>
                </div>
                <div>
                  <span>X-Supplier-Key</span>
                  <code>{issuedKeyModal.apiKey}</code>
                </div>
              </div>
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setIssuedKeyModal(null)}
                >
                  我已妥善保存，关闭弹窗
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
