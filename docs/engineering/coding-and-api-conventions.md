# 编码、分层对象（DTO / VO / PO）与接口契约规范

> **适用范围**：本仓所有人类与 AI 协作开发（增量开发与局部重构强制遵循；已有稳定历史类不做纯换后缀式全仓改名）。
>
> **权威原则**：写进本文的硬约束均已同步固化为 `ArchitectureTest`、`CodeHygieneArchitectureTest`、`ErrorCodeGovernanceTest`、`IdentifierAndEnumGovernanceTest`、`TypeSafetyAndGatewayHardeningTest`、`tools/check_api_docs.py`、`fe-backend-contract-parity.test.mjs`、`test:mp-checkjs`、`tools/check_delivery.py` 与 `tools/pre_pr_check.py` 机械门禁；推分支或提 PR 前先跑一遍本地快检，避免等到远端 Actions CI 才打回返工。

---

## 1. 七模块与分层对象边界（DTO / VO / PO 各归其位）

依赖方向由 [ArchitectureTest.java](../../market-app/src/test/java/com/yifulu/market/ArchitectureTest.java) 强制锁定：`trigger -> api -> case -> domain <- infrastructure`，`types` 为共享无框架基础类型。**不禁用 VO / PO / 内部编排模型，但严禁跨层混放或向上泄漏**：

| 分层 / 模块 | 对象类型 | 归属包 | 命名与结构规范 | 禁止事项（机械门禁） |
|---|---|---|---|---|
| **API 层** (`market-api`) | HTTP 请求 / 响应 **DTO** | `com.yifulu.market.api.dto` | 新增顶层请求/响应 DTO 必须独立成文件并统一以 `*RequestDTO` / `*ResponseDTO` 结尾，响应 DTO 必须 `implements HttpData`；历史容器类（`CommandRequests` / `DedicatedRequests` / `ScalarRequests` / `CommandResponses` / `ReadResponses`）已冻结，仅允许渐进拆出 | **严禁**向历史容器类新增嵌套类型；**严禁**出现 `*VO` / `*PO` / `*BO` / `*Entity`；严禁依赖 `domain`、`cases`、`infrastructure`、`trigger`、`app` |
| **Domain 层** (`market-domain`) | 聚合根 `Aggregate` | `domain.<子域>.model.aggregate` | 必须标注 `@AggregateCode`、实现 `Aggregate` 且为独立文件顶层不可变 `record`（沿用快照仓储与 `long *Cents` 铁律）；剥离 `Aggregate` 公共头字段后的裸原始类型/`String` 字段锁定 `<= 12`（鼓励内聚 VO 分组，不机械惩罚合理 VO） | **严禁**任何嵌套聚合（历史容器 `Records` 已拆清消除，全仓 100% 聚合均为顶层类）；严禁依赖 Spring / SLF4J / Flyway / SQL / IO / 系统时钟 / `UUID.randomUUID()` |
| **Domain 层** (`market-domain`) | 子实体 `Entity` | `domain.<子域>.model.entity` | 聚合内部有局部标识的对象（如 `OrderLine`） | 同上，归属对应聚合生命周期 |
| **Domain 层** (`market-domain`) | 领域值对象 **VO** / 受控枚举 | `domain.<子域>.model.valobj` | 不可变 Java `record` 或 `enum`（如 `Money`、`RefundBudget`、`MarketScene`、`TradeOrderState`、`*ErrorCode`），离散状态/类型/动作与子域错误码统一使用强类型 `enum` 表达 | 必须全 `final` 字段（不可变）；严禁依赖 `Repository`、`ReadRepository`、`Port`、`UnitOfWork` |
| **Domain 层** (`market-domain`) | 端口 / 仓储接口 | `domain.<子域>.adapter.{port,repository}` | `*Port` 必须是接口且位于对应子域 `adapter.port`；所有非抽象 `Repository` 实现类必须显式声明 `findForUpdate(Class, String)` | 禁止新增未评审跨域边（`tools/naming/domain-edges.allow`）；禁止基类默认回退静默丢弃悲观锁 |
| **Case 层** (`market-case`) | 用例编排 / 窄能力接口 | `com.yifulu.market.cases` | 通过窄能力接口（`CommandKernel` / `ActorAuthorization` / `EventJournal` / `CaseRuntime` / `ReadOnlyCaseRuntime`）与私有 `final` 字段编排事务与权限；幂等回执统一由 `CaseSupport` 写入 | 除历史 `CaseSupport` 外**严禁**声明 `public` 非静态字段；禁止在 `CaseSupport` 外私自实例化 `CommandReceipt`（`LogisticsQueryCases.issueWaybill` 两阶段协议除外） |
| **Infra 层** (`market-infrastructure`) | 持久化对象 **PO** | `infrastructure.dao.po` | 独立关系表或物化读投影行映射（如 `CatalogProjectionPO`），统一以 `PO` 结尾，优先使用 `record`；核心聚合继续沿用现有 `JdbcRepository` 快照仓储，不强拆 MyBatis | `*PO` 只能位于 `infrastructure.dao.po`；严禁被 `domain`、`cases`、`api`、`trigger` 依赖 |
| **Infra 层** (`market-infrastructure`) | 外部渠道报文与 JSON 收窄 | `infrastructure.gateway.{dto,*}` | 第三方接口请求/响应报文位于 `gateway.dto`；动态 JSON 树解析必须经由 [GatewayJsonMaps.java](../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/gateway/GatewayJsonMaps.java) 收窄为受控类型与 `GatewayErrorCode` | 不得直接暴露为业务域模型或对外 API DTO；严禁裸 `(Map<String, Object>)` 强转外部报文 |

