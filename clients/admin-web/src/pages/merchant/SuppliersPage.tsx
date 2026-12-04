import { formatShanghaiDate } from "../../domain/dateTime";
import { centsToYuanInput, formatMoneyFromCents } from "../../domain/money";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, hasAnyPermission } from "../../domain/accessControl";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useOverlayLayer } from "../../components/Overlays";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatBuyerContact,
} from "../../components/ui";
import { api } from "../../services/api";
import type {
  FulfillmentDispatchItem,
  SupplierItem,
  SupplierReconciliationReport,
  ToastMessage,
} from "../../types";
import { downloadCsvFile } from "../../utils/csv";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "./merchantApi";
import {
  dispatchQuantity,
  loadMerchantDispatchesPage,
  loadMerchantSuppliers,
} from "./api/merchantSupplierApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  copyTextToClipboard,
} from "./shared";

type SuppliersTab = "suppliers" | "dispatches" | "reconciliation";

const dispatchStateText: Record<string, string> = {
  PENDING: "待代发",
  PARTIALLY_SHIPPED: "部分发货",
  PARTIAL: "部分发货",
  SHIPPED: "已发完",
  CANCELLED: "已因退款取消",
};

const dispatchTone = (state: string) => {
  if (state === "PENDING") return "orange";
  if (state === "PARTIALLY_SHIPPED" || state === "PARTIAL") return "blue";
  if (state === "SHIPPED") return "green";
  if (state === "CANCELLED") return "red";
  return "gray";
};

const STATE_REASON_PRESETS_DISABLE = [
  "合作期满暂停派单",
  "厂家产能盘点临时停发",
  "切换备选代发仓",
];
const STATE_REASON_PRESETS_ENABLE = [
  "恢复正常代发合作",
  "厂家库存恢复重新接单",
];

function reportCost(cents: number | null | undefined) {
  if (cents === null) return "成本不完整";
  return cents === undefined ? "—" : formatMoneyFromCents(cents);
}

const exportOfflineReconciliationCsv = (
  report: SupplierReconciliationReport | null,
  suppliers: SupplierItem[],
) => {
  const headers = [
    "订单编号",
    "派单编号",
    "供应商名称",
    "商品名称",
    "厂家货号(SKU)",
    "下单数量",
    "已发数量",
    "签收数量",
    "已付待核实数量",
    "其中未发候选冻结量",
    "安全可发数量",
    "派单状态",
    "已发参考成本(元)",
    "签收参考成本(元)",
    "运单摘要",
  ];
  const rows: Array<Array<unknown>> = (report?.rows ?? []).map((row) => [
    row.orderId,
    row.dispatchId,
    row.supplierName || "合作供应商",
    row.title,
    row.supplierSkuCode ?? "",
    row.orderedQty,
    row.shippedQty,
    row.receivedQty,
    row.pendingAttributionQty,
    row.pendingUnshippedQty,
    row.shippableQty,
    dispatchStateText[row.dispatchState] ?? row.dispatchState,
    row.shippedCostCents != null
      ? centsToYuanInput(row.shippedCostCents)
      : "",
    row.receivedCostCents != null
      ? centsToYuanInput(row.receivedCostCents)
      : "",
    row.trackingSummary ?? "",
  ]);
  if (rows.length === 0) {
    for (const sup of suppliers) {
      rows.push([
        "—",
        "—",
        sup.name,
        "当前暂无代发结算流水",
        "",
        0,
        0,
        0,
        0,
        0,
        0,
        sup.state === "ACTIVE" ? "正常合作" : "已停用",
        "",
        "",
        "",
      ]);
    }
  }
  downloadCsvFile(
    `supplier-reconciliation-${formatShanghaiDate()}.csv`,
    headers,
    rows,
  );
};

