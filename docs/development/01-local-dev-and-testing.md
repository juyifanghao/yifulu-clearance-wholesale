# 本地开发、一键启动与三层测试金字塔

> 权威文档总索引：[docs/README.md](../README.md) · 架构全景：[七模块 DDD 全景架构](../architecture/01-ddd-7module-architecture.md) · 生产部署与运维：[生产部署与运维手册](../operations/01-production-deployment-and-runbook.md) · 四端演示脚本：[混合 B2B 双板块演示手册](../演示手册-混合B2B双板块.md)
>
> **对齐基线**：`main @ 94013507`（2026-12-31，已合入 `#612`–`#860`、品牌统一“聚方好货”与正式 AppID `wxf04b0b4fd86b4a1c`、增量迁移 `V1`–`V12` 44 表、`88` 个写命令 / `138` 条路径 / `248` 个 Schema / `18` 个 `@RestController`、17 页旗舰小程序、Caffeine+Redisson 两级缓存、Resilience4j 三域熔断与单层抖动死锁重试、Spring 托管异步线程池、Argon2id 无感升级与微信 `/v3/certificates` 动态证书轮换，以及多工作树并行测试规范）。

本文档提供当前主干的标准化本地开发、一键演示/启动、三层测试金字塔执行、OpenAPI 契约导出同步与 Git Worktree 协作全流程。

---

## 1. 工具链与环境要求

| 工具 / 运行时 | 推荐版本（对齐 CI 与 `pom.xml` / `Dockerfile`） | 用途 |
|---|---|---|
| **JDK** | Temurin / OpenJDK **17** | 编译与运行七模块 Maven / Spring Boot `3.5.16` |
| **Maven** | **3.8+**（推荐 `3.8.8` / `3.9.9`） | 多模块编译、Spotless 格式校验、Surefire / Failsafe 测试与打包 |
| **MySQL** | **8.4**（兼容 8.0，InnoDB `utf8mb4`） | 本地运行（`STORE_BACKEND=mysql-v2`）、一键演示与 Layer 2 真库集成测试 |
| **Node.js / npm** | **Node 20+**（CI 与镜像使用 `22`） | 构建 `clients/admin-web`、运行 `oxlint`、Vitest / Node 契约测与 Playwright E2E |
| **Python** | **3.11+** | 执行 `tools/` 工程脚手架、交付门禁与 `verification/python/` 治理单测 |
| **Playwright Chromium** | 配套 `playwright-core@1.52.0` | 执行 Layer 3 五条黄金主链路浏览器端到端回归 |
| **Docker（可选）** | Docker Engine + Compose v2 | 本地一键沙箱编排（`compose.yaml`）或容器冒烟（`tools/docker_smoke.py`） |

> **Windows 本地工具链提示**：
> - 若 Maven 未加入默认 `PATH`，可在 PowerShell 设置 `MAVEN_HOME`（`tools/pre_pr_check.py` 会按 `PATH` → `MAVEN_HOME` → `M2_HOME` 自动探测 `mvn.cmd`），或直接用 `mvn.cmd` 绝对路径执行；
> - 本机内存紧张时，建议在执行 Maven 全量测试/集成回归前设置 `MAVEN_OPTS="-Xmx512m"`，Surefire 可附加 `-DargLine="-Xmx256m"`；
> - 仓库 `.githooks/*` 脚本要求保持 **LF** 行尾（`pre_pr_check.py` 会显式校验 CRLF 并阻断）；请保持 `git config core.autocrlf` 与项目设置一致，避免破坏 shell hook 与行尾敏感脚本。

---

## 2. 本地开发启动流程（人类标准工作流 + 演示/脚本入口）

### 2.1 日常开发首选：Docker 跑依赖 + IDEA / Vite 跑业务

**推荐所有人类开发者统一走这条路径**：MySQL 8.4 与 Redis 7.4 由 Docker Desktop 托管（隔离端口 `3307` / `6379`，与 CI/生产对齐，绝不依赖个人本机 `3306`）；后端用 IntelliJ IDEA 原生运行/断点调试；前端用 Vite 热更新。

