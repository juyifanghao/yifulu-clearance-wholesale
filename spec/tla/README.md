# 阶段 0：三个关键协议的 TLA+ 形式化模型

本目录存放易富路 B2B 平台三个高风险并发与“外部结果未知”协议的 TLA+ 规格及 TLC 配置文件。模型**忠实于当前仓内 Java 代码实现**（而非理想化设计），用于通过 TLC 穷举交错执行路径、验证核心业务不变量与活性收敛性质。

## 1. 运行环境与一键校验

- **工具**：`tla2tools.jar`（官方 GitHub Release `v1.7.4`，内置 TLC 2.19）
- **SHA-256**：`936A262061C914694DFD669A543BE24573C45D5AA0FF20A8B96B23D01E050E88`
- **缓存位置**：`%USERPROFILE%\.cache\phase0\tla-models\tla2tools.jar`（不入库）
- **一键运行全部三个模型**：

```powershell
powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1
```

也可单独运行指定模型：

```powershell
powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1 -Model CheckoutReservation
powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1 -Model WechatPaymentUnknown
powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1 -Model RefundBudget
powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1 -Model RefundBudgetNonDivisible
```

> 说明：`run.ps1` 会自动将 TLC 的 `-metadir` 写入缓存目录的 `states/` 下，不会污染仓库工作区；同时启用 `-deadlock`（仅忽略有限时间窗自然终态的合法终止，不跳过任何不变量或活性检查）。

---

## 2. 模型清单、代码映射与抽象边界

### 2.1 `CheckoutReservation.tla`（结算预占与支付超时协议）

**对应源码位置**：
- `market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java`：`place`（L405-L452）、`reserveQuoteLinesInStockOrder`（L471-L494）
- `market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java`：`create`（L66-L117）、`voucher`（L118-L166）、`verifyBank`（L227-L282）、`claimBank`（L283-L358）、`applyFact`（L385-L430）、`cancel`（L431-L449）、`confirmUnpaid`（L450-L473）、`cancelAndRelease`（L474-L484）
- `market-case/src/main/java/com/yifulu/market/cases/ReliabilityJobs.java`：`expireOrderInTransaction`（L188-L214）、`canAutoClosePendingPayment`（L216-L221）
- `market-domain/src/main/java/com/yifulu/market/domain/inventory/model/aggregate/InventoryItem.java`：`available` / `reserve` / `release` / `confirm`（L139-L173）
- `market-domain/src/main/java/com/yifulu/market/domain/inventory/model/aggregate/StockReservation.java`：`confirm` / `release` / `extendDeadline`（L48-L65）
- `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/adapter/repository/TransactionalPaymentReservationRepository.java`（L16-L39）

**配置常量（`CheckoutReservation.cfg`）**：
- `Buyers = {"b1", "b2"}`（2 个买家并发抢同一库存）+ 1 个系统过期任务 `ExpireJob`
- `InitialStock = 2`，`MaxTime = 4`

**验证的不变量**：
- `NoOversell`：`onHand >= 0`、`reserved >= 0`、`sold >= 0`、`reserved <= onHand`、`onHand + sold = InitialStock`，且 `reserved` 与 `sold` 分别等于所有 `RESERVED` / `CONFIRMED` 预占件数之和。
- `NoDuplicateConfirmOrRelease`：每笔预占的 `confirm` 与 `release` 计数各 `<= 1` 且严格互斥。
- `ClosingHoldsStock`：`orderState = CLOSING` 时 `resState` 必须保持 `RESERVED`；`WECHAT` 及“已交待审水单的 `BANK`”在渠道/财务未确认关闭前绝不取消放库。
- `OrderStockConsistency`：`ACTIVE` / `PAYMENT_EXCEPTION` / `CANCELLED` 与预占状态、支付状态严格对齐。

