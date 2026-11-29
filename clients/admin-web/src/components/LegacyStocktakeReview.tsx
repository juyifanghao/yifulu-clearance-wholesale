import { useState, type FormEvent } from "react";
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
    try { setFeedback(await reload() ? "" : "此商品行没有待核实的旧入库记录"); }
    catch (error) { setFeedback(error instanceof Error ? error.message : "读取盘点状态失败"); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !review || !proof || !reason.trim()) return;
    const form = event.currentTarget as HTMLFormElement;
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
        await api.runCommand("inventory.recordLegacyStocktake", { ...common, countedOnHand: Number(quantity) });
      }
      committed = true;
      form.reset(); setProof(undefined); setQuantity(""); setReason(""); setOrder("");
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
      <label>登记事项<select value={order} onChange={e => setOrder(e.target.value)} disabled={busy}>
        <option value="">登记批次实盘</option>
        {review.pendingOrders.map(id => <option key={id} value={id}>核实订单 {id} 的实物</option>)}
      </select></label>
      {!order && <label>仓内实际总件数（含预占及已付款待提、待发件）<input type="number" required
        min={0} max={1000000} step={1} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>}
      <label>本次实物核查照片<input type="file" required accept="image/png,image/jpeg"
        onChange={e => setProof(e.target.files?.[0])} /></label>
      <label>原单和盘点依据<textarea required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button disabled={busy || !proof || !reason.trim() || (!order && quantity === "")}>保存核实记录</button>
    </form>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
