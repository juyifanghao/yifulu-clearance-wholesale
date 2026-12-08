------------------------- MODULE CheckoutReservation -------------------------
\* ============================================================================
\* 协议 1：结算预占 -> 下单 -> 支付确认或超时关闭 -> 释放库存
\*
\* 忠实建模当前代码：
\*   - CheckoutCases.place (market-case/.../CheckoutCases.java)
\*   - PaymentCases.{create,voucher,applyFact,cancel,confirmUnpaid,cancelAndRelease}
\*   - ReliabilityJobs.{expireOrderInTransaction,canAutoClosePendingPayment}
\*   - InventoryItem.{reserve,confirm,release} & StockReservation
\*
\* 参与者：至少 2 个买家并发争抢同一库存聚合 + 1 个系统过期任务。
\* 核心不变量：
\*   1. NoOversell：不超卖且满足库存守恒（onHand + sold = InitialStock 等）
\*   2. NoDuplicateConfirmOrRelease：同一预占最多被确认或释放一次，且二者互斥
\*   3. ClosingHoldsStock：CLOSING 状态下不释放库存，直到渠道确认关闭
\* ============================================================================

EXTENDS Integers, FiniteSets

CONSTANTS
    Buyers,         \* 并发买家集合，例如 {"b1", "b2"}
    InitialStock,   \* 单一 InventoryItem 初始库存，例如 2
    MaxTime         \* 离散逻辑时钟上限，例如 3

ASSUME InitialStock \in Nat /\ InitialStock >= 1
ASSUME MaxTime \in Nat /\ MaxTime >= 2
ASSUME Cardinality(Buyers) >= 2

Channels == {"TEST", "BANK", "WECHAT"}

VARIABLES
    \* InventoryItem 聚合状态（onHand 含 reserved，付款确认后 onHand 减、sold 增）
    onHand,
    reserved,
    sold,
    \* 系统离散时钟
    now,
    \* 每位买家对应一笔 TradeOrder + StockReservation + PaymentOrder 的状态
    orderState,             \* "NONE" | "PENDING_PAYMENT" | "CLOSING" | "ACTIVE" | "CANCELLED" | "PAYMENT_EXCEPTION"
    orderPaymentState,      \* "NONE" | "UNPAID" | "PAID" | "CAPTURED_EXCEPTION"
    orderQty,               \* 0..InitialStock
    orderExpiresAt,         \* 0..MaxTime
    resState,               \* "NONE" | "RESERVED" | "CONFIRMED" | "RELEASED"
    payState,               \* "NONE" | "PENDING" | "SUCCEEDED" | "CLOSED"
    payChannel,             \* "NONE" | "TEST" | "BANK" | "WECHAT"
    hasSubmittedVoucher,    \* 银行渠道是否存在待审核 SUBMITTED 水单
    voucherEverSubmitted,   \* 银行渠道是否已首次提交过水单（对应 PaymentOrder.verificationDeadlineAt != null，仅首次顺延截止时间）
    channelClosedConfirmed, \* 外部渠道/财务是否已核验确认未付款关闭
    \* 辅助观测变量（用于不变量断言：同一预占不被重复确认或释放）
    resConfirmCount,
    resReleaseCount

vars == <<
    onHand, reserved, sold, now,
    orderState, orderPaymentState, orderQty, orderExpiresAt,
    resState, payState, payChannel, hasSubmittedVoucher, voucherEverSubmitted,
    channelClosedConfirmed, resConfirmCount, resReleaseCount
>>

\* 有限集求和辅助算子
RECURSIVE SumOver(_, _)
SumOver(S, f) ==
    IF S = {} THEN 0
    ELSE LET x == CHOOSE y \in S : TRUE
         IN f[x] + SumOver(S \ {x}, f)

Available == onHand - reserved

\* 对应 TradeOrderState.isPayableWindow()
IsPayableWindow(s) == s \in {"PENDING_PAYMENT", "CLOSING"}

\* 对应 TradeOrder.acceptsPaymentAt(paidAt)
AcceptsPaymentAt(b, paidAt) ==
    IsPayableWindow(orderState[b]) /\ paidAt <= orderExpiresAt[b]

