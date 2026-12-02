# 工程接手手册

这份文档是新同学的最短入口。先按这里的顺序理解，再读 PRD 和 SDD。

## 0. 产品范围与文档入口先看这里

当前没有业务方签收的书面需求。开发优先级以 [产品现状与规划](product/00-产品现状与规划.md) 为准，完整文档权威层级见 [文档总索引](README.md)；`docs/baseline/04～07` 和 SDD-015/016 是综合 B2B 候选设计，实施前必须重新确认。

## 1. 权威入口

| 范围 | 权威实现 | 说明 |
|---|---|---|
| 后端正式宿主 | `market-app/.../spring/MarketApplication` | Spring Boot，正式候选运行方式 |
| 后端本地宿主 | `market-app/.../LocalServer` | JDK HttpServer，共用同一个 `ApiRouter` |
| 平台/商家 Web | `clients/admin-web` | 唯一管理端源码 |
| 后端静态管理端 | `market-app/.../static/console` | 构建产物，不入库 |
| 买家端 | `clients/mini-program` | 原生微信小程序 |
| 旧工程操作台 | `tools/legacy-operator` | 仅历史排障工具，不随应用发布 |

不要直接修改 `static/console` 或 `clients/admin-web/dist`。它们由以下命令生成：

```bash
python tools/build_console.py
```

命令名、OpenAPI 中文契约文档和客户端载荷类型统一由以下命令生成并即时校验（内置 `check_api_docs.py` 防退化门禁；若增删路由、命令、Schema、迁移或小程序页面导致基线数量变化，需顺手执行 `python tools/generate_baseline.py --write`）：

```bash
python tools/verify.py
```

## 2. 五分钟运行

```powershell
python tools/verify.py
python tools/build_console.py

$env:PICKUP_SECRET = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BOOTSTRAP_ADMIN_LOGIN = "market_admin"
$env:BOOTSTRAP_ADMIN_PASSWORD = Read-Host "输入12位以上的本地管理员密码"
$env:STORE_BACKEND = "file"
$env:LIVE_MODE = "false"
python tools/run_local.py
```

打开 `http://127.0.0.1:8080/console/`。

若需一键启动并自动灌入混合 B2B（自营 + 3 家直营自提门店 + 工厂 + 商行）完整演示数据与多角色账号，可直接运行：

```powershell
python tools/run_demo.py
```

`run_demo.py` 默认以 `LIVE_MODE=false` 启用非生产模拟沙箱（对公银行转账演示、模拟微信支付、模拟微信发货同步 `WECHAT_SHIPPING_SIMULATOR_ENABLED=true`、模拟物流轨迹 `LOGISTICS_TRACKING_PROVIDER=SIMULATOR`、模拟电子面单 `WAYBILL_PROVIDER=SIMULATOR`）；所有沙箱在 `LIVE_MODE=true` 时均严格拒绝启动，不冒充真实资金或真实承运商凭证。配套分幕演示流程见 [混合 B2B 双板块演示手册](演示手册-混合B2B双板块.md)。

## 3. 五条主链路

### 商家准入与商品审核

`merchant.apply` → `merchant.review` → `clearance.create` / `wholesale.create`
→ `listing.review`

主要实现：

- `MerchantOnboardingCases`
- `ListingLifecycleCases`
- `Merchant`、`Storefront`、`ClearanceLot`、`WholesaleOffer`、`Listing`

### 清仓购买

`GET /api/catalog` → `checkout.preview` → `order.place`
→ `payment.create` → 支付事实确认 → 发货/自提 → 收货

主要实现：

- `CheckoutCases`
- `PaymentCases`
- `FulfillmentCases`
- `InventoryItem`、`StockReservation`、`TradeOrder`

### 批发进货车

`cart.batchChange`（或单品 `cart.change`）→ `GET /api/cart` → `checkout.preview(fromCart=true)` → `order.place`

多规格批量加购通过 `cart.batchChange` 在单事务内原子校验与写入；从进货车发起结算时 `order.place` 在同一事务内按成交件数原子扣减进货车（保留并发新增差额）；混合批次门槛由 `MixedBatchPolicy` 校验，最终价格由服务端重新计算，价格变动需买家二次确认。

### 付款与退款

