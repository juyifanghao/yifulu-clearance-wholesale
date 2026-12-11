# 本地开发、一键启动与三层测试金字塔

> 权威文档总索引：[docs/README.md](../README.md) · 架构全景：[七模块 DDD 全景架构](../architecture/01-ddd-7module-architecture.md) · 生产部署与运维：[生产部署与运维手册](../operations/01-production-deployment-and-runbook.md) · 四端演示脚本：[混合 B2B 双板块演示手册](../演示手册-混合B2B双板块.md)

本文档提供当前主干的标准化本地开发、一键演示/启动、三层测试金字塔执行、OpenAPI 契约导出同步与 Git Worktree 协作全流程。

---

## 1. 工具链与环境要求

| 工具 / 运行时 | 推荐版本（对齐 CI 与 `pom.xml` / `Dockerfile`） | 用途 |
|---|---|---|
| **JDK** | Temurin / OpenJDK **17** | 编译与运行七模块 Maven / Spring Boot `3.5.16` |
| **Maven** | **3.8+**（推荐 `3.9.9`） | 多模块编译、Spotless 格式校验、Surefire / Failsafe 测试与打包 |
| **MySQL** | **8.4**（兼容 8.0，InnoDB `utf8mb4`） | 本地运行（`STORE_BACKEND=mysql-v2`）与 Layer 2 真库集成测试 |
| **Node.js / npm** | **Node 20+**（CI 与镜像使用 `22`） | 构建 `clients/admin-web`、运行 `oxlint`、Vitest / Node 契约测与 Playwright E2E |
| **Python** | **3.11+** | 执行 `tools/` 工程脚手架、交付门禁与 `verification/python/` 治理单测 |
| **Playwright Chromium** | 配套 `playwright-core@1.52.0` | 执行 Layer 3 五条黄金主链路浏览器端到端回归 |
| **Docker（可选）** | Docker Engine + Compose v2 | 本地一键沙箱编排（`compose.yaml`）或容器冒烟（`tools/docker_smoke.py`） |

---

## 2. 一键本地启动与演示

### 2.1 一键构建前端并启动本地演示环境（推荐体验入口）

`python tools/run_demo.py` 会自动构建前端静态资源（或复用产物）、以 `STORE_BACKEND=mysql-v2` + `LIVE_MODE=false` 启动 Spring Boot，并在非生产沙箱下执行幂等演示数据灌入（详细分幕剧本见 [混合 B2B 双板块演示手册](../演示手册-混合B2B双板块.md)）：

```bash
python tools/run_demo.py
```

> **边界提示**：演示模式启用非生产沙箱模拟器，不等同于真实微信支付、真实物流网关或生产验收。

### 2.2 构建前端静态资源并连接本地隔离 MySQL 8.4 启动

1. 构建 `clients/admin-web` 并同步至非入库目录 `market-app/src/main/resources/static/console/`：

```bash
python tools/build_console.py
```

2. 配置本地隔离测试库环境变量并启动后端（PowerShell 示例；`.env` 仅由 Docker Compose 读取，Python / JDK / Maven 不会自动加载 `.env`）：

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

启动后浏览器访问 `http://127.0.0.1:8080/console/`（PC 买家商城默认位于 `/` / `#market`，后台入口为 `#merchant`、`#supplier`、`#platform`）。前端热更新联调可在后端运行的同时执行：

```bash
npm --prefix clients/admin-web run dev
```

（Vite 开发服务默认监听 `http://127.0.0.1:4173`，自动将 `/api` 代理至 `http://127.0.0.1:8080`。）

### 2.3 本地 Docker Compose 沙箱栈（`compose.yaml`）

根目录 [compose.yaml](../../compose.yaml) 仅供本地开发联调使用（内置 `mysql:8.4` 暴露 `127.0.0.1:3307`，强制 `LIVE_MODE=false`、`STORE_BACKEND=mysql-v2`）：

```bash
cp .env.example .env
# 按需填入强随机口令后启动：
docker compose up --build -d
```

---

## 3. 三层测试金字塔实操命令

本仓库采用清晰的三层测试金字塔，与 GitHub Actions **Core 4 Gates**（[.github/workflows/quality-gate.yml](../../.github/workflows/quality-gate.yml)）一一对齐：

```text
                ┌──────────────────────────────────────────────┐
                │  Layer 3 · 5 条 Playwright 黄金主链路 E2E     │  ~分钟级，端到端浏览器闭环
                ├──────────────────────────────────────────────┤
                │  Layer 2 · 真实 MySQL 8.4 集成测试 (-Pmysql-it-core) │ 并发/资金守恒/EXPLAIN/P0-P1
                ├──────────────────────────────────────────────┤
                │  Layer 1 · 领域单测 + 39条 ArchUnit + MockMvc  │  毫秒~秒级，高频快速反馈
                │            + 前端 Lint/Build/单测 + Python 治理 │
                └──────────────────────────────────────────────┘
```

### Layer 1：快速单元、架构守卫与契约单测（零外部数据库依赖）

