import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { LiveUser, ToastMessage } from "../../../types";
import type { BuyerOrder } from "../storefrontTypes";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { executeCheckoutSubmit } from "../checkoutTxController";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../../services/txRecoveryStore";

export interface StorefrontRecoveryBannerProps {
  user: LiveUser | null;
  hidden: boolean;
  sessionResetEpoch: number;
  activeUserIdRef: MutableRefObject<string | null>;
  onOrderCommitted: (order: BuyerOrder) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function StorefrontRecoveryBanner({
  user,
  hidden,
  sessionResetEpoch,
  activeUserIdRef,
  onOrderCommitted,
  onNotify,
}: StorefrontRecoveryBannerProps) {
  const [pendingCheckoutHandle, setPendingCheckoutHandle] =
    useState<TxRecoveryHandle | null>(() => readPendingCheckoutHandle(user?.id));
  const [recoveryCollapsed, setRecoveryCollapsed] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [canReplayPendingBanner, setCanReplayPendingBanner] = useState(false);

  const recoveryBusyRef = useRef(false);
  const recoverySeqRef = useRef(0);

  useEffect(() => {
    recoverySeqRef.current += 1;
    recoveryBusyRef.current = false;
    setRecoveryBusy(false);
    setCanReplayPendingBanner(false);
  }, [sessionResetEpoch, user?.id]);

  useEffect(() => {
    const sync = () => {
      const next = readPendingCheckoutHandle(user?.id);
      setPendingCheckoutHandle(next);
      if (!next) {
        setRecoveryCollapsed(false);
        setCanReplayPendingBanner(false);
      }
    };
    sync();
    return subscribeTxHandles(user?.id, sync);
  }, [user?.id]);

  const handleVerifyBannerPending = useCallback(async () => {
    if (!user?.id || !pendingCheckoutHandle || recoveryBusyRef.current) return;
    const expectedUserId = user.id;
    const seq = ++recoverySeqRef.current;
    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    try {
      const result = await reconcilePendingCheckoutHandle(
        expectedUserId,
        pendingCheckoutHandle,
        {
          queryCommandReceipt: storefrontApi.queryCommandReceipt,
          loadOrderDetail: storefrontApi.loadOrderDetail,
        },
      );
      if (recoverySeqRef.current !== seq || activeUserIdRef.current !== expectedUserId) return;
      if (result.outcome === "COMMITTED") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onOrderCommitted(result.order);
        onNotify("已通过只读回执核对确认：订单已创建成功，已为您打开收银台", "success");
      } else if (result.outcome === "EXPIRED_UNCLAIMED") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onNotify("服务端已确认原结算单过期且未生成订单，已安全解除锁定", "info");
      } else if (result.outcome === "CLAIMED_OTHER") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onNotify("原结算单已生成订单，请前往订单中心核对", "warning");
      } else if (result.outcome === "ACTIVE_UNCOMMITTED") {
        setCanReplayPendingBanner(true);
        onNotify("服务端暂未查到成交记录且原结算单仍有效，可按原结算单重试或稍后再核对", "info");
      } else {
        onNotify(
          result.error
            ? translateStorefrontError(result.error, "核对结果失败，请稍后重试")
            : "暂无法确认订单状态，请稍后再次核对",
          "warning",
        );
      }
    } finally {
      if (recoverySeqRef.current === seq) {
        recoveryBusyRef.current = false;
        setRecoveryBusy(false);
      }
    }
  }, [activeUserIdRef, onNotify, onOrderCommitted, pendingCheckoutHandle, user?.id]);

  const handleReplayBannerPending = useCallback(async () => {
    if (!user?.id || !pendingCheckoutHandle?.quoteId || recoveryBusyRef.current) return;
    const expectedUserId = user.id;
    const seq = ++recoverySeqRef.current;
    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    try {
      const outcome = await executeCheckoutSubmit({
        userId: expectedUserId,
        quoteId: pendingCheckoutHandle.quoteId,
        quoteExpiresAt: pendingCheckoutHandle.quoteExpiresAt,
        fromCart: pendingCheckoutHandle.fromCart,
        summary: pendingCheckoutHandle.summary,
        existingHandle: pendingCheckoutHandle,
        placeOrder: storefrontApi.placeOrder,
      });
      if (recoverySeqRef.current !== seq || activeUserIdRef.current !== expectedUserId) return;
      if (outcome.outcome === "COMMITTED") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onOrderCommitted(outcome.order);
        onNotify("订单提交成功，请完成支付", "success");
      } else if (outcome.outcome === "REJECTED") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onNotify(translateStorefrontError(outcome.error, "原结算单已变更或失效，请重新下单"), "warning");
      } else if (outcome.outcome === "UNKNOWN") {
        setCanReplayPendingBanner(false);
        onNotify("提交结果仍未确认，请稍后点击「立即核对结果」", "warning");
      }
    } finally {
      if (recoverySeqRef.current === seq) {
        recoveryBusyRef.current = false;
        setRecoveryBusy(false);
      }
    }
  }, [activeUserIdRef, onNotify, onOrderCommitted, pendingCheckoutHandle, user?.id]);

  if (!user || !pendingCheckoutHandle || hidden) return null;

  return (
    <div className="sf-container">
      {recoveryCollapsed ? (
        <button
          type="button"
          className="sf-tx-recovery-pill"
          data-testid="storefront-tx-recovery-pill"
          onClick={() => setRecoveryCollapsed(false)}
        >
          有 1 笔未确认结果的订单提交 · 点击展开核对
        </button>
      ) : (
        <div
          className="sf-tx-recovery-banner"
          data-testid="storefront-tx-recovery-banner"
        >
          <div className="sf-tx-recovery-copy">
            <strong>检测到未确认结果的订单提交（已暂停重复下单）</strong>
            <span>
              {pendingCheckoutHandle.summary ? `${pendingCheckoutHandle.summary} · ` : ""}
              请通过服务端只读回执核对是否已下单成功，避免重复锁库存。
            </span>
          </div>
          <div className="sf-tx-recovery-actions">
            <button
              type="button"
              className="sf-btn sf-btn-buy-now"
              data-testid="storefront-tx-verify-btn"
              disabled={recoveryBusy}
              onClick={() => void handleVerifyBannerPending()}
            >
              {recoveryBusy ? "核对中…" : "立即核对结果"}
            </button>
            {canReplayPendingBanner && pendingCheckoutHandle.quoteId && (
              <button
                type="button"
                className="sf-btn sf-btn-ghost"
                data-testid="storefront-tx-replay-btn"
                disabled={recoveryBusy}
                onClick={() => void handleReplayBannerPending()}
              >
                按原结算单重试
              </button>
            )}
            <button
              type="button"
              className="sf-btn sf-btn-ghost"
              data-testid="storefront-tx-collapse-btn"
              onClick={() => setRecoveryCollapsed(true)}
            >
              收起提示
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
