# 聚方好货（`yifulu-clearance-wholesale`）技术债与架构瘦身总台账（`PONYTAIL-DEBT.md`）

> **状态基线**：`main @ 94013507`（2026-12-31，已合入 `#823`–`#860`；台账于 `#823` `6453765e` 建立）
> **治理准则（`/ponytail` + [AGENTS.md](AGENTS.md)）**：
> 1. **最小完整改动**：删代码优于加代码；优先复用仓内现成实现与已安装依赖（`Redisson`、`wechatpay-java`、`Antd v6`、`parseDelimitedTable`、`utils/csv.ts`），**严禁为几十行逻辑引入新 Maven/npm 依赖**。
> 2. **有界妥协显式化**：单机阶段够用但存在扩容上限的设计，统一在源码标注 `// shortcut: <上限>, <触发升级条件>`，交由 `/ponytail-debt` 机器扫描监管，杜绝无触发条件的静默腐烂（`no-trigger`）。
> 3. **多路并行铁律（`#835` `618ad136`）**：每路无头 `agy` CLI 独占一个 `python tools/worktree.py new <type>/<slug>` 隔离工作树（主目录 `main` 保持干净）；**同波次并行分支改动文件集合必须 100% 物理正交**（`python tools/worktree.py overlap` 零冲突），单 PR 手写改动严格控制在 `<= 600` 行预算内；开发期仅跑定向测试（Vitest `--maxWorkers=2` / Maven `-Dtest=...`），**严禁多工作树并发启动全量 `npm run test:fe-all` 或无限制 `vitest run`**，合并前串行执行 `python tools/pre_pr_check.py`（或显式限制 `--maxWorkers=4`）。

---

## 一、全仓技术债分级与分波次彻底清偿路线

### Wave 1：高收益零依赖止血与历史残账清零（已完成 ✅，`#823`–`#827` 已合入）

| 状态 | 通道编号与分支名 | 目标问题与精确代码范围 | 实际落地结果（零新增依赖） | 验收门禁 |
|---|---|---|---|---|
| **已完成（✅）** | **W1-A**<br>`perf/bulk-import-sql-dedup`<br>（`#824` `56c24139`） | **批量导品全店内存翻页查重炸弹**<br>`market-case/.../BulkCatalogImportCases.java` | 在只读仓储与 `ClearanceLotMapper.xml` / `WholesaleOfferMapper.xml` 新增按 `merchant_id + IN (...)` 覆盖索引批量点查 `sku_code` 与 `asset_ref`；已移除全店内存翻页水合循环 | 定向单测 + `MyBatisExplainGate`（命中二级索引，零 `ALL`） |
| **已完成（✅）** | **W1-B**<br>`fix/fe-csv-unify-and-gbk`<br>（`#825` `dfd91735`） | **前端 CSV 三套手写分裂、引号逗号错位与 GBK 乱码**<br>`clients/admin-web/src/utils/csv.ts`、`utils/printSheets.ts`、`BulkListingImportDrawer.tsx`、`BatchWaybillImportModal.tsx` | 已统一 RFC-4180 `parseDelimitedTable` 至 `utils/csv.ts` 并增加 `utf-8` 失败自动回退 `gb18030`；已移除私有 `downloadTextAsCsv`，统一带公式注入防护导出 | `npm run lint` + `npm run test:arch` + 定向 Vitest |
| **已完成（✅）** | **W1-C**<br>`refactor/mybatis-sqlprovider-pii-ops`<br>（`#830` `f7beea4b`） | **残留手写 `StringBuilder` 的 `*SqlProvider` 清理**<br>`PiiRotationMapper.xml`、`DashboardQueryMapper.xml`、`AggregateCursorQueryMapper.xml` | 全部 3 个动态 `*SqlProvider`（`PiiRotationSqlProvider`、`DashboardQuerySqlProvider`、`AggregateCursorSqlProvider`）已于 `#830`（`f7beea4b`）一次性迁入标准分域 XML 并物理删除（全仓 **41 份标准 XML，0 `*SqlProvider` / 0 注解 SQL**） | `MyBatisExplainGate` + PII 轮换与看板单测 |
| **已完成（✅）** | **W1-D**<br>`feat/redisson-wechat-token-and-shortcuts`<br>（`#826` `780bc2c3`） | **微信 `stable_token` 共享存储与 `shortcut:` 治理**<br>`MarketDefaultPortsConfig.java`、`MarketCacheConfig.java`、`LruRateLimiter.java`、`JobLeaseCoordinator.java`、`StrictRecordJsonHttpMessageConverter.java`、`WechatV3Gateway.java` | 已接入可选 `RedissonWechatTokenStore`（`REDIS_ENABLED=true` 多实例共享，`false` 自动回退内存），并补齐规范 `// shortcut:` 有界妥协台账 | 微信凭证并发单测 + Redisson 降级测试 + `/ponytail-debt` |

