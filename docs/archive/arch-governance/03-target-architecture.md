> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 目标架构（基于 `9707e11` 的 DDD 现状演进）

> 不是重写。当前主线已完成 DDD 包重组、稳定 `@AggregateCode`、响应契约投影、JDBC 拆分与 Phase-2 业务修复；目标是在此基础上收口剩余重复、授权与门禁。

## 1. 分层职责（保持七模块）

| 层 | 应有职责 | 不应有 |
|---|---|---|
| `market-types` | 纯 JDK 校验/错误/Codec | 业务概念 |
| `market-api` | HTTP DTO/传输外壳 | 业务规则 |
| `market-domain` | 聚合状态机、不变量、值对象、Port、领域服务 | 事务、HTTP、SQL、墙钟/随机 |
| `market-case` | 鉴权、幂等、事务边界、跨聚合编排、读模型 | SQL、Spring、直接外部 I/O |
| `market-infrastructure` | 存储、加密、外部适配、日志 | 反向依赖 case/trigger，业务分支 |
| `market-trigger` | 路由、协议、限流、请求/响应映射 | 持久化、业务规则 |
| `market-app` | 宿主与装配 | 业务逻辑 |

现有 ArchUnit 已覆盖大部分方向规则；目标是补齐“确定性、IO 隔离、注册表完备、重放一致性”。

## 2. 目标构件

### T1. 单一授权矩阵（AccessMatrix）
- 现状：`ReadAccessPolicy` 四份编码（`listScope`/`authorizeResource`/`platformRead`/`merchantReadPermissions`），且 `shipments` 已分叉。
- 目标：一份声明式 `ViewRule`（视图、kind、scope、列表权限、资源权限、owner fast-path、脱敏钩子），两条入口共用。
- 判定：新增视图只改一处；全视图等价测试；权限集合快照；负向用例。

### T2. 单一命令内核（CommandKernel）
- 现状：`CaseSupport.write` 是主内核；`supplierApiShip` 手工复制回执/审计/补偿。
- 目标：内核参数化认证、幂等键来源、审计键；所有写命令（含 API-Key）复用。
- 判定：删除复制管线；重放/冲突/认证失败/并发回传行为等价。

### T3. 存储契约一致性（RepositoryConformance）
- 现状：Memory/File/JDBC 各自实现 `Repository`，无共享契约测试；目录投影依赖 ID 相等。
- 目标：共享 `RepositoryContract`；投影由单一组件生成并显式声明键关系。
- 判定：三实现共享套件全绿；`id != stockId` 夹具不静默错投影。

### T4. 读模型与前端契约（ReadModel）
- 现状：产品/订单/售后读模型在 `CatalogQueryService`、`ResourceQueryService`、`ReadModelMapper`、前端 mapper 多处组装；客户端查询 DTO 大量手写。
- 目标：每个视图一个投影构造函数；后端生成查询/响应 schema；前端只消费生成类型 + 少量展示派生。
- 判定：同一资源在三处共享字段一致；无逐行 N+1；前端 4 套错误映射收敛为生成目录 + 覆盖。

### T5. 用例依赖收窄（CaseDependencies）
- 现状：`CaseSupport` 39 个 public 方法 + 公共字段。
- 目标：`CommandKernel`/`Authorization`/`PolicySettings`/`EventJournal`/`Ids` 窄接口，逐用例迁移。
- 判定：用例不再触达无关能力；单测可替身；不长期并存两套调用方式。

### T6. 门禁与并行工程（Gate & Parallelism）
- 现状：`check_delivery` 近空套件可过、summary 不绑定 commit、文档计数漂移、生成物/巨型验证文件冲突。
- 目标：机器生成基线工件；summary 绑定 SHA/时间/预期 ID；本地命令与 CI 对齐；生成物单写者协议；测试 ID 分区；共享聚合锁序 ADR；CODEOWNERS。
- 判定：删掉一半检查会失败；旧 summary 不能冒充；文档计数漂移即失败。

## 3. 自动化门禁目标（GUARD）

| 编号 | 规则 | 价值 |
|---|---|---|
| GUARD-01 | 每个具体 `Aggregate` 必须有非空 `@AggregateCode`、在 `AggregateTypes.ALL` 注册且无重复 | 运行期/快照稳定 |
| GUARD-02 | `ReadView` 每个视图必须能解析到授权规则（矩阵重构后） | 漏授权 |
| GUARD-03 | domain 不得调用 `Instant.now`/`System.currentTimeMillis`/`UUID.randomUUID`/`Math.random` | 可测试性/确定性 |
| GUARD-04 | domain/case 不得依赖 `java.sql`/`java.net`/`java.io`/`java.nio.file` | 分层 |
| GUARD-05 | 除 `CaseSupport` 内核外不得出现第二套幂等回执写入 | 一致性 |
| GUARD-06 | summary 必须带 commit/时间/预期 ID，`check_delivery` 校验 | 证据真实性 |
| GUARD-07 | 文档中的命令/路径/Schema/迁移头与机器生成基线一致 | 防漂移 |

## 4. 明确不做

- 不引入微服务、MQ、通用规则引擎、speculative 抽象。
- 不把聚合快照改成关系型业务表（除非业务/运维明确要求并单独批准）。
- 不改客户端可见字段与命令语义；不支持的能力显式拒绝。
- 不在本治理分支合并 `PR-BIZ-05`（业务修复流单独评审）。
- 不为了行数拆分类；拆分类必须按业务职责。