\* 对应 ReliabilityJobs.canAutoClosePendingPayment(tx, payment)（非 LIVE_MODE 下 TEST 可自动关闭）
CanAutoClosePendingPayment(b) ==
    \/ payChannel[b] = "TEST"
    \/ (payChannel[b] = "BANK" /\ ~hasSubmittedVoucher[b])

\* ============================================================================
\* 初始状态
\* ============================================================================
Init ==
    /\ onHand = InitialStock
    /\ reserved = 0
    /\ sold = 0
    /\ now = 0
    /\ orderState = [b \in Buyers |-> "NONE"]
    /\ orderPaymentState = [b \in Buyers |-> "NONE"]
    /\ orderQty = [b \in Buyers |-> 0]
    /\ orderExpiresAt = [b \in Buyers |-> 0]
    /\ resState = [b \in Buyers |-> "NONE"]
    /\ payState = [b \in Buyers |-> "NONE"]
    /\ payChannel = [b \in Buyers |-> "NONE"]
    /\ hasSubmittedVoucher = [b \in Buyers |-> FALSE]
    /\ voucherEverSubmitted = [b \in Buyers |-> FALSE]
    /\ channelClosedConfirmed = [b \in Buyers |-> FALSE]
    /\ resConfirmCount = [b \in Buyers |-> 0]
    /\ resReleaseCount = [b \in Buyers |-> 0]

\* ============================================================================
\* 动作 1：CheckoutCases.place（锁库存预占 + 创建 TradeOrder 与 StockReservation）
\* ============================================================================
PlaceOrder(b, qty) ==
    /\ orderState[b] = "NONE"
    /\ qty \in 1..InitialStock
    /\ Available >= qty                             \* InventoryItem.reserve 守卫
    /\ now < MaxTime - 1                            \* 确保延展后仍可到达 now > orderExpiresAt 触发过期任务
    /\ reserved' = reserved + qty
    /\ orderState' = [orderState EXCEPT ![b] = "PENDING_PAYMENT"]
    /\ orderPaymentState' = [orderPaymentState EXCEPT ![b] = "UNPAID"]
    /\ orderQty' = [orderQty EXCEPT ![b] = qty]
    /\ orderExpiresAt' = [orderExpiresAt EXCEPT ![b] = now + 1]
    /\ resState' = [resState EXCEPT ![b] = "RESERVED"]
    /\ UNCHANGED <<
        onHand, sold, now, payState, payChannel, hasSubmittedVoucher,
        voucherEverSubmitted, channelClosedConfirmed, resConfirmCount,
        resReleaseCount
       >>

\* ============================================================================
\* 动作 2：PaymentCases.create（创建唯一支付单；BANK 延展预占窗口）
\* ============================================================================
CreatePayment(b, ch) ==
    /\ orderState[b] = "PENDING_PAYMENT"
    /\ now < orderExpiresAt[b]
    /\ payState[b] = "NONE"
    /\ ch \in Channels
    /\ payState' = [payState EXCEPT ![b] = "PENDING"]
    /\ payChannel' = [payChannel EXCEPT ![b] = ch]
    /\ LET newDeadline ==
            IF ch = "BANK" /\ orderExpiresAt[b] < MaxTime - 1
            THEN orderExpiresAt[b] + 1
            ELSE orderExpiresAt[b]
       IN orderExpiresAt' = [orderExpiresAt EXCEPT ![b] = newDeadline]
    /\ UNCHANGED <<
        onHand, reserved, sold, now, orderState, orderPaymentState, orderQty,
        resState, hasSubmittedVoucher, voucherEverSubmitted,
        channelClosedConfirmed, resConfirmCount, resReleaseCount
       >>

\* ============================================================================
\* 动作 3：PaymentCases.voucher（银行对公提交水单，仅首次提交顺延核验期；不直接确认到账）
\* ============================================================================
SubmitBankVoucher(b) ==
    /\ payChannel[b] = "BANK"
    /\ payState[b] = "PENDING"
    /\ orderState[b] = "PENDING_PAYMENT"
    /\ now < orderExpiresAt[b]
    /\ ~hasSubmittedVoucher[b]
    /\ hasSubmittedVoucher' = [hasSubmittedVoucher EXCEPT ![b] = TRUE]
    /\ voucherEverSubmitted' = [voucherEverSubmitted EXCEPT ![b] = TRUE]
    /\ LET newDeadline ==
            IF ~voucherEverSubmitted[b] /\ orderExpiresAt[b] < MaxTime - 1
            THEN orderExpiresAt[b] + 1
            ELSE orderExpiresAt[b]
       IN orderExpiresAt' = [orderExpiresAt EXCEPT ![b] = newDeadline]
    /\ UNCHANGED <<
        onHand, reserved, sold, now, orderState, orderPaymentState, orderQty,
        resState, payState, payChannel, channelClosedConfirmed,
        resConfirmCount, resReleaseCount
       >>