**抽象与简化**：
- 将事务内的 `SELECT ... FOR UPDATE` 悲观锁抽象为 TLA+ 原子动作（因 `TransactionalPaymentReservationRepository.moveItems` 按 `stockId` 字典序升序加锁，单一库存聚合下等价于串行可序列化）。
- 使用离散逻辑时钟 `now \in 0..MaxTime` 抽象 `Instant` 与 TTL；银行创建支付单与首次提交水单分别顺延 1 个时钟步（封顶至 `MaxTime - 1`，确保 `now > expiresAt` 总是可达）。
- 以 `hasSubmittedVoucher` 与 `voucherEverSubmitted` 分别抽象当前是否存在 `SUBMITTED` 待审水单及是否曾首次提交水单（忠实对应 `PaymentCases.java:137-157`：`verificationDeadlineAt == null` 仅首次提交顺延截止时间，水单驳回后重提不再二次顺延）。

**未建模的代码行为**：
- 多 SKU/多 `stockId` 组合订单、清仓/批发报价单绑定版本校验（`validateBoundVersions`）、购物车扣减（`deductOrderedItemsFromCart`）。
- 历史盘点/遗留返仓配额逻辑（`LegacyStocktake` / `LegacyStockReview`）。
- 权限校验（`ActorAuthorization`）、幂等回执重放（`CommandReceipt`）与 Outbox 事件派发。

---

### 2.2 `WechatPaymentUnknown.tla`（微信支付与退款在超时/重复回调/查单不一致时的收敛）

**对应源码位置**：
- `market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java`：`prepare`（L124-L149）、`applyPayment`（L211-L241）、`notification`（L260-L266）、`closeVerified`（L274-L303）、`queryFactForClose`（L305-L321）、`handleLiveUncreatedQuery404`（L323-L347）、`commitWechatOrderClosed`（L349-L362）、`closeUncreatedVerified`（L363-L380）、`executeRefund`（L381-L415）、`resolveAbnormalRefund`（L424-L477）、`sendRefund`（L483-L536）、`applyRefund`（L537-L587）、`reconcileRefund`（L588-L597）、`reconcilePayment`（L605-L632）
- `market-case/src/main/java/com/yifulu/market/cases/WechatCompensationJob.java`：`sweep` / `reconcileDue`（L44-L110）
- `market-case/src/main/java/com/yifulu/market/cases/AfterSalesRefundFlow.java`：`claimRefundFact` / `applyRefundFact` / `cancelRefund`（L105-L248）
- `market-domain/src/main/java/com/yifulu/market/domain/payment/model/aggregate/RefundOrder.java`（L92-L173）

**配置常量（`WechatPaymentUnknown.cfg`）**：
- `PaymentAmount = 100`，`RefundAmount = 100`，`OrderExpiresAt = 1`，`PrepayGuard = 1`（对应 120s 保护窗），`MaxTime = 3`

**验证的不变量与活性**：
- `UnknownNoShipOrRelease`：`payState = PENDING` 或 `orderState = CLOSING` 期间绝不放货（`~shipped`）且不释放库存（`resState = RESERVED`）；放货前提必为 `ACTIVE + SUCCEEDED + CONFIRMED`。
- `NoCloseWhilePrepayInFlight`：在途 `port.prepay` 未结束（120s 保护窗内）时，不得按 404 关单释放库存。
- `UnknownNoDuplicateRefund`：退款处于 `REQUESTED / EXECUTING / UNKNOWN / ABNORMAL / CANCELLED` 期间绝不提前扣减实付或核销；全周期只生成 1 个固定 `out_refund_no`（超时/404 重试不换单号）。
- `ChannelRefundNoSettledOnce`：同一微信渠道退款单号最多核销 1 次，且与异常线下银行回单结案互斥，总已退金额 `<= PaymentAmount`。
- **活性** `PaymentEventuallyConverges`：`<>(payState \in {"SUCCEEDED", "CLOSED"})`（在公平性假设 `Fairness` 下：时钟推进、在途 prepay/USERPAYING 最终结束、过期任务与补偿关单 RPC 在瞬态故障不永久持续时最终成功）。
- **活性** `ClosingEventuallyResolves`：`[](orderState = "CLOSING" => <>(orderState \in {"ACTIVE", "CANCELLED", "PAYMENT_EXCEPTION"}))`。