```bash
# 1. 后端七模块编译、领域/用例单测、39 条 ArchUnit 规则、MockMvc 契约与 OpenAPI 零漂移校验
mvn -B -ntp test
# （并行加速版：mvn -B -ntp -T 1C test）

# 2. 前端 Lint (oxlint --deny-warnings)、TypeScript + Vite 生产构建与全量前端/小程序单测
npm --prefix clients/admin-web run lint
npm --prefix clients/admin-web run build
npm --prefix clients/admin-web run test:fe-all
# test:fe-all 串行覆盖：
#   - test:arch       (scripts/verify-fe-architecture.mjs AST 架构守卫)
#   - test:mp-checkjs (小程序 jsconfig 类型检查)
#   - test:unit       (13 组 Node 纯逻辑与契约单测)
#   - test:vitest     (Vitest + Testing Library 组件与双宿主隔离单测)

# 3. 仓库静态交付安全门禁（JSON/XML/JS/Python/WXML 语法、秘钥忽略、Compose 加固、文档断链）
python tools/check_delivery.py

# 4. Python 协作/CI 范围/容器冒烟/演示幂等单测
python -m unittest discover -s verification/python -p "test_*.py" -v
```

### Layer 2：真实 MySQL 8.4 集成测试（`gate-mysql-it`）

真库套件强制连接库名以 `_test` 结尾的隔离 MySQL 8.4 库（连接失败直接阻断，绝不静默降级至内存库），覆盖高并发抢库存/防超卖、资金与退款预算守恒、`MyBatisExplainGate` 执行计划门禁、六大子表真 Diff 更新、多实例租约围栏及 P0/P1 全量回归：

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

支持 `--simulate`（内置契约仿真后端，快速校验 UI 流程与双宿主隔离）及对接真实运行中的 Spring Boot + MySQL 8.4（`BASE_URL` + `E2E_ADMIN_PASSWORD`）：

```bash
# 仿真契约模式一键冒烟 5 条黄金主链路（支持 --filter G01 跑单条）
node clients/admin-web/e2e/run-golden-e2e.mjs --simulate

# 对接本地真实 Spring Boot + MySQL 8.4 实例运行
BASE_URL=http://127.0.0.1:8080 E2E_ADMIN_PASSWORD=<管理员密码> \
  node clients/admin-web/e2e/run-golden-e2e.mjs --spring-mysql
```

**5 条黄金主链路覆盖清单**：

| 编号 | 用例脚本 | 验证主链路 |
|---|---|---|
| **G01** | `01-buyer-storefront-checkout.mjs` | 访问 `#market`（断言零 `vendor-antd` 加载）→ 买家登录 → 商品筛选与 SKU 矩阵 → 无状态 `checkout.preview` 与携带 `expectedTotalCents` 下单 |
| **G02** | `02-merchant-publish-and-pricing.mjs` | 商家登录 → 千牛橙商家后台（`#merchant`）→ 尾货清仓发布与批发阶梯价/混批策略配置 |
| **G03** | `03-fulfillment-waybill-and-pickup.mjs` | 电子面单履约发货 + 门店自提 8 位码核销（独立于 `PICKUP_SECRET`）与发货状态同步 |
| **G04** | `04-aftersales-refund-reconciliation.mjs` | 买家发起售后 → 商家审核请款 → 平台财务 Maker-Checker 退款执行与对账视图校验 |
| **G05** | `05-platform-governance-and-rbac.mjs` | 平台飞书蓝后台仪表盘 + 商家入驻审批 + 静态角色权限矩阵只读查看与成员角色绑定 |

---

## 4. OpenAPI 导出与客户端强类型契约同步

`docs/api/openapi.json`（当前 113 条路径 / 75 个写命令 / 195 个 Schema）、`docs/api/command-registry.json`（75 个写命令）与 `clients/*/generated/` 均为自动生成产物，**严禁手工编辑**。

修改后端 `market-api` DTO 或 `market-trigger` HTTP 路由后，必须按以下两步重新导出并同步客户端强类型契约：

```bash
# 第 1 步：从 Spring MVC 实时路由与 DTO 重新导出 docs/api/openapi.json 与 command-registry.json
mvn -B -ntp -pl market-app -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test

# 第 2 步：从 OpenAPI 同步生成 clients/admin-web/src/generated/* 与 clients/mini-program/generated/*
python tools/generate_client_contracts.py

# 校验零漂移（check_delivery.py 也会自动执行此项）
python tools/generate_client_contracts.py --check
```

若修改了数据库结构（`db/migration-v2/`），需确保永远保持前向迁移不篡改已应用脚本，并通过 `python tools/lock_migrations.py` 刷新/校验 `db/migration.lock.json`。

---

## 5. Git Worktree 协作与 PR 提交流程

仓库强制保持主工作区 `main` 干净，所有开发与文档修改均在独立 Git Worktree 中完成（规则源自 `tools/git_policy.py` 与根目录 `AGENTS.md`）：

```bash
# 1. 基于最新 origin/main 创建隔离 worktree（分支前缀支持 feat/ fix/ refactor/ docs/ test/ chore/）
python tools/worktree.py new <type>/<slug>

# 2. 查看全部 worktree 状态或检测跨分支文件冲突
python tools/worktree.py status
python tools/worktree.py overlap

# 3. 提交 PR 前执行智能范围推前门禁（自动镜像 CI quality-gate 规则）
python tools/pre_pr_check.py
# 可选：--dry-run 预览执行计划；--all 强制跑全部快速门禁；--tier l1|l2|l3 分层校验

# 4. 代码格式自动修复（Spotless）
mvn -B -ntp spotless:apply

# 5. 合并后安全清理已合入的 worktree（默认 dry-run）
python tools/worktree.py clean
```

### 报告验证证据的诚实原则

每次 PR 与验收汇报须如实标注观测到的证据层级，绝不把仿真或 Mock 报成实测：
- `coded` → `build` → `unit`（Layer 1）→ `mock / simulate`（`--simulate`）→ `real MySQL`（Layer 2）→ `browser`（真实 Spring + MySQL + Playwright）→ `real funds / real device`（实付/真机，当前尚未执行）。
