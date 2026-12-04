import { useEffect } from "react";
import type { BuyerShipment, TrackingResultView } from "./storefrontTypes";
import { formatDateTime } from "./storefrontFormat";
import { SfIcon } from "./StorefrontIcons";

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
  useEffect(() => {
    if (!shipment) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shipment, onClose]);

  if (!shipment) return null;
  const trackingNo = shipment.trackingNo;

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal"
        role="dialog"
        aria-modal="true"
        aria-label="物流轨迹详情"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>包裹物流轨迹</h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭物流窗口"
          >
            <SfIcon name="close" size={18} />
          </button>
        </div>
        <div className="sf-compact-modal-body">
          <div className="sf-tracking-summary">
            <div>
              <span>承运物流：</span>
              <b>{shipment.carrier || "快递承运"}</b>
            </div>
            <div>
              <span>运单编号：</span>
              <b>{shipment.trackingNo || "—"}</b>
              {trackingNo && (
                <button
                  type="button"
                  className="sf-copy-mini"
                  onClick={() => onCopy(trackingNo, "快递运单号")}
                >
                  复制单号
                </button>
              )}
            </div>
          </div>

          {data?.provider === "SIMULATOR" && (
            <div className="sf-sandbox-tracking-banner" role="status">
              <SfIcon name="spark" size={14} />
              <span>
                <strong>模拟物流沙箱轨迹（SIMULATOR）</strong> · 非真实快递
              </span>
            </div>
          )}

          {loading ? (
            <div className="sf-state-box">
              <div className="sf-spinner" />
              <p>正在查询最新物流节点…</p>
            </div>
          ) : data && data.events.length > 0 ? (
            <ul className="sf-tracking-timeline">
              {data.events.map((ev, idx) => (
                <li key={idx} className={idx === 0 ? "is-latest" : ""}>
                  <b>{ev.description}</b>
                  <small>
                    {formatDateTime(ev.time)}
                    {ev.location ? ` · ${ev.location}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <div className="sf-inline-notice">
              {notice ||
                "包裹已由承运快递发出，可复制上方运单号查询实时配送进度。"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
