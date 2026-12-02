# 编码、分层对象（DTO / VO / PO）与接口契约规范

> **适用范围**：本仓所有人类与 AI 协作开发（增量开发与局部重构强制遵循；已有稳定历史类不做纯换后缀式全仓改名）。
>
> **权威原则**：写进本文的硬约束已尽可能同步固化为 `ArchitectureTest`、`tools/check_api_docs.py`、`fe-backend-contract-parity.test.mjs`、`tools/check_delivery.py` 与 `tools/pre_pr_check.py` 机械门禁；推分支或提 PR 前先跑一遍本地快检，避免等到远端 Actions CI 才打回返工。

---

## 1. 七模块与分层对象边界（DTO / VO / PO 各归其位）

依赖方向由 [ArchitectureTest.java](../../market-app/src/test/java/com/yifulu/market/ArchitectureTest.java) 强制锁定：`trigger -> api -> case -> domain <- infrastructure`，`types` 为共享无框架基础类型。**不禁用 VO / PO / 内部编排模型，但严禁跨层混放或向上泄漏**：

| 分层 / 模块 | 对象类型 | 归属包 | 命名与结构规范 | 禁止事项（机械门禁） |
|---|---|---|---|---|
| **API 层** (`market-api`) | HTTP 请求 / 响应 **DTO** | `com.yifulu.market.api.dto` | 新增写命令入参放在 `CommandRequests` / `DedicatedRequests` / `ScalarRequests`（推荐 `*RequestDTO`）；读/写顶层响应放在 `*ResponseDTO` / `CommandResponses` / `ReadResponses` 且必须 `implements HttpData` | **严禁**出现 `*VO` / `*PO` / `*BO` / `*Entity`；严禁依赖 `domain`、`cases`、`infrastructure`、`trigger`、`app` |
| **Domain 层** (`market-domain`) | 聚合根 `Aggregate` | `domain.<子域>.model.aggregate` | 必须标注 `@AggregateCode` 并实现 `Aggregate` | 严禁依赖 Spring / SLF4J / Flyway / SQL / IO / 系统时钟 / `UUID.randomUUID()` |
| **Domain 层** (`market-domain`) | 子实体 `Entity` | `domain.<子域>.model.entity` | 聚合内部有局部标识的对象（如 `OrderLine`） | 同上，归属对应聚合生命周期 |
| **Domain 层** (`market-domain`) | 领域值对象 **VO** | `domain.<子域>.model.valobj` | 不可变 Java `record` 或 `enum`（如 `Money`、`RefundBudget`，新增也可用 `*VO` / `*EnumVO`），可内聚纯计算逻辑 | 必须全 `final` 字段（不可变）；严禁依赖 `Repository`、`ReadRepository`、`Port`、`UnitOfWork` |
| **Domain 层** (`market-domain`) | 端口 / 仓储接口 | `domain.<子域>.adapter.{port,repository}` | `*Port` 必须是接口且位于对应子域 `adapter.port` | 禁止新增未评审跨域边（`tools/naming/domain-edges.allow`） |
| **Case 层** (`market-case`) | 用例编排 / 内部模型 | `com.yifulu.market.cases` | 编排事务、权限与跨聚合流程；确有跨聚合内部组装对象（内部 BO/视图）仅限 `cases` 包内使用，对外输出前必须转换为 `market-api/dto` | 严禁依赖 Spring / SQL / IO / `trigger` / `infrastructure` / `app` |
| **Infra 层** (`market-infrastructure`) | 持久化对象 **PO** | `infrastructure.dao.po` | 独立关系表或物化读投影行映射（如 `CatalogProjectionPO`），统一以 `PO` 结尾，优先使用 `record`；核心聚合继续沿用现有 `JdbcRepository` 快照仓储，不强拆 MyBatis | `*PO` 只能位于 `infrastructure.dao.po`；严禁被 `domain`、`cases`、`api`、`trigger` 依赖 |
| **Infra 层** (`market-infrastructure`) | 外部渠道报文 DTO | `infrastructure.gateway.dto` | 第三方接口请求/响应报文（如 `WechatPayWireResponse`、`GatewayHttpResponse`） | 不得直接暴露为业务域模型或对外 API DTO |

---

## 2. 接口路由、写命令（CQRS）与文档同步

1. **写操作优先走统一命令通道**：`POST /api/commands/<domain>.<action>`（全小写点分，如 `order.place`、`refund.cancel`）。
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