---

## 2. DDD 可读性、代码卫生与受控例外规范

在严格保留本仓 **纯 JDK（非 Spring 包无框架依赖）、不可变 `record`、快照仓储（`JdbcRepository`）与整数分（`long *Cents`）** 等既有架构不变量的前提下，增量开发与局部重构统一遵循以下规范（机械可判定项已固化为 [CodeHygieneArchitectureTest.java](../../market-app/src/test/java/com/yifulu/market/CodeHygieneArchitectureTest.java)、[IdentifierAndEnumGovernanceTest.java](../../market-app/src/test/java/com/yifulu/market/verification/IdentifierAndEnumGovernanceTest.java)、[TypeSafetyAndGatewayHardeningTest.java](../../market-app/src/test/java/com/yifulu/market/verification/TypeSafetyAndGatewayHardeningTest.java) 与 `tools/check_delivery.py`）：

1. **一类一文件，冻结历史巨型容器**：全仓 100% 具体 `Aggregate` 均为独立 `.java` 文件顶层类（嵌套聚合白名单已清零）；禁止向剩余 5 个历史 HTTP DTO 容器（`CommandRequests`、`DedicatedRequests`、`ScalarRequests`、`CommandResponses`、`ReadResponses`）新增任何嵌套类型；`com.yifulu.market.api.dto` 新增顶层类必须以 `RequestDTO` 或 `ResponseDTO` 结尾（仅冻结存量 9 个历史类）。
2. **单一权威标识与权限常量（零裸字符串）**：
   - **RBAC 权限码**：统一引用 [PermissionCatalog.java](../../market-domain/src/main/java/com/yifulu/market/domain/identity/service/PermissionCatalog.java) 中的 `PLATFORM_*` / `MERCHANT_*` 常量（26 项，`market-case` 严禁手写 `"platform.*"` / `"merchant.*"` 字面量）；
   - **写命令与幂等动作标识**：统一引用 [CommandId.java](../../market-case/src/main/java/com/yifulu/market/cases/CommandId.java)（双射绑定 HTTP 路由名 `httpName` 与回执动作名 `receiptAction`，`CommandRegistry` 与 `CommandKernel.write/writeWithIdentity/receiptIdentity` 禁止裸字符串命令名）；
   - **Outbox 事件与审计动作**：统一引用 [OutboxEventType.java](../../market-domain/src/main/java/com/yifulu/market/domain/operations/model/valobj/OutboxEventType.java) 与 [AuditAction.java](../../market-domain/src/main/java/com/yifulu/market/domain/operations/model/valobj/AuditAction.java)。
