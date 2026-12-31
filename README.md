# yifulu-clearance-wholesale · 聚方好货独立交易平台 v2.1

GitHub 仓库：[juyifanghao/yifulu-clearance-wholesale](https://github.com/juyifanghao/yifulu-clearance-wholesale)

聚方好货独立交易平台面向**企业尾货清仓与 B2B 批发市场**（运营主体：江西聚方好智能科技有限公司；普通个人与企业买家均可购买，不依赖阿里 1688 API），采用**后端七模块单向 DDD（Spring Boot `3.5.16` / JDK 17 / MyBatis `3.0.4` 全分域 XML / MySQL 8.0+ `44` 表关系基线 `V1–V12`）+ Web 双宿主物理隔离 SPA（React `19.3.1` / Vite `8.3.8` / TypeScript `7.0.2` / Antd `6.7.3` / Tailwind `4.3.5` / `@base-ui/react 1.9.0`）+ 17 页旗舰版原生微信小程序（`tdesign-miniprogram@1.9.4`，5 主 Tab + 3 分包）**统一架构。

> **诚实边界与当前工程状态（2026-12-31，对齐 `main @ 94013507` / `#860`）**：一、二期核心交易能力（`V1–V12`）、P0 上线硬阻断 `#723`（`c66d1ed0`）、全栈止血（`#775`–`#807`）、全仓微文案脱水（`#809`）、PC 商城与小程序两轮大精修（`#812`–`#822`，其中 `#813` 已从小程序 UI 移除收费 `open-type="getPhoneNumber"` 按钮）、架构瘦身与分布式加固（`#823`–`#835`）、全栈零资源性能优化（`#840`–`#850`：含 `V12` 虚拟列与覆盖索引、MyBatis 预编译 Record 映射、Caffeine+Redisson L1/L2 两级缓存及 Pub/Sub 异步失效总线）、高危依赖修复（`#851` `ws 8.23.4`）以及两轮手写纯 JDK / 基础设施组件工业库收口（`#852`–`#854`：`ExplainJsonParser` → Jackson、`StructuredJsonLogger` → `LogRedactor`、`LocalBlobStore` JUL 归零、`RestoreIntegrityVerifier` → `JSqlParser 5.4` + Jackson、`TrustedProxyResolver` → `seancfoley:ipaddress 5.6.2`、`LruRateLimiter` → `Bucket4j 8.24.0` + `Caffeine`；`#856`–`#860`：`HistoricalSnapshot` → Caffeine 弱键同步缓存、`Delivery` 移除 `ThreadLocal` 构造开关并消除 `CheckoutCases`/MyBatis 仓储冗余反射、`MarketAsyncConfig` Spring 托管优雅停机异步线程池（MDC 透传 + Micrometer 指标）、`Resilience4j 2.4.0` 三域独立 Redis 熔断隔离与单层指数随机抖动死锁重试、`spring-security-crypto` + `bcprov-jdk18on 1.87` `Argon2id` 登录无感口令升级、以及 `WechatV3Gateway` `/v3/certificates` 动态平台证书池与 Singleflight 自动轮换）均已合入 `main`；阿里云单机生产环境（`https://mall.juyifanghao.com`，`LIVE_MODE=true`）已上线，**已在生产环境完成真机微信小程序 `0.01 元` 实付 + 腾讯回调验签 + 财务双人复核原路退款（`live / real funds`）以及生产加密备份与隔离库恢复演练**，小程序 `v1.0.3` 已上传微信后台（`wxf04b0b4fd86b4a1c`）。**当前剩余开业前置边界**：① 待管局「小程序 ICP 备案」审核通过后提交微信官方发版审核；② 待老板书面签收 D1–D9 与消保条款，并录入首批真实可售批发商品（营业执照未增项「旧货销售」前首期仅开自营批发）；③ 商户号 PC `Native` 扫码付产品权限待按需在微信商户后台点开，第三方真实物流网关按计划后置至 v1.1。仓库无任何内置真实商户密钥或默认管理员密码。

---

## 1. 核心架构实测指标（对齐当前源码）

- **数据库透明基线**：唯一生产存储 `STORE_BACKEND=mysql-v2`，全库共 **44 张业务表**（`db/migration-v2/V1__baseline.sql` 建 42 表，`V8` 新增云端地址簿/收藏 2 表，`V2–V7` 及 `V9–V12` 零新增表增量演进，共 12 份迁移脚本 SHA-256 锁定于 [db/migration.lock.json](db/migration.lock.json)）；全链路金额 `BIGINT` 分为单位零浮点；应用层 AES-256-GCM 精准收敛至 3 类强敏感字段（**7 表 7 列**：`trade_order.phone_enc`、`fulfillment_dispatch.phone_enc`、`buyer_address.phone_enc`、`user_account.phone_enc`、`invoice_profile.bank_account_enc`、`invoice_request.bank_account_enc`、`shipment.pickup_code_enc`）；门店自提 8 位码通过 `shipment.pickup_code_hash` 复合索引 O(1) 核销。
- **HTTP 与写命令契约**：[docs/api/openapi.json](docs/api/openapi.json)（OpenAPI `3.0.3`）自动导出 **88 个写命令 / 138 条 HTTP 路径 / 248 个 Schema**（与 [docs/api/command-registry.json](docs/api/command-registry.json) 保持零漂移），由 `market-trigger/http/` 下 **18 个原生 `@RestController`** 与 `GlobalApiExceptionHandler` 直接承接；`market-trigger/job/` 收口 **5 个调度组件**（4 个 `@Scheduled` 索引化定时任务 + `SchedulerHeartbeat` + 分布式租约围栏）。
- **三端前端统一架构**：
  - `clients/admin-web`（`react@19.3.1`、`vite@8.3.8`、`typescript@7.0.2`、`react-router-dom@7.18.7`、`@tanstack/react-query@5.108.7`、`antd@6.7.3`、`@base-ui/react@1.9.0`、`tailwindcss@4.3.5`、`vitest@5.1.2`、`oxlint@1.94.0`、`lucide-react@1.89.0`）：顶层物理拆分 **`StorefrontHost`**（PC 免登录买家商城 `/`，纯 Tailwind v4 + Base UI，首屏 **0 KB `antd`**；已支持云端地址簿/收藏、单次 `checkout-context` 与微信 Native 扫码支付代码能力）与 **`ConsoleHost`**（Antd v6 双主题隔离：平台治理财务 `#platform` 飞书蓝 `#2563eb`、商家 `#merchant` / 代发供应商 `#supplier` 千牛橙 `#ff5000`），全面对接 OpenAPI 自动生成强类型客户端；
  - `clients/mini-program`：**17 页旗舰版 v2.0**（`tdesign-miniprogram@1.9.4` 白名单裁剪 + 离线 SVG `jf-icon`，**5 个主包 Tab** `home/category/cart/orders/mine` + **3 个按需分包** `catalog/trade/service` 共 12 个子页），采用免收费 `wx.login` 一点即登 + 收货地址簿维护联系电话（`#813` 已从小程序 UI 移除收费 `open-type="getPhoneNumber"` 按钮；后端 `V10` `user_account.phone_enc`/`phone_bidx` 与 `POST /api/auth/wechat-phone` 接口及脱敏回显仍保留），已接入 `V11` 首页 CQRS 聚合/清仓瑕疵锚点/企采预算报批单、正式域名 `https://mall.juyifanghao.com` 与全量 PNG 本地旗舰图标；双端共享核心领域规则（`afterSalesPoolCap` / `checkoutCartSync`）由 `clients/admin-web/src/domain/` 单一源经 `tools/sync_shared_client_domain.py` 自动生成（`#831`），零本地重复计价。

---

## 2. 七模块 DDD 单向架构树

由 `ArchitectureTest`（35 条）与 `CodeHygieneArchitectureTest`（4 条）共 **39 条 ArchUnit 规则**机械守卫单向依赖边界：

```text
market-types             纯 JDK：11 个基础原语（ErrorCode 体系、Checks、Codec、OmitIfEmpty、OmitIfNull、DatabaseRetryableConflict）
market-api               10 业务子域 + common 共 210 个源文件（含 204 个扁平 record DTO + Jakarta 校验）
market-domain            纯 JDK 零框架/零时钟/零 I/O：14 子域 208 个 Java 文件，不可变聚合、策略与 Port 接口
market-case              仅依赖 spring-context + spring-tx：11 业务子域 + shared 共 85 个源文件 / 43 个 @Service、显式鉴权与声明式切面
                         （@Transactional / @RetryOnDeadlock / @IdempotentCommand）
market-infrastructure    按子域拆分的强类型 MyBatis 仓储（41 份标准分域 XML，0 SqlProvider / 0 注解 SQL；6 大子表真 Diff 更新）+
                         catalog/operations 真 CQRS SQL 投影 + mybatis/pii 在线轮换 + mybatis/tx 事务工作单元 +
                         PasswordHashers（spring-security-crypto + bcprov-jdk18on 1.87 Argon2id 无感升级，保留纯 JDK Crypto.java）+
                         StrictJacksonJsonCodec + JSqlParser 5.4 灾备 DDL AST 校验 + LogRedactor + ObjectStorageAccessPort (S3 公私分桶) +
                         WechatV3Gateway（wechatpay-java 0.2.17 + /v3/certificates 动态平台证书自动轮换）
market-trigger           18 个原生 Spring MVC @RestController + ApiRequestPreflightFilter（ipaddress 5.6.2 代理 IP 解析 +
                         Bucket4j 8.24.0 / Caffeine 限流器）+ HistoricalSnapshot（Caffeine 弱键同步缓存）+ GlobalApiExceptionHandler + 5 个 trigger/job 定时调度组件
market-app               Spring Boot 3.5.16 唯一运行宿主（MarketApplication）、分层 DI、Flyway (V1–V12)、CSP 守卫、
                         MarketAsyncConfig（Spring 托管优雅停机异步线程池 + MDC 透传 + Micrometer 指标）、
                         Resilience4j 2.4.0（RetryOnDeadlockAdvisor 单层指数随机抖动死锁重试 + MarketCacheConfig 三域独立 Redis 熔断隔离）与
                         Caffeine+Redisson 两级目录缓存及 Pub/Sub 失效 / 微信 stable_token / 分布式限流 Lua 三类 Fail-Open 能力
clients/admin-web        React 19 双宿主 SPA（StorefrontHost 首屏零 antd + ConsoleHost 双主题 Antd v6，98 个测试文件：79 Vitest + 19 Node）
clients/mini-program     原生微信小程序买家端（17 页旗舰版：TDesign + 5 主 Tab + 3 分包，v1.0.3 已上传；共享领域规则由 Web TS 单一源生成）
clients/*/generated      OpenAPI / 共享领域规则自动生成的强类型客户端与契约（禁止手工编辑）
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

# 备用 B：无 IDEA 命令行启动（需先按开发手册 §2.3 导出本地隔离库与引导环境变量，再构建前端并启动）
python tools/build_console.py
python tools/run_local.py

# 备用 C：全容器本地沙箱冒烟（compose.yaml，强制 LIVE_MODE=false）
python tools/dev_init.py --no-docker
docker compose up --build -d
```

### 三层测试金字塔标准命令

```bash
# Layer 1 · 后端领域单测 + 39 条 ArchUnit + MockMvc 契约与 OpenAPI 零漂移
mvn -B -ntp test

# Layer 1 · 前端 Lint / 生产构建 / 架构守卫 + 小程序检查 + Node/Vitest 单测（多工作树并行开发期请定向跑单文件并加 --maxWorkers=2；全量串行或加 --maxWorkers=4）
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
| **[七模块 DDD 全景架构](docs/architecture/01-ddd-7module-architecture.md)** | 七模块依赖边界与 39 条 ArchUnit 规则、44 表透明基线（`V1–V12` 演进）与 ER、真 CQRS 投影与六大子表真 Diff、7 项 P0/P1 防线、双宿主前端与 17 页小程序架构 |
| **[数据库迁移基线说明](db/migration-v2/README.md)** | `STORE_BACKEND=mysql-v2` 唯一 44 表设计原则、`V1–V12` 增量脚本明细与 SHA-256 锁校验 |
| **[OpenAPI 与契约说明](docs/api/README.md)** | 88 个写命令与 138 条 HTTP 路径速览、协议约束、OpenAPI 导出与客户端契约同步入口 |
| **[本地开发与三层测试金字塔](docs/development/01-local-dev-and-testing.md)** | 工具链要求、一键启动与 `compose.yaml`、三层测试金字塔实操命令、OpenAPI 导出与客户端强类型同步、Git Worktree 协作规范 |
| **[生产部署与运维手册](docs/operations/01-production-deployment-and-runbook.md)** | 唯一生产 `Dockerfile` 与 `compose.prod.yaml`、生产环境变量与 3 类 PII 轮换、OSS 公私分桶与 CSP 策略、5 个后台任务运维、备份恢复与外部待验收清单 |
| **[权威文档总索引](docs/README.md)** | 全部核心权威文档、门禁锁定契约（`docs/api/`、`docs/sdd/`）、产品现状与历史归档导航 |
| **[技术债与架构瘦身总台账](PONYTAIL-DEBT.md)** | `#823`–`#860` 架构瘦身与工业库收口清偿台账、有意有界妥协（`shortcut:`）、反过度工程红线与并行工作树调度规范 |
| **[产品现状与试点规划](docs/product/00-产品现状与规划.md)** | 业务现状、试点路线、[老板需求确认清单](docs/product/01-老板需求确认清单.md) 与 [第一阶段试点方案草案](docs/product/02-第一阶段试点方案草案.md) |
| **[微信接入与资金边界](docs/微信接入与资金边界.md)** | `DIRECT` / `PARTNER` 候选适配、模拟器护栏、PC 商城支付边界与非收付通资金红线 |
| **[混合 B2B 双板块演示手册](docs/演示手册-混合B2B双板块.md)** | `python tools/run_demo.py` 四端分幕演示剧本 |
