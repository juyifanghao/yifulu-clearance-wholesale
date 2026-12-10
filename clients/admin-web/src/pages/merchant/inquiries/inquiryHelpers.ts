import { parseIsoTimestampMs } from "../../../domain/clearanceValidity";
import { formatShanghaiDate, formatShanghaiDateTime } from "../../../domain/dateTime";
import { centsToYuanInput, parseYuanToCents } from "../../../domain/money";
import type { MerchantAppointmentItem } from "../../../queries/merchantQueries";
import type { Product, Quote } from "../../../types";
import { downloadCsvFile } from "../../../utils/csv";

export type InquiryScene = "quotes" | "appointments";
export type InquiryTab = "WAIT" | "QUOTED" | "DEAL" | "CLOSED";
export type AppointmentTab = "ALL" | "REQUESTED" | "CONFIRMED" | "DECLINED";

export const VALIDITY_PRESETS: Array<{ label: string; hours: number }> = [
  { label: "24小时", hours: 24 },
  { label: "3天", hours: 72 },
  { label: "7天", hours: 168 },
];

export const APPOINTMENT_ACCEPT_PRESETS = [
  "已安排仓管接待，请携带身份证件准时到场",
  "现场已预留看货通道，支持通电验机与清点数量",
  "到场前 30 分钟可致电门店负责人协助指引车位",
];

export const APPOINTMENT_DECLINE_PRESETS = [
  "该时段仓库盘点，建议改约次日上午 10:00",
  "本批次正在整仓移库，建议顺延 1 个工作日到场看货",
  "所约时段接待已满，请重新提交其他时段预约",
];

export const APPOINTMENT_STATE_META: Record<
  string,
  {
    label: string;
    tone: "orange" | "green" | "red" | "gray";
    tab: Exclude<AppointmentTab, "ALL">;
  }
> = {
  REQUESTED: { label: "待确认接待", tone: "orange", tab: "REQUESTED" },
  ACCEPTED: { label: "已确认接待", tone: "green", tab: "CONFIRMED" },
  CONFIRMED: { label: "已确认接待", tone: "green", tab: "CONFIRMED" },
  DECLINED: { label: "已婉拒改期", tone: "red", tab: "DECLINED" },
  CANCELLED: { label: "已取消", tone: "gray", tab: "DECLINED" },
};

export const tabForQuoteStatus = (status: Quote["status"]): InquiryTab => {
  if (status === "待回复") return "WAIT";
  if (status === "已报价") return "QUOTED";
  if (status === "已接受") return "DEAL";
  return "CLOSED";
};

export const quoteStatusTone = (status: Quote["status"]) => {
  if (status === "待回复") return "orange";
  if (status === "已报价") return "green";
  if (status === "已接受") return "blue";
  return "gray";
};

export const quoteVisualProduct = (
  quote: Quote,
  products: ReadonlyArray<Product>,
  merchantName?: string,
): Product => {
  const matched = products.find(
    (product) =>
      product.id === quote.lotId ||
      product.title.includes(quote.product) ||
      quote.product.includes(product.title),
  );
  if (matched) return matched;
  return {
    id: quote.id,
    title: quote.product,
    mode: "clearance",
    status: "PUBLISHED",
    merchantId: quote.merchantId ?? "m-001",
    merchantName: merchantName || "当前商家",
    category: "清仓物资",
    price: quote.target,
    stock: quote.quantity,
    sold: 0,
    updatedAt: "—",
    cover: "询",
    accent: "steel",
  };
};

export const formatAppointmentTime = (iso: string): string =>
  formatShanghaiDateTime(iso) || "—";

export function computeQuoteCounts(
  resolvedQuotes: ReadonlyArray<Quote>,
): Record<InquiryTab, number> {
  return {
    WAIT: resolvedQuotes.filter((q) => tabForQuoteStatus(q.status) === "WAIT")
      .length,
    QUOTED: resolvedQuotes.filter(
      (q) => tabForQuoteStatus(q.status) === "QUOTED",
    ).length,
    DEAL: resolvedQuotes.filter((q) => tabForQuoteStatus(q.status) === "DEAL")
      .length,
    CLOSED: resolvedQuotes.filter(
      (q) => tabForQuoteStatus(q.status) === "CLOSED",
    ).length,
  };
}