**抽象与简化**：
- 将 `closeVerified` 拆分为“首次查单 -> 关单与二次查单 -> 本地提交”多步动作，以便 TLC 在两步之间插入并发支付、重复回调与查单结果不一致；补充 `WxOrderAutoExpireClose`（超时自动关单）激活首次查单即 `CLOSED` 的快路径；`PreparePrepay` 支持丢包后重试推进 `prepayRequestedAt`。
- 在 `WxRefundFinish` 中建模微信侧 `ABNORMAL -> SUCCESS` 恢复路径，使渠道退款成功与异常退款线下银行回单结案（`ResolveAbnormalOffline`）产生真实跨通道并发交错，验证 `AfterSalesRefundFlow.claimRefundFact`（L240-245）的防双重核销兜底。
- 将 `sendRefund` 的 `wxRefundInflight:<id>` 60s 租约过期建模为 `RefundLeaseExpire` 与 `refundCallsInFlight \in 0..2`，显式验证租约过期触发并发重发同一 `out_refund_no` 时的去重安全性。
- 在 `Tick` 中编码 120s 保护窗的工程前提假设：单次 HTTP `port.prepay` 调用在 `PrepayGuard` 到期前结束或失败（因此通过保护窗进入 `QUERIED_404` 后不再出现迟到 `prepay` 建单竞态）；在 `WxUserEnterPaying` 中编码 `PayRequest.timeExpire = order.expiresAt()` 约束；使用 `SF_vars(Tick)` 表达墙钟时间不会因 `PreparePrepay` 无限重试而停滞。

**未建模的代码行为**：
- 微信 V3 RSA/AEAD-AES-256-GCM 验签与解密（`WechatV3Crypto`）、`WechatPaymentFactPolicy` 币种/商户号/收款主体字段级比对（假定非法报文均被拦截回滚）。
- 模拟器分支（`WechatPaySimulatorPort` 的 `sealUncreatedClosed`）——本模型聚焦生产 `LIVE_MODE` 的真实 404/超时收敛语义。
- 单笔支付拆分为多笔部分退款的金额累加（该多单额度守恒在模型 3 `RefundBudget.tla` 中专门验证）。

---

### 2.3 `RefundBudget.tla`（售后多池退款预算与收货互斥协议）

**对应源码位置**：
- `market-domain/src/main/java/com/yifulu/market/domain/trade/model/valobj/RefundBudget.java`：`reserve` / `release` / `confirm` / `move` / `confirmedReceived`（L122-L286）
- `market-domain/src/main/java/com/yifulu/market/domain/aftersales/service/RefundTargetPolicy.java`：`computeLine` / `reserve`（L37-L203）
- `market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java`：`open` / `review` / `dispute` / `withdraw` / `requestRefund`（L94-L333）
- `market-case/src/main/java/com/yifulu/market/cases/AfterSalesReturnFlow.java`：`returnGoods` / `inspect`（L80-L120）
- `market-case/src/main/java/com/yifulu/market/cases/AfterSalesRefundFlow.java`：`confirmRefund` / `cancelRefund` / `applyRefundFact` / `settleAfterSalesRefund`（L66-L375）
- `market-case/src/main/java/com/yifulu/market/cases/ReliabilityJobs.java`：`expireAfterSales`（L222-L267）
- `market-domain/src/main/java/com/yifulu/market/domain/trade/model/aggregate/TradeOrder.java`：`requireEligibleForFreightRefund` / `ship` / `receiveChecked` / `applyRefund`（L82-L230）

**配置常量**：
- 主配置 `RefundBudget.cfg`（整除行并发多池验证）：`Cases = {"c1", "c2"}`，`Shipments = {"s1", "s2"}`，`OrderQty = 3`，`GoodsCents = 30`，`FreightCents = 10`（`TotalCents = 40`），重点验证 2 笔售后单并发跨三池抢占。
- 补充配置 `RefundBudgetNonDivisible.cfg`（非整除行尾差结清验证）：`OrderQty = 3`，`GoodsCents = 10`，`FreightCents = 5`，专门检验 `RefundBudget.java:204-216` 的非整除行串行保护与尾差分币 100% 结清。

