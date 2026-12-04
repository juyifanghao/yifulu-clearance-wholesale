import { useState } from "react";
import { api } from "../../../services/api";
import type { CommandResponsesShipment } from "../../../generated/contracts";
import { CopyId } from "../../../components/ui";

export function OrderPackages({ orderId }: { orderId: string }) {
  const [ids, setIds] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [detail, setDetail] = useState<CommandResponsesShipment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(shipmentId?: string) {
    setBusy(true);
    setDetail(null);
    setError("");
    try {
      if (shipmentId) {
        setDetail(
          await api.resource<CommandResponsesShipment>("shipments", shipmentId),
        );
      } else {
        const page = await api.query<CommandResponsesShipment>(
          "shipments",
          "platform",
          undefined,
          undefined,
          undefined,
          { orderId, cursor: cursor ?? undefined },
        );
        setIds((previous) => [
          ...previous,
          ...page.items.map((shipment) => shipment.id),
        ]);
        setCursor(page.nextCursor);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "包裹读取失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="drawer-sub-section">
      <h3 className="form-section-title">订单发货包裹</h3>
      {ids.map((id) => (
        <button
          className="link-button"
          type="button"
          key={id}
          disabled={busy}
          onClick={() => void load(id)}
        >
          {id}
        </button>
      ))}
      {cursor !== null && (
        <button
          className="link-button"
          type="button"
          disabled={busy}
          onClick={() => void load()}
        >
          {cursor ? "更多包裹" : "查询包裹"}
        </button>
      )}
      {cursor === null && ids.length === 0 && <p>暂无发货包裹</p>}
      {error && <p role="alert">{error}</p>}
      {detail && (
        <dl className="detail-kv-grid">
          <div>
            <dt>包裹编号</dt>
            <dd>
              <CopyId id={detail.id} />
            </dd>
          </div>
          <div>
            <dt>发货件数</dt>
            <dd>
              {Object.values(detail.quantities).reduce((sum, qty) => sum + qty, 0)}
            </dd>
          </div>
          {detail.method === "PICKUP" ? (
            <div>
              <dt>自提地点</dt>
              <dd>{detail.pickupLocation}</dd>
            </div>
          ) : (
            <div>
              <dt>承运商及运单号</dt>
              <dd>
                {detail.carrier} · {detail.trackingNo}
              </dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
