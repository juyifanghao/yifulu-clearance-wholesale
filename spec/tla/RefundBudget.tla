---------------------------- MODULE RefundBudget ----------------------------
\* ============================================================================
\* 协议 3：售后多池退款预算的占用、释放、确认与收货互斥
\*
\* 忠实建模当前代码：
\*   - RefundBudget.{reserve,release,confirm,confirmedReceived}
\*   - RefundTargetPolicy.{computeLine,reserve}（未发 UNSHIPPED / 在途包裹 IN_TRANSIT / 已签收 POST_RECEIPT 三池）
\*   - AfterSalesCases.{open,review,dispute,withdraw,requestRefund}
\*   - AfterSalesReturnFlow.{returnGoods,inspect}
\*   - AfterSalesRefundFlow.{confirmRefund,cancelRefund,applyRefundFact}
\*   - ReliabilityJobs.expireAfterSales（REJECTED 申诉超时 / RETURN_REQUIRED 退货超时）
\*   - TradeOrder.{ship,receiveDelta,receiveChecked,applyRefund}
\*
\* 核心不变量：
\*   1. RefundTotalBounded：成功退款总额 <= 订单实付，在途占用 + 已退 <= 订单实付
\*   2. BudgetConservation：账本 held / paid 与各售后单分配严格守恒
\*   3. NoDuplicateReleaseOrConfirm：每笔售后的预算最多被释放或确认一次且互斥
\*   4. NoReceiptDuringInFlightRefund：在途退款期间不能确认收货（防止钱货双得）
\*   5. FulfillmentAndPoolConservation：多池可用量非负且实物履约守恒
\* ============================================================================

EXTENDS Integers, FiniteSets

CONSTANTS
    Cases,          \* 并发售后单槽位集合，例如 {"c1", "c2"}
    Shipments,      \* 履约包裹集合，例如 {"s1", "s2"}
    OrderQty,       \* 订单单行件数，例如 3
    GoodsCents,     \* 订单货款总额（分），例如 30
    FreightCents    \* 订单运费总额（分），例如 10

ASSUME OrderQty \in Nat /\ OrderQty >= 2
ASSUME GoodsCents \in Nat /\ GoodsCents > 0
ASSUME FreightCents \in Nat /\ FreightCents >= 0

TotalCents == GoodsCents + FreightCents

VARIABLES
    \* TradeOrder 与履约包裹状态（订单初始为已实付 ACTIVE）
    orderState,             \* "ACTIVE" | "COMPLETED" | "CLOSED"
    shipQty,                \* [Shipments -> 0..OrderQty] 各包裹已发件数
    shipRec,                \* [Shipments -> 0..OrderQty] 各包裹已签收件数
    shipInTransitRef,       \* [Shipments -> 0..OrderQty] 各包裹已确认的在途仅退款件数
    \* TradeOrder.refundBudget 账本字段
    heldQty,
    paidQty,
    heldCents,
    paidCents,
    freightHeld,
    freightPaid,
    unshippedRefundedQty,
    inTransitRefundedQty,
    \* PaymentOrder.refundedCents 账本
    paymentRefundedCents,
    \* 各售后单与关联退款单状态
    caseState,              \* "NONE"|"APPLIED"|"REJECTED"|"DISPUTED"|"RETURN_REQUIRED"|"RETURN_IN_TRANSIT"|"APPROVED"|"REFUNDING"|"REFUNDED"|"CLOSED"
    caseType,               \* "NONE" | "REFUND_ONLY" | "RETURN_REFUND"
    caseReturnShipped,      \* [Cases -> BOOLEAN] 是否已寄回过退货（用于仲裁二选一）
    caseAllocQty,           \* [Cases -> 0..OrderQty]
    caseAllocGoods,         \* [Cases -> 0..GoodsCents]
    caseAllocFreight,       \* [Cases -> 0..FreightCents]
    targetUnshipped,        \* [Cases -> 0..OrderQty]
    targetPost,             \* [Cases -> 0..OrderQty]
    targetInTransit,        \* [Cases -> 0..OrderQty]
    targetShip,             \* [Cases -> Shipments \cup {"NONE"}]
    refundOrderState,       \* [Cases -> "NONE" | "REQUESTED" | "SUCCEEDED" | "CANCELLED"]
    \* 辅助观测变量
    releaseCount,           \* [Cases -> 0..2]
    confirmCount,           \* [Cases -> 0..2]
    receiptDuringInFlight   \* BOOLEAN：是否在任一在途售后期间执行过确认收货

