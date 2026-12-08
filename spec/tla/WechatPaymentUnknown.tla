------------------------ MODULE WechatPaymentUnknown ------------------------
\* ============================================================================
\* 协议 2：微信支付与退款在超时、重复回调、查单结果不一致时的收敛
\*
\* 忠实建模当前代码：
\*   - WechatPaymentCases.{prepare,applyPayment,notification,closeVerified,
\*     queryFactForClose,handleLiveUncreatedQuery404,commitWechatOrderClosed,
\*     closeUncreatedVerified,executeRefund,sendRefund,applyRefund,
\*     reconcileRefund,resolveAbnormalRefund,reconcilePayment}
\*   - WechatCompensationJob.sweep & PaymentCases.applyFact & AfterSalesRefundFlow
\*
\* 核心不变量：
\*   1. UnknownNoShipOrRelease：支付结果未确定（PENDING / CLOSING / UNKNOWN）时不放货、不释放库存
\*   2. NoCloseWhilePrepayInFlight：预下单仍在途（120s 保护窗内）不得按 404 关单放库
\*   3. UnknownNoDuplicateRefund：退款 UNKNOWN/在途时不重复核销、不更换 out_refund_no
\*   4. ChannelRefundNoSettledOnce：同一渠道退款单号最多核销一次，已退总额 <= 实付
\* 核心活性（在公平性假设下）：
\*   5. PaymentEventuallyConverges：每笔支付最终收敛到 SUCCEEDED (PAID) 或 CLOSED
\* ============================================================================

EXTENDS Integers

CONSTANTS
    PaymentAmount,      \* 订单实付金额（分），例如 100
    RefundAmount,       \* 退款金额（分），例如 100
    OrderExpiresAt,     \* 订单支付截止时间，例如 1
    PrepayGuard,        \* 在途预下单保护窗口（对应 120s），例如 1
    MaxTime             \* 离散逻辑时钟上限，例如 3

ASSUME PaymentAmount > 0 /\ RefundAmount > 0 /\ RefundAmount <= PaymentAmount
ASSUME OrderExpiresAt >= 1 /\ PrepayGuard >= 1 /\ MaxTime >= OrderExpiresAt + PrepayGuard

VARIABLES
    now,                    \* 离散逻辑时钟 0..MaxTime
    \* 本地订单 / 支付 / 库存预占 / 发货状态
    orderState,             \* "PENDING_PAYMENT" | "CLOSING" | "ACTIVE" | "CANCELLED" | "PAYMENT_EXCEPTION"
    payState,               \* "PENDING" | "SUCCEEDED" | "CLOSED"
    resState,               \* "RESERVED" | "CONFIRMED" | "RELEASED"
    shipped,                \* BOOLEAN：是否已放货
    prepayRequestedAt,      \* -1 (null) 或 0..MaxTime
    paymentRefundedCents,   \* 0..PaymentAmount
    \* 微信侧支付状态与在途网络状态
    wxPayState,             \* "UNCREATED" | "NOTPAY" | "PAYERROR" | "USERPAYING" | "SUCCESS" | "CLOSED"
    wxPayPaidAt,            \* -1 或 0..MaxTime
    prepayInFlight,         \* BOOLEAN：port.prepay 是否仍在途未落地
    closeTaskPhase,         \* "IDLE" | "QUERIED_404" | "QUERIED_NOTPAY" | "CLOSED_ON_WX"
    \* 本地退款意图单与微信侧退款状态
    refundState,            \* "NONE" | "REQUESTED" | "EXECUTING" | "UNKNOWN" | "ABNORMAL" | "SUCCEEDED" | "CANCELLED"
    refundProviderStatus,   \* "NONE" | "UNKNOWN" | "ABNORMAL" | "CLOSED" | "SUCCESS"
    refundLeaseHeld,        \* BOOLEAN：wxRefundInflight 租约是否被持有
    refundCallsInFlight,    \* 0..2：同时在途的 port.refund 外部调用数（含 60s 租约过期后的并发重试）
    refundOutNoCount,       \* 生成的 out_refund_no 个数（固定映射，最多 1 个）
    wxRefundState,          \* "NONE" | "PROCESSING" | "SUCCESS" | "ABNORMAL" | "CLOSED"
    wxRefundIdSettled,      \* 微信渠道退款单号被核销的次数（应 <= 1）
    offlineRefSettled       \* 异常退款线下银行回单核销次数（应 <= 1）

