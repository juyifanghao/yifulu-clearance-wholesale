import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileText } from "lucide-react";
import { describeInvoiceHistoryDocument } from "../domain/invoicePresentation";
import { centsToYuanInput } from "../domain/money";
import type { InvoiceDocumentResponseDTO } from "../generated/contracts";

type Props = {
  load: () => Promise<{ history?: InvoiceDocumentResponseDTO[] }>;
  download: (id: string, label: string) => Promise<void>;
  currentState?: string | null;
  currentInvoiceNo?: string | null;
  variant?: "console" | "storefront";
};

export function InvoiceHistory({
  load,
  download,
  currentState,
  currentInvoiceNo,
  variant = "console",
}: Props) {
  const [documents, setDocuments] = useState<InvoiceDocumentResponseDTO[]>();
  const [busy, setBusy] = useState(false);
  const [activeEvidenceId, setActiveEvidenceId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const busyRef = useRef(false);

  async function act(
    action: () => Promise<void>,
    evidenceId: string | null = null,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setError("");
    setBusy(true);
    setActiveEvidenceId(evidenceId);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "票据读取失败");
    } finally {
      busyRef.current = false;
      setBusy(false);
      setActiveEvidenceId(null);
    }
  }

  const toggleClass =
    variant === "storefront"
      ? "inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 py-1 text-caption font-semibold text-ink-secondary transition-colors hover:border-brand-storefront hover:bg-brand-storefront-soft hover:text-brand-storefront-deep disabled:cursor-not-allowed disabled:opacity-50"
      : "inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 py-1 text-caption font-semibold text-ink-secondary transition-colors hover:border-brand-platform hover:bg-brand-platform-soft hover:text-brand-platform disabled:cursor-not-allowed disabled:opacity-50";

  const pdfBtnClass =
    variant === "storefront"
      ? "inline-flex shrink-0 items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-caption font-semibold text-brand-storefront-deep transition-colors hover:border-brand-storefront hover:bg-[#ffe8dc] disabled:cursor-not-allowed disabled:opacity-50"
      : "inline-flex shrink-0 items-center gap-1 rounded-md border border-brand-platform-border bg-brand-platform-soft px-2 py-0.5 text-caption font-semibold text-brand-platform transition-colors hover:border-brand-platform disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="space-y-2 border-t border-dashed border-line pt-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={toggleClass}
          aria-expanded={Boolean(documents)}
          disabled={busy}
          onClick={() => {
            if (busyRef.current) return;
            if (documents) {
              setDocuments(undefined);
            } else {
              void act(async () => setDocuments((await load()).history ?? []));
            }
          }}
        >
          {documents ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          {documents ? "收起票据历史" : "查看票据历史"}
        </button>
        {documents?.length === 0 && (
          <span className="text-caption text-ink-muted">暂无历史票据</span>
        )}
        {error && (
          <span
            className="text-caption font-medium text-status-danger"
            role="alert"
          >
            {error}
          </span>
        )}
      </div>

      {documents && documents.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-line bg-canvas-subtle p-2.5">
          {documents.map((doc, index) => {
            const view = describeInvoiceHistoryDocument(doc, documents, {
              state: currentState,
              invoiceNo: currentInvoiceNo,
            });
            const evidenceId = doc.evidenceId;
            const docLabel = doc.number || "电子发票";
            return (
              <div
                className="flex flex-wrap items-center justify-between gap-2 text-dense text-ink-secondary"
                key={evidenceId ?? `${doc.number ?? "doc"}-${index}`}
              >
                <span className="min-w-0 flex-1">
                  {view.headline}
                  {doc.amountCents == null
                    ? " · 金额待核"
                    : ` · ¥${centsToYuanInput(doc.amountCents)}`}
                </span>
                {evidenceId && (
                  <button
                    type="button"
                    className={pdfBtnClass}
                    disabled={busy}
                    onClick={() =>
                      void act(() => download(evidenceId, docLabel), evidenceId)
                    }
                  >
                    <FileText size={12} />
                    {activeEvidenceId === evidenceId ? "打开中…" : "查看 PDF"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