---

### Wave 2：底层残余 Provider、双契约瘦身、分布式限流与微信动态证书轮换（已全部完成 ✅）

| 状态 | 通道编号与分支名 | 目标问题与精确代码范围 | 实际落地结果 | 备注 / 升级触发 |
|---|---|---|---|---|
| **已完成（✅）** | **W2-A**<br>`refactor/mybatis-cursor-xml`<br>（`#830` `f7beea4b`） | 最后一个手写 SQL 生成器 `AggregateCursorSqlProvider.java` | 与 W1-C 合并于 `#830`（`f7beea4b`）：3 个 `*SqlProvider`（含 `AggregateCursorSqlProvider`）一次性迁入标准 XML 并物理删除，全仓 `*SqlProvider` 与注解 SQL 双归零 | `MyBatisExplainGate` 全表枚举校验 |
| **已完成（✅）** | **W2-B**<br>`refactor/slim-dual-command-deserialization`<br>（`#834` `e29c9f9f`） | `StrictRecordJsonHttpMessageConverter.java` 中 9 条 `DUAL_CONTRACT_PUBLISHED_TYPES` 单请求 3 次解析/转换 | 正常请求改为 1 次 `codec.decode(rawUtf8, clazz)` + `CommandRequestMapper.validatePublishedDomainContract` 纯 Java 领域值对象构造校验（0 次 `parse`/`convert`）；仅 DTO 解码拒绝慢路径回退复核历史 `publishedType` 错误码优先级；已移除对应 `// shortcut:` 标记并新增 `StrictDualCommandFastPathTest`（保留 `Commands.java` 存量兼容构造器供 150+ 集成测试调用） | 已随 `#834` 合入 `main` |
| **已完成（✅）** | **W2-B 关联并发修复**<br>（`#829` `e6887f3e`） | `WechatAccessTokenManager` singleflight 唤醒竞态 | 已修复 singleflight 强刷唤醒早于 `inFlight` 清理的并发竞态，避免并发刷新下的虚假阻塞或重复请求 | 已随 `#829` 合入 `main` |
| **已完成（✅）** | **W2-C**<br>`refactor/wechat-auto-cert-and-argon2-crypto`<br>（`#858` `94013507`） | `WechatV3Gateway.java` 静态 PEM 公钥验签 | 已落地 `/v3/certificates` 动态平台证书池与自动轮换（Singleflight + 60s 冷却 + 12h TTL + 零 I/O 签名头预检 + `WECHAT_CERTIFICATES_HTTP_<status>` 隔离，兼容 `PUB_KEY_ID_*` 静态公钥）；原 `// shortcut:` 已清零 | 已随 `#858` 合入 `main` |
| **已完成（✅）** | **W2-D**<br>`feat/redisson-rate-limiter`<br>（`#832` `26c94e23`） | `ApiRateLimiters` 单 JVM 内存限流多实例配额放大 | 已在 `MarketCacheConfig` 接入 Redisson Fail-Open Lua 分布式限流与防爆破后端（覆盖 16 个限流/失败桶，键名全量 SHA-256 哈希；`REDIS_ENABLED=true` 生效，单机默认回退内存实现） | 已随 `#832` 合入 `main` |