vars == <<
    now, orderState, payState, resState, shipped, prepayRequestedAt,
    paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
    closeTaskPhase, refundState, refundProviderStatus, refundLeaseHeld,
    refundCallsInFlight, refundOutNoCount, wxRefundState, wxRefundIdSettled,
    offlineRefSettled
>>

refundVars == <<
    refundState, refundProviderStatus, refundLeaseHeld, refundCallsInFlight,
    refundOutNoCount, wxRefundState, wxRefundIdSettled, offlineRefSettled
>>

paySideVars == <<
    now, orderState, payState, resState, shipped, prepayRequestedAt,
    wxPayState, wxPayPaidAt, prepayInFlight, closeTaskPhase
>>

\* 对应 handleLiveUncreatedQuery404 / closeUncreatedVerified 中的 120s 保护窗守卫
PrepayGuardElapsed ==
    prepayRequestedAt = -1 \/ now >= prepayRequestedAt + PrepayGuard

\* 对应 TradeOrder.acceptsPaymentAt(paidAt)
AcceptsPaymentAt(t) ==
    orderState \in {"PENDING_PAYMENT", "CLOSING"} /\ t <= OrderExpiresAt

\* ============================================================================
\* 初始状态：已下单预占库存并创建 WECHAT PENDING 支付单
\* ============================================================================
Init ==
    /\ now = 0
    /\ orderState = "PENDING_PAYMENT"
    /\ payState = "PENDING"
    /\ resState = "RESERVED"
    /\ shipped = FALSE
    /\ prepayRequestedAt = -1
    /\ paymentRefundedCents = 0
    /\ wxPayState = "UNCREATED"
    /\ wxPayPaidAt = -1
    /\ prepayInFlight = FALSE
    /\ closeTaskPhase = "IDLE"
    /\ refundState = "NONE"
    /\ refundProviderStatus = "NONE"
    /\ refundLeaseHeld = FALSE
    /\ refundCallsInFlight = 0
    /\ refundOutNoCount = 0
    /\ wxRefundState = "NONE"
    /\ wxRefundIdSettled = 0
    /\ offlineRefSettled = 0

\* ============================================================================
\* 一、微信支付侧动作
\* ============================================================================

\* 1. WechatPaymentCases.prepare：先落/推进 prepayRequestedAt，再在事务外调用 port.prepay（支持重试）
PreparePrepay ==
    /\ orderState = "PENDING_PAYMENT"
    /\ payState = "PENDING"
    /\ now < OrderExpiresAt
    /\ wxPayState = "UNCREATED"
    /\ ~prepayInFlight
    /\ prepayRequestedAt' = IF prepayRequestedAt > now THEN prepayRequestedAt ELSE now
    /\ prepayInFlight' = TRUE
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, paymentRefundedCents,
        wxPayState, wxPayPaidAt, closeTaskPhase, refundVars
       >>

\* 2. 在途 prepay 到达微信建单（UNCREATED -> NOTPAY）或网络丢失
WxPrepayArrive ==
    /\ prepayInFlight
    /\ wxPayState = "UNCREATED"
    /\ wxPayState' = "NOTPAY"
    /\ prepayInFlight' = FALSE
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayPaidAt, closeTaskPhase, refundVars
       >>

WxPrepayDrop ==
    /\ prepayInFlight
    /\ prepayInFlight' = FALSE
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, closeTaskPhase, refundVars
       >>

WxPrepayResolve == WxPrepayArrive \/ WxPrepayDrop

\* 3. 微信侧用户发起支付（受 time_expire = OrderExpiresAt 约束）、支付成功或支付失败(PAYERROR)
WxUserEnterPaying ==
    /\ wxPayState \in {"NOTPAY", "PAYERROR"}
    /\ now <= OrderExpiresAt                         \* 对应 PayRequest.timeExpire = order.expiresAt()
    /\ wxPayState' = "USERPAYING"
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayPaidAt, prepayInFlight, closeTaskPhase,
        refundVars
       >>

WxUserPays ==
    /\ wxPayState \in {"NOTPAY", "USERPAYING"}
    /\ (wxPayState = "USERPAYING" \/ now <= OrderExpiresAt)
    /\ wxPayState' = "SUCCESS"
    /\ wxPayPaidAt' = now
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, prepayInFlight, closeTaskPhase, refundVars
       >>