- 银行：`payment.voucher` → `payment.verifyBank`
- 微信：`WechatPaymentCases`，先持久化意图，再调用渠道，最后按渠道事实提交本地事务
- 退款：`refund.request` → `refund.confirm` 或微信退款事实回调

未知外部结果不能直接放货或释放库存。

### 售后

`aftersales.open` → 商家审核/平台争议 → 退货 → 验货
→ `refund.request` → `refund.confirm`

主要实现：

- `AfterSalesCases`
- `AfterSalesCase`、`RefundBudget`、`RefundOrder`

## 4. 身份与权限

权限码只允许来自 `PermissionCatalog`。

- `RoleDefinition` 定义权限集合。
- `RoleBinding` 把用户绑定到平台或某个商家作用域。
- `PermissionRevision` 在授权变化时单调递增。
- `/api/me` 返回动态角色、权限和商家作用域。

不要从请求体读取 `actorId`、`tenantId` 或角色。操作者只来自 Bearer Session。

## 5. ID 语义

这是当前代码最容易误读的部分。

| 名称 | 含义 | 当前约束 |
|---|---|---|
| `listingId` | 目录发布记录 `Listing.id` | 对外购买和审核统一使用它 |
| `targetId` | `Listing` 指向的清仓批次或批发 Offer | 不保证永远等于 `listingId` |
| `stockId` | 库存聚合 ID | 从 `Listing.stockId()` 获取 |
| `offerId` | 批发 SKU/可售 Offer ID | 历史字段，新增代码优先用 `listingId` |
| `orderId` | 交易订单 ID | 付款单、库存预占、发货都以它关联 |
| `ownerId` | 聚合的归属用户 | 在交易中通常就是买家 |
| `merchantId` | 商家作用域 ID | 所有商家数据必须校验它 |

旧版本曾让 `Listing.id == targetId == inventory.id`。新代码必须显式使用 `stockId`，不能继续依赖字符串碰巧相等。

## 6. 命令与查询

写命令统一为：

```text
POST /api/commands/{command}
Idempotency-Key: <uuid>
```

必须提供幂等键。命令执行顺序是：

```text
鉴权 → 幂等回执检查 → 领域修改 → 审计 → Outbox → 原子提交
```

查询视图使用 `/api/query?view=...`（支持 `enrich=true` 批量聚合读取与 `cursor` 游标分页）和 `/api/resources/{kind}/{id}`；门店 8 位提货码单步核查使用 `POST /api/pickup-code/lookup`（内置防爆破限流）；电子面单取号使用 `POST /api/waybills/issue`（支持商家订单与代发派单）。
新增视图时必须在 `ReadView`、对应查询服务、OpenAPI 生成和客户端类型中同步声明。
命令路由由 `CommandCatalog` 组合 `Merchant/Supplier/Listing/Commerce/Payment/Fulfillment/AfterSales/Governance/Invoice` 共 9 个注册表；不要在 `ApiRouter` 中重新堆叠路由。

## 7. 验证顺序

```bash
python tools/build_console.py --skip-install
python tools/verify.py
python tools/generate_baseline.py --check
node verification/js/client-verification.cjs
python tools/http_acceptance.py --spawn
node verification/js/live-behavioral-e2e.cjs --spawn
mvn -B -ntp clean verify
# 有隔离 *_test 数据库时追加：
mvn -B -ntp -Pmysql-it verify
python tools/check_delivery.py --require-results
```

MySQL 和多实例验证需要单独提供 `*_test` 数据库。Mock 微信只验证密码协议和状态机，不代表实付。
验证 summary 会写入 `commit`/`startedAt`/`finishedAt`；`check_delivery.py` 默认要求其与当前 `HEAD` 一致，旧结果需重新生成（仅本地调试可加 `--allow-stale`）。
`LIVE_MODE=true` 且未设置 `PII_ALLOW_PLAINTEXT_READ` 时按 `false` 处理（fail-closed）；显式 `true` 仅用于受控迁移。
`ArchitectureTest` 会阻止 domain 依赖框架、case 反向依赖 trigger/infrastructure、trigger 直接持有持久化实现；并校验 domain 确定性（无墙钟/随机）、domain/case 无 SQL/网络/文件 IO、聚合必须带 `@AggregateCode` 且登记在 `AggregateTypes.ALL`。