\* ============================================================================
\* 动作 4：PaymentCases.verifyBank(approve = false)（财务驳回水单，恢复可自动关单条件）
\* ============================================================================
RejectBankVoucher(b) ==
    /\ payChannel[b] = "BANK"
    /\ payState[b] = "PENDING"
    /\ hasSubmittedVoucher[b]
    /\ hasSubmittedVoucher' = [hasSubmittedVoucher EXCEPT ![b] = FALSE]
    /\ UNCHANGED <<
        onHand, reserved, sold, now, orderState, orderPaymentState, orderQty,
        orderExpiresAt, resState, payState, payChannel, voucherEverSubmitted,
        channelClosedConfirmed, resConfirmCount, resReleaseCount
       >>

\* ============================================================================
\* 动作 5：PaymentCases.applyFact（收到已验签/已核验实收事实，含准时到账与迟到入账）
\*   - PaymentOrder.confirm 允许 PENDING 或 CLOSED 承接实收事实
\*   - 若 StockReservation 仍 RESERVED 且 order.acceptsPaymentAt(paidAt)，确认扣减库存
\*   - 否则若仍 RESERVED 则释放预占，并将订单转入 PAYMENT_EXCEPTION
\* ============================================================================
ApplyPaymentFact(b, paidAt) ==
    /\ payState[b] \in {"PENDING", "CLOSED"}
    /\ paidAt \in 0..now
    /\ payState' = [payState EXCEPT ![b] = "SUCCEEDED"]
    /\ IF resState[b] = "RESERVED" /\ AcceptsPaymentAt(b, paidAt)
       THEN \* 正常到账：InventoryItem.confirm + StockReservation.confirm + TradeOrder.paid
            /\ onHand' = onHand - orderQty[b]
            /\ reserved' = reserved - orderQty[b]
            /\ sold' = sold + orderQty[b]
            /\ resState' = [resState EXCEPT ![b] = "CONFIRMED"]
            /\ resConfirmCount' = [resConfirmCount EXCEPT ![b] = @ + 1]
            /\ resReleaseCount' = resReleaseCount
            /\ orderState' = [orderState EXCEPT ![b] = "ACTIVE"]
            /\ orderPaymentState' = [orderPaymentState EXCEPT ![b] = "PAID"]
       ELSE \* 迟到或已关单异常入账：若仍占库存则释放，并落 PAYMENT_EXCEPTION
            /\ onHand' = onHand
            /\ sold' = sold
            /\ resConfirmCount' = resConfirmCount
            /\ IF resState[b] = "RESERVED"
               THEN /\ reserved' = reserved - orderQty[b]
                    /\ resState' = [resState EXCEPT ![b] = "RELEASED"]
                    /\ resReleaseCount' = [resReleaseCount EXCEPT ![b] = @ + 1]
               ELSE /\ reserved' = reserved
                    /\ resState' = resState
                    /\ resReleaseCount' = resReleaseCount
            /\ orderState' = [orderState EXCEPT ![b] = "PAYMENT_EXCEPTION"]
            /\ orderPaymentState' = [orderPaymentState EXCEPT ![b] = "CAPTURED_EXCEPTION"]
    /\ UNCHANGED <<
        now, orderQty, orderExpiresAt, payChannel,
        hasSubmittedVoucher, voucherEverSubmitted, channelClosedConfirmed
       >>

