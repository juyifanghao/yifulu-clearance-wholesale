import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Input,
  InputNumber,
  Modal,
  Row,
  Space,
  Switch,
  Table,
  Tag,
  type TableProps,
} from "antd";
import { formatShanghaiDate } from "../../../domain/dateTime";
import { centsToYuan } from "../../../domain/money";
import type { MerchantTaxPolicyDTO } from "../../../generated/contracts";
import {
  formatMerchantClientError,
  type MerchantQualificationView,
  useMerchantIssueInvoiceMutation,
  useMerchantMarkRedFlushedMutation,
  useMerchantRejectInvoiceMutation,
  useSaveMerchantTaxPolicyMutation,
} from "../../../queries/merchantQueries";
import { api } from "../../../services/api";
import type { PlatformInvoiceItem, ToastMessage } from "../../../types";
import { money } from "../../../utils/format";

export interface MerchantReadinessBannerProps {
  qualification: MerchantQualificationView | null | undefined;
}

const READINESS_META: Record<
  string,
  { type: "success" | "warning" | "error" | "info"; title: string; badge: string }
> = {
  READY_FOR_TRADE: {
    type: "success",
    title: "店铺经营就绪，可正常接单与收款",
    badge: "经营就绪",
  },
  APPROVED_PENDING_PAYEE: {
    type: "warning",
    title: "资质已过审，待配置合规收款通道",
    badge: "待配收款",
  },
  PAYEE_SUSPENDED: {
    type: "error",
    title: "收款通道异常或已熔断，当前暂停新单收款",
    badge: "收款熔断",
  },
  APPLIED: {
    type: "info",
    title: "入驻资质审核中",
    badge: "待审核",
  },
  REJECTED: {
    type: "error",
    title: "入驻申请已驳回，请修正资质后重新提交",
    badge: "已驳回",
  },
  SUSPENDED: {
    type: "warning",
    title: "店铺当前处于暂停经营状态",
    badge: "暂停经营",
  },
};

export function MerchantReadinessBanner({
  qualification,
}: MerchantReadinessBannerProps) {
  if (!qualification) return null;
  const meta =
    READINESS_META[qualification.readinessState] ?? READINESS_META.APPLIED;
  const missing = qualification.readinessMissingItems ?? [];

  return (
    <Alert
      type={meta.type}
      showIcon
      title={
        <Space size={8} wrap>
          <span>{meta.title}</span>
          <Tag
            color={
              meta.type === "success"
                ? "green"
                : meta.type === "error"
                  ? "red"
                  : meta.type === "warning"
                    ? "orange"
                    : "blue"
            }
            variant="filled"
          >
            {meta.badge}
          </Tag>
        </Space>
      }
      description={
        missing.length > 0
          ? `待办项：${missing.join("；")}`
          : qualification.taxPolicy.supportedInvoiceTypes.length > 0
            ? `已启用线上电子开票（${qualification.taxPolicy.supportedInvoiceTypes.map((t) => (t === "SPECIAL" ? "增值税专票" : "增值税普票")).join(" / ")}），承诺 ${qualification.taxPolicy.issueLeadDays} 个工作日内开具。`
            : "当前尚未开启线上电子开票，买家下单前将在商品与店铺页看到“暂不支持线上电子开票”披露。"
      }
    />
  );
}