WxUserPayingAbort ==
    /\ wxPayState = "USERPAYING"
    /\ \E nextSt \in {"NOTPAY", "PAYERROR"} : wxPayState' = nextSt
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayPaidAt, prepayInFlight, closeTaskPhase,
        refundVars
       >>

WxUserPayingResolve == WxUserPays \/ WxUserPayingAbort

\* 3b. 微信侧订单超过 time_expire（OrderExpiresAt）后自动关单，激活 closeVerified 首次查单见 CLOSED 的快路径
WxOrderAutoExpireClose ==
    /\ wxPayState \in {"NOTPAY", "PAYERROR"}
    /\ now > OrderExpiresAt
    /\ wxPayState' = "CLOSED"
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayPaidAt, prepayInFlight, closeTaskPhase,
        refundVars
       >>

\* 4. 买家取消或系统过期任务把 PENDING_PAYMENT 置为 CLOSING（不释放库存）
EnterClosing ==
    /\ orderState = "PENDING_PAYMENT"
    /\ payState = "PENDING"
    /\ orderState' = "CLOSING"
    /\ UNCHANGED <<
        now, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        closeTaskPhase, refundVars
       >>

ExpireToClosing ==
    /\ orderState = "PENDING_PAYMENT"
    /\ payState = "PENDING"
    /\ now > OrderExpiresAt
    /\ orderState' = "CLOSING"
    /\ UNCHANGED <<
        now, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        closeTaskPhase, refundVars
       >>

\* 5. 支付成功事实落地（来自 notification 重复回调、query 查单、reconcilePayment 或 closeVerified）
ApplyPaymentSuccess ==
    /\ wxPayState = "SUCCESS"
    /\ wxPayPaidAt /= -1
    /\ IF payState = "SUCCEEDED"
       THEN UNCHANGED vars                           \* 重复回调幂等返回
       ELSE /\ payState' = "SUCCEEDED"
            /\ closeTaskPhase' = "IDLE"
            /\ IF resState = "RESERVED" /\ AcceptsPaymentAt(wxPayPaidAt)
               THEN /\ resState' = "CONFIRMED"
                    /\ orderState' = "ACTIVE"
               ELSE /\ resState' = IF resState = "RESERVED" THEN "RELEASED" ELSE resState
                    /\ orderState' = "PAYMENT_EXCEPTION"
            /\ UNCHANGED <<
                now, shipped, prepayRequestedAt, paymentRefundedCents,
                wxPayState, wxPayPaidAt, prepayInFlight, refundVars
               >>

\* 6. WechatPaymentCases.closeVerified：阶段 1（首次查单）
CloseVerifiedFirstQuery ==
    /\ orderState = "CLOSING"
    /\ payState = "PENDING"
    /\ closeTaskPhase = "IDLE"
    /\ \/ /\ wxPayState = "UNCREATED"
          /\ PrepayGuardElapsed                      \* INFLIGHT_PREPAY_GUARD_SECONDS 守卫
          /\ closeTaskPhase' = "QUERIED_404"
       \/ /\ wxPayState \in {"NOTPAY", "PAYERROR"}   \* WechatPaymentCases.java:293
          /\ closeTaskPhase' = "QUERIED_NOTPAY"
       \/ /\ wxPayState = "CLOSED"
          /\ closeTaskPhase' = "CLOSED_ON_WX"
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        refundVars
       >>

\* 查单结果未知（USERPAYING 或网络超时）：保持 CLOSING 且不释放库存
CloseVerifiedUnknownQuery ==
    /\ orderState = "CLOSING"
    /\ payState = "PENDING"
    /\ wxPayState \in {"USERPAYING", "NOTPAY", "PAYERROR", "UNCREATED"}
    /\ closeTaskPhase' = "IDLE"
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        refundVars
       >>

\* 7a. closeVerified 阶段 2（正常关单成功：NOTPAY/PAYERROR -> CLOSED 或已 CLOSED）
CloseVerifiedCompleteNotpay ==
    /\ closeTaskPhase = "QUERIED_NOTPAY"
    /\ wxPayState \in {"NOTPAY", "PAYERROR", "CLOSED"}
    /\ wxPayState' = "CLOSED"
    /\ closeTaskPhase' = "CLOSED_ON_WX"
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayPaidAt, prepayInFlight, refundVars
       >>