\* ============================================================================
\* 动作 5b：PaymentCases.claimBank（财务无水单直接认领银行来款，含未建支付单/已关单补建）
\* ============================================================================
ClaimBank(b, paidAt) ==
    /\ orderState[b] \in {"PENDING_PAYMENT", "CLOSING", "CANCELLED"}
    /\ orderPaymentState[b] = "UNPAID"
    /\ \/ payState[b] = "NONE"
       \/ (payState[b] = "CLOSED" /\ payChannel[b] /= "BANK")
    /\ paidAt \in 0..now
    /\ payChannel' = [payChannel EXCEPT ![b] = "BANK"]
    /\ payState' = [payState EXCEPT ![b] = "SUCCEEDED"]
    /\ IF resState[b] = "RESERVED" /\ AcceptsPaymentAt(b, paidAt)
       THEN /\ onHand' = onHand - orderQty[b]
            /\ reserved' = reserved - orderQty[b]
            /\ sold' = sold + orderQty[b]
            /\ resState' = [resState EXCEPT ![b] = "CONFIRMED"]
            /\ resConfirmCount' = [resConfirmCount EXCEPT ![b] = @ + 1]
            /\ resReleaseCount' = resReleaseCount
            /\ orderState' = [orderState EXCEPT ![b] = "ACTIVE"]
            /\ orderPaymentState' = [orderPaymentState EXCEPT ![b] = "PAID"]
       ELSE /\ onHand' = onHand
            /\ sold' = sold
            /\ resConfirmCount' = resConfirmCount
            /\ IF resState[b] = "RESERVED"
               THEN /\ reserved' = reserved - orderQty[b]
                    /\ resState' = [resState EXCEPT ![b] = "RELEASED"]
                    /\ resReleaseCount' = [resReleaseCount EXCEPT ![b] = @ + 1]
               ELSE /\ reserved' = reserved
                    /\ resState' = resState
                    /\ resReleaseCount' = resReleaseCount
            /\ orderState' = [orderState EXCEPT ![b] = "PAYMENT_EXCEPTION"]
            /\ orderPaymentState' = [orderPaymentState EXCEPT ![b] = "CAPTURED_EXCEPTION"]
    /\ UNCHANGED <<
        now, orderQty, orderExpiresAt, hasSubmittedVoucher,
        voucherEverSubmitted, channelClosedConfirmed
       >>

\* ============================================================================
\* 动作 6：PaymentCases.cancel（买家取消订单）
\*   - 若未创建支付单或支付单已 CLOSED：直接 cancelAndRelease
\*   - 若支付单为 PENDING：仅置为 CLOSING，不释放库存（等待渠道/财务关单核查）
\* ============================================================================
BuyerCancel(b) ==
    /\ orderState[b] = "PENDING_PAYMENT"
    /\ IF payState[b] = "PENDING"
       THEN /\ orderState' = [orderState EXCEPT ![b] = "CLOSING"]
            /\ UNCHANGED <<
                onHand, reserved, sold, now, orderPaymentState, orderQty,
                orderExpiresAt, resState, payState, payChannel,
                hasSubmittedVoucher, voucherEverSubmitted,
                channelClosedConfirmed, resConfirmCount, resReleaseCount
               >>
       ELSE /\ payState[b] \in {"NONE", "CLOSED"}
            /\ resState[b] = "RESERVED"
            /\ reserved' = reserved - orderQty[b]
            /\ resState' = [resState EXCEPT ![b] = "RELEASED"]
            /\ resReleaseCount' = [resReleaseCount EXCEPT ![b] = @ + 1]
            /\ orderState' = [orderState EXCEPT ![b] = "CANCELLED"]
            /\ UNCHANGED <<
                onHand, sold, now, orderPaymentState, orderQty, orderExpiresAt,
                payState, payChannel, hasSubmittedVoucher,
                voucherEverSubmitted, channelClosedConfirmed, resConfirmCount
               >>