vars == <<
    orderState, shipQty, shipRec, shipInTransitRef,
    heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
    unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
    caseState, caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
    caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
    targetShip, refundOrderState,
    releaseCount, confirmCount, receiptDuringInFlight
>>

\* 有限集求和辅助算子
RECURSIVE SumOver(_, _)
SumOver(S, f) ==
    IF S = {} THEN 0
    ELSE LET x == CHOOSE y \in S : TRUE
         IN f[x] + SumOver(S \ {x}, f)

Min(a, b) == IF a <= b THEN a ELSE b

\* 汇总已发货 / 已签收总量
TotalShipped == SumOver(Shipments, shipQty)
TotalReceived == SumOver(Shipments, shipRec)

\* 对应 RefundBudget.held() / refunded() / confirmedReceived()
BudgetHeld == heldCents + freightHeld
BudgetRefunded == paidCents + freightPaid
ConfirmedReceived == paidQty - unshippedRefundedQty - inTransitRefundedQty

\* 活跃（非终态、已占用预算）售后单集合
ActiveCases == {c \in Cases : caseState[c] \notin {"NONE", "CLOSED", "REFUNDED"}}
RefundedCases == {c \in Cases : caseState[c] = "REFUNDED"}

\* 对应 RefundTargetPolicy.computeLine 的三池实时可用余量
AvailableUnshipped ==
    (OrderQty - TotalShipped - unshippedRefundedQty)
    - SumOver(ActiveCases, targetUnshipped)

AvailablePost ==
    (TotalReceived - ConfirmedReceived)
    - SumOver(ActiveCases, targetPost)

RemainingInShipment(s) ==
    (shipQty[s] - shipRec[s] - shipInTransitRef[s])
    - SumOver({c \in ActiveCases : targetShip[c] = s}, targetInTransit)

ActiveShipmentsWithStock ==
    {s \in Shipments : RemainingInShipment(s) > 0}

\* 对应 AfterSalesState.isWithdrawable()
IsWithdrawable(st) ==
    st \in {"APPLIED", "REJECTED", "DISPUTED", "RETURN_REQUIRED", "APPROVED"}

\* ============================================================================
\* 初始状态：订单已实付（ACTIVE, PAID），尚未发货、尚未发起售后
\* ============================================================================
Init ==
    /\ orderState = "ACTIVE"
    /\ shipQty = [s \in Shipments |-> 0]
    /\ shipRec = [s \in Shipments |-> 0]
    /\ shipInTransitRef = [s \in Shipments |-> 0]
    /\ heldQty = 0
    /\ paidQty = 0
    /\ heldCents = 0
    /\ paidCents = 0
    /\ freightHeld = 0
    /\ freightPaid = 0
    /\ unshippedRefundedQty = 0
    /\ inTransitRefundedQty = 0
    /\ paymentRefundedCents = 0
    /\ caseState = [c \in Cases |-> "NONE"]
    /\ caseType = [c \in Cases |-> "NONE"]
    /\ caseReturnShipped = [c \in Cases |-> FALSE]
    /\ caseAllocQty = [c \in Cases |-> 0]
    /\ caseAllocGoods = [c \in Cases |-> 0]
    /\ caseAllocFreight = [c \in Cases |-> 0]
    /\ targetUnshipped = [c \in Cases |-> 0]
    /\ targetPost = [c \in Cases |-> 0]
    /\ targetInTransit = [c \in Cases |-> 0]
    /\ targetShip = [c \in Cases |-> "NONE"]
    /\ refundOrderState = [c \in Cases |-> "NONE"]
    /\ releaseCount = [c \in Cases |-> 0]
    /\ confirmCount = [c \in Cases |-> 0]
    /\ receiptDuringInFlight = FALSE

