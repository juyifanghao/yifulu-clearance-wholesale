# yifulu-clearance-wholesale · 易富路独立交易平台 v2.1

GitHub 仓库：[juyifanghao/yifulu-clearance-wholesale](https://github.com/juyifanghao/yifulu-clearance-wholesale)

**这不是原 v1.7 企业门店采购系统的改名版。** 它按新产品边界实现：原易富路只跳转，新独立微信小程序承接企业清仓与批发市场，普通个人可以购买，WMS和阿里1688 API不是依赖。

本版本统一通过 `clients/admin-web`（基于 `react@19.3.1`、`react-router-dom@7.18.7` `HashRouter` 与 `@tanstack/react-query@5.108.7` `QueryClientProvider`，零离线 Mock）提供四大 Web 工作空间：**PC 1688 风格免登录买家商城（`/`）**、**商家工作台（`#merchant`）**、**合作代发供应商门户（`#supplier`）** 与 **平台运营及财务开票后台（`#platform`）**；通过 `python tools/build_console.py` 以 `VITE_LIVE_MODE=true` 构建并输出至后端 `static/console/`，所有界面操作均调用真实 `/api/*` 契约，服务端仍是最终授权来源。

> 本包已交付业务规则、商业级四端界面与 Spring Boot 生产候选后端，并附本地与 CI Core 4 Gates 自动化验证门禁。**不是已获业务/法务批准、已完成微信实付、小程序真机或生产运维压测的上线包。** 已有 CI `mysql:8.4` 事务并发测试与本地隔离验证记录，见 `verification/results/`；它们不等于生产验收。未验证边界和未实现外围功能均明确列在文档中。无内置真实商户密钥或默认管理员密码。

## 当前项目状态（2026-12-09 · `main@287b8528`）

目前没有老板或业务方签收的书面需求，现系统仍处于**试点拍板与生产接入前夕**。工程侧已在 `main@287b8528` 落地：
- **阶段 0 可执行规格**：38 聚合不变量目录（全文件/方法闭包语义符号锚定校验）、全量 HTTP 权限矩阵、3 个 TLA+ 并发协议模型；
- **阶段 2 单一关系型主引擎**：`STORE_BACKEND=mysql-v2`（`db/migration-v2/V1..V5` 共 61 张规范化关系表、5 个 DDD 子域持久化适配器 + O(1) `AggregateAdapterRegistry` + 3 个只读查询委派、字段级 AES-256-GCM 加密 + 盲索引与 PII 在线轮换，已彻底退役旧整包快照引擎、本地文件存储与裸 JDK 本地宿主）；
- **原生 Spring Boot & 官方 SDK（PR #407）**：保留七模块 DDD 单向架构，接入原生 Spring MVC 6 个 `@RestController`、分层原生 Spring DI，以及 Jackson（`2.21.9`）、官方 `wechatpay-java`（`0.2.17`）与官方 AWS SDK v2 S3（`2.60.1`）；
- **阶段 4 前端与设计变量基线**：剥离离线 Mock，保留 PC 商城零像素漂移样式、三层设计变量 0 硬编码体系与 112 张跨端视觉基线；
- **阶段 5/6 生产编排与 CI Core 4 Gates**：根目录唯一生产编排 [compose.prod.yaml](compose.prod.yaml) 与精简后的 CI **Core 4 Gates**（`gate-backend-unit`、`gate-frontend`、`gate-mysql-it`、`gate-docker-smoke`）。

先看 [权威文档总索引](docs/README.md)、[产品现状与规划](docs/product/00-产品现状与规划.md)、[老板需求确认清单](docs/product/01-老板需求确认清单.md) 和 [第一阶段试点方案草案](docs/product/02-第一阶段试点方案草案.md)。

## 1. 从哪里开始

| 路径 | 内容 |
|---|---|
| [docs/README.md](docs/README.md) | **唯一权威文档总索引**（15 份核心权威文档 + 门禁锁定契约 + `docs/archive/` 历史归档导航） |
| [docs/product/00-产品现状与规划.md](docs/product/00-产品现状与规划.md) | 当前产品判断、试点路线与代码能力全景 |
| [docs/product/01-老板需求确认清单.md](docs/product/01-老板需求确认清单.md) | 需要业务方确认的问题与记录表 |
| [docs/product/02-第一阶段试点方案草案.md](docs/product/02-第一阶段试点方案草案.md) | 基于最新已知信息的公司自营试点草案（D1–D9） |
| [docs/architecture/01-backend-relational-v2.md](docs/architecture/01-backend-relational-v2.md) | 阶段 2 后端七模块与 61 表 `mysql-v2` 关系型架构、5 大子域适配器、原生 Spring MVC/DI 与官方 SDK |
| [docs/architecture/02-frontend-design-tokens.md](docs/architecture/02-frontend-design-tokens.md) | 阶段 4 三层设计变量 0 硬编码体系、前端模块化架构与 W4 112 张视觉零漂移基线 |
| [docs/architecture/03-specs-gates-and-performance.md](docs/architecture/03-specs-gates-and-performance.md) | 阶段 0 可执行规格（38 聚合符号锚定/权限矩阵/TLA+）、CI Core 4 Gates 与 W6 10k/100k 压测基线 |
| [docs/operations/01-aliyun-production-deployment.md](docs/operations/01-aliyun-production-deployment.md) | 阶段 5 阿里云部署架构（根目录 `compose.prod.yaml`、AWS SDK v2 S3、`wechatpay-java` 与生产启动 Fail-Fast 红线） |
| [docs/operations/02-runbook-and-verification.md](docs/operations/02-runbook-and-verification.md) | 运维值班、发布回滚、PII 在线轮换、加密备份恢复与分层验证证据准则 |
| [compose.prod.yaml](compose.prod.yaml) | 仓库唯一生产 Docker Compose 编排文件（`LIVE_MODE=true` + `STORE_BACKEND=mysql-v2`） |
| [.github/workflows/quality-gate.yml](.github/workflows/quality-gate.yml) | CI 质量门禁工作流（`detect-scope` + Core 4 Gates + `quality-gate` 聚合） |
| `tools/pre_pr_check.py` | 本地推前全量门禁与 Git 协作校验入口（策略源见 `tools/git_policy.py`） |
| [docs/演示手册-混合B2B双板块.md](docs/演示手册-混合B2B双板块.md) | 一键本地演示（`python tools/run_demo.py`）与四端分幕操作手册 |
| [docs/api/openapi.json](docs/api/openapi.json) | 由 Maven `OpenApiExportRunnerTest` 自动导出并核验的 **80 个写命令 / 117 条路径 / 170 个 Schema** 契约 |
| [docs/sdd/README.md](docs/sdd/README.md) | 门禁锁定的 `SDD-000～014` 核心工程契约；`SDD-015/016` 是未签收的 vNext 候选设计 |
| [docs/04-需求实现验收追踪矩阵.md](docs/04-需求实现验收追踪矩阵.md) | 需求—代码—测试—外部待验收 |
| [docs/微信接入与资金边界.md](docs/微信接入与资金边界.md) | DIRECT/PARTNER 候选适配、模拟器护栏与默认关闭门槛 |
| [docs/01-产品PRD-v1.1-工程评审修订版.md](docs/01-产品PRD-v1.1-工程评审修订版.md) | 当前业务内核对应的工程评审版 PRD（非业务签收文件） |
| [docs/02-四色建模与DDD确认-v1.1.md](docs/02-四色建模与DDD确认-v1.1.md) | 四条彩色 Mermaid 链路、聚合、状态、事务及不变量 |
| `clients/mini-program/` | 新独立原生微信小程序，**15 个页面**（5 个 tabBar + 10 个子页） |
| `clients/admin-web/` | 统一的四角色 Web SPA 源码（`/` PC 商城、`#merchant`、`#supplier`、`#platform`） |

## 2. 工程结构（七模块 DDD 单向架构）

```text
market-types             通用错误枚举、严格校验、Codec 端口
market-api               HTTP 请求/响应 DTO 传输契约
market-domain            零基础设施依赖的 38 个不可变聚合、值对象、策略与 Port 接口
market-case              鉴权、幂等、两阶段命令内核与跨聚合用例编排
market-infrastructure    MyBatis mysql-v2 关系型主引擎（5 子域适配器 + O(1) 注册表）、字段级加密、Jackson / AWS SDK v2 S3 / wechatpay-java
market-trigger           原生 Spring MVC 6 个 @RestController + ApiRequestPreflightFilter + GlobalApiExceptionHandler + 分域 CommandRegistry
market-app               Spring Boot 唯一运行宿主（MarketApplication）与分层原生 Spring DI 装配
clients/mini-program     微信买家端原生小程序（15 页面）
clients/admin-web        四角色 React 19 Web SPA（react-router-dom + @tanstack/react-query）
market-app/.../static/console  管理端构建产物（不入库）
clients/*/generated      OpenAPI 生成命令名与 TypeScript 类型（禁止手改）
verification/java|js|python|access|visual  后端/前端/Python治理/权限黑盒/112张视觉基线校验
```

核心模型：Merchant、ClearanceLot、Listing、WholesaleOffer、MixedBatchPolicy、Quotation、Cart、CheckoutQuote、TradeOrder、InventoryItem/StockReservation、PaymentOrder/RefundOrder、Shipment、AfterSalesCase。不是强制企业认证的 Enterprise/Supplier/PurchaseOrder 主链。

## 3. 本地与 CI 标准校验（对齐 Core 4 Gates）

前提：JDK 17+、Maven 3.9+、Python 3.11+、Node.js 22+（真库集成与容器冒烟另需 MySQL 8.0/8.4 或 Docker）。

```bash
# 1. 本地推前智能门禁总入口（按变更范围自动编排校验）
python tools/pre_pr_check.py

# 2. Core Gate 1 (gate-backend-unit): Maven 全模块编译、单元测试与 OpenAPI 导出零漂移校验
mvn -B -ntp -T 1C test

# 3. Core Gate 2 (gate-frontend): 前端 Lint、生产构建、全量单测与客户端契约覆盖
npm --prefix clients/admin-web run lint
npm --prefix clients/admin-web run build
npm --prefix clients/admin-web run test:fe-all
node verification/js/client-verification.cjs

# 4. Python 治理/不变量符号锚定单测与离线交付安全门禁
python -m unittest discover -s verification/python -p "test_*.py" -v
python tools/check_delivery.py
```

一键启动混合 B2B 全角色本地演示环境（Spring Boot + `STORE_BACKEND=mysql-v2`，含非生产沙箱模拟器与幂等演示灌数）：

```powershell
python tools/run_demo.py
```

**沙箱/Mock 响应不是实付，无头 Chrome 浏览器 E2E 也不替代真实微信开发者工具与真机验收。**

## 4. 本地打开 Web 操作台（Spring Boot + `mysql-v2`）

PowerShell 示例（从工程根目录执行，连接本地隔离 MySQL 8 测试库）：

```powershell
python tools/build_console.py
$env:STORE_BACKEND = 'mysql-v2'
$env:JDBC_URL = 'jdbc:mysql://127.0.0.1:3307/yifulu_market_test?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'
$env:DB_USER = 'market'
$env:DB_PASSWORD = Read-Host '输入本地隔离测试数据库密码'
$env:PICKUP_SECRET = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BOOTSTRAP_ADMIN_LOGIN = 'market_admin'
$env:BOOTSTRAP_ADMIN_PASSWORD = Read-Host '输入12位以上的本地管理员密码'
$env:LIVE_MODE = 'false'
$env:TEST_PAYMENTS_ENABLED = 'true'
$env:BANK_TRANSFER_ENABLED = 'false'
python tools/run_local.py
```

浏览器打开 `http://127.0.0.1:8080/console/`。平台和商家通过同一登录入口切换工作空间。公开注册只生成普通账号；初始管理员向不同账号授 `REVIEWER`、`FINANCE`、`SUPPORT`，再分别操作。商家审核不能由该商家本人完成；核款职责同样强制双人独立复核（Maker-Checker）。

`python tools/build_console.py` 会构建 `clients/admin-web` 并同步到 `market-app/src/main/resources/static/console/`。构建产物不提交 Git；根目录 `Dockerfile` 会在镜像构建阶段自动完成同一步骤。

`.env` 由 Docker Compose 读取，**Python / JDK / Maven 不会自动读取它**。本地证据与数据默认位于 `runtime-data/`。

## 5. Maven / Spring Boot / MySQL 与生产 Compose 运行

### 构建与格式门禁

```bash
python tools/build_console.py
mvn -B -ntp clean verify
```

Spring Boot 唯一启动入口为 `com.yifulu.market.app.spring.MarketApplication`，启动期在 `FLYWAY_ENABLED=true`（默认开启）时由 `MarketFlywayMigrator` 自动执行 `classpath:db/migration-v2`（`V1..V5`）前向迁移。

### 本地沙箱 Compose 与唯一生产 Compose

- **本地开发/沙箱栈**：复制 `.env.example` 为 `.env` 并替换口令后执行 `docker compose up --build -d`（对应根目录 `compose.yaml`，强制 `LIVE_MODE=false`）。
- **唯一生产编排入口**：根目录 [compose.prod.yaml](compose.prod.yaml)（强制 `LIVE_MODE=true`、`STORE_BACKEND=mysql-v2`、只读根文件系统、非 root `10001:10001` 及 `${VAR:?...}` 必填密钥如 `PII_KEYS`、`PII_ACTIVE_KEY_ID`、`PII_BLIND_INDEX_KEY`）。部署前须基于 `.env.prod.example` / `.env.backup.example` 执行 `python3 tools/check_prod_env.py` 预检，详见 [阿里云生产化部署架构](docs/operations/01-aliyun-production-deployment.md)。

### 真实 MySQL 8 集成门禁（`gate-mysql-it`）

设置 `ALLOW_TEST_DATABASE=true`、`MYSQL_TEST_URL`（库名必须以 `_test` 结尾）、`MYSQL_TEST_USER`、`MYSQL_TEST_PASSWORD`，执行：

```bash
mvn -B -ntp -T 1C -Pmysql-it-core clean verify
```

（本地全量集成套件也可运行 `mvn -B -ntp -Pmysql-it verify`。）无数据库或连接失败时直接报错阻断，绝不静默降级至内存库。

## 6. 微信小程序和支付

微信开发者工具导入 `clients/mini-program`；替换新 AppID 及 HTTPS 合法域名。新 AppID secret 仅放后端。原易富路跳转代码见 `clients/mini-program/integration/yifulu-entry-example.js`。

付款：默认 `WECHAT` 关闭、`BANK` 关闭、非生产可用 `TEST`。小程序不提供 `TEST` 标付按钮。后端基于官方 `wechatpay-java`（`0.2.17`）实现 `DIRECT` / `PARTNER` 候选适配（预支付、RSA 签名/响应验签、通知 AES-256-GCM 解密、查单关单、退款/查退款）；需按 [微信接入与资金边界](docs/微信接入与资金边界.md) 配置并实测。**未实现平台收付通、自动分账或提现。** 普通平台商户号不能在本包里默认替代所有卖家收款。

银行凭证 purpose 为 `PAYMENT`，支付 channel 为 `BANK`。图片上限 2MiB；上传不是到账，`FINANCE` 核验真实流水后才推进。例外/不确定结果不自动放货。

## 7. 必须读的限制

1. 工程一致性复审已完成，但收款主体、佣金、发票、品类及售后政策没有被伪造为业务方签字。
2. 生产存储已统一为 `STORE_BACKEND=mysql-v2`（`db/migration-v2/V1..V5` 共 61 张规范化关系表 + 字段级 AES-256-GCM 加密 + HMAC-SHA256 盲索引 + HikariCP）；云端真实阿里云主机部署、多实例容量压测与真实资金 0.01 元闭环仍待上线前独立验收。
3. 本地 `LocalBlobStore` 文件目录仅适用于单机或挂载加密共享盘场景；正式多实例生产部署应启用 `STORAGE_BACKEND=s3`（官方 AWS SDK v2 S3 公私双桶物理隔离 + `<= 60s` 预签名 URL）或受保障的加密共享卷，不得各节点保有互不相通的私有凭证图片。
4. 本地 Outbox 投递到持久化 Inbox，非已接外部消息队列；自动微信订阅消息、银行账单自动下载未实现。
5. 小程序与 Web 是对接真实契约的工程界面，未完成真实微信开发者工具与真机三端 UAT。完整地址簿、注销/隐私治理、精细筛选、资质到期提醒、成熟运营报表仍在上线差距中。
6. Maven 构建和 CI Core 4 Gates 可重复自动化执行，但浏览器多角色人工 UAT、真实云数据库环境差异、多实例压测、微信实付和小程序真机审核仍必须独立验收。
7. 数据库完全独立，**不能在 v1.7 数据库上覆盖执行**。旧版仅作参考，迁移需另做映射、演练和资金库存对账。

最终先验收“商家审核 → 两类商品 → 预览下单/锁货 → 真实付款 → 发货/自提 → 售后退款”，再讨论扩大容量和新功能。