### 浏览器失败取证

2026-11-28 的两个 Spring/MySQL CI job 都在 B008 点击首个“商品与报价”匹配项时超过 30 秒，Node 最终退出 1。历史源码位置分别为 `5d8e9d24` 的 `live-behavioral-e2e.cjs:2248` 和 `53dcddc2` 的第 2259 行。日志未记录当时的页面、Java 退出码或监听状态，无法据此判定页面状态或 JVM 死因。另一次本地 `70afe73` 记录为 0/9，B008 导航报 `ERR_CONNECTION_REFUSED`。[第一个 job](https://github.com/juyifanghao/yifulu-clearance-wholesale/actions/runs/46110491861/job/140872699013) · [第二个 job](https://github.com/juyifanghao/yifulu-clearance-wholesale/actions/runs/46113020908/job/140880545337)

`--spawn` 与 `--spring-mysql` 在失败时将 `browser-<mode>-failure-<UUID>.json` 写入 `verification/results/`。先看 `case-failed` 或 `runner-failed`，当场的 Java PID、退出码、信号、回环 TCP 探测和 Playwright 连接状态可与后续 `java-signal`、`java-exit` 的时间对照。TCP 接受连接只证明该端口当时可连接。日志从 Java 输出末尾最多读取 16 KiB，最多保留 16 条结构化事件，只允许时间、级别、已知日志来源和固定故障词。用 runner 源码行列定位原断言。诊断包排除任意日志正文、命令行、数据库参数、请求体、DOM 和凭据。

Failsafe 的八分钟期限覆盖 Node、Chrome 和 Java。到期时父进程关闭控制管道，Node 保存现场并依次关闭浏览器、终止 Java、关闭日志、删除本次临时库和目录。父进程给 15 秒回收时间，随后强制终止尚存的子进程。同名 `.supervisor.json` 记录父进程观测的 Node 退出码、关停前后监听状态和最后仍存活的子进程 PID。进程退出后若端口仍可连接或探测超时，最多再观察约三秒，保留每次采样的时间及结果。Node 无响应时可读最近一次用例开始的检查点。缺少 `schema-drop-done` 或 `temp-remove-done` 时，对应清理尚未得到确认，可用本次记录的随机库名或临时目录名定位。Java 停止步骤失败时，runner 记录 `resources-retained`，保留临时库、目录及现场日志，供确认进程退出后处理。监督器清理期间收到的中断会记录首次等待阶段，写出报告后恢复线程中断标志。正常通过全部 Failsafe 断言后移除检查点。Failsafe 丢弃子进程的标准输出和错误流，失败时打印检查点文件名、最近用例、资源保留标志和首个失败事件的白名单词（Timeout、ERR_CONNECTION_REFUSED、ECONNREFUSED），源码位置仅取首个符合数字行列格式的值。首个失败事件、最近一次用例开始（lastCaseStart）和最后观测（lastHost）分别列出监听、Java 退出码或信号、浏览器连接状态。lastHost 的 listenerSample 标明监听采样阶段，退出码和信号仅取已观测的 Java 结果；检查点不可读时仅报告文件名及不可用状态，监督器自己的截止或中断报告保留在 CI 日志中。完整脱敏 JSON 保存在执行机结果目录。

完成控制台构建及 `python tools/verify.py` 后，可用 Python 3.11+ 运行 `python verification/js/probe-browser-run.py`。它在独立临时目录串行验证 JVM 提前退出、单次 B008 导航被拒和父进程关闭控制管道，同时检查原始失败计数、密钥标记过滤、退出和端口释放。探针包保存到 `verification/results/diagnostic-probes/`。

## 8. 修改前自检

1. 我改的是哪个聚合的权威状态？
2. 这是幂等命令还是纯查询？
3. 权限来自哪个作用域？
4. 失败时库存、退款额度和外部渠道状态会不会不一致？
5. 历史快照是否需要兼容？
6. 前端是否有第二个入口也要同步？

## 9. Git 与交付

分支、提交信息、生成物、PR 切片、必需验证和合并条件统一遵循
[Git 工作流](engineering/git-workflow.md)。`main` 只接受通过 Quality Gate 的 Squash Merge。

