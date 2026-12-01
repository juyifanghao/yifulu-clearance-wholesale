import { centsToYuanInput } from "../domain/money";
import { useState } from "react";
import type { ReadResponsesInvoiceDocument } from "../generated/contracts";

type Props = {
  load: () => Promise<{ history?: ReadResponsesInvoiceDocument[] }>;
  download: (id: string, label: string) => Promise<void>;
};

export function InvoiceHistory({ load, download }: Props) {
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

  return <div>
    <button type="button" disabled={busy} onClick={() => documents
      ? setDocuments(undefined)
      : void act(async () => setDocuments((await load()).history ?? []))}>
      {documents ? "收起票据历史" : "查看票据历史"}
    </button>
    {documents?.map((doc, index) => <div key={index}>
      {doc.number === doc.blueInvoiceNo ? "蓝票" : "红票"} {doc.number}
      {doc.amountCents == null ? " · 金额待核" : ` · ¥${centsToYuanInput(doc.amountCents)}`}
      {doc.evidenceId && <button type="button" disabled={busy}
        onClick={() => void act(() => download(doc.evidenceId, doc.number))}>查看 PDF</button>}
    </div>)}
    {documents?.length === 0 && <span>暂无历史票据</span>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