**验证的不变量**：
- `RefundTotalBounded`：`BudgetRefunded <= TotalCents`、`BudgetHeld + BudgetRefunded <= TotalCents`、`paymentRefundedCents = BudgetRefunded`、`heldQty + paidQty <= OrderQty`。
- `BudgetConservation`：`heldQty/heldCents/freightHeld` 与活跃售后单分配之和严格相等；`paidQty/paidCents/freightPaid` 与已退款售后单之和严格相等。
- `NoDuplicateReleaseOrConfirm`：每笔售后的预算释放与确认计数各 `<= 1` 且严格互斥。
- `NoReceiptDuringInFlightRefund`：任意在途售后占用预算期间，绝不允许确认收货（复现并守护复盘文档中的 P0 案例）。
- `FulfillmentAndPoolConservation`：未发/在途/已签收三池可用余量非负，且满足 `TotalShipped + unshippedRefundedQty <= OrderQty`、各包裹 `shipRec[s] + shipInTransitRef[s] <= shipQty[s]`、`ConfirmedReceived <= TotalReceived`。
- `FullRefundClearsAllGoodsCents`：当 `paidQty = OrderQty` 时必有 `paidCents = GoodsCents`，无分币尾差丢失。

**抽象与简化**：
- 聚焦单行多件订单（`OrderQty = 3`）+ 2 个并发售后槽位 + 2 个快递包裹（`DeliveryMethod.SHIP`），使用规范槽位序破缺（优先使用 `s1`/`c1` 再 `s2`/`c2`）消除纯镜像状态而不损失任何并发交错。
- 省略了离散墙钟，用非确定性动作 `ExpireAfterSales` 直接模拟 `REJECTED` 申诉期届满与 `RETURN_REQUIRED` 7 天未寄回超时。
- 将 `RefundOrder` 状态收敛为与多池预算结算相关的 `NONE / REQUESTED / SUCCEEDED / CANCELLED`（微信退款 `EXECUTING / UNKNOWN / ABNORMAL` 细节已在 `WechatPaymentUnknown.tla` 中专门建模）。

**未建模的代码行为**：
- 历史旧数据兼容层：`RefundTarget == null` 的 `HistoricalRefundAllocation`、`PendingLine` 人工归属（`attributeRefundSource` / `attributeHistoricalRefund`）。
- 门店自提（`DeliveryMethod.PICKUP`）及 `reduceOrCancelReadyPickup` 自提冲减。
- 退款后关联副作用：返仓配额 `recordReturnAllowance`、清仓上架暂停 `suspendClearanceListingsOnReturn`、代发结算同步、微信发货信息同步、发票自动退回/待红冲 `reconcileInvoiceOnRefund`。
- 双人复核权限校验（`requireIndependentApprover`）与订单多行组合。

---

## 3. 自证（故意删守卫复现反例）

为确认上述模型与不变量具备真实捕错能力，三个模型均已执行“删守卫 → TLC 报反例 → 恢复 → TLC 全绿”自证：
1. `CheckoutReservation.tla`：放宽 `CanAutoClosePendingPayment` 允许 `WECHAT` 自动关单 → TLC 在第 6 步报 `ClosingHoldsStock` 违例（未经渠道确认即取消释放库存）。
2. `WechatPaymentUnknown.tla`：
   - 删除 `CloseVerifiedFirstQuery` / `CloseVerifiedComplete404` 中的 `PrepayGuardElapsed` 守卫 → TLC 在第 5 步报 `NoCloseWhilePrepayInFlight` 违例（在途 prepay 期间按 404 关单放库）；
   - 将 `ApplyRefundFactSuccess` 的幂等/冲突拦截条件改为 `IF refundState = "SUCCEEDED" /\ offlineRefSettled = 0`（允许线下银行结案后再被微信 `SUCCESS` 重复核销）→ TLC 检出跨通道双重退款反例（违反 `ChannelRefundNoSettledOnce` / `TypeOK`）。
3. `RefundBudget.tla`：
   - 删除 `ConfirmReceipt` 中的 `BudgetHeld = 0` 守卫 → TLC 在第 4 步报 `NoReceiptDuringInFlightRefund` 违例（在途仅退款期间完成确认收货，精准复现复盘文档 P0 案例）；
   - 删除 `OpenAfterSales` 中的非整除行串行保护 `((GoodsCents % OrderQty /= 0) => heldQty = 0)` → `RefundBudgetNonDivisible.cfg` 报 `FullRefundClearsAllGoodsCents` 违例（全量退满 3 件仅退 9 分丢失 1 分尾差）。