\* ============================================================================
\* 一、履约动作（TradeOrder.ship & TradeOrder.receiveDelta）
\* ============================================================================

\* 1. 商家发货创建包裹（TradeOrder.ship：存在在途售后预算时禁止新发货）
ShipParcel(s, qty) ==
    /\ orderState = "ACTIVE"
    /\ BudgetHeld = 0                                   \* TradeOrder.java:145 AFTERSALES_BLOCKS_NEW_SHIPMENT
    /\ shipQty[s] = 0
    \* 规范对称破缺：优先使用 s1 再使用 s2，不损失任何实质并发交错
    /\ (s = "s2" => shipQty["s1"] > 0)
    /\ qty \in 1..(OrderQty - TotalShipped - unshippedRefundedQty)
    /\ shipQty' = [shipQty EXCEPT ![s] = qty]
    /\ UNCHANGED <<
        orderState, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseState, caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState,
        releaseCount, confirmCount, receiptDuringInFlight
       >>

\* 2. 买家确认收货（FulfillmentCases.confirmReceipt -> TradeOrder.receiveChecked）
\*    核心守卫：BudgetHeld = 0（TradeOrder.java:182 AFTERSALES_BLOCKS_RECEIPT）
ConfirmReceipt(s, delta) ==
    /\ orderState = "ACTIVE"
    /\ BudgetHeld = 0                                   \* 关键守卫：在途退款期间禁止确认收货
    /\ delta \in 1..(shipQty[s] - shipRec[s] - shipInTransitRef[s])
    /\ LET nextShipRec == [shipRec EXCEPT ![s] = @ + delta]
           nextTotalRec == TotalReceived + delta
           completed == (nextTotalRec + unshippedRefundedQty + inTransitRefundedQty >= OrderQty)
       IN /\ shipRec' = nextShipRec
          /\ orderState' = IF completed THEN "COMPLETED" ELSE orderState
          /\ receiptDuringInFlight' = (receiptDuringInFlight \/ (ActiveCases /= {}))
    /\ UNCHANGED <<
        shipQty, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseState, caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, releaseCount, confirmCount
       >>