export function SuppliersPage({
  merchantId,
  access = ANONYMOUS_ACCESS,
  onNotify,
}: {
  merchantId?: string;
  access?: AccessContext;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<SuppliersTab>("suppliers");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(() => Boolean(api.isLive()));
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [dispatches, setDispatches] = useState<FulfillmentDispatchItem[]>([]);
  const [dispatchesNextCursor, setDispatchesNextCursor] = useState<
    string | null
  >(null);
  const [loadingMoreDispatches, setLoadingMoreDispatches] = useState(false);
  const [report, setReport] = useState<SupplierReconciliationReport | null>(
    null,
  );
  const [filterSupplierId, setFilterSupplierId] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const [editDrawer, setEditDrawer] = useState<{
    mode: "create" | "edit";
    item?: SupplierItem;
  } | null>(null);
  const [formName, setFormName] = useState("");
  const [formContact, setFormContact] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formNote, setFormNote] = useState("");

  const [membersDrawer, setMembersDrawer] = useState<SupplierItem | null>(null);
  const [memberTags, setMemberTags] = useState<string[]>([]);
  const [memberDraft, setMemberDraft] = useState("");

  const [stateDrawer, setStateDrawer] = useState<{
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
  const issuedKeyModalRef = useRef<HTMLDivElement | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const effectiveMerchantId = merchantId || "m-001";
  const canManageSuppliers =
    hasPermission(access, "merchant.staff.manage");
  const canReadDispatches =
    hasAnyPermission(access, ["merchant.order.read", "merchant.order.ship"]);

  const { nextEpoch, isCurrent } = useRequestEpoch(effectiveMerchantId);

  useOverlayLayer(Boolean(issuedKeyModal), {
    onEscape: () => setIssuedKeyModal(null),
    containerRef: issuedKeyModalRef,
    trapFocus: true,
  });

  useEffect(() => {
    setSuppliers([]);
    setDispatches([]);
    setDispatchesNextCursor(null);
    setReport(null);
    setLoadError(null);
    setFilterSupplierId("");
    setEditDrawer(null);
    setMembersDrawer(null);
    setStateDrawer(null);
    setIssuedKeyModal(null);
    setConfirmRevokeId(null);
  }, [effectiveMerchantId]);

  const supplierNames = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const loadAll = useCallback(async () => {
    const { epoch, signal } = nextEpoch();
    if (!api.isLive()) {
      const mockSups = await loadMerchantSuppliers(effectiveMerchantId, signal);
      if (!isCurrent(epoch)) return;
      setSuppliers(mockSups);
      setLoading(false);
      return;
    }
    if (!merchantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [supItems, dispPage, reconReport] = await Promise.all([
        loadMerchantSuppliers(merchantId, signal),
        canReadDispatches
          ? loadMerchantDispatchesPage(merchantId, {
              supplierId: filterSupplierId || undefined,
              signal,
            })
          : Promise.resolve({
              items: [] as FulfillmentDispatchItem[],
              nextCursor: null,
            }),
        canReadDispatches
          ? api.loadSupplierReconciliation(
              merchantId,
              filterSupplierId || undefined,
            )
          : Promise.resolve(null),
      ]);
      if (!isCurrent(epoch)) return;
      setSuppliers(supItems);
      setDispatches(dispPage.items);
      setDispatchesNextCursor(dispPage.nextCursor);
      setReport(reconReport);
      setLoadError(null);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setLoadError(
        classifyQueryError(cause, "读取代发供应商与对账数据失败，请重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setLoading(false);
      }
    }
  }, [
    canReadDispatches,
    effectiveMerchantId,
    filterSupplierId,
    merchantId,
    nextEpoch,
    isCurrent,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleLoadMoreDispatches = async () => {
    if (!dispatchesNextCursor || loadingMoreDispatches || !merchantId) return;
    const activeMerchant = merchantId;
    setLoadingMoreDispatches(true);
    try {
      const next = await loadMerchantDispatchesPage(activeMerchant, {
        supplierId: filterSupplierId || undefined,
        cursor: dispatchesNextCursor,
      });
      if (activeMerchant !== merchantId) return;
      setDispatches((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        return [...prev, ...next.items.filter((d) => !seen.has(d.id))];
      });
      setDispatchesNextCursor(next.nextCursor);
    } catch (cause) {
      onNotify(formatMerchantError(cause, "加载更多代发派单失败"), "warning");
    } finally {
      setLoadingMoreDispatches(false);
    }
  };

  const openCreateDrawer = () => {
    setModalError("");
    setFormName("");
    setFormContact("");
    setFormPhone("");
    setFormNote("");
    setEditDrawer({ mode: "create" });
  };

  const openEditDrawer = (item: SupplierItem) => {
    setModalError("");
    setFormName(item.name);
    setFormContact(item.contactName ?? "");
    setFormPhone(item.contactPhone ?? "");
    setFormNote(item.note ?? "");
    setEditDrawer({ mode: "edit", item });
  };

  const submitSupplierForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!editDrawer) return;
    if (!formName.trim()) {
      setModalError("请填写代发供应商名称");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        if (!merchantId) throw new Error("缺少当前商家标识");
        if (editDrawer.mode === "create") {
          await api.runCommand("supplier.create", {
            merchantId,
            name: formName.trim(),
            contactName: formContact.trim() || null,
            contactPhone: formPhone.trim() || null,
            note: formNote.trim() || null,
          });
        } else if (editDrawer.item) {
          await api.runCommand("supplier.update", {
            supplierId: editDrawer.item.id,
            name: formName.trim(),
            contactName: formContact.trim() || null,
            contactPhone: formPhone.trim() || null,
            note: formNote.trim() || null,
          });
        }
        await loadAll();
      } else if (editDrawer.mode === "create") {
        setSuppliers((prev) => [
          {
            id: `sup_${Date.now()}`,
            version: 0,
            merchantId: effectiveMerchantId,
            name: formName.trim(),
            contactName: formContact.trim() || null,
            contactPhone: formPhone.trim() || null,
            state: "ACTIVE",
            memberUserIds: [],
            note: formNote.trim() || null,
          },
          ...prev,
        ]);
      } else if (editDrawer.item) {
        const targetId = editDrawer.item.id;
        setSuppliers((prev) =>
          prev.map((s) =>
            s.id === targetId
              ? {
                  ...s,
                  name: formName.trim(),
                  contactName: formContact.trim() || null,
                  contactPhone: formPhone.trim() || null,
                  note: formNote.trim() || null,
                }
              : s,
          ),
        );
      }
      onNotify(
        editDrawer.mode === "create"
          ? "代发供应商已建档"
          : "代发供应商资料已更新",
        "success",
      );
      setEditDrawer(null);
    } catch (cause) {
      setModalError(formatMerchantError(cause, "保存代发供应商失败"));
    } finally {
      setBusy(false);
    }
  };

  const openMembersDrawer = (item: SupplierItem) => {
    setModalError("");
    setMemberTags([...(item.memberUserIds ?? [])]);
    setMemberDraft("");
    setMembersDrawer(item);
  };

  const addDraftMembers = (rawText: string) => {
    const tokens = rawText
      .split(/[\s,，;；]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    setMemberTags((prev) => Array.from(new Set([...prev, ...tokens])));
    setMemberDraft("");
  };

  const submitMembers = async (event: FormEvent) => {
    event.preventDefault();
    if (!membersDrawer) return;
    const pendingTokens = memberDraft
      .split(/[\s,，;；]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const finalIds = Array.from(new Set([...memberTags, ...pendingTokens]));
    setBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("supplier.setMembers", {
          supplierId: membersDrawer.id,
          memberUserIds: finalIds,
        });
        await loadAll();
      } else {
        setSuppliers((prev) =>
          prev.map((s) =>
            s.id === membersDrawer.id ? { ...s, memberUserIds: finalIds } : s,
          ),
        );
      }
      onNotify("代发操作员账号绑定已保存", "success");
      setMembersDrawer(null);
    } catch (cause) {
      setModalError(formatMerchantError(cause, "更新代发操作员失败"));
    } finally {
      setBusy(false);
    }
  };

  const submitStateChange = async (event: FormEvent) => {
    event.preventDefault();
    if (!stateDrawer) return;
    if (!stateReason.trim()) {
      setModalError("请选择或填写状态变更原因");
      return;
    }
    setBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("supplier.setState", {
          supplierId: stateDrawer.item.id,
          state: stateDrawer.nextState,
          reason: stateReason.trim(),
        });
        await loadAll();
      } else {
        setSuppliers((prev) =>
          prev.map((s) =>
            s.id === stateDrawer.item.id
              ? { ...s, state: stateDrawer.nextState }
              : s,
          ),
        );
      }
      onNotify(
        stateDrawer.nextState === "ACTIVE"
          ? "代发供应商已恢复启用"
          : "代发供应商已停用",
        "info",
      );
      setStateDrawer(null);
    } catch (cause) {
      setModalError(formatMerchantError(cause, "变更供应商状态失败"));
    } finally {
      setBusy(false);
    }
  };

  const handleRotateKey = async (item: SupplierItem) => {
    setBusy(true);
    try {
      const issued = api.isLive()
        ? await api.rotateSupplierApiKey(item.id)
        : {
            supplierId: item.id,
            apiKey: `sk_sup_demo_${Date.now().toString(36)}`,
            apiKeyPrefix: "sk_sup_d",
          };
      setCopiedField(null);
      setIssuedKeyModal({
        supplierName: item.name,
        supplierId: issued.supplierId,
        apiKey: issued.apiKey,
        apiKeyPrefix: issued.apiKeyPrefix,
      });
      if (api.isLive()) {
        await loadAll();
      } else {
        setSuppliers((prev) =>
          prev.map((s) =>
            s.id === item.id ? { ...s, apiKeyPrefix: issued.apiKeyPrefix } : s,
          ),
        );
      }
      onNotify("已签发新的打单回调密钥，请立即复制保存", "success");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "签发回调密钥失败"), "warning");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async (item: SupplierItem) => {
    setBusy(true);
    try {
      if (api.isLive()) {
        await api.runCommand("supplier.revokeApiKey", { supplierId: item.id });
        await loadAll();
      } else {
        setSuppliers((prev) =>
          prev.map((s) =>
            s.id === item.id ? { ...s, apiKeyPrefix: null } : s,
          ),
        );
      }
      setConfirmRevokeId(null);
      onNotify("已吊销该供应商的打单回调密钥", "info");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "吊销回调密钥失败"), "warning");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = async () => {
    if (!merchantId && api.isLive()) return;
    setCsvBusy(true);
    try {
      if (api.isLive() && merchantId) {
        await api.downloadSupplierReconciliationCsv(
          merchantId,
          filterSupplierId || undefined,
        );
      } else {
        exportOfflineReconciliationCsv(report, suppliers);
      }
      onNotify("供应商代发对账单 CSV 已开始下载", "success");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "导出对账 CSV 失败"), "warning");
    } finally {
      setCsvBusy(false);
    }
  };

  const handleCopyKeyField = async (field: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1600);
      onNotify("已复制到剪贴板", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const editDirty = editDrawer
    ? editDrawer.mode === "create"
      ? Boolean(
          formName.trim() ||
            formContact.trim() ||
            formPhone.trim() ||
            formNote.trim(),
        )
      : Boolean(
          editDrawer.item &&
            (formName !== editDrawer.item.name ||
              formContact !== (editDrawer.item.contactName ?? "") ||
              formPhone !== (editDrawer.item.contactPhone ?? "") ||
              formNote !== (editDrawer.item.note ?? "")),
        )
    : false;

  const membersDirty = Boolean(
    membersDrawer &&
      (memberDraft.trim().length > 0 ||
        memberTags.join(",") !== (membersDrawer.memberUserIds ?? []).join(",")),
  );

  const pendingDispatchCount = dispatches.filter(
    (d) =>
      d.state === "PENDING" ||
      d.state === "PARTIALLY_SHIPPED" ||
      d.state === "PARTIAL",
  ).length;

  const filteredSuppliers = suppliers.filter((s) => {
    if (!query) return true;
    return `${s.name}${s.id}${s.contactName ?? ""}${s.contactPhone ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  const filteredDispatches = dispatches.filter((d) => {
    if (filterSupplierId && d.supplierId !== filterSupplierId) return false;
    if (!query) return true;
    const supName = supplierNames.get(d.supplierId) ?? "";
    const lineTitles = d.lines.map((l) => l.title).join("");
    return `${d.id}${d.orderId}${supName}${d.receiver ?? ""}${lineTitles}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  return (
    <div className="supplier-list-page suppliers-manage-page">
      <SupplierPageHeading
        title="代发供应商与对账"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={loading}
              onClick={() => void loadAll()}
            >
              <Icon name="refresh" size={15} />
              {loading ? "同步中…" : "刷新"}
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canManageSuppliers}
              title={canManageSuppliers ? undefined : "需商家成员管理权限"}
              onClick={openCreateDrawer}
            >
              <Icon name="plus" size={16} />
              新增代发供应商
            </button>
          </>
        }
      />

      {loadError && (
        <QueryErrorBanner
          error={loadError}
          onRetry={() => void loadAll()}
          title="代发供应商与对账数据加载失败"
        />
      )}

      <SupplierKpiStrip
        className="suppliers-kpis"
        items={[
          {
            label: "合作代发供应商",
            value: loadError ? "—" : suppliers.length,
            dot: "green",
            helper: loadError
              ? "数据读取异常"
              : `启用中 ${suppliers.filter((s) => s.state === "ACTIVE").length} 家`,
            active: tab === "suppliers",
            onClick: () => setTab("suppliers"),
          },
          {
            label: "待发 / 部分发货派单",
            value: loadError ? "—" : pendingDispatchCount,
            dot: pendingDispatchCount > 0 ? "orange" : "gray",
            helper: loadError ? "请点击重试" : `累计派单 ${dispatches.length} 单`,
            active: tab === "dispatches",
            onClick: () => setTab("dispatches"),
          },
          {
            label: "已发参考结算额",
            value: loadError
              ? "—"
              : reportCost(report?.summary.estimatedShippedCostCents),
            dot: "blue",
            helper: `累计已发 ${report?.summary.shippedQty ?? 0} 件`,
            active: tab === "reconciliation",
            onClick: () => setTab("reconciliation"),
          },
          {
            label: "签收参考结算额",
            value: loadError
              ? "—"
              : reportCost(report?.summary.estimatedReceivedCostCents),
            dot: "green",
            helper: `涉及退款订单 ${report?.summary.refundedOrderCount ?? 0} 单`,
            onClick: () => setTab("reconciliation"),
          },
        ]}
      />

      <section className="supplier-table-card">
        <SupplierTabs
          value={tab}
          onChange={setTab}
          items={[
            {
              value: "suppliers",
              label: "代发供应商",
              count: loadError ? undefined : suppliers.length,
            },
            {
              value: "dispatches",
              label: "代发派单",
              count: loadError ? undefined : dispatches.length,
            },
            {
              value: "reconciliation",
              label: "代发对账单",
              count: loadError ? undefined : (report?.rows.length ?? 0),
            },
          ]}
        />

        <div className="shipping-filter-row">
          <label className="supplier-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === "suppliers"
                  ? "搜索供应商名称 / 联系人 / 电话"
                  : "搜索派单号 / 订单号 / 收件人 / 商品"
              }
              aria-label="搜索代发数据"
            />
          </label>
          {(tab === "dispatches" || tab === "reconciliation") && (
            <select
              value={filterSupplierId}
              onChange={(e) => setFilterSupplierId(e.target.value)}
              aria-label="按供应商筛选"
            >
              <option value="">全部代发供应商</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {tab === "reconciliation" && (
            <button
              type="button"
              className="supplier-primary-button"
              disabled={csvBusy || loading || Boolean(loadError) || !canReadDispatches}
              onClick={() => void handleDownloadCsv()}
            >
              <Icon name="download" size={15} />
              {csvBusy ? "导出中…" : "导出对账 CSV"}
            </button>
          )}
        </div>

        {loading ? (
          <SupplierTableSkeleton rows={5} />
        ) : loadError ? (
          <div className="supplier-card-error-pad">
            <QueryErrorBanner
              error={loadError}
              onRetry={() => void loadAll()}
              title="列表数据加载失败"
            />
          </div>
        ) : tab === "suppliers" ? (
          <div className="supplier-table suppliers-manage-table">
            <div className="supplier-table-head">
              <span>供应商名称与备注</span>
              <span>联系人</span>
              <span>授权门户账号</span>
              <span>打单接口密钥</span>
              <span>合作状态</span>
              <span>操作</span>
            </div>
            {filteredSuppliers.map((item) => (
              <div className="supplier-table-row" key={item.id}>
                <span>
                  <b>{item.name}</b>
                  <small className="offer-meta-line">
                    <CopyId id={item.id} />
                    {item.note && <span>· {item.note}</span>}
                  </small>
                </span>
                <span>
                  <b>{item.contactName || "未填联系人"}</b>
                  <small>{item.contactPhone || "未留电话"}</small>
                </span>
                <span>
                  <b>{item.memberUserIds?.length ?? 0} 个操作员</b>
                  <small>
                    {(item.memberUserIds ?? []).slice(0, 2).join("、") ||
                      "暂未绑定门户账号"}
                  </small>
                </span>
                <span>
                  <b>
                    {item.apiKeyPrefix ? `${item.apiKeyPrefix}••••` : "未签发"}
                  </b>
                </span>
                <span>
                  <i
                    className={`supplier-status-pill ${
                      item.state === "ACTIVE" ? "tone-green" : "tone-gray"
                    }`}
                  >
                    {item.state === "ACTIVE" ? "正常合作" : "已停用"}
                  </i>
                </span>
                <span
                  className="offer-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    disabled={!canManageSuppliers || busy}
                    onClick={() => openEditDrawer(item)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={!canManageSuppliers || busy}
                    onClick={() => openMembersDrawer(item)}
                  >
                    绑定账号
                  </button>
                  <button
                    type="button"
                    disabled={
                      !canManageSuppliers || busy || item.state !== "ACTIVE"
                    }
                    onClick={() => void handleRotateKey(item)}
                  >
                    {item.apiKeyPrefix ? "轮换密钥" : "签发密钥"}
                  </button>
                  {item.apiKeyPrefix &&
                    (confirmRevokeId === item.id ? (
                      <span className="inline-revoke-confirm">
                        <button
                          type="button"
                          className="is-danger"
                          disabled={busy}
                          onClick={() => void handleRevokeKey(item)}
                        >
                          确认吊销
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                        >
                          取消
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="is-danger"
                        disabled={!canManageSuppliers || busy}
                        onClick={() => setConfirmRevokeId(item.id)}
                      >
                        吊销
                      </button>
                    ))}
                  <button
                    type="button"
                    className={item.state === "ACTIVE" ? "is-danger" : ""}
                    disabled={!canManageSuppliers || busy}
                    onClick={() => {
                      setModalError("");
                      setStateReason("");
                      setStateDrawer({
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
            {filteredSuppliers.length === 0 && (
              <EmptyState
                title="暂无代发供应商"
                desc="新增供应商后，可在商品发布或编辑页开启厂家一件代发"
              />
            )}
          </div>
        ) : tab === "dispatches" ? (
          <>
            <div className="supplier-table suppliers-dispatch-table">
              <div className="supplier-table-head">
                <span>派单 / 关联订单</span>
                <span>代发供应商</span>
                <span>收件客户信息</span>
                <span>商品明细与发货进度</span>
                <span>状态</span>
              </div>
              {filteredDispatches.map((d) => {
                const totalQty = d.lines.reduce(
                  (sum, l) => sum + dispatchQuantity(d, l),
                  0,
                );
                const shippedQty = d.lines.reduce(
                  (sum, l) => sum + (d.shipped?.[l.lineId] ?? 0),
                  0,
                );
                return (
                  <div className="supplier-table-row" key={d.id}>
                    <span>
                      <CopyId id={d.id} />
                      <small>
                        订单 <CopyId id={d.orderId} />
                      </small>
                    </span>
                    <span>
                      <b>{supplierNames.get(d.supplierId) ?? "合作供应商"}</b>
                      <small>
                        <CopyId id={d.supplierId} />
                      </small>
                    </span>
                    <span>
                      <b>
                        {formatBuyerContact(d.receiver, d.phone, "收件客户")}
                      </b>
                      <small>{d.address || "—"}</small>
                    </span>
                    <span>
                      <b>
                        已发 {shippedQty} / 应发 {totalQty} 件 · 已付待核实 {Object.values(d.pendingAttributionQty ?? {}).reduce((a, b) => a + b, 0)} 件 · 安全可发 {Object.values(d.shippableQty ?? {}).reduce((a, b) => a + b, 0)} 件
                      </b>
                      <small>
                        {d.lines
                          .map((l) => `${l.title} × ${dispatchQuantity(d, l)}`)
                          .join("；")}
                      </small>
                    </span>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${dispatchTone(
                          d.state,
                        )}`}
                      >
                        {dispatchStateText[d.state] ?? d.state}
                      </i>
                    </span>
                  </div>
                );
              })}
              {filteredDispatches.length === 0 && (
                <EmptyState
                  title="暂无代发派单记录"
                  desc="买家购买代发商品并完成付款后，系统将自动按供应商拆分生成派单"
                />
              )}
            </div>
            {dispatchesNextCursor && (
              <div className="supplier-table-footer">
                <span>已加载 {dispatches.length} 单派单</span>
                <button
                  type="button"
                  className="is-primary"
                  disabled={loadingMoreDispatches}
                  onClick={() => void handleLoadMoreDispatches()}
                >
                  {loadingMoreDispatches ? "加载中…" : "加载更多"}
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="supplier-table suppliers-recon-table">
            <div className="supplier-table-head">
              <span>订单 / 派单</span>
              <span>供应商与代发商品</span>
              <span>下单 / 已发 / 签收</span>
              <span>已发参考成本</span>
              <span>签收参考成本</span>
              <span>物流单号与退款标注</span>
            </div>
            {(report?.rows ?? []).map((row) => (
              <div
                className="supplier-table-row"
                key={`${row.dispatchId}-${row.lineId}`}
              >
                <span>
                  <CopyId id={row.orderId} />
                  <small>
                    派单 <CopyId id={row.dispatchId} />
                  </small>
                </span>
                <span>
                  <b>{row.supplierName || "合作供应商"}</b>
                  <small>
                    {row.title}
                    {row.supplierSkuCode ? ` (${row.supplierSkuCode})` : ""}
                  </small>
                </span>
                <span>
                  <b>
                    {row.orderedQty} / {row.shippedQty} / {row.receivedQty}
                    · 已付待核实 {row.pendingAttributionQty} · 安全可发 {row.shippableQty}
                  </b>
                  <small>
                    {dispatchStateText[row.dispatchState] ?? row.dispatchState}
                  </small>
                </span>
                <span>
                  <b>
                    {row.shippedCostCents != null
                      ? formatMoneyFromCents(row.shippedCostCents)
                      : "未设底价"}
                  </b>
                </span>
                <span>
                  <b>
                    {row.receivedCostCents != null
                      ? formatMoneyFromCents(row.receivedCostCents)
                      : "未设底价"}
                  </b>
                </span>
                <span>
                  <b>{row.trackingSummary || "待回传单号"}</b>
                  {row.refundedQty > 0 && <small>本行已退 {row.refundedQty} 件</small>}
                </span>
              </div>
            ))}
            {(report?.rows.length ?? 0) === 0 && (
              <EmptyState
                title="暂无代发结算对账明细"
                desc="产生代发订单后，可在此核对参考采购成本并一键导出 CSV 对账单"
              />
            )}
          </div>
        )}
      </section>

      {editDrawer && (
        <SupplierDrawer
          title={
            editDrawer.mode === "create"
              ? "新增代发供应商"
              : "编辑代发供应商资料"
          }
          dirty={editDirty}
          busy={busy}
          onClose={() => setEditDrawer(null)}
          className="quote-editor-drawer"
        >
          <form className="supplier-drawer-form" onSubmit={submitSupplierForm}>
            <div className="quote-editor-scroll">
              <div className="quote-field-grid">
                <label className="supplier-form-field supplier-field-span-2">
                  <span>
                    供应商名称 <em>*</em>
                  </span>
                  <input
                    value={formName}
                    data-autofocus="true"
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="例如：义乌源头日百直发一厂"
                    required
                  />
                </label>
                <label className="supplier-form-field">
                  <span>对接联系人</span>
                  <input
                    value={formContact}
                    onChange={(e) => setFormContact(e.target.value)}
                    placeholder="选填，如：陈厂长"
                  />
                </label>
                <label className="supplier-form-field">
                  <span>联系电话</span>
                  <input
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="选填，如：13800138000"
                  />
                </label>
                <label className="supplier-form-field supplier-field-span-2">
                  <span>发货截单与合作备注</span>
                  <textarea
                    className="merchant-textarea"
                    rows={3}
                    value={formNote}
                    onChange={(e) => setFormNote(e.target.value)}
                    placeholder="例如：每日 16:00 截单，默认发中通/顺丰，月结对账"
                  />
                </label>
              </div>
              {modalError && (
                <div className="supplier-inline-error">
                  <Icon name="alert" size={15} />
                  {modalError}
                </div>
              )}
            </div>
            <div className="supplier-drawer-footer">
              <button
                type="button"
                className="supplier-outline-button"
                disabled={busy}
                onClick={() => setEditDrawer(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="supplier-primary-button"
                disabled={busy}
              >
                {busy ? "保存中…" : "确认保存"}
              </button>
            </div>
          </form>
        </SupplierDrawer>
      )}

      {membersDrawer && (
        <SupplierDrawer
          title="绑定代发门户账号"
          subtitle={`${membersDrawer.name} · 授权操作员登录代发门户录单发货`}
          dirty={membersDirty}
          busy={busy}
          onClose={() => setMembersDrawer(null)}
          className="quote-editor-drawer"
        >
          <form className="supplier-drawer-form" onSubmit={submitMembers}>
            <div className="quote-editor-scroll">
              <div className="supplier-readonly-note mb-12">
                <Icon name="shield" size={16} />
                <span>
                  被授权账号仅可登录代发门户处理该厂家的派单，不可查看买家金额与店铺数据。
                </span>
              </div>

              <div className="supplier-form-field">
                <span>添加操作员账号 ID（支持批量粘贴）</span>
                <div className="tag-input-bar">
                  <input
                    value={memberDraft}
                    onChange={(e) => setMemberDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addDraftMembers(memberDraft);
                      }
                    }}
                    placeholder="输入用户账号 ID，如 usr_xxx"
                  />
                  <button
                    type="button"
                    className="supplier-outline-button"
                    onClick={() => addDraftMembers(memberDraft)}
                  >
                    + 添加账号
                  </button>
                </div>
              </div>

              <div className="order-section-title">
                已绑定账号（{memberTags.length}）
              </div>
              {memberTags.length === 0 ? (
                <div className="empty-tags-hint">
                  当前未绑定任何门户操作员账号，保存后将清空授权列表
                </div>
              ) : (
                <div className="member-tag-list">
                  {memberTags.map((uid) => (
                    <span className="member-tag-chip" key={uid}>
                      <b>{uid}</b>
                      <button
                        type="button"
                        onClick={() =>
                          setMemberTags((prev) =>
                            prev.filter((item) => item !== uid),
                          )
                        }
                        aria-label={`移除账号 ${uid}`}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {modalError && (
                <div className="supplier-inline-error">
                  <Icon name="alert" size={15} />
                  {modalError}
                </div>
              )}
            </div>
            <div className="supplier-drawer-footer">
              <button
                type="button"
                className="supplier-outline-button"
                disabled={busy}
                onClick={() => setMembersDrawer(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="supplier-primary-button"
                disabled={busy}
              >
                {busy ? "保存中…" : "保存授权绑定"}
              </button>
            </div>
          </form>
        </SupplierDrawer>
      )}

      {stateDrawer && (
        <SupplierDrawer
          title={
            stateDrawer.nextState === "ACTIVE"
              ? "恢复启用代发供应商"
              : "停用代发供应商"
          }
          subtitle={stateDrawer.item.name}
          dirty={Boolean(stateReason.trim())}
          busy={busy}
          onClose={() => setStateDrawer(null)}
          className="quote-editor-drawer"
        >
          <form className="supplier-drawer-form" onSubmit={submitStateChange}>
            <div className="quote-editor-scroll">
              <div className="quick-pill-bar mb-10">
                {(stateDrawer.nextState === "ACTIVE"
                  ? STATE_REASON_PRESETS_ENABLE
                  : STATE_REASON_PRESETS_DISABLE
                ).map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill ${
                      stateReason === preset ? "is-active" : ""
                    }`}
                    onClick={() => setStateReason(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <label className="supplier-form-field">
                <span>
                  状态变更说明 <em>*</em>
                </span>
                <textarea
                  className="merchant-textarea"
                  rows={3}
                  value={stateReason}
                  onChange={(e) => setStateReason(e.target.value)}
                  placeholder="点选上方常用原因或填写备注说明"
                  required
                />
              </label>
              {modalError && (
                <div className="supplier-inline-error">
                  <Icon name="alert" size={15} />
                  {modalError}
                </div>
              )}
            </div>
            <div className="supplier-drawer-footer">
              <button
                type="button"
                className="supplier-outline-button"
                disabled={busy}
                onClick={() => setStateDrawer(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="supplier-primary-button"
                disabled={busy}
              >
                {busy ? "提交中…" : "确认变更状态"}
              </button>
            </div>
          </form>
        </SupplierDrawer>
      )}

      {issuedKeyModal && (
        <div
          className="qianniu-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="打单接口密钥已签发"
        >
          <div
            ref={issuedKeyModalRef}
            tabIndex={-1}
            className="qianniu-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qianniu-modal-head">
              <div>
                <h2>打单回调密钥已签发 · {issuedKeyModal.supplierName}</h2>
                <p>为保障安全，明文密钥仅本次弹窗展示一次，关闭后无法再次查看</p>
              </div>
            </div>
            <div className="qianniu-modal-body">
              <div className="api-key-card">
                <div className="api-key-row">
                  <div>
                    <span>请求头 X-Supplier-Id</span>
                    <code>{issuedKeyModal.supplierId}</code>
                  </div>
                  <button
                    type="button"
                    className="copy-action-btn"
                    onClick={() =>
                      void handleCopyKeyField("id", issuedKeyModal.supplierId)
                    }
                  >
                    {copiedField === "id" ? "已复制" : "复制 ID"}
                  </button>
                </div>
                <div className="api-key-row">
                  <div>
                    <span>请求头 X-Supplier-Key</span>
                    <code>{issuedKeyModal.apiKey}</code>
                  </div>
                  <button
                    type="button"
                    className="copy-action-btn"
                    onClick={() =>
                      void handleCopyKeyField("key", issuedKeyModal.apiKey)
                    }
                  >
                    {copiedField === "key" ? "已复制" : "复制密钥"}
                  </button>
                </div>
              </div>
            </div>
            <div className="qianniu-modal-foot">
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() =>
                  void handleCopyKeyField(
                    "headers",
                    `X-Supplier-Id: ${issuedKeyModal.supplierId}\nX-Supplier-Key: ${issuedKeyModal.apiKey}`,
                  )
                }
              >
                {copiedField === "headers"
                  ? "已复制完整请求头"
                  : "一键复制完整请求头"}
              </button>
              <button
                type="button"
                className="supplier-primary-button"
                onClick={() => setIssuedKeyModal(null)}
              >
                我已妥善保存，关闭窗口
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