3. **单一幂等内核与显式锁读契约**：
   - 写命令幂等回执必须经由 `CaseSupport`（`CommandKernel`）统一写入，`only_case_support_creates_command_receipts` 禁止其他类调用 `new CommandReceipt(...)` 或 `CommandReceipt::new`；
   - 所有非抽象 `Repository` 实现类必须显式声明 `findForUpdate(Class, String)`（`concrete_repositories_explicitly_declare_find_for_update`），杜绝基类默认实现将悲观排他锁静默退化为普通读取。
4. **生产 Java 零通配符 `import` 与 `var` 使用边界**：
   - `market-*/src/main/java` 生产源码**严禁** `import xxx.*;` 与 `import static xxx.*;`（由 `tools/check_delivery.py` 强制拦截）；
   - **`var` 边界（可读性优先，不追求机械清零）**：核心聚合根、领域值对象（VO）、跨步骤关键业务实体及右侧含义不直观的调用返回值必须显式声明类型；右侧构造器泛型已自明（如 `new LinkedHashMap<String, Object>()`、`new ArrayList<OrderLine>()`）或短作用域循环/流局部变量允许使用 `var`。
5. **外部网关 JSON 安全收窄**：物流轨迹、电子面单、微信登录、微信发货及微信支付 V3 等外部渠道 JSON 解析统一经由 `GatewayJsonMaps`（`parseObject` / `asObject` / `requiredString` / `optionalString` / `parseInstant`）收窄类型，畸形 JSON、错型字段或非法时间一律转换为受控 `BusinessException(GatewayErrorCode.*)`。
6. **经架构评审保留的合理例外（严禁盲目“一刀切”改坏线上契约）**：
   - `DashboardQueryService.dashboard` 返回有序 `Map<String, Object>`：按调用方实时持有的平台/商家细粒度权限动态裁剪指标键（未授权财务或订单维度键必须物理缺席而非置 `null`，不可硬改为固定字段 `record`）；
   - `ScalarRequests`（`AttributeHistoricalRefund` / `AfterSalesOpen` / `AfterSalesReview`）与 `RecordLegacyStocktake` 的 `fingerprintFields()`：仅在可选扩展字段非 `null` 时写入有序 `TreeMap`，保证接口扩展前后历史命令幂等哈希指纹 100% 兼容，严禁改为固定组件 `record`；
   - 4 个历史裸标量宽聚合（`Shipment`=13、`WechatShippingSync`=15、`InvoiceRequest`=20、`WholesaleOffer`=13）：已在 `CodeHygieneArchitectureTest` 按现状上限棘轮封顶（默认预算 `<= 12`），只允许随业务演进自然收缩，不做破坏持久化快照兼容性的硬拆；
   - `LogisticsQueryCases.issueWaybill`：因“先落 `WaybillPending` 意图 -> 事务外调承运商取号 -> 再落 `WaybillResult` 事实”两阶段协议，在 `GUARD-05` 中按方法级精确豁免。

---

## 3. 接口路由、写命令（CQRS）与文档同步

1. **写操作优先走统一命令通道**：`POST /api/commands/<domain>.<action>`（全小写点分，由 `CommandId` 权威定义，如 `order.place`、`refund.cancel`）。
   - 强制要求请求头 `Idempotency-Key`（1～100 字符）；
   - 必须接入 `TX-01/02` 服务端权威 `txOutcome`（`COMMITTED` / `REJECTED` / `UNKNOWN`）+ `replayed` 信封及 `GET /api/command-receipts` 只读恢复；
   - 仅认证、二进制上传、渠道回调等协议特殊入口才新增专用写路由。
