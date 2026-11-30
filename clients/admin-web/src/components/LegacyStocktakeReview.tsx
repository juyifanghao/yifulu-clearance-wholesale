import { useRef, useState, type FormEvent } from "react";
import { api } from "../services/api";

type StockReview = {
  stockId: string; version: number; onHand: number; reserved: number;
  countRequired: boolean; releaseLimit: number; pendingOrders: string[];
};
type ReviewRow = { id: string; _legacyStockReviews?: Record<string, StockReview> };

export function LegacyStocktakeReview({ orderId, afterSalesId, lineId }: {
  orderId: string; afterSalesId: string; lineId: string;
}) {
  const [review, setReview] = useState<StockReview>();
  const [quantity, setQuantity] = useState("");
  const [unitRows, setUnitRows] = useState<number[]>([]);
  const nextRow = useRef(0);
  const [order, setOrder] = useState("");
  const [reason, setReason] = useState("");
  const [proof, setProof] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function reload() {
    let cursor: string | undefined;
    do {
      const page = await api.query<ReviewRow>("aftersales", "platform", undefined, "REFUNDED", undefined,
        { orderId, cursor, enrich: true });
      const row = page.items.find(item => item.id === afterSalesId);
      if (row) {
        const current = row._legacyStockReviews?.[lineId];
        setReview(current);
        return current;
      }
      cursor = page.nextCursor || undefined;
    } while (cursor);
    setReview(undefined);
  }

  async function load() {
    setBusy(true);
    setReview(undefined);
    setOrder("");
    setUnitRows([]);
    try { setFeedback(await reload() ? "" : "此商品行没有待核实的旧入库记录"); }
    catch (error) { setFeedback(error instanceof Error ? error.message : "读取盘点状态失败"); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !review || !proof || !reason.trim()) return;
    const form = event.currentTarget as HTMLFormElement;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const units = order ? [] : unitRows.map(row => ({
      afterSalesId: field(`source-${row}`), lineId: field(`line-${row}`),
      unitNumber: Number(field(`unit-${row}`)), physicalUnitRef: field(`tag-${row}`),
      disposition: field(`disposition-${row}`),
    }));
    if (units.length > Number(quantity)) {
      setFeedback("逐件明细的件数超过仓内实盘总数，请核对。");
      return;
    }
    setBusy(true);
    setFeedback("");
    let committed = false;
    try {
      const evidence = await api.uploadEvidence(proof, "AFTERSALES");
      const common = { stockId: review.stockId, expectedVersion: review.version,
        physicalEvidenceId: evidence.id, reason: reason.trim() };
      if (order) {
        await api.runCommand("inventory.verifyLegacyFulfillment", { ...common, orderId: order });
      } else {
        await api.runCommand("inventory.recordLegacyStocktake", { ...common, countedOnHand: Number(quantity), units });
      }
      committed = true;
      form.reset(); setProof(undefined); setQuantity(""); setReason(""); setOrder("");
      setUnitRows([]);
      await reload();
      setFeedback(order ? "已登记该订单的履约核实结果" : "已登记实盘结果");
    } catch (error) {
      setReview(undefined);
      setFeedback((committed ? "已登记，请刷新盘点状态。" : "请刷新盘点状态后核对。") +
        (error instanceof Error ? error.message : ""));
    } finally { setBusy(false); }
  }

  return <section className="drawer-sub-section">
    <button type="button" disabled={busy} onClick={load}>查看旧入库盘点与待核订单</button>
    {review && <form className="form-grid" onSubmit={submit}>
      <p>账面在库 {review.onHand} 件（含预占 {review.reserved} 件），可逐件核实的剩余额度 {review.releaseLimit} 件。</p>
      {review.countRequired && <p>此批次暂停新增销售，请核对原单并实盘。</p>}
      <label>登记事项<select value={order} onChange={e => { setOrder(e.target.value); setUnitRows([]); }} disabled={busy}>
        <option value="">登记批次实盘</option>
        {review.pendingOrders.map(id => <option key={id} value={id}>核实订单 {id} 的实物</option>)}
      </select></label>
      {!order && <label>仓内实际总件数（含预占及已付款待提、待发件）<input type="number" required
        min={0} max={1000000} step={1} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>}
      {!order && <fieldset disabled={busy}><legend>可追溯的返仓实物</legend>
        <p>按原售后逐件登记。已入账后找回的货品选「此前已入库」。本次新增返仓的货品需登记原件和标签，供后续逐件核实。</p>
        {unitRows.map(row => <fieldset key={row}>
          <label>原售后编号<input name={`source-${row}`} defaultValue={afterSalesId} required /></label>
          <label>原订单行编号<input name={`line-${row}`} defaultValue={lineId} required /></label>
          <label>原售后行内件序号<input name={`unit-${row}`} type="number" min={1} step={1} required /></label>
          <label>仓内实物标签<input name={`tag-${row}`} maxLength={100} required /></label>
          <label>实物来源<select name={`disposition-${row}`} defaultValue="" required>
            <option value="" disabled>选择来源</option>
            <option value="PREVIOUSLY_BOOKED">此前已入库</option>
            <option value="NEW_RETURN">本次新增返仓</option>
          </select></label>
          <button type="button" onClick={() => setUnitRows(rows => rows.filter(id => id !== row))}>移除此件</button>
        </fieldset>)}
        <button type="button" onClick={() => {
          const row = nextRow.current++;
          setUnitRows(rows => [...rows, row]);
        }}>添加一件实物</button>
      </fieldset>}
      <label>本次实物核查照片<input type="file" required accept="image/png,image/jpeg"
        onChange={e => setProof(e.target.files?.[0])} /></label>
      <label>原单和盘点依据<textarea required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button disabled={busy || !proof || !reason.trim() || (!order && quantity === "")}>保存核实记录</button>
    </form>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