\* 7b. handleLiveUncreatedQuery404 + closeUncreatedVerified（二次查单仍 404，关单放库）
CloseVerifiedComplete404 ==
    /\ closeTaskPhase = "QUERIED_404"
    /\ wxPayState = "UNCREATED"
    /\ orderState = "CLOSING"
    /\ payState = "PENDING"
    /\ PrepayGuardElapsed
    /\ resState = "RESERVED"
    /\ payState' = "CLOSED"
    /\ orderState' = "CANCELLED"
    /\ resState' = "RELEASED"
    /\ closeTaskPhase' = "IDLE"
    /\ UNCHANGED <<
        now, shipped, prepayRequestedAt, paymentRefundedCents, wxPayState,
        wxPayPaidAt, prepayInFlight, refundVars
       >>

\* 7c. 关单阶段 2 发现并发变化（首次查单为 NOTPAY/PAYERROR 后，微信侧已变 SUCCESS 或 USERPAYING）
CloseVerifiedAbortOnRace ==
    /\ closeTaskPhase = "QUERIED_NOTPAY"
    /\ wxPayState \in {"SUCCESS", "USERPAYING"}
    /\ closeTaskPhase' = "IDLE"
    /\ UNCHANGED <<
        now, orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        refundVars
       >>

\* 8. WechatPaymentCases.commitWechatOrderClosed（本地事务提交关单放库）
CommitWechatClosed ==
    /\ closeTaskPhase = "CLOSED_ON_WX"
    /\ orderState = "CLOSING"
    /\ payState = "PENDING"
    /\ resState = "RESERVED"
    /\ payState' = "CLOSED"
    /\ orderState' = "CANCELLED"
    /\ resState' = "RELEASED"
    /\ closeTaskPhase' = "IDLE"
    /\ UNCHANGED <<
        now, shipped, prepayRequestedAt, paymentRefundedCents, wxPayState,
        wxPayPaidAt, prepayInFlight, refundVars
       >>

\* 9. 履约放货（仅 ACTIVE 且 PAID 订单允许放货，用于验证 UNKNOWN 下绝不放货）
ShipOrder ==
    /\ orderState = "ACTIVE"
    /\ payState = "SUCCEEDED"
    /\ ~shipped
    /\ shipped' = TRUE
    /\ UNCHANGED <<
        now, orderState, payState, resState, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        closeTaskPhase, refundVars
       >>

\* ============================================================================
\* 二、微信退款侧动作（仅在 payState = SUCCEEDED 后发生）
\* ============================================================================

\* 10. 发起退款意图（AfterSalesCases.requestRefund / resolveLatePayment）
CreateRefundRequest ==
    /\ payState = "SUCCEEDED"
    /\ refundState = "NONE"
    /\ refundState' = "REQUESTED"
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundProviderStatus,
        refundLeaseHeld, refundCallsInFlight, refundOutNoCount,
        wxRefundState, wxRefundIdSettled, offlineRefSettled
       >>

\* 11. WechatPaymentCases.executeRefund 阶段 1：独立财务授权 REQUESTED -> EXECUTING 并绑定唯一 out_refund_no
AuthorizeRefund ==
    /\ payState = "SUCCEEDED"
    /\ refundState = "REQUESTED"
    /\ refundState' = "EXECUTING"
    /\ refundOutNoCount' = 1                         \* 固定 channelOutNo(refund.id())，仅绑定 1 个外部单号
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundProviderStatus,
        refundLeaseHeld, refundCallsInFlight, wxRefundState,
        wxRefundIdSettled, offlineRefSettled
       >>

\* 12. WechatPaymentCases.sendRefund 阶段 1：获取在途租约（EXECUTING 或 UNKNOWN 且未持有租约）
SendRefundStart ==
    /\ payState = "SUCCEEDED"
    /\ refundState \in {"EXECUTING", "UNKNOWN"}
    /\ ~refundLeaseHeld
    /\ refundCallsInFlight < 2
    /\ refundLeaseHeld' = TRUE
    /\ refundCallsInFlight' = refundCallsInFlight + 1
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundState, refundProviderStatus,
        refundOutNoCount, wxRefundState, wxRefundIdSettled, offlineRefSettled
       >>

\* 12b. 在途退款租约 TTL（60s）到期，允许补偿任务在原 RPC 尚未返回时并发重发同一 out_refund_no
RefundLeaseExpire ==
    /\ refundLeaseHeld
    /\ refundCallsInFlight > 0
    /\ refundLeaseHeld' = FALSE
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundState, refundProviderStatus,
        refundCallsInFlight, refundOutNoCount, wxRefundState,
        wxRefundIdSettled, offlineRefSettled
       >>