```powershell
# 1. 一键初始化本地 .env 与 application-local.yml（随机强口令自动对齐，零密钥入库），
#    并拉起 Docker Desktop 的 mysql:8.4 (3307) + redis:7.4 (6379) 等待健康就绪
python tools/dev_init.py
```

2. **启动后端（`8080`）**：用 IntelliJ IDEA 打开仓库，直接运行已入库的共享配置 **`MarketApplication (local)`**（位于 `.run/MarketApplication (local).run.xml`，自动启用 `-Dspring.profiles.active=local`，Community 与 Ultimate 版均可用）。启动时 Flyway 自动执行 `V1–V12` 迁移建好 44 张业务表。
   - 若手动复制模板 [application-local.yml.example](../../market-app/src/main/resources/application-local.yml.example) 为同目录 `application-local.yml`，请确保其中口令与 `.env` 一致；该文件已被 `.gitignore` 与 `.dockerignore` 忽略。
3. **启动前端热更新（`4173`）**：

```powershell
npm --prefix clients/admin-web run dev
```

打开 `http://127.0.0.1:4173`（Vite 自动将 `/api` 代理至 `http://127.0.0.1:8080`；开发期**无需**构建 `market-app/src/main/resources/static/console/`，该目录仅用于打包发布 / `run_demo.py` / Docker 镜像构建）。
4. **（可选）灌入演示业务数据**：后端启动后，如需多角色/多商品测试数据，可执行：

```powershell
# 口令见本机 .env 中的 BOOTSTRAP_ADMIN_PASSWORD
python tools/seed_demo.py --base-url http://127.0.0.1:8080 --admin-login market_admin --admin-password <管理员密码>
```

> **开发期三条隐性铁律（改代码前必看）**：
> - 改了 `market-api` DTO 或 `market-trigger` HTTP 路由 → 必须重新导出 OpenAPI 并同步客户端契约（见 §4）；
> - 改了数据库结构 → 只允许在 `db/migration-v2/` 新增更高版本脚本并执行 `python tools/lock_migrations.py`，严禁修改已应用迁移；
> - 提 PR 前 → 在独立 worktree 运行 `python tools/pre_pr_check.py`。

> **架构注记**：当前 `MarketApplication` 显式排除了 `DataSourceAutoConfiguration`、`FlywayAutoConfiguration`、`RedisAutoConfiguration`、`RedissonAutoConfigurationV2` 等官方自动配置，因此**暂不引入** `spring-boot-docker-compose` 黑盒托管；后续若专门立项收敛配置体系，再统一回标准 `spring.datasource.*` / `spring.data.redis.*`。

### 2.2 备用：一键启动本地混合 B2B 演示环境（`tools/run_demo.py` + `#621` 二期种子）

`tools/run_demo.py` 主要用于**老板/业务方演示与端到端脚本自检**（并非日常改代码主入口）：它以 **真实 Spring Boot 宿主（`MarketApplication`）+ `STORE_BACKEND=mysql-v2` + `LIVE_MODE=false`** 启动，自动构建前端（或复用 `static/console`）与后端 fat-jar，并调用 `tools/seed_demo.py` 通过真实 HTTP API 幂等灌入 `#621` 第二阶段演示数据（双层包装、拿样、六模运费与大宗协商运费锁单、清仓定额折价还价、多主体税票、常购/代发/对公待核水单及 `#703` 样单）。

启动前须先准备隔离 MySQL 8.4（推荐先执行 `python tools/dev_init.py` 或 `docker compose up -d mysql`）：

```powershell
$env:JDBC_URL = 'jdbc:mysql://127.0.0.1:3307/yifulu_market_test?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'
$env:DB_USER = 'market'
$env:DB_PASSWORD = Read-Host '输入本地隔离测试数据库密码'
python tools/run_demo.py
```

