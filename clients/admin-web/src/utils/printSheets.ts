import { formatShanghaiDate, formatShanghaiDateTime } from "../domain/dateTime";
import { formatMoneyFromCents } from "../domain/money";
import { BRAND } from "../generated/brand";
import { downloadCsvFile } from "./csv";

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function openPrintableHtml(title: string, bodyHtml: string): boolean {
  if (typeof window === "undefined") return false;
  const popup = window.open("", "_blank", "noopener,noreferrer,width=980,height=760");
  const fullHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: #111827; font-size: 12px; line-height: 1.5; margin: 0; padding: 16px; }
    h1 { font-size: 18px; margin: 0 0 6px; }
    h2 { font-size: 14px; margin: 16px 0 8px; border-left: 3px solid #1677ff; padding-left: 8px; }
    .meta { color: #6b7280; margin-bottom: 12px; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-weight: 600; }
    .num { text-align: right; white-space: nowrap; }
    .sign-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 24px; padding-top: 12px; border-top: 1px dashed #9ca3af; }
    .print-bar { margin-bottom: 14px; display: flex; justify-content: flex-end; gap: 8px; }
    @media print { .print-bar { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button onclick="window.print()" style="padding:6px 14px;background:#1677ff;color:#fff;border:none;border-radius:6px;cursor:pointer;">立即打印 / 导出 PDF</button>
  </div>
  ${bodyHtml}
</body>
</html>`;
  if (!popup) {
    window.print?.();
    return false;
  }
  popup.document.open();
  popup.document.write(fullHtml);
  popup.document.close();
  popup.focus();
  return true;
}

export interface PickingSheetOrderRow {
  refId: string;
  orderId: string;
  receiver: string;
  phone?: string;
  address?: string;
  lines: Array<{
    title: string;
    skuCode?: string;
    qty: number;
  }>;
}

/** Top 10：合并拣货单（汇总 SKU 拣货总表 + 逐单复核装包明细，可直接 A4 打印）。 */
export function printMergedPickingSheet(
  heading: string,
  rows: PickingSheetOrderRow[],
): boolean {
  const skuTotals = new Map<string, { title: string; skuCode: string; qty: number }>();
  for (const row of rows) {
    for (const line of row.lines) {
      if (line.qty <= 0) continue;
      const key = `${line.skuCode ?? ""}::${line.title}`;
      const existing = skuTotals.get(key);
      if (existing) {
        existing.qty += line.qty;
      } else {
        skuTotals.set(key, {
          title: line.title,
          skuCode: line.skuCode ?? "—",
          qty: line.qty,
        });
      }
    }
  }
  const summaryRows = Array.from(skuTotals.values())
    .sort((a, b) => b.qty - a.qty)
    .map(
      (item, idx) =>
        `<tr><td>${idx + 1}</td><td>${escapeHtml(item.skuCode)}</td><td>${escapeHtml(item.title)}</td><td class="num"><strong>${item.qty}</strong></td><td>□ 已齐货</td></tr>`,
    )
    .join("");
  const detailRows = rows
    .map((row, idx) => {
      const itemsHtml = row.lines
        .filter((l) => l.qty > 0)
        .map(
          (l) =>
            `<div>${escapeHtml(l.title)}${l.skuCode ? `（${escapeHtml(l.skuCode)}）` : ""} × <strong>${l.qty}</strong></div>`,
        )
        .join("");
      return `<tr>
        <td>${idx + 1}</td>
        <td><div>${escapeHtml(row.refId)}</div><div style="color:#6b7280">订单 ${escapeHtml(row.orderId)}</div></td>
        <td><div>${escapeHtml(row.receiver)} ${escapeHtml(row.phone ?? "")}</div><div style="color:#4b5563">${escapeHtml(row.address ?? "自提/待补地址")}</div></td>
        <td>${itemsHtml || "—"}</td>
        <td>□ 已封箱</td>
      </tr>`;
    })
    .join("");

  const html = `
    <h1>${escapeHtml(heading)}</h1>
    <div class="meta">打印时间：${escapeHtml(formatShanghaiDateTime(new Date().toISOString(), true))} · 合并单数：${rows.length} 单</div>
    <h2>一、货位合并拣货汇总</h2>
    <table>
      <thead><tr><th style="width:40px">#</th><th style="width:140px">货号/SKU</th><th>商品名称</th><th class="num" style="width:88px">总拣货量</th><th style="width:84px">复核</th></tr></thead>
      <tbody>${summaryRows || '<tr><td colspan="5">暂无待拣货商品</td></tr>'}</tbody>
    </table>
    <h2>二、逐单装包核对明细</h2>
    <table>
      <thead><tr><th style="width:40px">#</th><th style="width:165px">派单 / 订单号</th><th style="width:220px">收件人及地址</th><th>装包商品明细</th><th style="width:76px">核对</th></tr></thead>
      <tbody>${detailRows || '<tr><td colspan="5">暂无待发单据</td></tr>'}</tbody>
    </table>
    <div class="sign-grid">
      <div>拣货员签字：______________</div>
      <div>复核装箱人：______________</div>
      <div>交接日期：${escapeHtml(formatShanghaiDate())}</div>
    </div>
  `;
  return openPrintableHtml(heading, html);
}

export interface BudgetApprovalRow {
  merchantName: string;
  title: string;
  specText: string;
  qty: number;
  unitCents: number;
  subtotalCents: number;
  freightHint?: string;
}

/** Top 10：采购预算报批单（不锁库，纯前端 A4 打印，便于老板/财务签批后再付款）。 */
export function printProcurementBudgetSheet(
  rows: BudgetApprovalRow[],
  buyerLabel: string,
): boolean {
  const totalCents = rows.reduce((sum, r) => sum + r.subtotalCents, 0);
  const bodyRows = rows
    .map(
      (r, idx) => `<tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(r.merchantName)}</td>
        <td><div><strong>${escapeHtml(r.title)}</strong></div><div style="color:#6b7280">${escapeHtml(r.specText)}</div></td>
        <td class="num">${r.qty}</td>
        <td class="num">${escapeHtml(formatMoneyFromCents(r.unitCents))}</td>
        <td class="num"><strong>${escapeHtml(formatMoneyFromCents(r.subtotalCents))}</strong></td>
        <td>${escapeHtml(r.freightHint ?? "以结算页核定为准")}</td>
      </tr>`,
    )
    .join("");
  const html = `
    <h1>${BRAND.brandName}采购预算报批单（不锁库存）</h1>
    <div class="meta">制单人：${escapeHtml(buyerLabel || "采购员")} · 制单时间：${escapeHtml(formatShanghaiDateTime(new Date().toISOString(), true))} · 声明：本单仅用于内部比价与审批，不占用平台库存，实际成交价格及运费以正式下单结算页为准。</div>
    <table>
      <thead>
        <tr>
          <th style="width:36px">#</th>
          <th style="width:130px">供货主体</th>
          <th>商品名称及规格</th>
          <th class="num" style="width:68px">数量</th>
          <th class="num" style="width:88px">预估单价</th>
          <th class="num" style="width:96px">货款小计</th>
          <th style="width:120px">运费说明</th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
      <tfoot>
        <tr>
          <td colspan="5" class="num"><strong>预计货款合计（不含到付/待报价运费）</strong></td>
          <td class="num"><strong>${escapeHtml(formatMoneyFromCents(totalCents))}</strong></td>
          <td></td>
        </tr>
      </tfoot>
    </table>
    <div class="sign-grid">
      <div>采购申请：______________</div>
      <div>财务复核：______________</div>
      <div>审批拍板：______________</div>
    </div>
  `;
  return openPrintableHtml(`${BRAND.brandName}采购预算报批单`, html);
}

export interface ParsedWaybillCsvRow {
  lineNo: number;
  targetId: string;
  carrier: string;
  trackingNo: string;
}

/** 解析批量运单导入 CSV/TSV（支持“单号,快递公司,运单号”三列，自动跳过表头与空行）。 */
export function parseBatchWaybillCsv(rawText: string): ParsedWaybillCsvRow[] {
  const cleaned = rawText.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/);
  const rows: ParsedWaybillCsvRow[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const delimiter = line.includes("\t") ? "\t" : ",";
    const cols = line
      .split(delimiter)
      .map((cell) => cell.trim().replace(/^"(.*)"$/, "$1").trim());
    if (cols.length < 3) continue;
    const firstLower = cols[0].toLowerCase();
    if (
      i === 0 &&
      (firstLower.includes("id") ||
        cols[0].includes("单号") ||
        cols[0].includes("派单") ||
        cols[0].includes("订单"))
    ) {
      continue;
    }
    const [targetId, carrier, trackingNo] = cols;
    if (!targetId || !carrier || !trackingNo) continue;
    rows.push({
      lineNo: i + 1,
      targetId,
      carrier,
      trackingNo,
    });
  }
  return rows;
}

export function downloadBatchWaybillTemplate(mode: "dispatch" | "order"): void {
  const header =
    mode === "dispatch"
      ? ["派单号(dispatchId)", "快递公司", "运单号"]
      : ["订单号(orderId)", "快递公司", "运单号"];
  const sample =
    mode === "dispatch"
      ? [["dsp_示例派单号", "顺丰速运", "SF1234567890"]]
      : [["ord_示例订单号", "顺丰速运", "SF1234567890"]];
  downloadCsvFile(
    mode === "dispatch" ? "代发批量运单导入模板.csv" : "商家批量运单导入模板.csv",
    header,
    sample,
  );
}
