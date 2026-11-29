import { useState } from "react";
import { api } from "../services/api";

type Row = {
  id: string;
  _order?: { lines: { lineId: string; title: string }[] };
  _refundSourceOptions?: Record<string, Record<string, number>>;
};

type Choice = { line: string; title: string; source: string; max: number };

export function RefundSourceReview({ orderId, afterSalesId, evidenceIds }: {
  orderId: string; afterSalesId: string; evidenceIds: string[];
}) {
  const [choices, setChoices] = useState<Choice[]>([]);
  const [selected, setSelected] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const choice = selected === "" ? undefined : choices[Number(selected)];

  async function refresh() {
    setSelected("");
    setChoices([]);
    let cursor: string | undefined;
    do {
      const page = await api.query<Row>("aftersales", "platform", undefined, "REFUNDED", undefined,
        { orderId, cursor, enrich: true });
      const row = page.items.find(entry => entry.id === afterSalesId);
      if (row) {
        const options = Object.entries(row._refundSourceOptions ?? {}).flatMap(([line, sources]) =>
          Object.entries(sources).map(([source, max]) => ({
            line, source, max, title: row._order?.lines.find(item => item.lineId === line)?.title ?? line,
          })));
        setChoices(options);
        return options.length;
      }
      cursor = page.nextCursor || undefined;
    } while (cursor);
    return 0;
  }

  async function load() {
    setBusy(true);
    try { setFeedback(await refresh() ? "" : "此售后没有待分配的退款件数"); }
    catch (error) { setFeedback(error instanceof Error ? error.message : "读取失败"); }
    finally { setBusy(false); }
  }

  async function submit() {
    if (!choice) return;
    setBusy(true);
    try {
      await api.runCommand("aftersales.attributeRefundSource", {
        afterSalesId, lineId: choice.line, source: choice.source, quantity: Number(quantity),
        evidenceId: evidence, reason: reason.trim(),
      });
      setQuantity("1");
      setReason("");
      setFeedback("已登记归属");
      await refresh();
    } catch (error) { setFeedback(error instanceof Error ? error.message : "登记失败"); }
    finally { setBusy(false); }
  }

  return <section className="drawer-sub-section">
    <button type="button" disabled={busy} onClick={load}>核对本售后退款的履约来源</button>
    {!!choices.length && <div className="form-grid">
      <label>商品与来源<select value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">请选择</option>
        {choices.map((item, i) => <option key={item.line + "/" + item.source} value={i}>
          {item.title} · {item.source === "UNSHIPPED" ? "未发货" : item.source === "RECEIVED" ? "已签收" : "包裹 " + item.source}
          {" · 最多 "}{item.max} 件
        </option>)}
      </select></label>
      <label>核实数量<input type="number" min={1} max={choice?.max} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
      <label>本售后凭据<select value={evidence} onChange={e => setEvidence(e.target.value)}>
        <option value="">请选择</option>
        {evidenceIds.map((id, i) => <option key={id} value={id}>凭据 {i + 1} · {id}</option>)}
      </select></label>
      <label>判定依据<textarea maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button type="button" disabled={busy || !choice || !evidence || !reason.trim() ||
        !Number.isInteger(Number(quantity)) || Number(quantity) < 1 || Number(quantity) > choice.max}
        onClick={submit}>登记退款来源</button>
    </div>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
