import { useState, type FormEvent } from "react";
import { api } from "../services/api";
import { LegacyStocktakeReview } from "./LegacyStocktakeReview";

type RefundedLine = { id: string; title: string; quantity: number };

export function LegacyRestockReview({ afterSalesId, orderId, lines }: { afterSalesId: string; orderId: string; lines: RefundedLine[] }) {
  const [lineId, setLineId] = useState(lines[0].id);
  const [unit, setUnit] = useState("");
  const [tag, setTag] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [evidenceId, setEvidenceId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const line = lines.find(item => item.id === lineId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !proof || !line) return;
    setBusy(true);
    setMessage("");
    try {
      const id = evidenceId || (await api.uploadEvidence(proof, "AFTERSALES")).id;
      setEvidenceId(id);
      const result = await api.runCommand<"inventory.verifyLegacyRestockUnit", { frozenLegacyRestockQuota: number }>(
        "inventory.verifyLegacyRestockUnit", { afterSalesId, lineId, unitNumber: Number(unit),
          physicalUnitRef: tag.trim(), physicalEvidenceId: id, reason: reason.trim() });
      setUnit(""); setTag("");
      setMessage(`已核实一个销售单位。本库存仍冻结 ${result.frozenLegacyRestockQuota} 个单位。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "实物核实登记失败");
    } finally { setBusy(false); }
  }

  return <><form className="drawer-sub-section form-grid" onSubmit={submit}>
    <h4>逐件核实旧清仓返仓额度</h4>
    <label>原售后商品行<select value={lineId} onChange={event => { setLineId(event.target.value); setUnit(""); }}>
      {lines.map(item => <option key={item.id} value={item.id}>{item.title} · {item.id}</option>)}
    </select></label>
    <label>原售后行内销售单位序号（1 至 {line?.quantity}）<input required type="number" min={1}
      max={line?.quantity} step={1} value={unit} onChange={event => setUnit(event.target.value)} /></label>
    <label>仓内实物唯一标签<input required maxLength={100} value={tag} onChange={event => setTag(event.target.value)} /></label>
    <label>盘点照片（同一张可核实多个编号实物）<input disabled={busy} required type="file" accept="image/jpeg,image/png"
      onChange={event => { setProof(event.target.files?.[0] ?? null); setEvidenceId(""); }} /></label>
    <label>原单与实物核对依据<textarea required maxLength={500} value={reason}
      onChange={event => setReason(event.target.value)} /></label>
    <button type="submit" disabled={busy || !proof || !tag.trim() || !reason.trim()}>确认释放一个销售单位的额度</button>
    {message && <p role="status">{message}</p>}
  </form><LegacyStocktakeReview key={lineId} lineId={lineId} orderId={orderId} afterSalesId={afterSalesId} /></>;
}
