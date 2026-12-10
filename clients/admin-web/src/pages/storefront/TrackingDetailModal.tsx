import { Copy, Sparkles } from "lucide-react";
import {
  SF_ALERT_NOTICE,
  SF_SPINNER,
  SF_STATE_BOX,
  StorefrontDialog,
} from "./StorefrontPrimitives";
import { formatDateTime } from "./storefrontFormat";
import type { BuyerShipment, TrackingResultView } from "./storefrontTypes";

export function TrackingDetailModal({
  shipment,
  loading,
  data,
  notice,
  onCopy,
  onClose,
}: {
  shipment: BuyerShipment | null;
  loading: boolean;
  data: TrackingResultView | null;
  notice: string;
  onCopy: (value: string, label: string) => void;
  onClose: () => void;
}) {
  if (!shipment) return null;
  const trackingNo = shipment.trackingNo;

  return (
    <StorefrontDialog
      open
      onClose={onClose}
      ariaLabel="物流轨迹详情"
      title="包裹物流轨迹"
      closeLabel="关闭物流窗口"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 overflow-y-auto p-5">
        <div className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-canvas-subtle p-3.5 text-dense sm:grid-cols-2">
          <div>
            <span className="text-ink-muted">承运物流：</span>
            <b className="font-semibold text-ink-storefront">
              {shipment.carrier || "快递承运"}
            </b>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-ink-muted">运单编号：</span>
            <b className="font-mono font-semibold text-ink-storefront">
              {shipment.trackingNo || "—"}
            </b>
            {trackingNo && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded border border-line bg-surface px-1.5 py-0.5 text-2xs font-medium text-ink-secondary hover:border-brand-storefront hover:text-brand-storefront"
                onClick={() => onCopy(trackingNo, "快递运单号")}
              >
                <Copy size={11} />
                复制单号
              </button>
            )}
          </div>
        </div>

        {data?.provider === "SIMULATOR" && (
          <div
            className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-status-warning-soft px-3 py-2 text-caption text-status-warning-ink"
            role="status"
          >
            <Sparkles size={14} className="shrink-0" />
            <span>
              <strong>模拟物流沙箱轨迹（SIMULATOR）</strong> · 非真实快递
            </span>
          </div>
        )}

        {loading ? (
          <div className={SF_STATE_BOX}>
            <div className={SF_SPINNER} />
            <p className="text-console text-ink-muted">
              正在查询最新物流节点…
            </p>
          </div>
        ) : data && data.events.length > 0 ? (
          <ul className="space-y-3 border-l-2 border-line pl-4">
            {data.events.map((ev, idx) => {
              const latest = idx === 0;
              return (
                <li key={idx} className="relative space-y-0.5">
                  <span
                    className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${
                      latest
                        ? "bg-brand-storefront ring-4 ring-brand-storefront-soft"
                        : "bg-line-slate-strong"
                    }`}
                  />
                  <b
                    className={`block text-console ${
                      latest
                        ? "font-bold text-brand-storefront"
                        : "font-medium text-ink-storefront"
                    }`}
                  >
                    {ev.description}
                  </b>
                  <small className="block text-caption text-ink-muted tabular-nums">
                    {formatDateTime(ev.time)}
                    {ev.location ? ` · ${ev.location}` : ""}
                  </small>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className={SF_ALERT_NOTICE}>
            {notice ||
              "包裹已由承运快递发出，可复制上方运单号查询实时配送进度。"}
          </div>
        )}
      </div>
    </StorefrontDialog>
  );
}
