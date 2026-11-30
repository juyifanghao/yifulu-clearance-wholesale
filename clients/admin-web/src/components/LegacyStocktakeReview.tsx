import { useRef, useState, type FormEvent } from "react";
import { api } from "../services/api";

type StockReview = {
  stockId: string; saleMode?: string; version: number; onHand: number; reserved: number;
  countRequired: boolean; releaseLimit: number; pendingOrders: string[];
};
type ReviewRow = { id: string; _legacyStockReviews?: Record<string, StockReview> };

export function LegacyStocktakeReview({ orderId, afterSalesId, lineId }: {
  orderId: string; afterSalesId: string; lineId: string;
}) {
  const [review, setReview] = useState<StockReview>();
  const [quantity, setQuantity] = useState("");
  const [unitRows, setUnitRows] = useState<number[]>([]);
  const [originalRows, setOriginalRows] = useState<number[]>([]);
  const nextRow = useRef(0);
  const uploaded = useRef({ AFTERSALES: new WeakMap<File, string>(), WAREHOUSE_RECEIPT: new WeakMap<File, string>() });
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
    setOriginalRows([]);
    try { setFeedback(await reload() ? "" : "此商品行没有待核实的旧入库记录"); }
    catch (error) { setFeedback(error instanceof Error ? error.message : "读取盘点状态失败"); }
    finally { setBusy(false); }
  }

  async function evidenceId(file: File, purpose: keyof typeof uploaded.current) {
    const cache = uploaded.current[purpose];
    const saved = cache.get(file);
    if (saved) return saved;
    const { id } = await api.uploadEvidence(file, purpose);
    cache.set(file, id);
    return id;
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
    const fromBatch = review.saleMode === "TAKE_ALL" ? Math.min(1, originalRows.length) : originalRows.length;
    if (!order && units.length + fromBatch > Number(quantity)) {
      setFeedback("逐件明细的件数超过仓内实盘总数，请核对。");
      return;
    }
    if (!order && (units.some(unit => !unit.afterSalesId || !unit.lineId || !unit.physicalUnitRef) ||
      originalRows.some(row => !field(`asset-${row}`) || !field(`original-tag-${row}`)))) {
      setFeedback("请填写实物标签和对应的原单或资产编号。");
      return;
    }
    setBusy(true);
    setFeedback("");
    let committed = false;
    try {
      const physicalEvidenceId = await evidenceId(proof, "AFTERSALES");
      const common = { stockId: review.stockId, expectedVersion: review.version,
        physicalEvidenceId, reason: reason.trim() };
      if (order) {
        await api.runCommand("inventory.verifyLegacyFulfillment", { ...common, orderId: order });
      } else {
        const originalUnits = [];
        for (const row of originalRows) {
          const document = data.get(`original-evidence-${row}`);
          if (!(document instanceof File) || !document.size) throw new Error("请上传该件对应的批次入库凭证");
          originalUnits.push({ assetRef: field(`asset-${row}`), unitNumber: Number(field(`original-number-${row}`)),
            physicalUnitRef: field(`original-tag-${row}`), disposition: field(`original-disposition-${row}`),
            batchReceiptVerified: data.has(`original-verified-${row}`),
            originalEvidenceId: await evidenceId(document, "WAREHOUSE_RECEIPT") });
        }
        await api.runCommand("inventory.recordLegacyStocktake", { ...common, countedOnHand: Number(quantity), units, originalUnits });
      }
      committed = true;
      form.reset(); setProof(undefined); setQuantity(""); setReason(""); setOrder("");
      setUnitRows([]);
      setOriginalRows([]);
      await reload();
      const needsReview = originalRows.some(row => field(`original-disposition-${row}`) === "SOURCE_UNRESOLVED");
      setFeedback(order ? "已登记该订单的履约核实结果" : needsReview
        ? "已记录来源未明的找回件。请核对挂牌成色并重新送审，审核通过后方可销售。" : "已登记实盘结果");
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
      <label>登记事项<select value={order} onChange={e => { setOrder(e.target.value); setUnitRows([]); setOriginalRows([]); }} disabled={busy}>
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
            <option value="REFUND_CREDIT">已确认退款额度对应的待入库实物</option>
          </select></label>
          <button type="button" onClick={() => setUnitRows(rows => rows.filter(id => id !== row))}>移除此件</button>
        </fieldset>)}
        <button type="button" onClick={() => {
          const row = nextRow.current++;
          setUnitRows(rows => [...rows, row]);
        }}>添加一件实物</button>
      </fieldset>}
      {!order && <fieldset disabled={busy}><legend>按批次入库单核对找回件</legend>
        {review.saleMode === "TAKE_ALL" && <p>本批按整批销售，请逐件列全批内资产，整批计一个销售单位。</p>}
        <p>从入库单填写资产编号和件序号。单件记录能证明从未售出时，请在核对依据中注明。只能确认批次时请选择「来源未明」，经成色复审后恢复销售，返仓额度保持原数。</p>
        {originalRows.map(row => <fieldset key={row}>
          <label>入库资产编号<input name={`asset-${row}`} required maxLength={100} /></label>
          <label>批次资产件序号<input name={`original-number-${row}`} type="number" min={1} step={1} required /></label>
          <label>仓内实物标签<input name={`original-tag-${row}`} required maxLength={100} /></label>
          <label>批次入库凭证<input name={`original-evidence-${row}`} type="file" accept="image/png,image/jpeg,application/pdf" required /></label>
          <label><input name={`original-verified-${row}`} type="checkbox" required />已核对入库单、批次资产和实物标签</label>
          <label>单件来源判定<select name={`original-disposition-${row}`} defaultValue="" required>
            <option value="" disabled>请选择</option>
            <option value="SOURCE_UNRESOLVED">来源未明，只能确认属于该批次</option>
            <option value="ORIGINAL_UNSOLD">已核实为从未售出的原件</option>
          </select></label>
          <button type="button" onClick={() => setOriginalRows(rows => rows.filter(id => id !== row))}>移除此找回件</button>
        </fieldset>)}
        <button type="button" onClick={() => {
          const row = nextRow.current++;
          setOriginalRows(rows => [...rows, row]);
        }}>添加批次找回件</button>
      </fieldset>}
      <label>本次实物核查照片<input type="file" required accept="image/png,image/jpeg"
        onChange={e => setProof(e.target.files?.[0])} /></label>
      <label>原单和盘点依据<textarea required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button disabled={busy || !proof || !reason.trim() || (!order && quantity === "")}>保存核实记录</button>
    </form>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
