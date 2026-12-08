import { describeInvoiceHistoryDocument } from "../domain/invoicePresentation";
import { centsToYuanInput } from "../domain/money";
import { useState } from "react";
import type { ReadResponsesInvoiceDocument } from "../generated/contracts";

type Props = {
  load: () => Promise<{ history?: ReadResponsesInvoiceDocument[] }>;
  download: (id: string, label: string) => Promise<void>;
  currentState?: string | null;
  currentInvoiceNo?: string | null;
};

export function InvoiceHistory({ load, download, currentState, currentInvoiceNo }: Props) {
  const [documents, setDocuments] = useState<ReadResponsesInvoiceDocument[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function act(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "票据读取失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="invoice-history">
      <button
        type="button"
        className="invoice-history-toggle"
        aria-expanded={Boolean(documents)}
        disabled={busy}
        onClick={() =>
          documents
            ? setDocuments(undefined)
            : void act(async () => setDocuments((await load()).history ?? []))
        }
      >
        {documents ? "收起票据历史" : "查看票据历史"}
      </button>
      {documents && documents.length > 0 && (
        <div className="invoice-history-list">
          {documents.map((doc, index) => {
            const view = describeInvoiceHistoryDocument(doc, documents, {
              state: currentState,
              invoiceNo: currentInvoiceNo,
            });
            return (
              <div
                className="invoice-history-item"
                key={doc.evidenceId ?? `${doc.number ?? "doc"}-${index}`}
              >
                <span className="invoice-history-item-meta">
                  {view.headline}
                  {doc.amountCents == null
                    ? " · 金额待核"
                    : ` · ¥${centsToYuanInput(doc.amountCents)}`}
                </span>
                {doc.evidenceId && (
                  <button
                    type="button"
                    className="invoice-history-pdf-btn"
                    disabled={busy}
                    onClick={() =>
                      void act(() => download(doc.evidenceId, doc.number))
                    }
                  >
                    查看 PDF
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {documents?.length === 0 && (
        <span className="invoice-history-empty">暂无历史票据</span>
      )}
      {error && (
        <span className="invoice-history-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
