# yifulu-clearance-wholesale · 聚方好货独立交易平台 v2.1

GitHub 仓库：[juyifanghao/yifulu-clearance-wholesale](https://github.com/juyifanghao/yifulu-clearance-wholesale)

聚方好货独立交易平台面向**企业尾货清仓与 B2B 批发市场**（运营主体：江西聚方好智能科技有限公司；普通个人与企业买家均可购买，不依赖阿里 1688 API），采用**后端七模块单向 DDD（Spring Boot `3.5.16` / JDK 17 / MyBatis `3.0.4` / MySQL 8.4 `42` 表透明基线 + `V2–V7` 零新增表增量演进）+ Web 双宿主物理隔离 SPA（React `19.3.1` / Vite `8.3.8` / TypeScript `7.0.2` / Antd `6.7.3` / Tailwind `4.3.5` / `@base-ui/react 1.9.0`）+ 15 页原生微信小程序**统一架构。

> **诚实边界与当前工程状态**：第二阶段市场能力与第二轮商业化止血 Top1–10（`#612`–`#703`、增量迁移 `V2–V7`）已落地 `main`，并通过本地与 CI Core 4 Gates 自动化验证（含真实 MySQL 8.4 集成测试与 5 条 Playwright 黄金主链路）。但**尚未获得业务/法务书面签收，尚未完成真实微信 0.01 元实付、微信小程序真机提审、真实物流网关对接与云端生产压测**；同时，全栈代码审计识别的上线前 P0 阻断项（DR 备份恢复脚本 `mysql-v2` 对齐、生产 `compose.prod.yaml` S3/CDN 环境变量透传与 Nginx 路由/CSP 对齐、小程序 V7 重型清仓自提网点空列表边界与采购单据能力、Prometheus/S3 探活超时与 Trivy 阻断门禁）已随 `#723`（`fix/p0-launch-blockers`）合入 `main`（`c66d1ed0`），随后推进 P1/P2 商业化与规模演进项。仓库无任何内置真实商户密钥或默认管理员密码，数据库必须独立部署，严禁覆盖任何历史业务库。

---

## 1. 核心架构实测指标（对齐当前源码）

- **数据库透明基线**：唯一生产存储 `STORE_BACKEND=mysql-v2`，全库保持 **42 张业务表**（由 `db/migration-v2/V1__baseline.sql` 创建并通过 **`V2–V7`** 零新增表 `ALTER TABLE` 前向演进，全部迁移 SHA-256 锁定于 [db/migration.lock.json](db/migration.lock.json)）；全链路金额 `BIGINT` 分为单位零浮点；静态加密交由云 RDS TDE，应用层 AES-256-GCM 精准收敛至 3 类强敏感字段（5 表 5 列：`trade_order.phone_enc`、`fulfillment_dispatch.phone_enc`、`invoice_profile.bank_account_enc`、`invoice_request.bank_account_enc`、`shipment.pickup_code_enc`）；门店自提 8 位码通过 `shipment.pickup_code_hash` 复合索引 O(1) 核销。
- **HTTP 与写命令契约**：[docs/api/openapi.json](docs/api/openapi.json)（OpenAPI `3.0.3`）自动导出 **84 个写命令 / 124 条 HTTP 路径 / 219 个 Schema**（与 [docs/api/command-registry.json](docs/api/command-registry.json) 保持零漂移），由 `market-trigger/http/` 下 **17 个原生 `@RestController`**（含新增 `BulkCatalogImportController`、`BuyerFrequentItemsController`、`OrderDocumentController`）与 `GlobalApiExceptionHandler` 直接承接；`market-trigger/job/` 收口 **5 个调度组件**（4 个 `@Scheduled` 索引化定时任务 + `SchedulerHeartbeat` + 分布式租约围栏）。
- **三端前端统一架构**：
  - `clients/admin-web`（`react@19.3.1`、`vite@8.3.8`、`typescript@7.0.2`、`react-router-dom@7.18.7`、`@tanstack/react-query@5.108.7`、`antd@6.7.3`、`@base-ui/react@1.9.0`、`tailwindcss@4.3.5`、`vitest@5.1.2`、`oxlint@1.94.0`、`lucide-react@1.89.0`）：顶层物理拆分 **`StorefrontHost`**（PC 免登录买家商城 `/`，纯 Tailwind v4 + Base UI，首屏 **0 KB `antd`**；`BuyerOrderCard.tsx` 已通过 `React.lazy` 按需懒加载 `OrderProcurementDocumentModal`，仅在查看《采购订单确认单》时拉入对应分包；PC 收银台已支持微信 Native 扫码支付及买家中心 `wx_*` 账密绑定/改密）与 **`ConsoleHost`**（Antd v6 双主题隔离：平台治理财务 `#platform` 飞书蓝 `#2563eb`、商家 `#merchant` / 代发供应商 `#supplier` 千牛橙 `#ff5000`），全面对接 OpenAPI 自动生成强类型客户端；
  - `clients/mini-program`：**15 个原生页面**（`home`、`clearance`、`wholesale`、`detail`、`shop`、`login`、`cart`、`checkout`、`orders`、`order`、`aftersales`、`quotes`、`invoices`、`account`、`privacy`；5 个 `tabBar` + 10 个子页），已完成第二阶段 UI 精修（`#620`–`#624`）与 `#703` 适配，零本地重复计价，统一对接服务端只读 `checkout.preview` + 下单携带 `expectedTotalCents` 与 `expectedPreviewId` 校验 + `wx.uploadFile` 直传 `POST /api/evidence/upload`。

---

## 2. 七模块 DDD 单向架构树

由 `ArchitectureTest`（35 条）与 `CodeHygieneArchitectureTest`（4 条）共 **39 条 ArchUnit 规则**机械守卫单向依赖边界：

```text
market-types             纯 JDK：10 个基础原语（ErrorCode 体系、Checks、Codec、OmitIfNull、DatabaseRetryableConflict）
market-api               10 业务子域 + common 共 190 个源文件（含 184 个扁平 record DTO + Jakarta 校验）
market-domain            纯 JDK 零框架/零时钟/零 I/O：14 子域 203 个 Java 文件，不可变聚合、策略与 Port 接口
market-case              仅依赖 spring-context + spring-tx：11 业务子域 + shared 共 38 个 @Service、显式鉴权与声明式切面
                         （@Transactional / @RetryOnDeadlock / @IdempotentCommand）
market-infrastructure    按子域拆分的强类型 MyBatis 仓储（6 大子表真 Diff 更新）+ catalog/operations
                         真 CQRS SQL 投影 + mybatis/pii 在线轮换 + mybatis/tx 事务工作单元 +
                         StrictJacksonJsonCodec + ObjectStorageAccessPort (S3 公私分桶) + wechatpay-java
market-trigger           17 个原生 Spring MVC @RestController + ApiRequestPreflightFilter +
                         GlobalApiExceptionHandler + 5 个 trigger/job 定时调度组件
market-app               Spring Boot 3.5.16 唯一运行宿主（MarketApplication）、分层 DI、Flyway (V1–V7) 与 CSP 守卫
clients/admin-web        React 19 双宿主 SPA（StorefrontHost 首屏零 antd + ConsoleHost 双主题 Antd v6）
clients/mini-program     原生微信小程序买家端（15 页，服务端权威试算、单次消费防重与直传 multipart）
clients/*/generated      OpenAPI 自动生成的强类型客户端与命令契约（禁止手工编辑）
verification/python      Python 工程协作、CI 分片、容器冒烟与演示幂等单测
```

---

## 3. 一键本地启动与三层测试金字塔

环境要求：JDK 17、Maven 3.8+、MySQL 8.4（或 Docker）、Node.js 20+（推荐 22）、Python 3.11+。

### 本地启动（日常开发首选 + 演示/沙箱备用）

```bash
# 首选（日常开发）：Docker 跑依赖（MySQL 8.4:3307 + Redis 7.4:6379），IDEA 跑 `MarketApplication (local)`，Vite 跑前端热更新
python tools/dev_init.py
npm --prefix clients/admin-web run dev

# 备用 A：一键启动混合 B2B 全角色本地演示环境（Spring Boot + mysql-v2 + 非生产沙箱灌数）
python tools/run_demo.py

# 备用 B：无 IDEA 命令行启动（先构建前端静态资源再连本地隔离 MySQL 8.4）
python tools/build_console.py && python tools/run_local.py

# 备用 C：全容器本地沙箱冒烟（compose.yaml，强制 LIVE_MODE=false）
python tools/dev_init.py --no-docker && docker compose up --build -d
```

### 三层测试金字塔标准命令

```bash
# Layer 1 · 后端领域单测 + 39 条 ArchUnit + MockMvc 契约与 OpenAPI 零漂移
mvn -B -ntp test

# Layer 1 · 前端 Lint / 生产构建 / 架构守卫 + 小程序检查 + Node/Vitest 单测
npm --prefix clients/admin-web run lint
npm --prefix clients/admin-web run build
npm --prefix clients/admin-web run test:fe-all

# Layer 1 · 静态交付安全门禁 & Python 治理单测 & 本地推前智能门禁
python tools/check_delivery.py
python -m unittest discover -s verification/python -p "test_*.py" -v
python tools/pre_pr_check.py

# Layer 2 · 真实 MySQL 8.4 并发、资金守恒、EXPLAIN 门禁与 P0/P1 回归（需配置 ALLOW_TEST_DATABASE=true 与 MYSQL_TEST_*）
mvn -B -ntp -Pmysql-it-core clean verify

# Layer 3 · 5 条 Playwright 黄金主链路浏览器 E2E（仿真契约模式；接真库可改用 --spring-mysql）
node clients/admin-web/e2e/run-golden-e2e.mjs --simulate
```

---

## 4. 核心权威文档导航

| 文档 | 职责 |
|---|---|
| **[七模块 DDD 全景架构](docs/architecture/01-ddd-7module-architecture.md)** | 七模块依赖边界与 39 条 ArchUnit 规则、42 表透明基线（`V1–V7` 演进）与 ER、真 CQRS 投影与六大子表真 Diff、7 项 P0/P1 防线、双宿主前端与小程序架构 |
| **[数据库迁移基线说明](db/migration-v2/README.md)** | `STORE_BACKEND=mysql-v2` 唯一 42 表设计原则、`V1–V7` 增量脚本明细与 SHA-256 锁校验 |
| **[OpenAPI 与契约说明](docs/api/README.md)** | 84 个写命令与 124 条 HTTP 路径速览、协议约束、OpenAPI 导出与客户端契约同步入口 |
| **[本地开发与三层测试金字塔](docs/development/01-local-dev-and-testing.md)** | 工具链要求、一键启动与 `compose.yaml`、三层测试金字塔实操命令、OpenAPI 导出与客户端强类型同步、Git Worktree 协作规范 |
| **[生产部署与运维手册](docs/operations/01-production-deployment-and-runbook.md)** | 唯一生产 `Dockerfile` 与 `compose.prod.yaml`、生产环境变量与 3 类 PII 轮换、OSS 公私分桶与 CSP 策略、5 个后台任务运维、备份恢复与外部待验收清单 |
| **[权威文档总索引](docs/README.md)** | 全部核心权威文档、门禁锁定契约（`docs/api/`、`docs/sdd/`）、产品现状与历史归档导航 |
| **[产品现状与试点规划](docs/product/00-产品现状与规划.md)** | 业务现状、试点路线、[老板需求确认清单](docs/product/01-老板需求确认清单.md) 与 [第一阶段试点方案草案](docs/product/02-第一阶段试点方案草案.md) |
| **[微信接入与资金边界](docs/微信接入与资金边界.md)** | `DIRECT` / `PARTNER` 候选适配、模拟器护栏、PC 商城支付边界与非收付通资金红线 |
| **[混合 B2B 双板块演示手册](docs/演示手册-混合B2B双板块.md)** | `python tools/run_demo.py` 四端分幕演示剧本 |