常用参数与独立灌数：
- `--verify-only --port 18310`：启动 → 灌数 → 校验 `/api/health` 模拟器状态、根路径跳转、560×560 JPEG 商品实图、多规格 SPU、3 家自提门店、代发与发票种子 → 干净停机；
- `--rebuild`：强制重编后端 fat-jar 与管理端静态产物；
- `python tools/seed_demo.py --base-url http://127.0.0.1:8080 --admin-login market_admin --admin-password <密码>`：对运行中的非生产服务幂等重灌/补齐二期种子数据。

> **边界提示**：演示模式启用 `WECHAT_PAY_SIMULATOR_ENABLED=true`、`WECHAT_SHIPPING_SIMULATOR_ENABLED=true`、`LOGISTICS_TRACKING_PROVIDER=SIMULATOR`、`WAYBILL_PROVIDER=SIMULATOR` 与 `TEST_PAYMENTS_ENABLED=true`，仅用于非生产演示，不等同于真实微信支付、真实物流网关或生产验收。

### 2.3 备用：无 IDEA 命令行启动后端 / 构建同源静态产物

1. 构建 `clients/admin-web` 并同步至非入库目录 `market-app/src/main/resources/static/console/`（若 `node_modules` 已齐全且无锁文件漂移，可加 `--skip-install` 跳过 `npm ci`）：

```bash
python tools/build_console.py
```

2. 配置本地隔离测试库环境变量并启动后端（PowerShell 示例；`.env` 仅由 Docker Compose 与 `dev_init.py` 读取，Python / JDK / Maven 不会自动加载 `.env`）：

```powershell
$env:STORE_BACKEND = 'mysql-v2'
$env:JDBC_URL = 'jdbc:mysql://127.0.0.1:3307/yifulu_market_test?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'
$env:DB_USER = 'market'
$env:DB_PASSWORD = Read-Host '输入本地隔离测试数据库密码'
$env:PICKUP_SECRET = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BOOTSTRAP_ADMIN_LOGIN = 'market_admin'
$env:BOOTSTRAP_ADMIN_PASSWORD = Read-Host '输入 12 位以上本地管理员密码'
$env:LIVE_MODE = 'false'
$env:TEST_PAYMENTS_ENABLED = 'true'
$env:BANK_TRANSFER_ENABLED = 'false'
python tools/run_local.py
```

启动后浏览器访问 `http://127.0.0.1:8080/console/`（PC 买家商城默认位于 `/` / `#market`，后台入口为 `#merchant`、`#supplier`、`#platform`）。

### 2.4 备用：全容器 Docker Compose 沙箱冒烟（`compose.yaml`）

根目录 [compose.yaml](../../compose.yaml) 仅供本地依赖编排与容器冒烟使用（内置 `mysql:8.4` 暴露 `127.0.0.1:3307` 与 `redis:7.4-alpine` 暴露 `127.0.0.1:6379`，`app` 服务强制 `LIVE_MODE=false`、`STORE_BACKEND=mysql-v2`，并默认开启 Redisson 配置：`REDIS_ENABLED=true`、`REDIS_HOST=redis`、`REDIS_PORT=6379`、`REDIS_DATABASE=0`、`REDIS_KEY_PREFIX=yifulu:dev:`、`REDIS_TIMEOUT_MS=300`、`REDIS_POOL_MAX=16`）：

```bash
python tools/dev_init.py --no-docker
docker compose up --build -d
```

### 2.5 `tools/` 脚本职责速查（共 20 个 `.py` 脚本）