\* ============================================================================
\* 二、售后多池预算占用：AfterSalesCases.open + RefundTargetPolicy.reserve + RefundBudget.reserve
\* ============================================================================
OpenAfterSales(c, type, pool, shipChoice, qty, includeFreight) ==
    /\ caseState[c] = "NONE"
    \* 规范对称破缺：优先使用 c1 再使用 c2，保留全部双单并发交错
    /\ (c = "c2" => caseState["c1"] /= "NONE")
    /\ type \in {"REFUND_ONLY", "RETURN_REFUND"}
    /\ pool \in {"PRE_RECEIPT", "POST_RECEIPT"}
    /\ shipChoice \in Shipments \cup {"NONE"}
    /\ qty \in 1..OrderQty
    /\ includeFreight \in BOOLEAN
    \* 1. RefundTargetPolicy 约束：退货退款只能走 POST_RECEIPT 且不能指定包裹
    /\ (type = "RETURN_REFUND" => (pool = "POST_RECEIPT" /\ shipChoice = "NONE"))
    /\ (pool = "POST_RECEIPT" => shipChoice = "NONE")
    \* 2. 运费退还资格（TradeOrder.requireEligibleForFreightRefund）
    /\ (includeFreight =>
            /\ FreightCents > 0
            /\ TotalShipped = 0
            /\ qty = OrderQty - unshippedRefundedQty
            /\ FreightCents - freightHeld - freightPaid > 0)
    \* 3. RefundBudget.reserve 非整除行并发保护与剩余件数/金额计算
    /\ ((GoodsCents % OrderQty /= 0) => heldQty = 0)
    /\ LET remaining == OrderQty - heldQty - paidQty
           moneyRemaining == GoodsCents - heldCents - paidCents
           proportional == (GoodsCents * qty) \div OrderQty
           goodsAmt ==
               IF heldQty = 0 /\ qty = remaining
               THEN moneyRemaining
               ELSE Min(moneyRemaining, proportional)
           freightAmt == IF includeFreight THEN FreightCents - freightHeld - freightPaid ELSE 0
       IN
       /\ qty <= remaining
       /\ goodsAmt > 0 /\ goodsAmt <= moneyRemaining
       \* 4. 按所选退款池扣减对应来源容量（忠实对应 RefundTargetPolicy.reserve lines 173-201）
       /\ IF pool = "POST_RECEIPT"
          THEN /\ qty <= AvailablePost
               /\ targetUnshipped' = [targetUnshipped EXCEPT ![c] = 0]
               /\ targetPost' = [targetPost EXCEPT ![c] = qty]
               /\ targetInTransit' = [targetInTransit EXCEPT ![c] = 0]
               /\ targetShip' = [targetShip EXCEPT ![c] = "NONE"]
          ELSE \* pool = "PRE_RECEIPT"（仅 REFUND_ONLY）
               LET fromUnshipped ==
                       IF shipChoice = "NONE"
                       THEN Min(qty, IF AvailableUnshipped > 0 THEN AvailableUnshipped ELSE 0)
                       ELSE 0
                   fromTransit == qty - fromUnshipped
               IN
               /\ IF fromTransit = 0
                  THEN /\ shipChoice = "NONE"
                       /\ targetUnshipped' = [targetUnshipped EXCEPT ![c] = fromUnshipped]
                       /\ targetPost' = [targetPost EXCEPT ![c] = 0]
                       /\ targetInTransit' = [targetInTransit EXCEPT ![c] = 0]
                       /\ targetShip' = [targetShip EXCEPT ![c] = "NONE"]
                  ELSE \* 需要占用在途包裹容量：多包裹时须显式指定 shipChoice
                       /\ (shipChoice /= "NONE" \/ Cardinality(ActiveShipmentsWithStock) <= 1)
                       /\ LET selected ==
                               IF shipChoice /= "NONE" THEN shipChoice
                               ELSE IF ActiveShipmentsWithStock /= {}
                                    THEN CHOOSE s \in ActiveShipmentsWithStock : TRUE
                                    ELSE "NONE"
                          IN /\ selected \in Shipments
                             /\ selected \in ActiveShipmentsWithStock
                             /\ fromTransit <= RemainingInShipment(selected)
                             /\ targetUnshipped' = [targetUnshipped EXCEPT ![c] = fromUnshipped]
                             /\ targetPost' = [targetPost EXCEPT ![c] = 0]
                             /\ targetInTransit' = [targetInTransit EXCEPT ![c] = fromTransit]
                             /\ targetShip' = [targetShip EXCEPT ![c] = selected]
       \* 5. 冻结预算并创建 APPLIED 售后单
       /\ heldQty' = heldQty + qty
       /\ heldCents' = heldCents + goodsAmt
       /\ freightHeld' = freightHeld + freightAmt
       /\ caseState' = [caseState EXCEPT ![c] = "APPLIED"]
       /\ caseType' = [caseType EXCEPT ![c] = type]
       /\ caseReturnShipped' = [caseReturnShipped EXCEPT ![c] = FALSE]
       /\ caseAllocQty' = [caseAllocQty EXCEPT ![c] = qty]
       /\ caseAllocGoods' = [caseAllocGoods EXCEPT ![c] = goodsAmt]
       /\ caseAllocFreight' = [caseAllocFreight EXCEPT ![c] = freightAmt]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        paidQty, paidCents, freightPaid, unshippedRefundedQty,
        inTransitRefundedQty, paymentRefundedCents, refundOrderState,
        releaseCount, confirmCount, receiptDuringInFlight
       >>

\* ============================================================================
\* 三、售后审核 / 争议 / 退货 / 释放预算路径
\* ============================================================================

