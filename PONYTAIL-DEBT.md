# 聚方好货（`yifulu-clearance-wholesale`）技术债与架构瘦身总台账（`PONYTAIL-DEBT.md`）

> **建立基线**：`origin/main @ 754ea9e0`（2026-12-29）
> **治理准则（`/ponytail` + [AGENTS.md](AGENTS.md)）**：
> 1. **最小完整改动**：删代码优于加代码；优先复用仓内现成实现与已安装依赖（`Redisson`、`wechatpay-java`、`Antd v6`、`parseDelimitedTable`、`utils/csv.ts`），**严禁为几十行逻辑引入新 Maven/npm 依赖**。
> 2. **有界妥协显式化**：单机阶段够用但存在扩容上限的设计，统一在源码标注 `// shortcut: <上限>, <触发升级条件>`，交由 `/ponytail-debt` 机器扫描监管，杜绝无触发条件的静默腐烂（`no-trigger`）。
> 3. **多路并行铁律**：每路无头 `agy` CLI 独占一个 `python tools/worktree.py new <type>/<slug>` 隔离工作树（主目录 `main` 保持干净）；**同波次并行分支改动文件集合必须 100% 物理正交**（`python tools/worktree.py overlap` 零冲突），单 PR 手写改动严格控制在 `<= 600` 行预算内；开发期仅跑定向测试（Vitest `--maxWorkers=2` / Maven `-Dtest=...`），合并前串行执行 `python tools/pre_pr_check.py`。

---

## 一、全仓技术债分级与分波次彻底清偿路线

### Wave 1：高收益零依赖止血与历史残账清零（4 路文件完全正交，可立即并行）

| 通道编号与分支名 | 推荐 Gemini 模型 | 目标问题与精确代码范围 | 最小完整方案（零新增依赖） | 验收门禁 |
|---|---|---|---|---|
| **W1-A**<br>`perf/bulk-import-sql-dedup` | `gemini-helium-high`<br>（高频精准代码手术） | **批量导品全店内存翻页查重炸弹**<br>`market-case/.../BulkCatalogImportCases.java`（`L563-607`）每次导品/预览均按 500 条循环水合商家全部商品聚合根进内存去重 | 在商品/目录只读仓储与 `CatalogInventoryMappers.xml` 新增按 `merchant_id + IN (...)` 批量点查已存在规范化 `sku_code` 与清仓 `asset_ref` 的轻量 SQL；删掉 `loadExistingNormalizedSkus` / `loadExistingNormalizedAssetRefs` 全店翻页水合循环 | 定向单测 + `MyBatisExplainGate`（命中二级索引，零 `ALL`） |
| **W1-B**<br>`fix/fe-csv-unify-and-gbk` | `gemini-helium-high`<br>（前端确定性缺陷收敛） | **前端 CSV 三套手写分裂、引号逗号错位与 GBK 乱码**<br>`clients/admin-web/src/utils/printSheets.ts`（`L208-241` `line.split(",")`）、`utils/csv.ts`、`pages/merchant/bulkImportParser.ts`、`BulkListingImportDrawer.tsx`（`L51-62` 未消毒重复下载） | 将 RFC-4180 `parseDelimitedTable` 下沉至 `utils/csv.ts` 供导品与导运单共用；新增 `readTextFileWithEncodingFallback`（`utf-8` `fatal: true` 失败自动回退 `gb18030` 兼容国内 Excel 导出）；删除 `BulkListingImportDrawer.tsx` 私有 `downloadTextAsCsv`，统一走带公式注入防护的 `utils/csv.ts` | `npm run lint` + `npm run test:arch` + 定向 Vitest（`--maxWorkers=2`） |
| **W1-C**<br>`refactor/mybatis-sqlprovider-pii-ops` | `gemini-4-neon-high`<br>（动态 SQL 迁移 + `EXPLAIN` 索引推理） | **残留手写 `StringBuilder` 的 `*SqlProvider` 清理（第一批：`pii` + `operations`）**<br>`PiiRotationMapper.java` / `PiiRotationSqlProvider.java`、`DashboardQueryMapper.java` / `DashboardQuerySqlProvider.java` | 按 `PiiEncryptedColumn` 与 `RelationalAggregateTable` 受控分支迁入 `mybatis/mapper/pii/PiiRotationMapper.xml` 与 `mybatis/mapper/operations/DashboardQueryMapper.xml`；物理删除上述 2 个 `*SqlProvider.java`（剩余 236 行 `AggregateCursorSqlProvider` 单独归入 W2-A2 控制在 600 行红线内） | `MyBatisExplainGate` 真实 MySQL 校验 + PII 轮换与看板单测 |
| **W1-D**<br>`feat/redisson-wechat-token-and-shortcuts` | `gemini-4-carbon-high`<br>（并发边界与跨模块契约治理） | **已装 Redisson 但微信 `stable_token` 仅存单机内存 + 有界妥协缺机器可读 `shortcut:` 标记**<br>`WechatAccessTokenManager.java`、`MarketExternalPortsConfig.java`、`LruRateLimiter.java`、`JobLeaseCoordinator.java`、`StrictRecordJsonHttpMessageConverter.java`、`ReadRepository.java` | 基于已装 `RedissonClient` 提供可选 `RedissonWechatTokenStore`（`market.redis.enabled=true` 时多实例共享微信凭证，`false` 时无缝回退内存）；在单机限流、DB 租约、双类型命令与聚合总仓储处补齐规范 `// shortcut: <ceiling>, <upgrade trigger>` 注释 | 微信凭证并发单测 + Redisson 降级测试 + `/ponytail-debt` 扫描零 `no-trigger` |