\* 13a. sendRefund 渠道受理并返回 PROCESSING（同一 out_refund_no 幂等受理，释放租约）
SendRefundReturnsProcessing ==
    /\ refundCallsInFlight > 0
    /\ wxRefundState \in {"NONE", "PROCESSING"}
    /\ wxRefundState' = "PROCESSING"
    /\ refundCallsInFlight' = refundCallsInFlight - 1
    /\ refundLeaseHeld' = FALSE
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundState, refundProviderStatus,
        refundOutNoCount, wxRefundIdSettled, offlineRefSettled
       >>

\* 13b. sendRefund 网络超时/未知异常（可能已落到微信 PROCESSING，也可能未达微信 NONE）
\*      本地 catch 将 EXECUTING 标为 UNKNOWN，不更换 out_refund_no，不扣账
SendRefundTimeout(wxAccepted) ==
    /\ refundCallsInFlight > 0
    /\ wxAccepted \in BOOLEAN
    /\ refundCallsInFlight' = refundCallsInFlight - 1
    /\ refundLeaseHeld' = FALSE
    /\ wxRefundState' =
        IF wxRefundState = "NONE" /\ wxAccepted THEN "PROCESSING" ELSE wxRefundState
    /\ IF refundState = "EXECUTING"
       THEN /\ refundState' = "UNKNOWN"
            /\ refundProviderStatus' = "UNKNOWN"
       ELSE /\ UNCHANGED << refundState, refundProviderStatus >>
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundOutNoCount,
        wxRefundIdSettled, offlineRefSettled
       >>

\* 14. 微信侧异步推进退款终态（PROCESSING -> SUCCESS/ABNORMAL/CLOSED；以及 ABNORMAL -> SUCCESS 渠道恢复成功）
WxRefundFinish(finalStatus) ==
    /\ \/ (wxRefundState = "PROCESSING" /\ finalStatus \in {"SUCCESS", "ABNORMAL", "CLOSED"})
       \/ (wxRefundState = "ABNORMAL" /\ finalStatus = "SUCCESS")
    /\ wxRefundState' = finalStatus
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundState, refundProviderStatus,
        refundLeaseHeld, refundCallsInFlight, refundOutNoCount,
        wxRefundIdSettled, offlineRefSettled
       >>

\* 15. WechatPaymentCases.applyRefund（来自 sendRefund 返回、reconcileRefund 查单或重复 notification 回调）
\*     忠实对应 AfterSalesRefundFlow.claimRefundFact (L240-245)：
\*     - 若本地已 SUCCEEDED（同单重复微信通知，或已由线下银行回单结案导致流水号冲突回滚）：绝不二次核销
\*     - 若本地为 EXECUTING / UNKNOWN / ABNORMAL：按 RefundOrderState.isConfirmableByChannel() 核销一次
ApplyRefundFactSuccess ==
    /\ wxRefundState = "SUCCESS"
    /\ refundState \in {"EXECUTING", "UNKNOWN", "ABNORMAL", "SUCCEEDED"}
    /\ IF refundState = "SUCCEEDED"
       THEN UNCHANGED vars                           \* 同号幂等返回，或线下银行已结案触发 REFUND_REFERENCE_MISMATCH 回滚
       ELSE /\ refundState' = "SUCCEEDED"
            /\ refundProviderStatus' = "SUCCESS"
            /\ paymentRefundedCents' = paymentRefundedCents + RefundAmount
            /\ wxRefundIdSettled' = wxRefundIdSettled + 1
            /\ UNCHANGED <<
                paySideVars, refundLeaseHeld, refundCallsInFlight,
                refundOutNoCount, wxRefundState, offlineRefSettled
               >>

ApplyRefundFactAbnormal ==
    /\ wxRefundState \in {"ABNORMAL", "CLOSED"}
    /\ refundState \in {"EXECUTING", "UNKNOWN", "ABNORMAL"}
    /\ refundState' = "ABNORMAL"
    /\ refundProviderStatus' = wxRefundState
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundLeaseHeld,
        refundCallsInFlight, refundOutNoCount, wxRefundState,
        wxRefundIdSettled, offlineRefSettled
       >>