## 3. 金额、时间、枚举与数量铁律

| 维度 | 强制规范 | 对应门禁 / 常见返工点 |
|---|---|---|
| **金额** | 后端 `api.dto` 与 `domain` **严禁 `float` / `double` / `Float` / `Double`**，一律整数 `long` + `*Cents` 后缀（人民币分）；文档描述必须注明“分” | `ArchitectureTest` + `check_api_docs.py` |
| **数量** | 当前基线一律整数 `int`（若未来产品确认小数数量，须整条链路精确十进制 + 分结算 + 退款守恒） | 业务不变量 |
| **时间** | 后端一律 UTC `Instant`（序列化为 RFC 3339），`domain` 严禁直调 `Instant.now()`/`System.currentTimeMillis()`；**前端统一使用 `clients/admin-web/src/domain/dateTime.ts`（`formatShanghaiDateTime` / `formatShanghaiDate`）或小程序 `utils/format.js` 转为北京时间** | **严禁**对 UTC ISO 字符串直接 `.slice(0, 16)` / `.substring(0, 19)` 硬截断（会比北京时间早 8 小时，见 Issue `#134`） |
| **API 枚举** | 请求枚举必须 `implements CodedEnum` 并返回规范 `INVALID_*` 错误码 | `CommandRequests` + `Codec` |

---

## 4. 错误码命名与三处强对齐

所有业务拒绝通过 `BusinessException` 抛出，统一使用 `UPPER_SNAKE_CASE`。HTTP 状态码由 [ApiRouter.java](../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java) `businessStatus(code)` 按命名规则映射：

- `401`：`UNAUTHORIZED`、`INVALID_CREDENTIALS`
- `403`：包含 `FORBIDDEN`，或 `MAKER_CHECKER_REQUIRED` / `ACCOUNT_DISABLED` / `SUPPLIER_DISABLED` / `PC_STOREFRONT_DISABLED`
- `404`：`NOT_FOUND`
- `409`：包含 `CONFLICT` 或 `REPREVIEW`，或 `OUT_OF_STOCK` / `IDEMPOTENCY_CONFLICT` / `ACCOUNT_HAS_ACTIVE_OBLIGATIONS` 等状态冲突码
- `429`：`RATE_LIMITED`
- `503`：以 `NOT_CONFIGURED` 结尾，或 `PAYMENT_CHANNEL_NOT_ENABLED`
- `422`：其余业务校验与状态拒绝

**新增或变更任意业务错误码，必须同步以下 3 处（缺一不可）**：
1. **后端**：`BusinessException` 抛出点（及必要的 `ApiRouter.businessStatus` 映射）；
2. **契约文档**：`ApiOperationDocs.java` 对应接口的错误码表（`check_api_docs.py` 强制校验）；
3. **客户端中文翻译**：`clients/admin-web/src/domain/errorCatalog.ts`（`BASE_ERROR_MESSAGES` 及分类，禁止落入 `SERVER`）；若买家可达，同步补充 `clients/mini-program/utils/errors.js`（由 `verification/js/fe-backend-contract-parity.test.mjs` Gate A / A2 强制校验）。

---

## 5. 数据库迁移与本地推前一键门禁

1. **迁移不可变**：`db/migration/V1..V5` 已由 `db/migration.lock.json` 锁定且强制 LF 行尾，严禁篡改历史迁移；新增表/索引只允许追加新版本脚本（`V6+`），并在提交前通过 `tools/lock_migrations.py` 更新锁文件。
2. **推送 / 提 PR 前必须先跑本地预检（避免白等 Actions CI 打回）**：
   ```powershell
   # 按当前分支相对 origin/main 的变更范围，自动运行对应的本地 CI 镜像门禁（常规 < 1 分钟）
   python tools/pre_pr_check.py

   # 提交高风险/全栈改动或发版前，强制跑全量本地门禁
   python tools/pre_pr_check.py --all

   # 含 mvn clean verify + 本地 HTTP 重启验收的完整模式
   python tools/pre_pr_check.py --full
   ```
   本地预检覆盖 `.githooks` 行尾、并行 worktree 重叠、`spotless:check`、`verify.py` + 5 个生成物零漂移、`generate_baseline.py --check`、`verification/python`、前端构建 + `test:fe-all`（含后端错误码对齐与 AST 门禁）+ `client-verification.cjs`、`mvn test`（含 `ArchitectureTest`）及 `check_delivery.py`（含迁移不可变锁与 Java 命名门禁）。