---

### Wave 3：超千行上帝文件按职责拆分与双端纯函数同源化（已完成 ✅）

| 状态 | 通道编号与分支名 | 目标问题与精确代码范围 | 实际落地结果 |
|---|---|---|---|
| **已完成（✅）** | **W3-A**<br>`refactor/split-merchant-queries`<br>（`#827` `ec56f147`） | `clients/admin-web/src/queries/merchantQueries.ts`（2,292 行）巨型模块 | 已按单向职责 DAG 完成拆分，原文件保留 433 行门面 re-export，零调用方破坏 |
| **已完成（✅）** | **W3-B**<br>`refactor/split-merchant-shipping-offers`<br>（`#833` `fe7a7eb4`） | `ShippingPage.tsx`（1,646 行）、`OffersPage.tsx`（1,594 行）、`WholesaleCreateDrawer.tsx`（1,270 行）职责过载 | 已按子组件与 hook 职责拆分为 19 个清晰模块（门面降至 502 / 544 / 464 行） |
| **已完成（✅）** | **W3-C**<br>`refactor/shared-client-domain-rules`<br>（`#831` `abae7485`） | `clients/admin-web/src/domain/` 与 `clients/mini-program/utils/` 双份手写纯领域规则 | 已将 `afterSalesPoolCap` / `checkoutCartSync` 收敛至 Web TS 单一源，经 `tools/sync_shared_client_domain.py` 生成小程序 JS 并接入 `check_delivery.py` 防漂移门禁 |

---

### Wave 4：纯 JDK 手写基础组件工业库收口（已完成 ✅，`#852`–`#860` 已合入）

| 状态 | 通道与 PR | 替换的手写纯 JDK / 基础设施组件 | 实际落地结果 |
|---|---|---|---|
| **已完成（✅）** | **第一轮收口**<br>`#852`–`#854` | `ExplainJsonParser`、`StructuredJsonLogger`、`LocalBlobStore` JUL、`RestoreIntegrityVerifier`、`TrustedProxyResolver`、`LruRateLimiter` | 分别收口至 Jackson、`LogRedactor`、`DiagnosticLogPort`、`JSqlParser 5.4` + Jackson、`seancfoley:ipaddress 5.6.2`、`Bucket4j 8.24.0` + `Caffeine` |
| **已完成（✅）** | **第二轮收口**<br>`#856`–`#860` | `FailOpenCircuitBreaker`、手写死锁退避、自建裸 `ExecutorService`、`HistoricalSnapshot`、`Delivery` `ThreadLocal` 构造开关及冗余反射、单一口令算法、静态证书限制 | 分别收口至 `Resilience4j 2.4.0`（三域独立熔断 + 单层随机抖动死锁重试）、`MarketAsyncConfig` Spring 托管优雅停机线程池（MDC + Micrometer）、`Caffeine` 弱键同步缓存、零反射 `Delivery` 编解码与构造、`spring-security-crypto` + `bcprov-jdk18on 1.87` `Argon2id` 无感口令升级、以及 `WechatV3Gateway` `/v3/certificates` 动态证书轮换 |

---

### 存留的有意有界妥协（`// shortcut:` 台账，共 1 处）

1. **`JobLeaseCoordinator`**：基于数据库的 fencing 租约协调（适用 `<= 20` 个低频定时任务）；任务规模或调度频率显著增长后再评估迁往分布式调度/Redisson 锁。

---

## 二、反过度工程红线（Ponytail 明确判定“不重写 / 不换库”清单）

以下模块虽为自研或非主流写法，但经代码审计确认**逻辑严密、边界清晰或与存量生产数据强绑定**，严禁为了“用框架而换框架”发起破坏性重写：