\* 16. WechatPaymentCases.reconcileRefund 遇 404：使用同一 out_refund_no 重新发起 sendRefund
ReconcileRefund404Resend ==
    /\ refundState \in {"EXECUTING", "UNKNOWN"}
    /\ wxRefundState = "NONE"
    /\ ~refundLeaseHeld
    /\ refundCallsInFlight < 2
    /\ refundLeaseHeld' = TRUE
    /\ refundCallsInFlight' = refundCallsInFlight + 1
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundState, refundProviderStatus,
        refundOutNoCount, wxRefundState, wxRefundIdSettled, offlineRefSettled
       >>

\* 17. WechatPaymentCases.resolveAbnormalRefund（异常退款经线下银行回单结案）
ResolveAbnormalOffline ==
    /\ refundState = "ABNORMAL"
    /\ refundState' = "SUCCEEDED"
    /\ refundProviderStatus' = "SUCCESS"
    /\ paymentRefundedCents' = paymentRefundedCents + RefundAmount
    /\ offlineRefSettled' = offlineRefSettled + 1
    /\ UNCHANGED <<
        paySideVars, refundLeaseHeld, refundCallsInFlight,
        refundOutNoCount, wxRefundState, wxRefundIdSettled
       >>

\* 18. AfterSalesRefundFlow.cancelRefund（仅 REQUESTED 或 ABNORMAL+CLOSED 允许取消退款单）
CancelRefund ==
    /\ \/ refundState = "REQUESTED"
       \/ (refundState = "ABNORMAL" /\ refundProviderStatus = "CLOSED")
    /\ refundState' = "CANCELLED"
    /\ UNCHANGED <<
        paySideVars, paymentRefundedCents, refundProviderStatus,
        refundLeaseHeld, refundCallsInFlight, refundOutNoCount,
        wxRefundState, wxRefundIdSettled, offlineRefSettled
       >>

\* ============================================================================
\* 三、逻辑时钟推进（体现 120s 保护窗假设：在途 HTTP prepay 在保护窗届满前必然结束或失败）
\* ============================================================================
Tick ==
    /\ now < MaxTime
    /\ ~(prepayInFlight /\ now + 1 >= prepayRequestedAt + PrepayGuard)
    /\ now' = now + 1
    /\ UNCHANGED <<
        orderState, payState, resState, shipped, prepayRequestedAt,
        paymentRefundedCents, wxPayState, wxPayPaidAt, prepayInFlight,
        closeTaskPhase, refundVars
       >>

Next ==
    \/ PreparePrepay
    \/ WxPrepayArrive
    \/ WxPrepayDrop
    \/ WxUserEnterPaying
    \/ WxUserPays
    \/ WxUserPayingAbort
    \/ WxOrderAutoExpireClose
    \/ EnterClosing
    \/ ExpireToClosing
    \/ ApplyPaymentSuccess
    \/ CloseVerifiedFirstQuery
    \/ CloseVerifiedUnknownQuery
    \/ CloseVerifiedCompleteNotpay
    \/ CloseVerifiedComplete404
    \/ CloseVerifiedAbortOnRace
    \/ CommitWechatClosed
    \/ ShipOrder
    \/ CreateRefundRequest
    \/ AuthorizeRefund
    \/ SendRefundStart
    \/ RefundLeaseExpire
    \/ SendRefundReturnsProcessing
    \/ \E accepted \in BOOLEAN : SendRefundTimeout(accepted)
    \/ \E st \in {"SUCCESS", "ABNORMAL", "CLOSED"} : WxRefundFinish(st)
    \/ ApplyRefundFactSuccess
    \/ ApplyRefundFactAbnormal
    \/ ReconcileRefund404Resend
    \/ ResolveAbnormalOffline
    \/ CancelRefund
    \/ Tick

\* 活性验证的公平性假设：
\*   - 弱公平 WF：时钟持续推进、在途 prepay 最终结束、过期任务最终触发 CLOSING、已到账事实最终落地
\*   - 强公平 SF：瞬态网络超时与并发冲突不永久阻断补偿关单 RPC 与本地提交
Fairness ==
    /\ SF_vars(Tick)
    /\ WF_vars(WxPrepayResolve)
    /\ WF_vars(WxUserPayingResolve)
    /\ WF_vars(ExpireToClosing)
    /\ WF_vars(ApplyPaymentSuccess)
    /\ SF_vars(CloseVerifiedFirstQuery)
    /\ SF_vars(CloseVerifiedCompleteNotpay)
    /\ SF_vars(CloseVerifiedComplete404)
    /\ SF_vars(CloseVerifiedAbortOnRace)
    /\ SF_vars(CommitWechatClosed)