\* ============================================================================
\* 动作 7：ReliabilityJobs.expireOrderInTransaction（系统过期任务）
\*   - 仅处理 PENDING_PAYMENT / CLOSING 且 now > orderExpiresAt 的订单
\*   - 无支付单或支付单已 CLOSED -> cancelAndRelease
\*   - PENDING 且满足 canAutoClosePendingPayment -> 关闭支付单并 cancelAndRelease
\*   - PENDING 且不可自动关闭（WECHAT 或已交水单 BANK）-> PENDING_PAYMENT 转 CLOSING，不释放库存
\* ============================================================================
ExpireJob(b) ==
    /\ orderState[b] \in {"PENDING_PAYMENT", "CLOSING"}
    /\ now > orderExpiresAt[b]
    /\ IF payState[b] \in {"NONE", "CLOSED"}
       THEN /\ resState[b] = "RESERVED"
            /\ reserved' = reserved - orderQty[b]
            /\ resState' = [resState EXCEPT ![b] = "RELEASED"]
            /\ resReleaseCount' = [resReleaseCount EXCEPT ![b] = @ + 1]
            /\ orderState' = [orderState EXCEPT ![b] = "CANCELLED"]
            /\ UNCHANGED <<
                onHand, sold, now, orderPaymentState, orderQty, orderExpiresAt,
                payState, payChannel, hasSubmittedVoucher,
                voucherEverSubmitted, channelClosedConfirmed, resConfirmCount
               >>
       ELSE /\ payState[b] = "PENDING"
            /\ IF CanAutoClosePendingPayment(b)
               THEN /\ resState[b] = "RESERVED"
                    /\ payState' = [payState EXCEPT ![b] = "CLOSED"]
                    /\ reserved' = reserved - orderQty[b]
                    /\ resState' = [resState EXCEPT ![b] = "RELEASED"]
                    /\ resReleaseCount' = [resReleaseCount EXCEPT ![b] = @ + 1]
                    /\ orderState' = [orderState EXCEPT ![b] = "CANCELLED"]
                    /\ UNCHANGED <<
                        onHand, sold, now, orderPaymentState, orderQty,
                        orderExpiresAt, payChannel, hasSubmittedVoucher,
                        voucherEverSubmitted, channelClosedConfirmed,
                        resConfirmCount
                       >>
               ELSE /\ orderState[b] = "PENDING_PAYMENT"
                    /\ orderState' = [orderState EXCEPT ![b] = "CLOSING"]
                    /\ UNCHANGED <<
                        onHand, reserved, sold, now, orderPaymentState,
                        orderQty, orderExpiresAt, resState, payState,
                        payChannel, hasSubmittedVoucher, voucherEverSubmitted,
                        channelClosedConfirmed, resConfirmCount, resReleaseCount
                       >>

\* ============================================================================
\* 动作 8：渠道确认未付关闭（PaymentCases.confirmUnpaid / WechatPaymentCases.closeVerified）
\*   - 仅允许 CLOSING + PENDING 的订单在确认渠道关闭后，关闭支付单并释放预占库存
\* ============================================================================
ConfirmUnpaidClose(b) ==
    /\ orderState[b] = "CLOSING"
    /\ payState[b] = "PENDING"
    /\ resState[b] = "RESERVED"
    /\ channelClosedConfirmed' = [channelClosedConfirmed EXCEPT ![b] = TRUE]
    /\ payState' = [payState EXCEPT ![b] = "CLOSED"]
    /\ reserved' = reserved - orderQty[b]
    /\ resState' = [resState EXCEPT ![b] = "RELEASED"]
    /\ resReleaseCount' = [resReleaseCount EXCEPT ![b] = @ + 1]
    /\ orderState' = [orderState EXCEPT ![b] = "CANCELLED"]
    /\ UNCHANGED <<
        onHand, sold, now, orderPaymentState, orderQty, orderExpiresAt,
        payChannel, hasSubmittedVoucher, voucherEverSubmitted, resConfirmCount
       >>

\* ============================================================================
\* 动作 9：逻辑时钟推进
\* ============================================================================
Tick ==
    /\ now < MaxTime
    /\ now' = now + 1
    /\ UNCHANGED <<
        onHand, reserved, sold, orderState, orderPaymentState, orderQty,
        orderExpiresAt, resState, payState, payChannel, hasSubmittedVoucher,
        voucherEverSubmitted, channelClosedConfirmed, resConfirmCount,
        resReleaseCount
       >>

Next ==
    \/ \E b \in Buyers, qty \in 1..InitialStock : PlaceOrder(b, qty)
    \/ \E b \in Buyers, ch \in Channels : CreatePayment(b, ch)
    \/ \E b \in Buyers : SubmitBankVoucher(b)
    \/ \E b \in Buyers : RejectBankVoucher(b)
    \/ \E b \in Buyers, t \in 0..now : ApplyPaymentFact(b, t)
    \/ \E b \in Buyers, t \in 0..now : ClaimBank(b, t)
    \/ \E b \in Buyers : BuyerCancel(b)
    \/ \E b \in Buyers : ExpireJob(b)
    \/ \E b \in Buyers : ConfirmUnpaidClose(b)
    \/ Tick