---

### Wave 2：底层残余Provider、双契约瘦身与官方微信 SDK 收口（待 Wave 1 合入后推进）

| 通道编号与分支名 | 推荐 Gemini 模型 | 目标问题与精确代码范围 | 最小完整方案 | 触发时机 |
|---|---|---|---|---|
| **W2-A**<br>`refactor/mybatis-cursor-xml` | `gemini-4-neon-high` | 最后一个手写 SQL 生成器 `AggregateCursorSqlProvider.java`（`market-infrastructure/.../mybatis/tx/`） | 迁入 `mybatis/mapper/tx/AggregateCursorQueryMapper.xml` 并通过全表枚举 `MyBatisExplainGate` 实测，实现全仓 `*SqlProvider` 100% 清零 | Wave 1 合入后立即执行 |
| **W2-B**<br>`refactor/retire-dual-command-types` | `gemini-4-neon-high` | `StrictRecordJsonHttpMessageConverter.java` 中 9 条 `DUAL_CONTRACT_PUBLISHED_TYPES` 导致单请求 3 次解析/转换，以及 `Commands.java` 多重历史兼容构造器 | 将嵌套字段错误码顺序固化至 `market-api` DTO 校验与 `CommandRequestMapper`，移除 `DUAL_CONTRACT_PUBLISHED_TYPES` 二次反序列化与无调用的 `Commands.*` 重载构造器 | Wave 1 合入后执行（触及 `market-trigger` / `market-case`） |
| **W2-C**<br>`feat/wechatpay-sdk-convergence` | `gemini-4-neon-high` | `WechatV3Gateway.java` / `WechatV3Crypto.java` 仅使用官方 `wechatpay-java` 的底层 RSA 原语，缺平台证书自动轮换 | 复用已安装的 `com.github.wechatpay-apiv3:wechatpay-java:0.2.17` 标准验签解密器与证书管理组件，收敛手写 HTTP 头拼装与静态公钥文件依赖 | v1.1 支付通道加固阶段 |
| **W2-D**<br>`feat/redisson-rate-limiter` | `gemini-4-carbon-high` | `ApiRateLimiters` / `LruRateLimiter` 为单 JVM `synchronized LinkedHashMap`，多实例部署防爆破配额放大 $N$ 倍 | 保持单机 `LruRateLimiter` 为无 Redis 默认回退；当 `market.redis.enabled=true` 时切换至 Redisson 分布式限流桶 | 生产由阿里云单机扩容至 `>= 2` 实例前 |

---

### Wave 3：超千行上帝文件按职责拆分与双端纯函数同源化（渐进治理，每 PR `<= 600` 行）

| 通道编号与分支名 | 推荐 Gemini 模型 | 目标问题与精确代码范围 | 最小完整方案 |
|---|---|---|---|
| **W3-A**<br>`refactor/split-merchant-queries` | `gemini-helium-high` | `clients/admin-web/src/queries/merchantQueries.ts`（2,292 行）混杂视图类型、DTO 映射与 React Query Hooks | 按职责拆分为 `merchantCatalogQueries.ts`、`merchantStoreSettingsQueries.ts`、`merchantViewMappers.ts`，原文件保留 re-export 零调用方破坏 |
| **W3-B**<br>`refactor/split-merchant-shipping-offers` | `gemini-helium-high` | `ShippingPage.tsx`（1,582 行）、`OffersPage.tsx`（1,547 行）、`WholesaleCreateDrawer.tsx`（1,215 行）职责过载 | 按独立子抽屉/筛选栏/操作列拆分子组件；后台宿主顺手将散装自定义 Toast 收口至已装的 Antd `App.useApp()` |
| **W3-C**<br>`refactor/shared-client-domain-rules` | `gemini-4-carbon-high` | `clients/admin-web/src/domain/` 与 `clients/mini-program/utils/` 双份手写 `afterSalesPoolCap`、`checkoutCartSync`、`clearanceValidity`、`money` | 以 `admin-web/src/domain/` 纯无依赖 TS 文件为唯一事实源，新增轻量构建脚本（沿用 `generate_client_contracts.py` 同款 `--check` 门禁）自动转译同步至小程序，消除双端手工改两遍 |

---

## 二、反过度工程红线（Ponytail 明确判定“不重写 / 不换库”清单）

以下模块虽为自研或非主流写法，但经代码审计确认**逻辑严密、边界清晰或与存量生产数据强绑定**，严禁为了“用框架而换框架”发起破坏性重写：

1. **密码哈希与 PII 字段加密**（`Crypto.java` `PBKDF2WithHmacSHA256` 21 万轮、`FieldCipher.java` `AES-256-GCM`）：底层均为 JDK 标准密码学原语且线上已有加密数据，更换 `BCrypt` 会破坏生产存量口令兼容。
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