Spec == Init /\ [][Next]_vars /\ Fairness

\* ============================================================================
\* 安全性不变量
\* ============================================================================
TypeOK ==
    /\ now \in 0..MaxTime
    /\ orderState \in {"PENDING_PAYMENT", "CLOSING", "ACTIVE", "CANCELLED", "PAYMENT_EXCEPTION"}
    /\ payState \in {"PENDING", "SUCCEEDED", "CLOSED"}
    /\ resState \in {"RESERVED", "CONFIRMED", "RELEASED"}
    /\ shipped \in BOOLEAN
    /\ prepayRequestedAt \in {-1} \cup (0..MaxTime)
    /\ paymentRefundedCents \in 0..PaymentAmount
    /\ wxPayState \in {"UNCREATED", "NOTPAY", "PAYERROR", "USERPAYING", "SUCCESS", "CLOSED"}
    /\ wxPayPaidAt \in {-1} \cup (0..MaxTime)
    /\ prepayInFlight \in BOOLEAN
    /\ closeTaskPhase \in {"IDLE", "QUERIED_404", "QUERIED_NOTPAY", "CLOSED_ON_WX"}
    /\ refundState \in {"NONE", "REQUESTED", "EXECUTING", "UNKNOWN", "ABNORMAL", "SUCCEEDED", "CANCELLED"}
    /\ refundProviderStatus \in {"NONE", "UNKNOWN", "ABNORMAL", "CLOSED", "SUCCESS"}
    /\ refundLeaseHeld \in BOOLEAN
    /\ refundCallsInFlight \in 0..2
    /\ refundOutNoCount \in 0..2
    /\ wxRefundState \in {"NONE", "PROCESSING", "SUCCESS", "ABNORMAL", "CLOSED"}
    /\ wxRefundIdSettled \in 0..2
    /\ offlineRefSettled \in 0..2

\* 不变量 1：UNKNOWN / 未确定支付结果下不放货、不释放库存
UnknownNoShipOrRelease ==
    /\ (payState = "PENDING") => (resState = "RESERVED" /\ ~shipped)
    /\ (orderState = "CLOSING") => (resState = "RESERVED" /\ ~shipped)
    /\ shipped => (orderState = "ACTIVE" /\ payState = "SUCCEEDED" /\ resState = "CONFIRMED")

\* 不变量 2：预下单仍在途时不得按 404 关单放库
NoCloseWhilePrepayInFlight ==
    prepayInFlight => (payState = "PENDING" /\ resState = "RESERVED")

\* 不变量 3：退款 UNKNOWN/在途时不重复退款、不更换 out_refund_no、不提前记账退款金额
UnknownNoDuplicateRefund ==
    /\ refundOutNoCount <= 1
    /\ (refundState \in {"REQUESTED", "EXECUTING", "UNKNOWN", "ABNORMAL", "CANCELLED"})
        => (paymentRefundedCents = 0 /\ wxRefundIdSettled = 0 /\ offlineRefSettled = 0)

\* 不变量 4：同一渠道退款单号只核销一次，总退款额不超过实付，且微信与线下结案互斥
ChannelRefundNoSettledOnce ==
    /\ wxRefundIdSettled <= 1
    /\ offlineRefSettled <= 1
    /\ wxRefundIdSettled + offlineRefSettled <= 1
    /\ paymentRefundedCents <= PaymentAmount
    /\ (refundState = "SUCCEEDED") <=> (wxRefundIdSettled + offlineRefSettled = 1 /\ paymentRefundedCents = RefundAmount)

\* ============================================================================
\* 活性性质
\* ============================================================================
\* 活性 1：每笔支付最终收敛到 SUCCEEDED (PAID) 或 CLOSED
PaymentEventuallyConverges ==
    <>(payState \in {"SUCCEEDED", "CLOSED"})

\* 活性 2：进入 CLOSING 的订单最终一定离开 CLOSING（收敛到 ACTIVE / CANCELLED / PAYMENT_EXCEPTION）
ClosingEventuallyResolves ==
    [](orderState = "CLOSING" => <>(orderState \in {"ACTIVE", "CANCELLED", "PAYMENT_EXCEPTION"}))

=============================================================================