export interface MerchantTaxAndInvoicePanelProps {
  liveUserId?: string;
  merchantId: string;
  qualification: MerchantQualificationView | null | undefined;
  invoices: PlatformInvoiceItem[];
  invoicesLoading?: boolean;
  canEditShop: boolean;
  canManageInvoices: boolean;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

type MerchantInvoiceActionMode = "issue" | "reject" | "redFlush";

interface MerchantInvoiceModalState {
  mode: MerchantInvoiceActionMode;
  item: PlatformInvoiceItem;
}

function invoiceStateLabel(inv: PlatformInvoiceItem): {
  label: string;
  color: string;
} {
  if (inv.redAmountVerificationRequired) {
    return { label: "红冲金额待核", color: "orange" };
  }
  switch (inv.state) {
    case "REQUESTED":
      return { label: "待开票", color: "orange" };
    case "ISSUED":
      return { label: "已开票", color: "green" };
    case "REJECTED":
      return { label: "已驳回", color: "default" };
    case "RED_FLUSH_REQUIRED":
      return { label: "待红冲", color: "red" };
    case "RED_FLUSH_PENDING_VERIFICATION":
      return { label: "红冲待核验", color: "orange" };
    case "RED_FLUSHED":
      return { label: "已红冲", color: "default" };
    default:
      return { label: inv.state, color: "default" };
  }
}

/**
 * 商家工作台税票政策设置与入驻商家直开待开票处理面板。
 */
export function MerchantTaxAndInvoicePanel({
  liveUserId,
  merchantId,
  qualification,
  invoices,
  invoicesLoading = false,
  canEditShop,
  canManageInvoices,
  onNotify,
}: MerchantTaxAndInvoicePanelProps) {
  const initialPolicy: MerchantTaxPolicyDTO = useMemo(
    () =>
      qualification?.taxPolicy ?? {
        supportedInvoiceTypes:
          qualification?.sellerType === "SELF_OPERATED"
            ? ["NORMAL", "SPECIAL"]
            : [],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
    [qualification],
  );

  const [supportedTypes, setSupportedTypes] = useState<string[]>(
    initialPolicy.supportedInvoiceTypes,
  );
  const [priceTaxInclusive, setPriceTaxInclusive] = useState(
    initialPolicy.priceTaxInclusive,
  );
  const [freightInvoicable, setFreightInvoicable] = useState(
    initialPolicy.freightInvoicable,
  );
  const [issueLeadDays, setIssueLeadDays] = useState(
    initialPolicy.issueLeadDays,
  );

  useEffect(() => {
    setSupportedTypes(initialPolicy.supportedInvoiceTypes);
    setPriceTaxInclusive(initialPolicy.priceTaxInclusive);
    setFreightInvoicable(initialPolicy.freightInvoicable);
    setIssueLeadDays(initialPolicy.issueLeadDays);
  }, [initialPolicy]);

  const saveTaxPolicyMutation = useSaveMerchantTaxPolicyMutation(
    liveUserId,
    merchantId,
  );
  const issueMutation = useMerchantIssueInvoiceMutation(liveUserId, merchantId);
  const rejectMutation = useMerchantRejectInvoiceMutation(
    liveUserId,
    merchantId,
  );
  const redFlushMutation = useMerchantMarkRedFlushedMutation(
    liveUserId,
    merchantId,
  );

  const [modalState, setModalState] =
    useState<MerchantInvoiceModalState | null>(null);
  const [invoiceNoInput, setInvoiceNoInput] = useState("");
  const [rejectReasonInput, setRejectReasonInput] = useState("");
  const [uploadedEvidenceId, setUploadedEvidenceId] = useState("");
  const [uploadingPdf, setUploadingPdf] = useState(false);

  const isSelfOperated = qualification?.sellerType === "SELF_OPERATED";

  const handleSaveTaxPolicy = async () => {
    if (!merchantId) return;
    if (isSelfOperated && supportedTypes.length === 0) {
      onNotify?.("自营店铺须至少支持一种线上电子发票类型", "warning");
      return;
    }
    try {
      await saveTaxPolicyMutation.submitAsync({
        merchantId,
        supportedInvoiceTypes: supportedTypes,
        priceTaxInclusive,
        freightInvoicable,
        issueLeadDays: Math.max(1, Math.min(90, Number(issueLeadDays) || 7)),
      });
      onNotify?.("店铺税票政策已保存并同步对外披露", "success");
    } catch (cause) {
      onNotify?.(
        formatMerchantClientError(cause, "保存店铺税票政策失败，请稍后重试"),
        "warning",
      );
    }
  };

  const openModal = (
    mode: MerchantInvoiceActionMode,
    item: PlatformInvoiceItem,
  ) => {
    const day = formatShanghaiDate().replace(/-/g, "");
    setModalState({ mode, item });
    setUploadedEvidenceId(
      mode === "redFlush" ? (item.redFlushEvidenceId ?? "") : "",
    );
    setRejectReasonInput("");
    if (mode === "issue") {
      setInvoiceNoInput(`MER-${day}-${item.orderId.slice(-6)}`);
    } else if (mode === "redFlush") {
      setInvoiceNoInput(
        item.redFlushInvoiceNo || `MRED-${day}-${item.orderId.slice(-6)}`,
      );
    } else {
      setInvoiceNoInput("");
    }
  };

  const handleUploadInvoicePdf = async (file: File) => {
    setUploadingPdf(true);
    try {
      const uploaded = await api.uploadEvidence(file, "INVOICE");
      setUploadedEvidenceId(uploaded.id);
      onNotify?.("电子发票 PDF 上传成功", "success");
    } catch (cause) {
      onNotify?.(
        formatMerchantClientError(cause, "电子发票 PDF 上传失败"),
        "warning",
      );
    } finally {
      setUploadingPdf(false);
    }
  };

  const modalBusy =
    issueMutation.isPending ||
    rejectMutation.isPending ||
    redFlushMutation.isPending ||
    uploadingPdf;

  const handleSubmitModal = async () => {
    if (!modalState || uploadingPdf) return;
    const { mode, item } = modalState;
    try {
      if (mode === "issue") {
        if (!invoiceNoInput.trim() || !uploadedEvidenceId.trim()) {
          onNotify?.("请填写发票号码并上传电子发票 PDF", "warning");
          return;
        }
        await issueMutation.submitAsync({
          invoiceId: item.id,
          invoiceNo: invoiceNoInput.trim(),
          evidenceId: uploadedEvidenceId.trim(),
        });
        onNotify?.("商家电子蓝票已开具", "success");
      } else if (mode === "reject") {
        if (!rejectReasonInput.trim()) {
          onNotify?.("请填写驳回原因", "warning");
          return;
        }
        await rejectMutation.submitAsync({
          invoiceId: item.id,
          reason: rejectReasonInput.trim(),
        });
        onNotify?.("已驳回该开票申请", "info");
      } else {
        if (!invoiceNoInput.trim()) {
          onNotify?.("请填写红字发票号码", "warning");
          return;
        }
        await redFlushMutation.submitAsync({
          invoiceId: item.id,
          redFlushInvoiceNo: invoiceNoInput.trim(),
          redFlushEvidenceId: uploadedEvidenceId.trim() || undefined,
          actualRedAmountCents: item.amountCents,
        });
        onNotify?.("商家红字发票已完成登记核销", "success");
      }
      setModalState(null);
    } catch (cause) {
      onNotify?.(
        formatMerchantClientError(cause, "发票处理失败，请刷新核实后重试"),
        "warning",
      );
    }
  };

  const merchantDirectInvoices = useMemo(
    () =>
      invoices.filter(
        (inv) =>
          inv.issuerMode === "MERCHANT_DIRECT" ||
          (!isSelfOperated && inv.merchantId === merchantId),
      ),
    [invoices, isSelfOperated, merchantId],
  );

  const pendingActionCount = useMemo(
    () =>
      merchantDirectInvoices.filter(
        (inv) =>
          inv.state === "REQUESTED" ||
          inv.state === "RED_FLUSH_REQUIRED" ||
          inv.state === "RED_FLUSH_PENDING_VERIFICATION" ||
          Boolean(inv.redAmountVerificationRequired),
      ).length,
    [merchantDirectInvoices],
  );

  const invoiceColumns: TableProps<PlatformInvoiceItem>["columns"] = [
    {
      title: "订单 / 抬头",
      key: "title",
      render: (_, inv) => (
        <div>
          <div className="font-medium text-ink-primary">{inv.title}</div>
          <div className="text-caption text-ink-muted">
            订单 {inv.orderId} ·{" "}
            {inv.invoiceType === "SPECIAL" ? "增值税专票" : "增值税普票"}
          </div>
        </div>
      ),
    },
    {
      title: "开票金额",
      dataIndex: "amountCents",
      key: "amountCents",
      align: "right",
      render: (cents: number) => <strong>{money(centsToYuan(cents))}</strong>,
    },
    {
      title: "状态",
      key: "state",
      render: (_, inv) => {
        const meta = invoiceStateLabel(inv);
        return (
          <Tag color={meta.color} variant="filled">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: "操作",
      key: "actions",
      render: (_, inv) => {
        const selfOrder = Boolean(liveUserId && inv.ownerId === liveUserId);
        const canIssue = inv.state === "REQUESTED" && !selfOrder;
        const canRedFlush =
          (inv.state === "RED_FLUSH_REQUIRED" ||
            inv.state === "RED_FLUSH_PENDING_VERIFICATION" ||
            Boolean(inv.redAmountVerificationRequired)) &&
          !selfOrder;
        return (
          <Space size={6} wrap>
            {canManageInvoices && canIssue && (
              <>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => openModal("issue", inv)}
                >
                  开具蓝票
                </Button>
                <Button
                  size="small"
                  onClick={() => openModal("reject", inv)}
                >
                  驳回
                </Button>
              </>
            )}
            {canManageInvoices && canRedFlush && (
              <Button
                size="small"
                danger
                onClick={() => openModal("redFlush", inv)}
              >
                登记红冲
              </Button>
            )}
            {selfOrder && (inv.state === "REQUESTED" || inv.state === "RED_FLUSH_REQUIRED") && (
              <span className="text-caption text-ink-muted">禁止自买自开</span>
            )}
          </Space>
        );
      },
    },
  ];

  if (!qualification && !canManageInvoices) return null;

  return (
    <Row gutter={[16, 16]}>
      {qualification && (
        <Col xs={24} xl={10}>
          <Card
            size="small"
            className="h-full border-line shadow-card"
            title="店铺税票政策设置"
            extra={
              <Tag color={supportedTypes.length > 0 ? "blue" : "default"}>
                {supportedTypes.length > 0 ? "已开通线上开票" : "未开通线上开票"}
              </Tag>
            }
          >
            <div className="space-y-3 text-dense">
              <div>
                <div className="mb-1.5 font-medium text-ink-primary">
                  支持开具票种
                </div>
                <Checkbox.Group
                  disabled={!canEditShop || saveTaxPolicyMutation.isPending}
                  value={supportedTypes}
                  onChange={(vals) => setSupportedTypes(vals.map(String))}
                  options={[
                    { label: "增值税普通发票", value: "NORMAL" },
                    { label: "增值税专用发票", value: "SPECIAL" },
                  ]}
                />
                {isSelfOperated && (
                  <div className="mt-1 text-caption text-ink-muted">
                    平台自营店铺须至少保持支持一种线上电子发票类型。
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink-secondary">商品报价是否含税</span>
                <Switch
                  checked={priceTaxInclusive}
                  disabled={!canEditShop || saveTaxPolicyMutation.isPending}
                  checkedChildren="含税"
                  unCheckedChildren="不含税"
                  onChange={setPriceTaxInclusive}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink-secondary">运费是否可一并开票</span>
                <Switch
                  checked={freightInvoicable}
                  disabled={!canEditShop || saveTaxPolicyMutation.isPending}
                  checkedChildren="可开票"
                  unCheckedChildren="不计入"
                  onChange={setFreightInvoicable}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink-secondary">承诺开票时效（工作日）</span>
                <InputNumber
                  min={1}
                  max={90}
                  value={issueLeadDays}
                  disabled={!canEditShop || saveTaxPolicyMutation.isPending}
                  onChange={(val) => setIssueLeadDays(Number(val) || 7)}
                />
              </div>

              {canEditShop && (
                <div className="pt-1">
                  <Button
                    type="primary"
                    loading={saveTaxPolicyMutation.isPending}
                    onClick={() => void handleSaveTaxPolicy()}
                  >
                    保存税票政策
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </Col>
      )}

      <Col xs={24} xl={qualification ? 14 : 24}>
        <Card
          size="small"
          className="h-full border-line shadow-card"
          title="入驻商家待开票与红冲处理"
          extra={
            <Tag color={pendingActionCount > 0 ? "orange" : "default"}>
              待处理 {pendingActionCount} 笔
            </Tag>
          }
        >
          {isSelfOperated ? (
            <div className="py-4 text-dense text-ink-muted">
              当前店铺为平台自营主体，订单发票统一由平台财务工作台执行双人复核开具与红冲。
            </div>
          ) : (
            <Table<PlatformInvoiceItem>
              size="small"
              rowKey="id"
              loading={invoicesLoading}
              pagination={{ pageSize: 5, hideOnSinglePage: true }}
              locale={{ emptyText: "暂无本店直开电子发票记录" }}
              columns={invoiceColumns}
              dataSource={merchantDirectInvoices}
              scroll={{ x: "max-content" }}
            />
          )}
        </Card>
      </Col>

      <Modal
        open={Boolean(modalState)}
        title={
          modalState?.mode === "issue"
            ? "商家开具电子蓝票"
            : modalState?.mode === "reject"
              ? "驳回开票申请"
              : "登记商家红字发票"
        }
        closable={!modalBusy}
        mask={{ closable: !modalBusy }}
        keyboard={!modalBusy}
        onCancel={() => {
          if (!modalBusy) setModalState(null);
        }}
        confirmLoading={
          issueMutation.isPending ||
          rejectMutation.isPending ||
          redFlushMutation.isPending
        }
        okButtonProps={{ disabled: uploadingPdf }}
        cancelButtonProps={{ disabled: modalBusy }}
        onOk={() => void handleSubmitModal()}
        okText="确认提交"
        cancelText="取消"
      >
        {modalState && (
          <div className="space-y-3 text-dense">
            <div className="rounded bg-canvas-subtle p-2.5 text-caption text-ink-secondary">
              订单：{modalState.item.orderId} · 抬头：{modalState.item.title} ·
              金额：{money(centsToYuan(modalState.item.amountCents))}
            </div>

            {modalState.mode === "reject" ? (
              <div>
                <div className="mb-1 font-medium">驳回原因 *</div>
                <Input.TextArea
                  rows={3}
                  value={rejectReasonInput}
                  onChange={(e) => setRejectReasonInput(e.target.value)}
                  placeholder="请说明需买家补充或更正的抬头/税号信息"
                />
              </div>
            ) : (
              <>
                <div>
                  <div className="mb-1 font-medium">
                    {modalState.mode === "issue" ? "蓝字发票号码 *" : "红字发票号码 *"}
                  </div>
                  <Input
                    value={invoiceNoInput}
                    onChange={(e) => setInvoiceNoInput(e.target.value)}
                    placeholder="请输入税务系统电子发票号码"
                  />
                </div>
                <div>
                  <div className="mb-1 font-medium">
                    上传电子发票 PDF{modalState.mode === "issue" ? " *" : "（建议上传）"}
                  </div>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    disabled={uploadingPdf}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadInvoicePdf(file);
                    }}
                  />
                  {uploadedEvidenceId && (
                    <div className="mt-1 font-mono text-caption text-status-success-ink">
                      已绑定凭证：{uploadedEvidenceId}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </Row>
  );
}
