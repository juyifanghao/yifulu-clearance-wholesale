# yifulu-clearance-wholesale · 易富路独立交易平台 v2.1

GitHub 仓库：[juyifanghao/yifulu-clearance-wholesale](https://github.com/juyifanghao/yifulu-clearance-wholesale)

**这不是原 v1.7 企业门店采购系统的改名版。** 它按新产品边界实现：原易富路只跳转，新独立微信小程序承接企业清仓与批发市场，普通个人可以购买，WMS和阿里1688 API不是依赖。

本版本统一通过 `clients/admin-web` 提供四大 Web 工作空间：**PC 1688 风格免登录买家商城（`/`）**、**商家工作台（`#merchant`）**、**合作代发供应商门户（`#supplier`）** 与 **平台运营及财务开票后台（`#platform`）**；通过 `python tools/build_console.py` 以 `VITE_LIVE_MODE=true` 构建并输出至后端 `static/console/`，所有界面操作均调用真实 `/api/*` 契约，服务端仍是最终授权来源。

> 本包已交付业务规则、商业级四端界面与候选后端代码，并附本地与 CI 自动化验证门禁。**不是已获业务/法务批准、已完成微信实付、小程序真机或生产运维压测的上线包。** 已有 CI `mysql:8.4` 事务并发测试与本地隔离验证记录，见 `verification/results/`；它们不等于生产验收。未验证边界和未实现外围功能均明确列在文档中。无内置真实商户密钥或默认管理员密码。

## 当前项目状态（2026-12-08 · `main@ee9ffd85`）

目前没有老板或业务方签收的书面需求，现系统仍处于**试点拍板与生产接入前夕**。工程侧已按整体重建规划在 `main` 上落地：**阶段 0** 可执行规格（38 聚合不变量、全量 HTTP 权限矩阵、3 个 TLA+ 协议模型）、**阶段 2** 61 表 `mysql-v2` 关系型主引擎与 PII 在线轮换（`db/migration-v2/V1..V4`）、**阶段 4** 三层设计变量 0 硬编码体系与 W4 112 张零漂移视觉基线、**阶段 5** 阿里云 OSS/S3、短信、Redis 限流与 `deploy/` 生产加固模板，以及 **阶段 6** 权威文档收敛（归档 64 份历史快照至 `docs/archive/`，零删除）。先看 [权威文档总索引](docs/README.md)、[产品现状与规划](docs/product/00-产品现状与规划.md)、[老板需求确认清单](docs/product/01-老板需求确认清单.md) 和 [第一阶段试点方案草案](docs/product/02-第一阶段试点方案草案.md)。

## 1. 从哪里开始

| 路径 | 内容 |
|---|---|
| [docs/README.md](docs/README.md) | **唯一权威文档总索引**（15 份核心权威文档 + 门禁锁定契约 + `docs/archive/` 历史归档导航） |
| [docs/product/00-产品现状与规划.md](docs/product/00-产品现状与规划.md) | 当前产品判断、试点路线与代码能力全景 |
| [docs/product/01-老板需求确认清单.md](docs/product/01-老板需求确认清单.md) | 需要业务方确认的问题与记录表 |
| [docs/product/02-第一阶段试点方案草案.md](docs/product/02-第一阶段试点方案草案.md) | 基于最新已知信息的公司自营试点草案（D1–D9） |
| [docs/architecture/01-backend-relational-v2.md](docs/architecture/01-backend-relational-v2.md) | 阶段 2 后端七模块与 61 表 `mysql-v2` 关系型架构、字段级加密与两阶段命令内核 |
| [docs/architecture/02-frontend-design-tokens.md](docs/architecture/02-frontend-design-tokens.md) | 阶段 4 三层设计变量 0 硬编码体系、前端模块化架构与 W4 112 张视觉零漂移基线 |
| [docs/architecture/03-specs-gates-and-performance.md](docs/architecture/03-specs-gates-and-performance.md) | 阶段 0 可执行规格（38 聚合/权限矩阵/TLA+）、门禁矩阵与 W6 10k/100k 压测基线 |
| [docs/operations/01-aliyun-production-deployment.md](docs/operations/01-aliyun-production-deployment.md) | 阶段 5 阿里云部署架构（OSS/S3/短信/Redis/`deploy/` 加固与 8 大 Fail-Fast 红线） |
| [docs/operations/02-runbook-and-verification.md](docs/operations/02-runbook-and-verification.md) | 运维值班、发布回滚、PII 在线轮换、加密备份恢复与分层验证证据准则 |
| `tools/pre_pr_check.py` | 本地推前全量门禁与 Git 协作校验入口（策略源见 `tools/git_policy.py`） |
| [docs/演示手册-混合B2B双板块.md](docs/演示手册-混合B2B双板块.md) | 一键本地演示（`python tools/run_demo.py`）与四端分幕操作手册 |
| [docs/api/openapi.json](docs/api/openapi.json) | 从 **80 个实际命令**和 record 自动生成的 **117 条路径 / 170 个 Schema** 契约 |
| [docs/sdd/README.md](docs/sdd/README.md) | 门禁锁定的 `SDD-000～014` 核心工程契约；`SDD-015/016` 是未签收的 vNext 候选设计 |
| [docs/04-需求实现验收追踪矩阵.md](docs/04-需求实现验收追踪矩阵.md) | 需求—代码—测试—外部待验收 |
| [docs/微信接入与资金边界.md](docs/微信接入与资金边界.md) | DIRECT/PARTNER 候选适配、模拟器护栏与默认关闭门槛 |
| [docs/01-产品PRD-v1.1-工程评审修订版.md](docs/01-产品PRD-v1.1-工程评审修订版.md) | 当前业务内核对应的工程评审版 PRD（非业务签收文件） |
| [docs/02-四色建模与DDD确认-v1.1.md](docs/02-四色建模与DDD确认-v1.1.md) | 四条彩色 Mermaid 链路、聚合、状态、事务及不变量 |
| `verification/results/` | 本轮实际运行日志与机器可读结果（本地生成，不提交 Git） |
| `clients/mini-program/` | 新独立原生微信小程序，**15 个页面**（5 个 tabBar + 10 个子页） |
| `clients/admin-web/` | 统一的四角色 Web SPA 源码（`/` PC 商城、`#merchant`、`#supplier`、`#platform`） |
| `tools/legacy-operator/` | 历史排障操作台，不随应用发布 |

## 2. 工程结构

```text
market-types             通用错误、严格校验、编解码端口
market-api               HTTP传输契约
market-domain            不依赖Spring/JDBC的不可变聚合、值对象、策略与Port
market-case              鉴权、幂等、事务与跨聚合用例编排
market-infrastructure    JDBC/MySQL、File本地存储、密码/微信V3、文件存储
market-trigger           同一HTTP路由 + 分业务CommandRegistry
market-app               Spring Boot装配；另有JDK本地验收宿主
clients/mini-program     微信买家端
clients/admin-web        平台/商家 React 源码
market-app/.../static/console  管理端构建产物（不入库）
clients/*/generated      OpenAPI 生成命令名与TypeScript类型
verification/java|js    本地行为、MySQL专项与客户端Mock验证
```

核心模型：Merchant、ClearanceLot、Listing、WholesaleOffer、MixedBatchPolicy、Quotation、Cart、CheckoutQuote、TradeOrder、InventoryItem/StockReservation、PaymentOrder/RefundOrder、Shipment、AfterSalesCase。不是强制企业认证的Enterprise/Supplier/PurchaseOrder主链。

### 为什么有两个运行宿主？

Spring Boot是候选正式装配。JDK HttpServer验收宿主的用途是快速、低依赖地运行同一套ApiRouter、Case、领域、存储和权限实现，方便本地排障与HTTP验收。两者共用业务内核，但运行宿主和部署约束不同。

## 3. 先跑完全离线验证

前提：JDK17或更高、Python3；客户端验证另需Node。

```bash
python tools/build_console.py --skip-install
python tools/verify.py
node verification/js/client-verification.cjs
python tools/http_acceptance.py --spawn
node verification/js/live-behavioral-e2e.cjs --spawn
python tools/check_delivery.py --require-results
```

上述命令依次完成：Web 静态构建与 `oxlint` 门禁 → 非 Spring Java 编译、OpenAPI/客户端契约同步与 189 项领域/微信密码学测试 → 40 项客户端 JS 与双向命令覆盖验证（`C001–C040`）→ 71 项真实本地 HTTP 进程含重启恢复验证（`H001–H071`）→ 9 项无头 Chrome Playwright 四角色行为 E2E（`B001–B009`）→ 90 项静态与契约门禁汇总。

一键启动混合 B2B 全角色本地演示环境（含四大非生产沙箱模拟器与完整演示数据）：

```powershell
python tools/run_demo.py
```

**File/Memory 不是 MySQL，沙箱/Mock 响应不是实付，无头 Chrome 本地宿主 E2E 也不替代真实微信开发者工具与真机验收。** 精确通过数量以 `verification/results/*summary.json` 为准。

## 4. 本地打开Web操作台

PowerShell示例（从工程根目录执行）：

```powershell
python tools/verify.py
python tools/build_console.py
$env:PICKUP_SECRET = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BOOTSTRAP_ADMIN_LOGIN = 'market_admin'
$env:BOOTSTRAP_ADMIN_PASSWORD = Read-Host '输入12位以上的本地管理员密码'
$env:STORE_BACKEND = 'file'
$env:LIVE_MODE = 'false'
$env:TEST_PAYMENTS_ENABLED = 'true'
$env:BANK_TRANSFER_ENABLED = 'false'
python tools/run_local.py
```

浏览器打开`http://127.0.0.1:8080/console/`。平台和商家通过同一登录入口切换工作空间。公开注册只生成普通账号；初始管理员向不同账号授REVIEWER、FINANCE、SUPPORT，再分别操作。商家审核不能由该商家本人完成；核款职责也要分离。

`python tools/build_console.py` 会构建 `clients/admin-web` 并同步到 `market-app/src/main/resources/static/console/`。构建产物不提交 Git；Docker 会在镜像构建阶段自动完成同一步骤。旧的 `merchant.html`、`platform.html` 已移至 `tools/legacy-operator/`，不作为应用入口发布。

`.env`由Compose读取，**Python/JDK/Maven不会自动读取它**。密码不写进命令历史更安全；Read-Host并非密钥管理服务，仅用于本地测试。清理PowerShell环境变量或关闭测试窗口。请勿把File宿主开放公网。

本地证据与数据在`runtime-data/`；同一路径只允许一个进程。第二实例会失败，而不是悄悄覆盖。不要删除用户数据来“解决启动问题”。

## 5. Maven/Spring Boot/MySQL真实候选运行

### 构建

```bash
python tools/build_console.py
mvn -B -ntp clean verify
```

JUnit包装执行同一批本地测试，不自动执行MySQL测试。Spring入口是`com.yifulu.market.app.spring.MarketApplication`。

### 隔离MySQL测试环境

复制`.env.example`为`.env`，替换所有密码/随机secret，再执行：

```bash
docker compose up --build -d
```

Compose创建**全新**`yifulu_market_test`数据库，MySQL端口默认仅绑定本机3307、应用8080。数据库初始化SQL只在新数据卷首次启动执行。使用已存在的数据卷时需人工确认schema；不要指望反复启动容器会重新迁移。

需要自行启动MySQL时，按`db/migration/V1`至`V9`顺序执行全部迁移，设置：

```text
STORE_BACKEND=mysql
JDBC_URL=jdbc:mysql://127.0.0.1:3307/yifulu_market_test?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC
DB_USER=market
DB_PASSWORD=<独立测试数据库密码>
PICKUP_SECRET=<32字符以上随机secret>
BOOTSTRAP_ADMIN_LOGIN=market_admin
BOOTSTRAP_ADMIN_PASSWORD=<12字符以上>
LIVE_MODE=false
TEST_PAYMENTS_ENABLED=true
```

然后运行`java -jar market-app/target/market-app-2.1.0-candidate.jar`。

MySQL专项：设置`ALLOW_TEST_DATABASE=true`、`MYSQL_TEST_URL`（库名必须以`_test`结尾）、`MYSQL_TEST_USER`、`MYSQL_TEST_PASSWORD`，执行：

```bash
mvn -B -ntp -Pmysql-it verify
```

无数据库/driver时应失败，不能偷偷切换H2或Memory。验证源码位于`verification/java/.../MySqlVerification.java`，执行记录必须与当前环境分开说明。

## 6. 微信小程序和支付

微信开发者工具导入`clients/mini-program`；替换新AppID及HTTPS合法域名。新AppID secret仅放后端。原易富路跳转代码见`clients/mini-program/integration/yifulu-entry-example.js`。

付款：默认WECHAT关闭、BANK关闭、非生产可用TEST。小程序不提供TEST标付按钮。后端已写DIRECT/PARTNER候选适配，预支付、RSA签名/响应验签、通知AES-GCM解密、查单关单、退款/查退款；需按`docs/微信接入与资金边界.md`配置并实测。**未实现平台收付通、自动分账或提现。** 普通平台商户号不能在本包里默认替代所有卖家收款。

银行凭证purpose为`PAYMENT`，支付channel为`BANK`。图片上限2MiB；上传不是到账，FINANCE核验真实流水后才推进。例外/不确定结果不自动放货。

## 7. 必须读的限制

1. 工程一致性复审已完成，但收款主体、佣金、发票、品类及售后政策没有被伪造为业务方签字。
2. 此版生产存储是“聚合快照+筛选索引+唯一认领”的MySQL实现，不是完整的商城规范化关系表/报表系统。Spring装配已使用HikariCP；容量、锁竞争和多实例压测仍待验收。
3. File存储是单进程本地验收；正式多实例必须使用MySQL并把私密证据迁到共享对象存储或有保障的共享卷，不得各节点保有互不相通图片。
4. 本地Outbox投递到持久化Inbox，非已接RocketMQ；自动微信订阅消息、银行账单自动下载未实现。
5. 小程序与Web是可对接的工程界面，未完成真实开发者工具/浏览器三端UAT。完整地址簿、注销/隐私治理、精细筛选、资质到期提醒、成熟运营报表仍在上线差距中。
6. Maven构建和本地验证可以重复执行，但浏览器多角色UAT、真实MySQL环境差异、多实例压测、微信实付和小程序真机审核仍必须独立验收。
7. 数据库完全独立，**不能在v1.7数据库上覆盖执行**。旧版仅作参考，迁移需另做映射、演练和资金库存对账。

最终先验收“商家审核 → 两类商品 → 预览下单/锁货 → 真实付款 → 发货/自提 → 售后退款”，再讨论扩大容量和新功能。