2. **读操作走专用查询路由**：`GET /api/...`，必须显式校验现时成员身份、角色权限与资源归属（`ReadAccessPolicy`），禁止裸返回聚合内部对象或敏感 PII 字段，列表接口优先稳定游标分页并交代生产体量查询成本。
3. **契约与文档一并同步（严禁手改生成物）**：
   - 新增或改动任意路由、写命令、错误码、请求/响应 DTO 字段后，**必须同步修改**：
     - [ApiOperationDocs.java](../../verification/java/com/yifulu/market/verification/ApiOperationDocs.java)（接口中文摘要、描述、权限、错误码表及 `01`～`17` 业务域目录归属）；
     - [ApiSchemaDocs.java](../../verification/java/com/yifulu/market/verification/ApiSchemaDocs.java)（字段中文业务语义；严禁 `"xxx字段"` / `TODO` 等敷衍文案）。
   - 修改后运行 `python tools/verify.py` 自动重生 `docs/api/openapi.json`、`docs/api/command-registry.json` 与 `clients/*/generated`，并通过 `tools/check_api_docs.py`（OAS 3.0.3 校验：禁止 `$ref` 同级属性、禁止无 `type` 的 `nullable`、可空枚举须含 `null`）。
   - 若命令/路径/Schema/迁移/页面计数发生变化，同步执行 `python tools/generate_baseline.py --write`。

---

## 4. 金额、时间、枚举、数量与客户端类型铁律

| 维度 | 强制规范 | 对应门禁 / 常见返工点 |
|---|---|---|
| **金额** | 后端 `api.dto` 与 `domain` **严禁 `float` / `double` / `Float` / `Double`**，一律整数 `long` + `*Cents` 后缀（人民币分）；文档描述必须注明“分” | `ArchitectureTest` + `check_api_docs.py` |
| **数量** | 当前基线一律整数 `int`（若未来产品确认小数数量，须整条链路精确十进制 + 分结算 + 退款守恒） | 业务不变量 |
| **时间** | 后端一律 UTC `Instant`（序列化为 RFC 3339），`domain` 严禁直调 `Instant.now()`/`System.currentTimeMillis()`；**前端统一使用 `clients/admin-web/src/domain/dateTime.ts`（`formatShanghaiDateTime` / `formatShanghaiDate` / `formatShanghaiTimeOnly`）或小程序 `utils/format.js` 转为北京时间** | **严禁**对 UTC ISO 字符串直接 `.slice(0, 16)` / `.substring(0, 19)` 硬截断（会比北京时间早 8 小时，见 Issue `#134`） |
| **API 与领域枚举** | 请求枚举与领域有限状态/类型枚举统一 `implements CodedEnum`，覆写 `invalidError()` 返回受控 `ErrorCode` 枚举常量（`invalidCode()` 自动派生，禁止手写裸字符串） | `ErrorCodeGovernanceTest` + `IdentifierAndEnumGovernanceTest` |
| **前端与小程序类型检查** | 管理端保持 `any = 0`、非入口 `main.tsx` 外非空断言 `! = 0`；小程序 `clients/mini-program/jsconfig.json` 开启 `checkJs: true` 全量覆盖 `types` / `app.js` / `config.js` / `generated` / `utils` / `components` / `pages`（34 文件），新增页面或工具必须纳入 `test:mp-checkjs` | `verify-fe-architecture.mjs` + `test:mp-checkjs` + `fe-final05-quality.test.mjs` |

---

## 5. 受控错误码契约与多端强对齐

所有业务、传输、编解码、持久化与网关拒绝均通过受控 [ErrorCode.java](../../market-types/src/main/java/com/yifulu/market/types/ErrorCode.java) 枚举定义并经 `BusinessException(ErrorCode)` 或 `require(condition, ErrorCode)` 抛出（枚举常量名与线上传输码严格一致，统一 `UPPER_SNAKE_CASE`）：

- **受控枚举分层归属**：
  - `market-types`：`CommonErrorCode`（通用校验、认证鉴权、并发/幂等冲突）；
  - `market-domain`：`domain.<子域>.model.valobj.*ErrorCode`（14 个领域错误码枚举（含 `SharedDomainErrorCode` 与 13 个业务子域），由 `CaseErrorCodeBootstrap` 统一注册至 `ErrorCodeRegistry`）；
  - `market-trigger` / `market-infrastructure`：`TransportErrorCode`、`CodecErrorCode`、`PersistenceErrorCode`、`GatewayErrorCode`；
  - **红线**：`market-{api,domain,case,trigger}` **严禁**新增静态裸字符串 `new BusinessException("...")` 或 `require(..., "...")`（由 [ErrorCodeGovernanceTest.java](../../market-app/src/test/java/com/yifulu/market/verification/ErrorCodeGovernanceTest.java) 扫描拦截，仅允许微信 HTTP 状态码等运行期动态拼接前缀走显式分类分支）。
