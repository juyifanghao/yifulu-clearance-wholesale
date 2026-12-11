import { useState } from "react";
import { Alert, Button, Card, Descriptions, Space } from "antd";
import { CopyId } from "../../../components/primitives";
import type { ShipmentResponseDTO } from "../../../generated/contracts";
import {
  fetchPlatformOrderShipmentsPage,
  fetchPlatformShipmentDetail,
} from "../../../queries/platform/platformOrdersQueries";
import { shortId } from "../../../utils/format";

export function OrderPackages({ orderId }: { orderId: string }) {
  const [ids, setIds] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [detail, setDetail] = useState<ShipmentResponseDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(shipmentId?: string) {
    setBusy(true);
    setDetail(null);
    setError("");
    try {
      if (shipmentId) {
        setDetail(await fetchPlatformShipmentDetail(shipmentId));
      } else {
        const page = await fetchPlatformOrderShipmentsPage({
          orderId,
          cursor: cursor ?? null,
        });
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
    <Card size="small" title="订单发货包裹" className="border-line">
      <div className="space-y-2.5">
        <Space size={6} wrap>
          {ids.map((id) => (
            <Button
              key={id}
              size="small"
              disabled={busy}
              onClick={() => void load(id)}
            >
              包裹 {shortId(id)}
            </Button>
          ))}
          {cursor !== null && (
            <Button
              type="link"
              size="small"
              loading={busy}
              onClick={() => void load()}
            >
              {cursor ? "更多包裹" : "查询包裹"}
            </Button>
          )}
        </Space>

        {cursor === null && ids.length === 0 && (
          <div className="text-dense text-ink-muted">暂无发货包裹</div>
        )}

        {error && <Alert type="error" showIcon title={error} />}

        {detail && (
          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="包裹编号">
              <CopyId id={detail.id} />
            </Descriptions.Item>
            <Descriptions.Item label="发货件数">
              {Object.values(detail.quantities).reduce(
                (sum, qty) => sum + qty,
                0,
              )}
            </Descriptions.Item>
            {detail.method === "PICKUP" ? (
              <Descriptions.Item label="自提地点" span={2}>
                {detail.pickupLocation}
              </Descriptions.Item>
            ) : (
              <Descriptions.Item label="承运商及运单号" span={2}>
                {detail.carrier} · {detail.trackingNo}
              </Descriptions.Item>
            )}
          </Descriptions>
        )}
      </div>
    </Card>
  );
}