\* 辅助算子：释放指定售后单 c 占用的退款预算（RefundBudget.release）
ReleaseCaseBudget(c) ==
    /\ heldQty >= caseAllocQty[c]
    /\ heldCents >= caseAllocGoods[c]
    /\ freightHeld >= caseAllocFreight[c]
    /\ heldQty' = heldQty - caseAllocQty[c]
    /\ heldCents' = heldCents - caseAllocGoods[c]
    /\ freightHeld' = freightHeld - caseAllocFreight[c]
    /\ releaseCount' = [releaseCount EXCEPT ![c] = @ + 1]
    /\ LET nextHeld == (heldCents - caseAllocGoods[c]) + (freightHeld - caseAllocFreight[c])
           settled == (nextHeld = 0 /\ TotalReceived + unshippedRefundedQty + inTransitRefundedQty >= OrderQty)
       IN orderState' =
           IF BudgetRefunded = TotalCents THEN "CLOSED"
           ELSE IF settled /\ orderState = "ACTIVE" THEN "COMPLETED"
           ELSE orderState

\* 3. 商家初审（AfterSalesCases.review，APPLIED -> APPROVED / RETURN_REQUIRED / REJECTED）
MerchantReview(c, approve) ==
    /\ caseState[c] = "APPLIED"
    /\ approve \in BOOLEAN
    /\ caseState' = [caseState EXCEPT ![c] =
           IF approve
           THEN (IF caseType[c] = "RETURN_REFUND" THEN "RETURN_REQUIRED" ELSE "APPROVED")
           ELSE "REJECTED"]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, releaseCount, confirmCount,
        receiptDuringInFlight
       >>

\* 4. 买家发起争议申诉（AfterSalesCases.dispute，REJECTED -> DISPUTED）
BuyerDispute(c) ==
    /\ caseState[c] = "REJECTED"
    /\ caseState' = [caseState EXCEPT ![c] = "DISPUTED"]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, releaseCount, confirmCount,
        receiptDuringInFlight
       >>

\* 5. 平台仲裁（AfterSalesCases.review，DISPUTED -> APPROVED / RETURN_REQUIRED / CLOSED+释放预算）
PlatformArbitrateApprove(c, acceptReturn) ==
    /\ caseState[c] = "DISPUTED"
    /\ acceptReturn \in BOOLEAN
    /\ LET disputedReturn == (caseType[c] = "RETURN_REFUND" /\ caseReturnShipped[c])
           nextState ==
               IF caseType[c] = "RETURN_REFUND" /\ ~(disputedReturn /\ acceptReturn)
               THEN "RETURN_REQUIRED"
               ELSE "APPROVED"
       IN /\ caseState' = [caseState EXCEPT ![c] = nextState]
          /\ caseReturnShipped' = [caseReturnShipped EXCEPT ![c] =
                 IF nextState = "RETURN_REQUIRED" THEN FALSE ELSE @]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseType, caseAllocQty, caseAllocGoods, caseAllocFreight,
        targetUnshipped, targetPost, targetInTransit, targetShip,
        refundOrderState, releaseCount, confirmCount, receiptDuringInFlight
       >>

PlatformArbitrateReject(c) ==
    /\ caseState[c] = "DISPUTED"
    /\ caseState' = [caseState EXCEPT ![c] = "CLOSED"]
    /\ ReleaseCaseBudget(c)
    /\ UNCHANGED <<
        shipQty, shipRec, shipInTransitRef,
        paidQty, paidCents, freightPaid, unshippedRefundedQty,
        inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, confirmCount, receiptDuringInFlight
       >>

\* 6. 买家退货寄出 & 商家验货（AfterSalesReturnFlow.{returnGoods,inspect}）
BuyerReturnGoods(c) ==
    /\ caseState[c] = "RETURN_REQUIRED"
    /\ caseState' = [caseState EXCEPT ![c] = "RETURN_IN_TRANSIT"]
    /\ caseReturnShipped' = [caseReturnShipped EXCEPT ![c] = TRUE]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseType, caseAllocQty, caseAllocGoods, caseAllocFreight,
        targetUnshipped, targetPost, targetInTransit, targetShip,
        refundOrderState, releaseCount, confirmCount, receiptDuringInFlight
       >>

MerchantInspectReturn(c, approve) ==
    /\ caseState[c] = "RETURN_IN_TRANSIT"
    /\ approve \in BOOLEAN
    /\ caseState' = [caseState EXCEPT ![c] = IF approve THEN "APPROVED" ELSE "REJECTED"]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, releaseCount, confirmCount,
        receiptDuringInFlight
       >>