| 分类 | 脚本 | 用途 |
|---|---|---|
| **日常开发（7）** | `dev_init.py`、`worktree.py`、`generate_client_contracts.py`、`sync_shared_client_domain.py`、`sync_brand_config.py`、`lock_migrations.py`、`build_console.py` | 初始化 Docker 依赖与 `application-local.yml`、建/查隔离 worktree、同步 OpenAPI 客户端契约、同步双端共享领域规则（`afterSalesPoolCap`/`checkoutCartSync`）、同步品牌配置（`brand.config.json`）、锁定迁移 SHA-256、构建同源静态资源 |
| **PR 门禁与验证（7）** | `pre_pr_check.py`、`check_delivery.py`、`run_python_tests_parallel.py`、`ci_scope.py`、`git_policy.py`、`http_acceptance.py`、`docker_smoke.py` | 推前门禁、静态安全交付检查、Python 并发单测、CI 范围判定、分支/提交校验、HTTP 与容器冒烟 |
| **演示与生产运维（6）** | `run_demo.py`、`seed_demo.py`、`run_local.py`、`check_prod_env.py`、`backup_market.py`、`restore_verify.py` | 老板/业务演示启动与灌数、命令行启动、生产环境变量预检、加密备份与恢复核验 |

---

## 3. 三层测试金字塔实操命令

本仓库采用清晰的三层测试金字塔，与 GitHub Actions **Core 4 Gates**（[.github/workflows/quality-gate.yml](../../.github/workflows/quality-gate.yml)）及本地智能推前门禁 `tools/pre_pr_check.py` 一一对齐：

```text
                ┌────────────────────────────────────────────────────┐
                │  Layer 3 · 5 条 Playwright 黄金主链路 E2E           │  分钟级，端到端浏览器闭环
                ├────────────────────────────────────────────────────┤
                │  Layer 2 · 真实 MySQL 8.4 集成测试 (-Pmysql-it-core) │ 并发/资金守恒/EXPLAIN/V1-V12
                ├────────────────────────────────────────────────────┤
                │  Layer 1 · 领域单测 + 39条 ArchUnit + MockMvc        │  毫秒~秒级，高频快速反馈
                │            + 前端 Lint/Build/单测 + Python 并发测试  │
                └────────────────────────────────────────────────────┘
```

### Layer 1：快速单元、架构守卫与契约单测（零外部数据库依赖）

```bash
# 1. 后端七模块编译、领域/用例单测、39 条 ArchUnit 规则、MockMvc 契约与 OpenAPI 零漂移校验
mvn -B -ntp test
# （并行加速版：mvn -B -ntp -T 1C test；格式校验与修复：mvn -B -ntp spotless:check / spotless:apply）

# 2. 前端 Lint (oxlint --deny-warnings)、TypeScript + Vite 生产构建与全量前端/小程序单测
npm --prefix clients/admin-web run lint
npm --prefix clients/admin-web run build
npm --prefix clients/admin-web run test:fe-all
# test:fe-all 按序执行以下 4 项前端与小程序门禁（clients/admin-web/tests/ 共 98 个测试文件）：
#   - test:arch       (scripts/verify-fe-architecture.mjs AST 架构与双宿主隔离守卫)
#   - test:mp-checkjs (tsc --noEmit -p ../mini-program/jsconfig.json 小程序类型检查)
#   - test:unit       (19 份 Node --test `.test.mjs` 纯逻辑与跨端对拍单测，覆盖导航/金额/误差目录/Web 与小程序核心逻辑对拍)
#   - test:vitest     (79 份 Vitest + Testing Library `.test.ts/.tsx` 测试文件，覆盖全量组件、双宿主隔离、V2-V12 行为与小程序单测)

# 3. 仓库静态交付安全门禁（JSON/XML/JS/Python/WXML 语法、Java 通配符导入禁令、
#    小程序禁用原始 UTC 切片、秘钥忽略、compose.prod.yaml 安全规则、契约同步、
#    sync_shared_client_domain.py --check 零漂移校验与 5 份核心入口文档断链检查）
python tools/check_delivery.py

# 4. Python 治理/CI范围/容器冒烟/演示幂等并发单测（多进程并发执行 verification/python/ 8 个套件）
python tools/run_python_tests_parallel.py
# 等价单进程标准 unittest 入口：
python -m unittest discover -s verification/python -p "test_*.py" -v
```

