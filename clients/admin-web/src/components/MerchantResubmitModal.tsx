import { Suspense, lazy, useRef } from "react";
import type { LiveUser, ToastMessage } from "../types";
import { useOverlayLayer } from "./Overlays";
import { Icon } from "./ui";

const MerchantApplyFormCore = lazy(() =>
  import("../pages/buyer/MerchantApplyFormCore").then((m) => ({
    default: m.MerchantApplyFormCore,
  })),
);

export function MerchantResubmitModal({
  open,
  merchantId,
  merchantName,
  onClose,
  onApplied,
  onNotify,
}: {
  open: boolean;
  merchantId: string;
  merchantName?: string;
  onClose: () => void;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const active = Boolean(open && merchantId);

  useOverlayLayer(active, {
    onEscape: onClose,
    containerRef: modalRef,
    trapFocus: true,
  });

  if (!active) return null;
  return (
    <div className="sf-modal-backdrop sf-root" onClick={onClose}>
      <div
        ref={modalRef}
        tabIndex={-1}
        className="sf-compact-modal"
        role="dialog"
        aria-modal="true"
        aria-label="修改并重新提交入驻资料"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>修改并重新提交开店申请</h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭重新提交窗口"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="sf-compact-modal-body">
          <Suspense
            fallback={
              <div className="sf-inline-notice">正在加载入驻资料表单…</div>
            }
          >
            <MerchantApplyFormCore
              rejectedMerchantId={merchantId}
              initialMerchantName={merchantName}
              onApplied={onApplied}
              onNotify={onNotify}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