\* 7. 买家主动撤回（AfterSalesCases.withdraw：仅可撤回态 -> CLOSED + 释放预算）
BuyerWithdraw(c) ==
    /\ IsWithdrawable(caseState[c])
    /\ caseState' = [caseState EXCEPT ![c] = "CLOSED"]
    /\ ReleaseCaseBudget(c)
    /\ UNCHANGED <<
        shipQty, shipRec, shipInTransitRef,
        paidQty, paidCents, freightPaid, unshippedRefundedQty,
        inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, confirmCount, receiptDuringInFlight
       >>

\* 8. 系统过期任务（ReliabilityJobs.expireAfterSales：REJECTED 申诉超时 / RETURN_REQUIRED 退货超时）
ExpireAfterSales(c) ==
    /\ caseState[c] \in {"REJECTED", "RETURN_REQUIRED"}
    /\ caseState' = [caseState EXCEPT ![c] = "CLOSED"]
    /\ ReleaseCaseBudget(c)
    /\ UNCHANGED <<
        shipQty, shipRec, shipInTransitRef,
        paidQty, paidCents, freightPaid, unshippedRefundedQty,
        inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, refundOrderState, confirmCount, receiptDuringInFlight
       >>

\* ============================================================================
\* 四、退款发起、取消与确认结算（AfterSalesCases.requestRefund & AfterSalesRefundFlow）
\* ============================================================================

\* 9. 发起退款单（AfterSalesCases.requestRefund：APPROVED -> REFUNDING）
RequestRefund(c) ==
    /\ caseState[c] = "APPROVED"
    /\ refundOrderState[c] = "NONE"
    /\ (caseAllocGoods[c] + caseAllocFreight[c]) <= TotalCents - paymentRefundedCents
    /\ caseState' = [caseState EXCEPT ![c] = "REFUNDING"]
    /\ refundOrderState' = [refundOrderState EXCEPT ![c] = "REQUESTED"]
    /\ UNCHANGED <<
        orderState, shipQty, shipRec, shipInTransitRef,
        heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
        unshippedRefundedQty, inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, releaseCount, confirmCount, receiptDuringInFlight
       >>

\* 10. 取消待审退款单（AfterSalesRefundFlow.cancelRefund：REFUNDING+REQUESTED -> CLOSED+CANCELLED + 释放预算）
CancelRefund(c) ==
    /\ caseState[c] = "REFUNDING"
    /\ refundOrderState[c] = "REQUESTED"
    /\ refundOrderState' = [refundOrderState EXCEPT ![c] = "CANCELLED"]
    /\ caseState' = [caseState EXCEPT ![c] = "CLOSED"]
    /\ ReleaseCaseBudget(c)
    /\ UNCHANGED <<
        shipQty, shipRec, shipInTransitRef,
        paidQty, paidCents, freightPaid, unshippedRefundedQty,
        inTransitRefundedQty, paymentRefundedCents,
        caseType, caseReturnShipped, caseAllocQty, caseAllocGoods,
        caseAllocFreight, targetUnshipped, targetPost, targetInTransit,
        targetShip, confirmCount, receiptDuringInFlight
       >>

