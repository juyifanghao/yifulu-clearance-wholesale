import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  removeTxHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../../services/txRecoveryStore";
import type { LiveUser, ToastMessage } from "../../../types";
import {
  SF_BTN_GHOST_SM,
  SF_BTN_PRIMARY_SM,
  SF_CONTAINER,
} from "../StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import type { BuyerOrder } from "../storefrontTypes";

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
    useState<TxRecoveryHandle | null>(() =>
      readPendingCheckoutHandle(user?.id),
    );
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
      if (
        recoverySeqRef.current !== seq ||
        activeUserIdRef.current !== expectedUserId
      )
        return;
      if (result.outcome === "COMMITTED") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onOrderCommitted(result.order);
        onNotify(
          "已通过只读回执核对确认：订单已创建成功，已为您打开收银台",
          "success",
        );
      } else if (result.outcome === "EXPIRED_UNCLAIMED") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onNotify(
          "服务端已确认原结算单过期且未生成订单，已安全解除锁定",
          "info",
        );
      } else if (result.outcome === "CLAIMED_OTHER") {
        setPendingCheckoutHandle(null);
        setCanReplayPendingBanner(false);
        onNotify("原结算单已生成订单，请前往订单中心核对", "warning");
      } else if (result.outcome === "ACTIVE_UNCOMMITTED") {
        setCanReplayPendingBanner(true);
        onNotify(
          "服务端暂未查到成交记录且原结算单仍有效，可按原结算单重试或稍后再核对",
          "info",
        );
      } else {
        onNotify(
          result.error
            ? translateStorefrontError(
                result.error,
                "核对结果失败，请稍后重试",
              )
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
  }, [
    activeUserIdRef,
    onNotify,
    onOrderCommitted,
    pendingCheckoutHandle,
    user?.id,
  ]);

  const handleReplayBannerPending = useCallback(() => {
    if (!user?.id || !pendingCheckoutHandle || recoveryBusyRef.current) return;
    removeTxHandle(user.id, pendingCheckoutHandle.key);
    setPendingCheckoutHandle(null);
    setCanReplayPendingBanner(false);
    onNotify("未查到已成交订单，已解除提交锁定，请重新确认价格后下单", "info");
  }, [onNotify, pendingCheckoutHandle, user?.id]);

  if (!user || !pendingCheckoutHandle || hidden) return null;

  return (
    <div className={`${SF_CONTAINER} pt-3`}>
      {recoveryCollapsed ? (
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-full border border-amber-300 bg-status-warning-soft px-4 py-1.5 text-dense font-semibold text-status-warning-ink shadow-xs hover:bg-amber-100"
          data-testid="storefront-tx-recovery-pill"
          onClick={() => setRecoveryCollapsed(false)}
        >
          有 1 笔未确认结果的订单提交 · 点击展开核对
        </button>
      ) : (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-status-warning-soft px-4 py-3 text-dense text-status-warning-ink shadow-xs"
          data-testid="storefront-tx-recovery-banner"
        >
          <div className="space-y-0.5">
            <strong className="block text-console font-bold text-ink-storefront">
              检测到未确认结果的订单提交（已暂停重复下单）
            </strong>
            <span className="block text-dense text-status-warning-ink">
              {pendingCheckoutHandle.summary
                ? `${pendingCheckoutHandle.summary} · `
                : ""}
              请通过服务端只读回执核对是否已下单成功，避免重复锁库存。
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={SF_BTN_PRIMARY_SM}
              data-testid="storefront-tx-verify-btn"
              disabled={recoveryBusy}
              onClick={() => void handleVerifyBannerPending()}
            >
              {recoveryBusy ? "核对中…" : "立即核对结果"}
            </button>
            {canReplayPendingBanner && pendingCheckoutHandle.quoteId && (
              <button
                type="button"
                className={SF_BTN_GHOST_SM}
                data-testid="storefront-tx-replay-btn"
                disabled={recoveryBusy}
                onClick={() => void handleReplayBannerPending()}
              >
                按原结算单重试
              </button>
            )}
            <button
              type="button"
              className={SF_BTN_GHOST_SM}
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