1. **PII 字段加密与存量口令兼容层**（`FieldCipher.java` `AES-256-GCM`、`Crypto.java` 纯 JDK `PBKDF2WithHmacSHA256` 校验）：线上已有加密数据与存量口令，`#858` 在保留 `Crypto.java` 纯 JDK（兼容 `tools/restore_verify.py` 独立编译与存量 `pbkdf2-sha256$` 验密）的前提下，于 `PasswordHashers` 通过 `DelegatingPasswordEncoder` + `Argon2id` 实现了零停机无感升级，严禁破坏存量密文/口令兼容性。
2. **核心工作单元与严格 JSON 编解码骨架**（`MyBatisRelationalUnitOfWork`、`DefaultCommandKernel`、`StrictJacksonJsonCodec`）：承载全仓 88 个写命令的幂等指纹确定性序列化与错误码契约，大拆大建风险极高且零用户价值；仅做 Wave 2 的 `DUAL_CONTRACT_PUBLISHED_TYPES` 局部减法。
3. **平台看板单张 SVG 趋势图与原生打印单**（`PlatformComboChart.tsx` 163 行纯 SVG、`printSheets.ts` `@media print` A4 打印）：零第三方体积负担、仓库打印机兼容性最佳，严禁塞入 `echarts` 或 `html2canvas + jspdf`。
4. **未获业务书面签收（D1–D9）的二/三期外部业务**（短信登录、微信 H5 支付、主流快递原生接口、税控数电票直连、Mode-B 持牌分账、跨店自动拆单）：在老板拍板与外部资质就位前，**一行预设空壳代码都不要写**。

---

## 三、多路无头 `agy` CLI 调度与 Gemini 模型搭配规范

### 1. 模型分工矩阵

- **`gemini-4-neon-high`**：复杂后端重构、动态 SQL 迁 XML + `MyBatisExplainGate` 索引证明、双类型命令契约剥离、微信支付 APIv3 协议层改造。
- **`gemini-4-carbon-high`**：并发与分布式状态边界（Redisson Token 共享/限流降级）、跨端同源架构与代码审校收口。
- **`gemini-helium-high`**：目标明确、边界清晰的执行型任务（`BulkCatalogImportCases` SQL 点查去重、前端 CSV 解析统一与 GBK 兜底、巨型 React 文件按职责拆分）。
- **`Orchestrator (Neon)` / `Orchestrator (Carbon)`**：跨多文件探测 + 多步修改验证的长链路自治任务。

### 2. 标准无头多路启动范式（Windows PowerShell）

> **注意**：本机 Windows 内核不支持 `--mode auto` 进程沙箱（会自动回退默认模式并拦截未授权写操作）。无头批处理执行写操作与定向测试时，需在**隔离 worktree 目录**内显式传入 `--mode accept-edits`（仅自动放行文件编辑）或由主控会话确认后使用无头授权参数，并强制约束子进程只跑定向测试（禁止多路同时跑全量 `test:fe-all` 或 `mvn verify`）。

```powershell
# 1) 启动本地共享 agy 语言服务，避免多路无头进程重复拉起多个内嵌 LS 挤占内存
agy server start

# 2) 为并行通道创建物理隔离的 Git Worktree（确保文件零重叠）
Set-Location "G:\develop\1688-platform\yifulu-clearance-wholesale"
python tools/worktree.py new perf/bulk-import-sql-dedup --no-fetch
python tools/worktree.py new fix/fe-csv-unify-and-gbk --no-fetch
python tools/worktree.py new refactor/mybatis-sqlprovider-pii-ops --no-fetch
python tools/worktree.py new feat/redisson-wechat-token-and-shortcuts --no-fetch

# 3) 在各自独立 Worktree 目录内按模型分工并行委派无头 agy CLI（-p / --print）
#    每路完成后在主控侧执行 `python tools/worktree.py overlap` 与串行 `python tools/pre_pr_check.py` 验收
```