### Layer 2：真实 MySQL 8.4 集成测试（`gate-mysql-it`）

真库套件强制连接库名以 `_test` 结尾的隔离 MySQL 8.4 库（连接失败直接阻断，绝不静默降级至内存库），覆盖 `Flyway V1–V12` 迁移（44 张业务表）、高并发抢库存/防超卖、资金与退款预算守恒、`MyBatisExplainGate` 执行计划门禁、六大子表真 Diff 更新、多实例租约围栏及全量回归：

```powershell
$env:ALLOW_TEST_DATABASE = 'true'
$env:MYSQL_TEST_URL = 'jdbc:mysql://127.0.0.1:3307/yifulu_market_test?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'
$env:MYSQL_TEST_USER = 'root'
$env:MYSQL_TEST_PASSWORD = '<你的隔离测试库密码>'

# CI 核心真库回归（含 Spotless 检查与 mysql-v2 关系引擎 IT）
mvn -B -ntp -Pmysql-it-core clean verify

# 全量真库集成套件（可选）
mvn -B -ntp -Pmysql-it verify
```

### Layer 3：5 条 Playwright 黄金主链路（`clients/admin-web/e2e/run-golden-e2e.mjs`）

支持 `--simulate`（内置契约仿真后端，快速校验 UI 流程与双宿主隔离）及对接真实运行中的 Spring Boot + MySQL 8.4（`--spring-mysql` + `BASE_URL` + `E2E_ADMIN_PASSWORD`）：

```bash
# 仿真契约模式一键冒烟 5 条黄金主链路（支持 --filter G01 跑单条）
node clients/admin-web/e2e/run-golden-e2e.mjs --simulate

# 对接本地真实 Spring Boot + MySQL 8.4 实例运行（bash 示例；PowerShell 请先设置 $env:BASE_URL 与 $env:E2E_ADMIN_PASSWORD）
BASE_URL=http://127.0.0.1:8080 E2E_ADMIN_PASSWORD=<管理员密码> \
  node clients/admin-web/e2e/run-golden-e2e.mjs --spring-mysql
```

**5 条 Playwright 黄金主链路覆盖清单**：

| 编号 | 用例脚本 | 验证主链路 |
|---|---|---|
| **G01** | `01-buyer-storefront-checkout.mjs` | 访问 `#market`（断言零 `vendor-antd` 加载）→ 买家登录 → 商品筛选与详情 SKU 矩阵 → 无状态 `checkout.preview` 与携带 `expectedTotalCents` 下单 |
| **G02** | `02-merchant-publish-and-pricing.mjs` | 商家登录 → 千牛橙商家后台（`#merchant`）→ 尾货清仓发布与批发阶梯价/混批策略配置 |
| **G03** | `03-fulfillment-waybill-and-pickup.mjs` | 电子面单履约发货 + 门店自提 8 位码核销（独立于 `PICKUP_SECRET`）与发货状态同步 |
| **G04** | `04-aftersales-refund-reconciliation.mjs` | 买家发起售后 → 商家审核请款 → 平台财务 Maker-Checker 退款执行与对账视图校验 |
| **G05** | `05-platform-governance-and-rbac.mjs` | 平台飞书蓝后台仪表盘 + 商家入驻审批 + 静态角色权限矩阵只读查看与成员角色绑定 |

---

## 4. OpenAPI 导出与客户端强类型契约同步

`docs/api/openapi.json`（当前 **138 条路径 / 88 个写命令 / 248 个 Schema / 18 个 `@RestController`**）、`docs/api/command-registry.json`（88 个写命令）与 `clients/*/generated/`（`clients/admin-web/src/generated/contracts.ts` 与 `clients/mini-program/generated/commands.js`）均为自动生成产物，**严禁手工编辑**。

修改后端 `market-api` DTO 或 `market-trigger` HTTP 路由后，必须按以下两步重新导出并同步客户端强类型契约：

