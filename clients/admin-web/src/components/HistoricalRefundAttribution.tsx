import { useRef, useState } from "react";
import { api } from "../services/api";
import type { BuyerOrder, BuyerShipment } from "../pages/storefront/storefrontTypes";

type LineOptions = Record<string, Record<string, number>>;
type HistoricalReview = { id: string; _refund?: { providerRefundNo?: string }; _historicalShipmentOptions?: LineOptions; _historicalShipmentEvidenceOptions?: LineOptions };

type Candidate = { shipmentId: string; lineId: string; title: string; trackingNo: string; max: number; needsDocuments: boolean };

export function HistoricalRefundAttribution({ orderId, afterSalesId }: { orderId: string; afterSalesId: string }) {
  const [choices, setChoices] = useState<Candidate[]>([]);
  const [selection, setSelection] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const uploaded = useRef(new WeakMap<File, string>());
  const [receipt, setReceipt] = useState<File>();
  const [waybill, setWaybill] = useState<File>();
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
      let review: HistoricalReview | undefined;
      do {
        const page = await api.query<HistoricalReview>("aftersales", "platform", undefined, "REFUNDED", undefined,
          { orderId, cursor, enrich: true });
        review = page.items.find(row => row.id === afterSalesId);
        cursor = page.nextCursor || undefined;
      } while (!review && cursor);
      if (!review) throw new Error("无法读取该笔已退款售后");
      setRefundReference(review._refund?.providerRefundNo ?? "");
      for (const needsDocuments of [false, true]) {
        const byLine = needsDocuments ? review._historicalShipmentEvidenceOptions : review._historicalShipmentOptions;
        for (const [lineId, eligible] of Object.entries(byLine ?? {})) {
          for (const [shipmentId, max] of Object.entries(eligible)) {
            const parcel = parcels.find(p => p.id === shipmentId);
            if (parcel && max > 0) options.push({ shipmentId, lineId, trackingNo: parcel.trackingNo ?? "",
              title: order.lines.find(l => l.lineId === lineId)?.title ?? lineId, max, needsDocuments });
          }
        }
      }
      setChoices(options);
      const unresolved = Object.entries(review._historicalShipmentOptions ?? {}).some(([line, allowed]) =>
        !Object.keys(allowed).length && !Object.keys(review._historicalShipmentEvidenceOptions?.[line] ?? {}).length);
      const status = unresolved ? "仍有待核实数量，现有记录不足以对应到具体包裹" :
        !options.length && !saved ? "此笔售后没有可分配的在途退款" : "";
      setFeedback([saved ? "已登记核实结果并保存审核记录" : "", status].filter(Boolean).join("；"));
    } catch (error) {
      const message = error instanceof Error ? error.message : "读取历史退款失败";
      setFeedback(saved ? "核实结果已保存，重新读取剩余数量失败：" + message : message);
    }
    finally { setBusy(false); }
  }
  async function evidenceId(file: File) {
    const prior = uploaded.current.get(file);
    if (prior) return prior;
    const { id } = await api.uploadEvidence(file, "AFTERSALES");
    uploaded.current.set(file, id);
    return id;
  }
  async function save() {
    if (!candidate) return;
    setBusy(true);
    try {
      if (candidate.needsDocuments && (!receipt || !waybill)) throw new Error("请分别上传原退款回单和承运凭证");
      const documents = candidate.needsDocuments && receipt && waybill ? {
        refundReceiptEvidenceId: await evidenceId(receipt),
        carrierEvidenceId: await evidenceId(waybill),
      } : {};
      await api.runCommand("shipment.attributeHistoricalRefund", { shipmentId: candidate.shipmentId, lineId: candidate.lineId,
        quantity: Number(quantity), reason: reason.trim(), afterSalesId, ...documents });
      setReceipt(undefined);
      setWaybill(undefined);
      setReason("");
      setQuantity("1");
      await load(true);
    } catch (error) { setFeedback(error instanceof Error ? error.message : "登记包裹归属失败"); }
    finally { setBusy(false); }
  }
  return <section className="drawer-sub-section">
    <button type="button" disabled={busy} onClick={() => void load()}>核对此笔历史在途退款</button>
    {choices.length > 0 && <div className="form-grid">
      <label>核实的商品与包裹<select value={selection} onChange={e => { setSelection(e.target.value); setReceipt(undefined); setWaybill(undefined); }}>
        <option value="">请选择</option>
        {choices.map((c, i) => <option key={c.shipmentId + "/" + c.lineId} value={i}>
          {c.title} · {c.trackingNo || c.shipmentId} · 本次最多 {c.max} 件{c.needsDocuments ? " · 需双凭证核实" : ""}
        </option>)}
      </select></label>
      <label>已核实数量<input type="number" min={1} max={candidate?.max} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
      {candidate?.needsDocuments && <div key={candidate.shipmentId + "/" + candidate.lineId}>
        <p>核对原退款回单{refundReference ? " " + refundReference : ""}与运单 {candidate.trackingNo || candidate.shipmentId} 的商品和件数。</p>
        <label>原退款回单<input type="file" accept="image/png,image/jpeg" onChange={e => setReceipt(e.target.files?.[0])} /></label>
        <label>所选包裹承运凭证<input type="file" accept="image/png,image/jpeg" onChange={e => setWaybill(e.target.files?.[0])} /></label>
      </div>}
      <label>核实依据<textarea value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button type="button" disabled={busy || !candidate || (candidate.needsDocuments && (!receipt || !waybill)) || !reason.trim() || !Number.isInteger(Number(quantity)) ||
        Number(quantity) < 1 || Number(quantity) > candidate.max} onClick={save}>登记包裹归属</button>
    </div>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