\* 11. 退款事实确认结算（AfterSalesRefundFlow.applyRefundFact + settleAfterSalesRefund）
ConfirmRefund(c) ==
    /\ caseState[c] = "REFUNDING"
    /\ refundOrderState[c] = "REQUESTED"
    /\ heldQty >= caseAllocQty[c]
    /\ heldCents >= caseAllocGoods[c]
    /\ freightHeld >= caseAllocFreight[c]
    /\ LET allocTotal == caseAllocGoods[c] + caseAllocFreight[c]
           nextHeldQty == heldQty - caseAllocQty[c]
           nextPaidQty == paidQty + caseAllocQty[c]
           nextHeldCents == heldCents - caseAllocGoods[c]
           nextPaidCents == paidCents + caseAllocGoods[c]
           nextFreightHeld == freightHeld - caseAllocFreight[c]
           nextFreightPaid == freightPaid + caseAllocFreight[c]
           unshippedDelta == IF caseType[c] = "REFUND_ONLY" THEN targetUnshipped[c] ELSE 0
           inTransitDelta == IF caseType[c] = "REFUND_ONLY" THEN targetInTransit[c] ELSE 0
           nextUnshippedRef == unshippedRefundedQty + unshippedDelta
           nextInTransitRef == inTransitRefundedQty + inTransitDelta
           nextShipInTransitRef ==
               IF inTransitDelta > 0 /\ targetShip[c] \in Shipments
               THEN [shipInTransitRef EXCEPT ![targetShip[c]] = @ + inTransitDelta]
               ELSE shipInTransitRef
           settled == (nextHeldCents + nextFreightHeld = 0
                       /\ TotalReceived + nextUnshippedRef + nextInTransitRef >= OrderQty)
       IN /\ refundOrderState' = [refundOrderState EXCEPT ![c] = "SUCCEEDED"]
          /\ caseState' = [caseState EXCEPT ![c] = "REFUNDED"]
          /\ paymentRefundedCents' = paymentRefundedCents + allocTotal
          /\ heldQty' = nextHeldQty
          /\ paidQty' = nextPaidQty
          /\ heldCents' = nextHeldCents
          /\ paidCents' = nextPaidCents
          /\ freightHeld' = nextFreightHeld
          /\ freightPaid' = nextFreightPaid
          /\ unshippedRefundedQty' = nextUnshippedRef
          /\ inTransitRefundedQty' = nextInTransitRef
          /\ shipInTransitRef' = nextShipInTransitRef
          /\ confirmCount' = [confirmCount EXCEPT ![c] = @ + 1]
          /\ orderState' =
                 IF nextPaidCents + nextFreightPaid = TotalCents THEN "CLOSED"
                 ELSE IF settled /\ orderState = "ACTIVE" THEN "COMPLETED"
                 ELSE orderState
    /\ UNCHANGED <<
        shipQty, shipRec, caseType, caseReturnShipped, caseAllocQty,
        caseAllocGoods, caseAllocFreight, targetUnshipped, targetPost,
        targetInTransit, targetShip, releaseCount, receiptDuringInFlight
       >>

Next ==
    \/ \E s \in Shipments, qty \in 1..OrderQty : ShipParcel(s, qty)
    \/ \E s \in Shipments, d \in 1..OrderQty : ConfirmReceipt(s, d)
    \/ \E c \in Cases, t \in {"REFUND_ONLY", "RETURN_REFUND"},
          p \in {"PRE_RECEIPT", "POST_RECEIPT"},
          sc \in Shipments \cup {"NONE"},
          q \in 1..OrderQty, f \in BOOLEAN :
          OpenAfterSales(c, t, p, sc, q, f)
    \/ \E c \in Cases, app \in BOOLEAN : MerchantReview(c, app)
    \/ \E c \in Cases : BuyerDispute(c)
    \/ \E c \in Cases, acc \in BOOLEAN : PlatformArbitrateApprove(c, acc)
    \/ \E c \in Cases : PlatformArbitrateReject(c)
    \/ \E c \in Cases : BuyerReturnGoods(c)
    \/ \E c \in Cases, app \in BOOLEAN : MerchantInspectReturn(c, app)
    \/ \E c \in Cases : BuyerWithdraw(c)
    \/ \E c \in Cases : ExpireAfterSales(c)
    \/ \E c \in Cases : RequestRefund(c)
    \/ \E c \in Cases : CancelRefund(c)
    \/ \E c \in Cases : ConfirmRefund(c)

Spec == Init /\ [][Next]_vars