```bash
# 第 1 步：通过 OpenApiExportRunnerTest 从 Spring MVC /v3/api-docs 实时导出 openapi.json 与 command-registry.json
mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false \
  -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test

# 第 2 步：从 OpenAPI 同步生成 clients/admin-web/src/generated/* 与 clients/mini-program/generated/*
python tools/generate_client_contracts.py

# 校验零漂移（check_delivery.py 也会自动执行此项）
python tools/generate_client_contracts.py --check
```

### 双端共享纯领域模块与 CSV 工具

- **双端共享领域同步（`tools/sync_shared_client_domain.py`）**：以 `clients/admin-web/src/domain/{afterSalesPoolCap,checkoutCartSync}.ts` 为单一 TS 源，确定性生成 `clients/mini-program/generated/{afterSalesPoolCap,checkoutCartSync}.js`（严禁手工编辑生成产物），并由 `tools/check_delivery.py` 执行 `python tools/sync_shared_client_domain.py --check` 零漂移守卫。
- **CSV / TSV 统一解析与防注入工具（`clients/admin-web/src/utils/csv.ts`）**：统一提供公式注入转义、RFC-4180 双引号字段解析与 `decodeCsvBytes` 编码自动识别（优先严格 UTF-8，失败时自动回退 GB18030/GBK 并剥离前导 BOM）。

### 数据库迁移与 SHA-256 锁（`V1`–`V12`）

唯一生产数据库迁移目录为 `db/migration-v2/`（共 **44 张业务表**，详情见 [db/migration-v2/README.md](../../db/migration-v2/README.md)），当前包含 12 个前向脚本并全部锁定于 [db/migration.lock.json](../../db/migration.lock.json)：

- `V1__baseline.sql`（42 张业务表基线与静态 RBAC / 3 类 5 列加密）
- `V2__aftersales_partial_compensation.sql`（整批清仓定额协商赔偿 `NEGOTIATED_COMPENSATION`）
- `V3__freight_policy_and_order_lock.sql`（六模式运费、协商运费锁单、清仓瑕疵确认与采购用途）
- `V4__merchant_tax_and_invoice_routing.sql`（商家税票政策披露与多主体开票路由）
- `V5__packaging_and_sample_filters.sql`（双层包装换算与批发拿样策略）
- `V6__trade_order_tax_policy_snapshot.sql`（订单级不可变税票政策快照）
- `V7__commercial_round2_top10.sql`（`trade_order.preview_id` 防重锁、`ix_order_line_listing`、`supports_heavy_clearance` / `allowed_pickup_point_ids_json`、大额对公双人盲输初审、`appointment.contact_phone`）
- `V8__buyer_addresses_and_favorites.sql`（买家云端收货地址簿 `buyer_address` 与商品收藏 `buyer_favorite`，含 `phone_enc` 应用层加密，全库升至 44 表 / 6 表 6 列加密）
- `V9__catalog_ngram_fulltext_search.sql`（零新增表，为商品目录与店铺/法人检索建立 InnoDB `ngram FULLTEXT` 全文索引）
- `V10__user_account_phone.sql`（零新增表，为 `user_account` 新增 `phone_enc` 与 `phone_bidx` 唯一盲索引，升至 7 表 7 列加密；注：`#813` 已从小程序 UI 移除收费 `open-type="getPhoneNumber"` 按钮，保留后端 `V10` 加密字段、接口与脱敏回显）
- `V11__clearance_flaw_hotspots_and_asset_allocation.sql`（零新增表，新增 `clearance_lot.flaw_hotspots_json` 清仓实拍瑕疵热点坐标与 `clearance_lot_asset.allocated_price_cents` 子资产分摊净值）
- `V12__perf_virtual_columns_and_covering_indexes.sql`（零新增表，新增 `refund_order.effective_refunded_at` 与 `inventory_item.available_qty` 虚拟生成列及高频覆盖/游标复合索引，移除 4 处冗余索引）