export function computeAppointmentCounts(
  appointments: ReadonlyArray<MerchantAppointmentItem>,
): Record<AppointmentTab, number> {
  const res: Record<AppointmentTab, number> = {
    ALL: appointments.length,
    REQUESTED: 0,
    CONFIRMED: 0,
    DECLINED: 0,
  };
  for (const apt of appointments) {
    const meta =
      APPOINTMENT_STATE_META[apt.state] ?? APPOINTMENT_STATE_META.REQUESTED;
    res[meta.tab] += 1;
  }
  return res;
}

export function filterQuotes(
  resolvedQuotes: ReadonlyArray<Quote>,
  tab: InquiryTab,
  query: string,
): Quote[] {
  const trimmed = query.trim().toLowerCase();
  return resolvedQuotes.filter((quote) => {
    if (tabForQuoteStatus(quote.status) !== tab) return false;
    if (
      query &&
      !`${quote.id}${quote.buyer}${quote.product}${quote.message ?? ""}`
        .toLowerCase()
        .includes(trimmed)
    ) {
      return false;
    }
    return true;
  });
}

export function filterAppointments(
  appointments: ReadonlyArray<MerchantAppointmentItem>,
  aptTab: AppointmentTab,
  query: string,
): MerchantAppointmentItem[] {
  const trimmed = query.trim().toLowerCase();
  return appointments.filter((apt) => {
    const meta =
      APPOINTMENT_STATE_META[apt.state] ?? APPOINTMENT_STATE_META.REQUESTED;
    if (aptTab !== "ALL" && meta.tab !== aptTab) return false;
    if (query) {
      const hay = `${apt.id}${apt.lotId}${apt.lotTitle}${apt.buyerDisplay}${apt.message}${apt.reply}`;
      if (!hay.toLowerCase().includes(trimmed)) return false;
    }
    return true;
  });
}

export function countExpiringSoonQuotes(
  resolvedQuotes: ReadonlyArray<Quote>,
  nowMs: number,
): number {
  return resolvedQuotes.filter((quote) => {
    if (quote.status !== "已报价" && quote.status !== "待回复") return false;
    const end =
      parseIsoTimestampMs(quote.expiresAtIso) ??
      parseIsoTimestampMs(quote.expires.replace(" ", "T"));
    return end !== null && end > nowMs && end - nowMs <= 48 * 3600_000;
  }).length;
}

export const exportQuotesCsv = (quotes: ReadonlyArray<Quote>) => {
  const headers = [
    "询价编号",
    "采购客户",
    "商品",
    "数量",
    "期望/报价单价",
    "状态",
    "截止时间",
  ];
  const rows = quotes.map((quote) => [
    quote.id,
    quote.buyer,
    quote.product,
    quote.quantity,
    quote.target > 0
      ? centsToYuanInput(parseYuanToCents(quote.target) ?? 0)
      : "待议价",
    quote.status,
    quote.expires,
  ]);
  downloadCsvFile(`清仓议价单-${formatShanghaiDate()}.csv`, headers, rows);
};

export const exportAppointmentsCsv = (
  items: ReadonlyArray<MerchantAppointmentItem>,
) => {
  const headers = [
    "预约编号",
    "清仓批次号",
    "清仓物资名称",
    "预约客户与电话",
    "期望看货时间",
    "预约备注",
    "接待状态",
    "商家回复",
  ];
  const rows = items.map((item) => {
    const meta =
      APPOINTMENT_STATE_META[item.state] ?? APPOINTMENT_STATE_META.REQUESTED;
    return [
      item.id,
      item.lotId,
      item.lotTitle,
      item.buyerDisplay,
      formatAppointmentTime(item.requestedAt),
      item.message,
      meta.label,
      item.reply,
    ];
  });
  downloadCsvFile(`实地看货预约-${formatShanghaiDate()}.csv`, headers, rows);
};
