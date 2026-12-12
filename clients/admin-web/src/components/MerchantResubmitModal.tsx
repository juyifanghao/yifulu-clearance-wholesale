import { Suspense, lazy, useEffect, useState } from "react";
import { Modal, Skeleton } from "antd";
import { ConsoleThemeProvider } from "./theme/ConsoleThemeProvider";
import type { LiveUser, ToastMessage } from "../types";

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
  const active = Boolean(open && merchantId);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!active) {
      setSubmitting(false);
    }
  }, [active]);

  return (
    <ConsoleThemeProvider surface="merchant">
      <Modal
        open={active}
        title="修改并重新提交开店申请"
        closable={!submitting}
        mask={{ closable: !submitting }}
        keyboard={!submitting}
        onCancel={() => {
          if (!submitting) onClose();
        }}
        footer={null}
        destroyOnHidden
      >
        <Suspense fallback={<Skeleton active paragraph={{ rows: 4 }} />}>
          <MerchantApplyFormCore
            rejectedMerchantId={merchantId}
            initialMerchantName={merchantName}
            onApplied={onApplied}
            onNotify={onNotify}
            onSubmittingChange={setSubmitting}
          />
        </Suspense>
      </Modal>
    </ConsoleThemeProvider>
  );
}
