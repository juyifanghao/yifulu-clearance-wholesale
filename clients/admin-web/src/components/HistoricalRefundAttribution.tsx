import { useState } from "react";
import { api } from "../services/api";
import type { BuyerOrder, BuyerShipment } from "../pages/storefront/storefrontTypes";

type Candidate = { shipmentId: string; lineId: string; title: string; trackingNo: string; max: number };

export function HistoricalRefundAttribution({ orderId }: { orderId: string }) {
  const [choices, setChoices] = useState<Candidate[]>([]);
  const [selection, setSelection] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const candidate = selection === "" ? undefined : choices[Number(selection)];

  async function load(saved = false) {
    setBusy(true);
    setChoices([]);
    setSelection("");
    setFeedback("");
    try {
      const order = await api.resource<BuyerOrder>("orders", orderId);
      const parcels: BuyerShipment[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.query<BuyerShipment>("shipments", "platform", undefined, undefined, undefined, { orderId, cursor });
        parcels.push(...page.items.filter(p => p.orderId === orderId && p.method === "SHIP"));
        cursor = page.nextCursor || undefined;
      } while (cursor);
      const options: Candidate[] = [];
      for (const [lineId, refunded] of Object.entries(order.refundBudget?.inTransitRefundedQty ?? {})) {
        const missing = refunded - parcels.reduce((sum, p) => sum + (p.inTransitRefunded?.[lineId] ?? 0), 0);
        if (missing <= 0) continue;
        for (const parcel of parcels) {
          const remaining = (parcel.quantities[lineId] ?? 0) - (parcel.received?.[lineId] ?? 0) - (parcel.inTransitRefunded?.[lineId] ?? 0);
          if (remaining > 0) options.push({ shipmentId: parcel.id, lineId, trackingNo: parcel.trackingNo ?? "",
            title: order.lines.find(l => l.lineId === lineId)?.title ?? lineId, max: Math.min(remaining, missing) });
        }
      }
      setChoices(options);
      if (saved) setFeedback("已登记核实结果并保存审核记录");
      else if (!options.length) setFeedback("本单没有待归属的在途退款");
    } catch (error) {
      const message = error instanceof Error ? error.message : "读取历史退款失败";
      setFeedback(saved ? "核实结果已保存，重新读取剩余数量失败：" + message : message);
    }
    finally { setBusy(false); }
  }
  async function save() {
    if (!candidate) return;
    setBusy(true);
    try {
      await api.runCommand("shipment.attributeHistoricalRefund", { shipmentId: candidate.shipmentId, lineId: candidate.lineId,
        quantity: Number(quantity), reason: reason.trim() });
      setReason("");
      setQuantity("1");
      await load(true);
    } catch (error) { setFeedback(error instanceof Error ? error.message : "登记包裹归属失败"); }
    finally { setBusy(false); }
  }
  return <section className="drawer-sub-section">
    <button type="button" disabled={busy} onClick={() => void load()}>核对本单历史在途退款</button>
    {choices.length > 0 && <div className="form-grid">
      <label>核实的商品与包裹<select value={selection} onChange={e => setSelection(e.target.value)}>
        <option value="">请选择</option>
        {choices.map((c, i) => <option key={c.shipmentId + "/" + c.lineId} value={i}>
          {c.title} · {c.trackingNo || c.shipmentId} · 本次最多 {c.max} 件
        </option>)}
      </select></label>
      <label>已核实数量<input type="number" min={1} max={candidate?.max} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
      <label>核实依据<textarea value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button type="button" disabled={busy || !candidate || !reason.trim() || !Number.isInteger(Number(quantity)) ||
        Number(quantity) < 1 || Number(quantity) > candidate.max} onClick={save}>登记包裹归属</button>
    </div>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
