> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 整改路线图（基线 `9707e11`）

> 每批独立提交、独立验证、可单独回滚；源码改动建议 ≤600 行。先测试/门禁，后重复清理，最后安全与领域核心。

## 阶段 0：基线（已完成）

- 纠正基线到 `origin/main@9707e11`；旧 `arch-governance`（@750b967）4 个提交废弃、不合并。
- 基线证据：`mvn -DskipTests verify` SUCCESS；`python tools/verify.py` 225/225；生成物零漂移。

## 阶段 1：门禁与低风险清理

### BATCH-01 架构门禁补齐（GUARD-01/03/04）
- domain 确定性规则（无墙钟/随机）。
- domain/case IO/SQL 隔离规则。
- `@AggregateCode` 完备性 + `AggregateTypes.ALL` 注册/无重复。
- **验证**：`mvn test -Dtest=ArchitectureTest,AggregateRegistryTest`。
- **风险**：低（测试）；若现有代码违反，先修规则或登记豁免。

### BATCH-02 局部去重与死代码（GOV-04/06/10/13/14）
- 水单扫描合并为带状态谓词。
- `maskOrder`/`maskOrderSupplierCost` 收敛为单入口（含 `sellerType`）。
- `AfterSalesCase.isTerminal` 替换两处集合。
- 删除 `Cart.Item.offerId()`。
- 提取 `ApiRouter` guarded preflight（保留 actor 日志语义）。
- **验证**：`verify.py` 225 + `mvn test`；生成物零漂移。

## 阶段 2：存储与契约基线

### BATCH-03 存储契约一致性（GOV-07）
- 共享 `RepositoryContract`：插入/CAS/过滤/游标/N+1/claim/重启。
- Memory、File、MySQL IT（无测试库时跳过）。
- **验证**：`mvn test`；有隔离库时 `-Pmysql-it`。
- **风险**：低（测试）。若暴露分叉，单开修复批次。

### BATCH-04 文档基线与仓库卫生（GOV-15/17）
- 机器生成“当前基线”工件（SHA、命令/路径/Schema 计数、迁移头、测试 ID、生成物哈希）。
- 修正 README/`docs/api/README`/HANDOFF/SDD 的具体漂移。
- 补 `.gitignore`（`.idea/`、`artifacts/`、`docs/learning-guide/` 等）。
- **验证**：生成基线脚本 + `check_delivery` 新检查；`git status` 干净。
- **风险**：低。

### BATCH-05 交付门禁真实性（GOV-16）
- summary 写入 commit/开始/结束时间/预期 ID 集合。
- `check_delivery --require-results` 校验新鲜度与集合相等；本地命令与 CI 对齐。
- **验证**：伪造旧 summary 必须失败；删减套件必须失败。
- **风险**：中（可能暴露历史脚本缺口）；加 `--allow-stale` 仅供本地。

## 阶段 3：安全与一致性核心

### BATCH-06 单一授权矩阵（GOV-01）
- 先补“列表可见 ⇔ 资源可读”等价测试与权限快照。
- 引入 `AccessMatrix`，`listScope`/`authorizeResource` 共用。
- **需要人工确认**：`shipments` 分叉修成哪种语义（建议先保持现状并显式标注，再单独决策）。
- **验证**：全视图矩阵快照 + 跨商家/非成员/单权限/ADMIN/供应商负向；`verify.py` + `mvn test`。
- **风险**：高（安全）；只收紧不放宽，除非有确认。

### BATCH-07 API-Key 命令并入内核（GOV-03）
- 参数化 `CaseSupport` 内核；迁移 `supplierApiShip`；删除复制管线。
- **验证**：重放/指纹冲突/认证失败/并发回传。
- **风险**：中高（外部履约入口）。

## 阶段 4：结构与前端（按需）

- `CaseSupport` 依赖收窄（GOV-02）。
- 前端单一传输/错误目录/规则模块/页面拆分/死代码（GOV-19）。
- 巨型验证文件按域拆分与测试 ID 分区（GOV-18）。
- 生成物单写者协议与 CODEOWNERS（GOV-18）。

## 独立业务流（不在本分支擅自合并）

- `PR-BIZ-05`：发票历史/红冲、财务看板/PII、对账游标（GOV-20）。需业务/财务确认后由对应分支合入。

## 执行状态（2026-11-30）

已完成并在本分支独立提交：

- [x] BATCH-01 架构门禁补齐（确定性/IO/聚合注册）
- [x] BATCH-02 局部去重与死代码
- [x] BATCH-03 存储契约一致性基线
- [x] BATCH-04 文档漂移与仓库卫生
- [x] BATCH-05 机器基线工件与漂移门禁
- [x] BATCH-06 验证 summary 绑定与门禁强度
- [x] BATCH-07 单一读授权矩阵（合并 PR #103 后 `shipments` 列表/资源可见性已对齐并锁定）
- [x] BATCH-08 API-Key 命令并入统一幂等内核
- [x] BATCH-09 多 Agent 并行开发协议 + CODEOWNERS
- [x] BATCH-10 前端死代码清理
- [x] BATCH-11 `LIVE_MODE=true` PII 明文读取缺省 fail-closed

仍待处理（需要更大切片或业务/安全确认）：

- [ ] `CaseSupport` 依赖收窄（GOV-02）
- [ ] 读模型统一与剩余 N+1（GOV-08，目录页共享查询部分已由 #109 优化）
- [ ] 前端传输/错误目录/业务规则副本与巨型页面拆分（GOV-19）
- [ ] 巨型验证文件拆分与测试 ID 分区（GOV-18）

## 审计补充（独立审计发现，尚未实施）

以下来自对代码库的只读审计，均已在新基线复核；按价值排序，未在本轮改动：

1. ~~**`payload_schema_version` 只写不读**~~：已由主线 PR-DB-01（#105，`382c3ad`）修复并在合并时纳入本分支。
2. **`evidence.upload` 在 DB 事务内写 blob**：JDBC 死锁重试会重新生成 evidenceId 并留下孤儿文件。需把 blob 写入移出事务或做幂等清理。
3. **非命令路由表与 `ApiRouter` 手工维护两份**：OpenAPI 只由命令注册表生成，非命令路由漂移可能通过 CI。需单一路由表或路由此对测试。
4. **读路径 N+1/全表扫描**：`AccessPolicy.accessContext`、`DashboardQueryService`、`CatalogQueryService.publicView/cartView`、`FulfillmentCases.lookupPickupByCode`。
5. **脱敏规则分散**：`ResourceQueryService` 与 `ApiRouter.sanitize` 各自处理；税务号/邮箱/银行账号/联系电话等字段需统一可见性审计。
6. **领域死 API**：`UserAccount.has/permissions/can/changeRoles`、`Merchant.permitted/permissions/member`、`Money.add`、`parseSet`、`sceneEnum`。
7. **多实例约束**：内存限流、每 JVM `updated_at_ms`、scheduler 无 leader lock；仅在设计多实例时处理。
8. **验证文件**：`CoreVerification` 6.8k 行、`client-verification.cjs` 3.4k 行；测试 ID 顺序分配。拆分与 ID 分区需独立批次。

## 验收节奏

每个 BATCH 必须给出：变更范围与调用链、反例/失败模式、实际执行命令与结果（区分 Memory/File/MySQL/浏览器）、回滚方式、剩余风险。