\* ============================================================================
\* 不变量
\* ============================================================================
TypeOK ==
    /\ orderState \in {"ACTIVE", "COMPLETED", "CLOSED"}
    /\ shipQty \in [Shipments -> 0..OrderQty]
    /\ shipRec \in [Shipments -> 0..OrderQty]
    /\ shipInTransitRef \in [Shipments -> 0..OrderQty]
    /\ heldQty \in 0..OrderQty
    /\ paidQty \in 0..OrderQty
    /\ heldCents \in 0..GoodsCents
    /\ paidCents \in 0..GoodsCents
    /\ freightHeld \in 0..FreightCents
    /\ freightPaid \in 0..FreightCents
    /\ unshippedRefundedQty \in 0..OrderQty
    /\ inTransitRefundedQty \in 0..OrderQty
    /\ paymentRefundedCents \in 0..TotalCents
    /\ caseState \in [Cases -> {"NONE", "APPLIED", "REJECTED", "DISPUTED", "RETURN_REQUIRED",
                                "RETURN_IN_TRANSIT", "APPROVED", "REFUNDING", "REFUNDED", "CLOSED"}]
    /\ caseType \in [Cases -> {"NONE", "REFUND_ONLY", "RETURN_REFUND"}]
    /\ caseReturnShipped \in [Cases -> BOOLEAN]
    /\ caseAllocQty \in [Cases -> 0..OrderQty]
    /\ caseAllocGoods \in [Cases -> 0..GoodsCents]
    /\ caseAllocFreight \in [Cases -> 0..FreightCents]
    /\ targetUnshipped \in [Cases -> 0..OrderQty]
    /\ targetPost \in [Cases -> 0..OrderQty]
    /\ targetInTransit \in [Cases -> 0..OrderQty]
    /\ targetShip \in [Cases -> Shipments \cup {"NONE"}]
    /\ refundOrderState \in [Cases -> {"NONE", "REQUESTED", "SUCCEEDED", "CANCELLED"}]
    /\ releaseCount \in [Cases -> 0..2]
    /\ confirmCount \in [Cases -> 0..2]
    /\ receiptDuringInFlight \in BOOLEAN

\* 不变量 1：成功退款总额 <= 订单实付，在途占用 + 已退 <= 订单实付
RefundTotalBounded ==
    /\ BudgetRefunded <= TotalCents
    /\ BudgetHeld + BudgetRefunded <= TotalCents
    /\ paymentRefundedCents = BudgetRefunded
    /\ heldQty + paidQty <= OrderQty
    /\ paidCents <= GoodsCents
    /\ freightPaid <= FreightCents

\* 不变量 2：多池账本与各售后单分配严格守恒
BudgetConservation ==
    /\ heldQty = SumOver(ActiveCases, caseAllocQty)
    /\ heldCents = SumOver(ActiveCases, caseAllocGoods)
    /\ freightHeld = SumOver(ActiveCases, caseAllocFreight)
    /\ paidQty = SumOver(RefundedCases, caseAllocQty)
    /\ paidCents = SumOver(RefundedCases, caseAllocGoods)
    /\ freightPaid = SumOver(RefundedCases, caseAllocFreight)

\* 不变量 3：预算不会被重复释放或重复确认，释放与确认严格互斥
NoDuplicateReleaseOrConfirm ==
    \A c \in Cases :
        /\ releaseCount[c] <= 1
        /\ confirmCount[c] <= 1
        /\ releaseCount[c] + confirmCount[c] <= 1
        /\ (caseState[c] = "CLOSED") <=> (releaseCount[c] = 1)
        /\ (caseState[c] = "REFUNDED") <=> (confirmCount[c] = 1)

\* 不变量 4：在途退款期间不能确认收货（复盘 P0 案例：防止钱货双得）
NoReceiptDuringInFlightRefund ==
    ~receiptDuringInFlight

\* 不变量 5：履约与三池容量非负守恒
FulfillmentAndPoolConservation ==
    /\ TotalShipped + unshippedRefundedQty <= OrderQty
    /\ TotalReceived + inTransitRefundedQty <= TotalShipped
    /\ ConfirmedReceived >= 0
    /\ ConfirmedReceived <= TotalReceived
    /\ inTransitRefundedQty = SumOver(Shipments, shipInTransitRef)
    /\ \A s \in Shipments : shipRec[s] + shipInTransitRef[s] <= shipQty[s]
    /\ AvailableUnshipped >= 0
    /\ AvailablePost >= 0
    /\ \A s \in Shipments : RemainingInShipment(s) >= 0

\* 不变量 6：全量退满所有件数时，货款 100% 结清无分币尾差丢失（校验非整除行尾差归集与串行保护）
FullRefundClearsAllGoodsCents ==
    (paidQty = OrderQty) => (paidCents = GoodsCents)

=============================================================================