**严禁篡改已应用迁移脚本**；若需演进表结构，只允许新增更高版本号前向迁移脚本，并通过以下脚本更新并校验 SHA-256 锁文件：

```bash
python tools/lock_migrations.py
```

---

## 5. Git Worktree 协作与 `pre_pr_check.py` 三级验证漏斗

仓库强制保持主工作区 `main` 干净，所有开发与文档修改均在独立 Git Worktree 中完成（规则源自 `tools/git_policy.py` 与根目录 `AGENTS.md`）：

```bash
# 1. 基于最新 origin/main 创建隔离 worktree（分支前缀支持 feat/ fix/ refactor/ docs/ test/ chore/）
python tools/worktree.py new <type>/<slug>

# 2. 查看全部 worktree 状态或检测跨分支文件冲突
python tools/worktree.py status
python tools/worktree.py overlap

# 3. 提交 PR 前执行智能范围推前门禁（自动镜像 CI quality-gate 规则）
python tools/pre_pr_check.py
```

`tools/pre_pr_check.py` 支持三级验证漏斗（`--tier l1|l2|l3`）与依赖感知并行 DAG（`-j/--jobs`）：

| 层级 | 命令 | 覆盖范围与定位 |
|---|---|---|
| **L1（开发内循环）** | `python tools/pre_pr_check.py --tier l1` | `<=15s` 快速反馈：仅跑受影响 Maven 模块 `spotless:check` + `test-compile`、前端 `lint` + `test:arch` + `test:mp-checkjs`、定向 Python 单测与 `worktree-overlap` |
| **L2（PR 就绪默认）** | `python tools/pre_pr_check.py`（默认 `--tier l2`） | 镜像 CI `quality-gate`：校验 `.githooks/*` LF 换行，按 diff scope 并行调度 `spotless-check`、`OpenApiExportRunnerTest` + `generated-zero-drift`、`run_python_tests_parallel.py`、`build_console.py --skip-install`、`test:fe-all`、`mvn test` 与 `check_delivery.py` |
| **L3（合入前全量）** | `python tools/pre_pr_check.py --tier l3`（等价 `--full`） | 强制全量运行全部门禁 + `mvn -B -ntp clean verify` + `tools/http_acceptance.py --spawn` |

常用辅助参数：`--dry-run`（仅打印检测到的改动范围与执行 DAG，不执行命令）、`--all`（忽略 diff 范围跑全量快速门禁）、`--skip-maven`、`--jobs <N>`（`1` 为串行）、`--base <ref>`、`--json-summary <path>`。

```bash
# 代码格式自动修复（Spotless）
mvn -B -ntp spotless:apply

# 合并后安全清理已合入的 worktree（默认 dry-run）
python tools/worktree.py clean
```

### 多 Worktree 并行测试资源卫生规范（`#835`）

在同一台开发机上并行运行多个 agent / worktree 时，须遵守以下测试并发约束（与根目录 `AGENTS.md` 一致）：
- **开发期仅跑定向测试并限制 worker 数**：前端例如 `npx vitest run <file> --maxWorkers=2`，避免无约束并行拉满 CPU 与内存；
- **避免跨 worktree 并发跑全量测试**：不要在多个并行 worktree 中同时启动全量 `npm run test:fe-all` 或无约束 `vitest run`；
- **终态全量验证串行执行或显式限流**：合入前全量测试统一串行执行，或显式传递 `--maxWorkers=4`。

### 报告验证证据的诚实原则

每次 PR 与验收汇报须如实标注观测到的证据层级，绝不把仿真或 Mock 报成实测：
- `coded` → `build` → `unit`（Layer 1）→ `mock / simulate`（`--simulate` / 沙箱模拟器）→ `real MySQL`（Layer 2）→ `browser`（真实 Spring + MySQL + Playwright）→ `real funds / real device`（真机实付核验：小程序 JSAPI `0.01 元` 支付与原路退款已于 2026-12-26 在生产环境实测闭环；每次新改动仍须按当轮实际执行层级如实标注）。
