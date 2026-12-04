import { InvoiceHistory } from "../../../components/InvoiceHistory";
import { CopyTextButton } from "../../../components/Overlays";
import { CopyId } from "../../../components/ui";
import { formatShanghaiDateTime } from "../../../constants/domainLabels";
import { describeInvoiceSummary } from "../../../domain/invoicePresentation";
import { formatMoneyFromCents } from "../../../domain/money";
import { api } from "../../../services/api";
import type { PlatformInvoiceItem } from "../../../types";

export function InvoiceSummaryCards({
  item,
  isSpecial,
  showHistory,
  onOpenEvidencePdf,
}: {
  item: PlatformInvoiceItem;
  isSpecial: boolean;
  showHistory: boolean;
  onOpenEvidencePdf: (evidenceId: string, label: string) => Promise<void>;
}) {
  const hasArchiveInfo = Boolean(
    item.invoiceNo ||
      item.redFlushInvoiceNo ||
      item.redFlushReason ||
      item.rejectReason,
  );
  const modalDocSummary = hasArchiveInfo ? describeInvoiceSummary(item) : null;

  return (
    <>
      <dl className="detail-kv-grid">
        <div>
          <dt>关联自营订单</dt>
          <dd>
            <CopyId id={item.orderId} />
          </dd>
        </div>
        <div>
          <dt>可开票金额</dt>
          <dd>
            <strong className="price-text">
              {formatMoneyFromCents(item.amountCents)}
            </strong>
          </dd>
        </div>
        <div>
          <dt>发票票种</dt>
          <dd>
            <span className={`invoice-type-pill ${isSpecial ? "is-special" : ""}`}>
              {isSpecial ? "增值税专用发票" : "增值税普通发票"}
            </span>
          </dd>
        </div>
        <div>
          <dt>接收电子邮箱</dt>
          <dd className="copyable-field-row">
            <span>{item.email || "未填写邮箱"}</span>
            <CopyTextButton value={item.email} />
          </dd>
        </div>
        <div className="full">
          <dt>发票抬头名称</dt>
          <dd className="copyable-field-row">
            <b>{item.title}</b>
            <CopyTextButton value={item.title} label="复制抬头" />
          </dd>
        </div>
        <div className="full">
          <dt>税号</dt>
          <dd className="copyable-field-row">
            <b>{item.taxId || "个人抬头无税号"}</b>
            <CopyTextButton value={item.taxId} label="复制税号" />
          </dd>
        </div>
      </dl>

      {(isSpecial ||
        item.bankName ||
        item.bankAccount ||
        item.registerAddress ||
        item.registerPhone) && (
        <div className="special-vat-box mt-14">
          <div className="special-vat-head">
            <b>专票开票信息</b>
          </div>
          <dl className="detail-kv-grid">
            <div>
              <dt>开户银行</dt>
              <dd className="copyable-field-row">
                <span>{item.bankName || "—"}</span>
                <CopyTextButton value={item.bankName} />
              </dd>
            </div>
            <div>
              <dt>银行账号</dt>
              <dd className="copyable-field-row">
                <span>{item.bankAccount || "—"}</span>
                <CopyTextButton value={item.bankAccount} />
              </dd>
            </div>
            <div>
              <dt>企业注册地址</dt>
              <dd className="copyable-field-row">
                <span>{item.registerAddress || "—"}</span>
                <CopyTextButton value={item.registerAddress} />
              </dd>
            </div>
            <div>
              <dt>企业注册电话</dt>
              <dd className="copyable-field-row">
                <span>{item.registerPhone || "—"}</span>
                <CopyTextButton value={item.registerPhone} />
              </dd>
            </div>
          </dl>
        </div>
      )}

      {showHistory &&
        (item.invoiceNo ||
          item.redFlushInvoiceNo ||
          Boolean(item.history?.length)) && (
          <InvoiceHistory
            key={item.id + ":" + item.version}
            load={() => api.resource<PlatformInvoiceItem>("invoices", item.id)}
            download={onOpenEvidencePdf}
            currentState={item.state}
            currentInvoiceNo={item.invoiceNo}
          />
        )}

      {modalDocSummary && (
        <div className="drawer-sub-section mt-14">
          <div className="form-section-title">开具与红冲归档记录</div>
          <dl className="detail-kv-grid">
            {item.invoiceNo && (
              <div>
                <dt>{modalDocSummary.currentBlueLabel}</dt>
                <dd className="copyable-field-row">
                  <b>{item.invoiceNo}</b>
                  <CopyTextButton value={item.invoiceNo} />
                </dd>
              </div>
            )}
            {item.redFlushInvoiceNo && (
              <div>
                <dt>{modalDocSummary.financeRedFlushDetailTerm}</dt>
                <dd className="copyable-field-row">
                  <b>{item.redFlushInvoiceNo}</b>
                  <CopyTextButton value={item.redFlushInvoiceNo} />
                </dd>
              </div>
            )}
            {item.redFlushedAt && (
              <div>
                <dt>
                  {modalDocSummary.isHistoricalRedFlush
                    ? "历史红冲登记时间"
                    : "红冲登记时间"}
                </dt>
                <dd>{formatShanghaiDateTime(item.redFlushedAt)}</dd>
              </div>
            )}
            {item.redFlushReason && (
              <div className="full">
                <dt>
                  {modalDocSummary.isHistoricalRedFlush
                    ? "历史红冲触发原因"
                    : "红冲触发原因"}
                </dt>
                <dd>{item.redFlushReason}</dd>
              </div>
            )}
            {item.rejectReason && (
              <div className="full">
                <dt>最近驳回原因</dt>
                <dd>{item.rejectReason}</dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </>
  );
}