Spec == Init /\ [][Next]_vars

\* ============================================================================
\* 不变量
\* ============================================================================
TypeOK ==
    /\ onHand \in 0..InitialStock
    /\ reserved \in 0..InitialStock
    /\ sold \in 0..InitialStock
    /\ now \in 0..MaxTime
    /\ orderState \in [Buyers -> {"NONE", "PENDING_PAYMENT", "CLOSING", "ACTIVE", "CANCELLED", "PAYMENT_EXCEPTION"}]
    /\ orderPaymentState \in [Buyers -> {"NONE", "UNPAID", "PAID", "CAPTURED_EXCEPTION"}]
    /\ orderQty \in [Buyers -> 0..InitialStock]
    /\ orderExpiresAt \in [Buyers -> 0..MaxTime]
    /\ resState \in [Buyers -> {"NONE", "RESERVED", "CONFIRMED", "RELEASED"}]
    /\ payState \in [Buyers -> {"NONE", "PENDING", "SUCCEEDED", "CLOSED"}]
    /\ payChannel \in [Buyers -> {"NONE", "TEST", "BANK", "WECHAT"}]
    /\ hasSubmittedVoucher \in [Buyers -> BOOLEAN]
    /\ voucherEverSubmitted \in [Buyers -> BOOLEAN]
    /\ channelClosedConfirmed \in [Buyers -> BOOLEAN]
    /\ resConfirmCount \in [Buyers -> Nat]
    /\ resReleaseCount \in [Buyers -> Nat]

\* 不变量 1：不超卖与库存三账守恒
NoOversell ==
    /\ onHand >= 0
    /\ reserved >= 0
    /\ sold >= 0
    /\ reserved <= onHand
    /\ onHand + sold = InitialStock
    /\ reserved = SumOver({b \in Buyers : resState[b] = "RESERVED"}, orderQty)
    /\ sold = SumOver({b \in Buyers : resState[b] = "CONFIRMED"}, orderQty)

\* 不变量 2：同一预占不被重复确认或释放，且确认与释放互斥
NoDuplicateConfirmOrRelease ==
    \A b \in Buyers :
        /\ resConfirmCount[b] <= 1
        /\ resReleaseCount[b] <= 1
        /\ resConfirmCount[b] + resReleaseCount[b] <= 1
        /\ (resState[b] = "CONFIRMED") <=> (resConfirmCount[b] = 1)
        /\ (resState[b] = "RELEASED") <=> (resReleaseCount[b] = 1)

\* 不变量 3：CLOSING 状态下不释放库存，且需渠道确认关闭的渠道（WECHAT / 已交水单 BANK）未确认前不取消放库
ClosingHoldsStock ==
    \A b \in Buyers :
        /\ (orderState[b] = "CLOSING") => (resState[b] = "RESERVED")
        /\ (orderState[b] = "CANCELLED" /\ payChannel[b] = "WECHAT")
            => (payState[b] = "CLOSED" /\ channelClosedConfirmed[b])
        /\ (orderState[b] = "CANCELLED" /\ payChannel[b] = "BANK" /\ hasSubmittedVoucher[b])
            => (payState[b] = "CLOSED" /\ channelClosedConfirmed[b])

\* 不变量 4：已付款订单与异常入账订单的库存/支付状态一致性
OrderStockConsistency ==
    \A b \in Buyers :
        /\ (orderState[b] = "ACTIVE")
            => (resState[b] = "CONFIRMED" /\ payState[b] = "SUCCEEDED" /\ orderPaymentState[b] = "PAID")
        /\ (orderState[b] = "PAYMENT_EXCEPTION")
            => (resState[b] = "RELEASED" /\ payState[b] = "SUCCEEDED" /\ orderPaymentState[b] = "CAPTURED_EXCEPTION")
        /\ (orderState[b] = "CANCELLED")
            => (resState[b] = "RELEASED" /\ payState[b] \in {"NONE", "CLOSED"})

=============================================================================