- **显式 `ErrorCategory` HTTP 状态码映射（零子串猜测）**：每个 `ErrorCode` 显式声明 `ErrorCategory`（默认 `UNPROCESSABLE`），由 [HttpStatusMapper.java](../../market-trigger/src/main/java/com/yifulu/market/trigger/HttpStatusMapper.java) 精确映射 HTTP 状态码（不再根据 `"FORBIDDEN"` / `"CONFLICT"` / `"NOT_CONFIGURED"` 子串猜测）：
  - `400`：`BAD_REQUEST`（畸形请求/协议头）
  - `401`：`UNAUTHORIZED`
  - `403`：`FORBIDDEN`
  - `404`：`NOT_FOUND`
  - `409`：`CONFLICT`
  - `413`：`PAYLOAD_TOO_LARGE`
  - `422`：`UNPROCESSABLE`（默认业务规则/参数校验拒绝，以及未注册动态码的安全回退值）
  - `429`：`RATE_LIMITED`
  - `503`：`SERVICE_UNAVAILABLE`
  - `500`：`INTERNAL`

**新增或变更任意业务错误码，必须同步以下 4 处（缺一不可）**：
1. **受控枚举与事务确定性分类**：在对应 `*ErrorCode` 枚举定义常量与显式 `ErrorCategory`（若新增枚举类须同步注册到 `CaseErrorCodeBootstrap`；若属渠道结果未知或可重试冲突，须核对 `CaseSupport.isDefiniteActionRejection` 确保不误标为确定性 `REJECTED`）；
2. **契约文档**：`ApiOperationDocs.java` 对应接口的错误码表（`tools/check_api_docs.py` 自动提取受控枚举常量并强制校验）；
3. **管理端中文翻译**：`clients/admin-web/src/domain/errorCatalog.ts`（`BASE_ERROR_MESSAGES` 及分类，禁止落入 `SERVER`）；
4. **小程序买家端中文翻译**：若买家可达，同步补充 `clients/mini-program/utils/errors.js`（由 `verification/js/fe-backend-contract-parity.test.mjs` Gate A / A2 强制校验）。

---

## 6. 数据库迁移与本地推前一键门禁

1. **迁移不可变**：已入库的 SQL 迁移（`db/migration/V1..V7`）已由 `db/migration.lock.json` 锁定 SHA-256 且强制 LF 行尾，Java Flyway 迁移（`market-app/src/main/flyway/db/migration/V6`）由 `tools/generate_baseline.py` 跨目录唯一性门禁守护，**严禁篡改任何历史迁移**；新增表/索引只允许追加新版本脚本（`V8+`），并在提交前通过 `tools/lock_migrations.py` 更新锁文件。
2. **推送 / 提 PR 前必须先跑本地预检（避免白等 Actions CI 打回）**：
   ```powershell
   # 按当前分支相对 origin/main 的变更范围，自动运行对应的本地 CI 镜像门禁（常规 < 1 分钟）
   python tools/pre_pr_check.py

   # 提交高风险/全栈改动或发版前，强制跑全量 11 步本地门禁
   python tools/pre_pr_check.py --all

   # 含 mvn clean verify + 本地 HTTP 重启验收的完整模式
   python tools/pre_pr_check.py --full
   ```
   本地预检覆盖并行 worktree 重叠、`spotless:check`、`verify.py` + 5 个生成物零漂移、`generate_baseline.py --check`、`verification/python`（含错误码与零通配符 `import` 门禁单测）、前端构建 + `test:fe-all`（含小程序 34 文件 `test:mp-checkjs`、后端错误码对齐、AST 架构门禁与 `fe-final05-quality`）+ `client-verification.cjs`、`mvn test`（含 `ArchitectureTest`、`CodeHygieneArchitectureTest`、`ErrorCodeGovernanceTest`、`IdentifierAndEnumGovernanceTest`、`TypeSafetyAndGatewayHardeningTest`）及 `check_delivery.py`（含迁移不可变锁、生产 Java 零通配符 `import` 与 Java 命名门禁）。
