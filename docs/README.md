# 聚方好货（原易富路）B2B 平台权威文档总索引（`docs/`）

> **阅读原则**：本仓库已以最新的**三页核心工程文档**（架构全景、本地开发与测试金字塔、生产部署与运维手册）作为技术权威单一事实源（Single Source of Truth），配合产品规划、领域基线及受自动化门禁锁定的 `docs/api/` 导出契约与 `docs/sdd/SDD-000`～`017` 专项规范。已被新版替代的早期架构/运维文档均在顶部加注 `历史快照 / 已被新版文档取代` 横幅并保留路径防断链，早期阶段归档位于 [docs/archive/](archive/README.md)。如旧文档与现行权威文档或源码冲突，一律以**本页列出的现行权威文档 + 实时源码与 OpenAPI 导出**为准。
>
> **当前实测基线（`main @ 94013507`，2026-12-31）**：品牌已统一至**聚方好货**（单一事实源 [brand.config.json](../brand.config.json)，小程序正式 AppID `wxf04b0b4fd86b4a1c`，生产域名 `https://mall.juyifanghao.com`）· 七模块 DDD（Spring Boot `3.5.16` / JDK 17 / MyBatis `3.0.4` 全仓 **41 份标准分域 XML**，0 `*SqlProvider` / 0 注解 SQL + `EXPLAIN` 门禁）· `db/migration-v2/V1__baseline.sql` + `V2–V12`（**44 张业务表**：V1 42 表 + V8 云端地址簿/收藏 2 表 + V9 `ngram FULLTEXT` 索引 + V10 用户手机号密文列 + V11 清仓瑕疵热点与资产分摊 + V12 虚拟列与覆盖索引，后续演进自 `V13+` 起步；**3 类 7 表 7 列 PII 加密**）· `docs/api/openapi.json`（**88 个写命令 / 138 条路径 / 248 个 Schema**）· `market-trigger/http/` **18 个原生 `@RestController`** + `market-trigger/job/` **5 个调度组件**（4 个 `@Scheduled` + 1 个心跳组件）· React `19.3.1` / Vite `8.3.8` / TypeScript `7.0.2` / Antd `6.7.3` / Tailwind `4.3.5` 双宿主物理隔离（**98 个测试文件**）+ **17 页旗舰版原生微信小程序**（TDesign `1.9.4`，5 主 Tab + 3 分包）。
>
> **工程与上线进度声明**：`#612`–`#860`（二期市场能力 `V2–V7`、P0 上线硬阻断 `#723` `c66d1ed0`、云端地址簿/收藏 `V8`、目录 `ngram FULLTEXT` 检索 `V9`、用户手机号密文列 `V10`、小程序旗舰 2.0 重构与 `V11` 后端 CQRS `#797`–`#801`、Web 四端 10 幕演练止血 `#802`–`#803`、正式域名/PNG 真机图标/品牌印章 Logo `#804`–`#807`、全仓微文案脱水 `#809`、PC 商城与小程序两轮精修 `#812`–`#822`（其中 **`#813` 已从小程序 UI 移除收费 `open-type="getPhoneNumber"` 按钮**，改为 `wx.login` 一点即登 + 地址簿维护联系电话，后端 `V10` 与 `POST /api/auth/wechat-phone` 保留）、架构瘦身与分布式加固 `#823`–`#835`、全栈零资源性能优化 `#840`–`#850`（`V12` 虚拟列与覆盖索引、MyBatis 预编译 Record 映射、Caffeine+Redisson L1/L2 两级缓存及 Pub/Sub 失效总线）、`#851` `ws 8.23.4` 漏洞修复，以及 `#852`–`#860` 两轮纯 JDK / 基础设施组件工业库收口：`ExplainJsonParser` → Jackson、`StructuredJsonLogger` → `LogRedactor`、`LocalBlobStore` JUL 归零、`RestoreIntegrityVerifier` → `JSqlParser 5.4` + Jackson、`TrustedProxyResolver` → `seancfoley:ipaddress 5.6.2`、`LruRateLimiter` → `Bucket4j 8.24.0` + `Caffeine`、`HistoricalSnapshot` → Caffeine 弱键同步缓存、`Delivery` 去 `ThreadLocal` 构造开关与去冗余反射、`MarketAsyncConfig` Spring 托管优雅停机异步线程池、`Resilience4j 2.4.0` 三域独立熔断与单层抖动死锁重试、`Argon2id` 登录无感口令升级与 `WechatV3Gateway` `/v3/certificates` 动态平台证书自动轮换）均已合入 `main`。**阿里云单机生产环境（`https://mall.juyifanghao.com`）已上线运行最新代码，真机微信小程序 `0.01 元` 微信支付 + 原路退款真钱闭环（`live / real funds`）、生产加密备份与隔离库恢复演练均已实测通过，小程序 `v1.0.3` 已上传微信后台**；当前仅待管局「小程序 ICP 备案」过审提审、老板书面签收 D1–D9 与录入首批真实商品即可正式营业。

---

## 一、快速导航：按角色从这里开始

| 我想做什么 | 先看这 1～2 份权威文档 |
|---|---|
| **快速上手项目定位、模块结构与常用命令** | [仓库总览 README](../README.md) |
| **理解七模块 DDD 架构、44 表基线（V1–V12）、真 CQRS、7 项 P0/P1 防线与三端前端架构** | [七模块 DDD 全景架构](architecture/01-ddd-7module-architecture.md) + [db/migration-v2/README.md](../db/migration-v2/README.md) |
| **配置本地环境、一键启动与执行三层测试金字塔 / OpenAPI 同步** | [本地开发与三层测试金字塔](development/01-local-dev-and-testing.md) |
| **准备生产部署、环境变量核查、OSS 公私分桶、PII 轮换与日常运维** | [生产部署与运维手册](operations/01-production-deployment-and-runbook.md) + [微信接入与资金边界](微信接入与资金边界.md) |
| **查询已上线的 88 个写命令与 138 条 HTTP 契约** | [API 契约说明](api/README.md) + [openapi.json](api/openapi.json) + [command-registry.json](api/command-registry.json) |
| **了解产品现状、未拍板边界、第一阶段试点与二/三阶段市场演进** | [产品现状与规划](product/00-产品现状与规划.md) → [老板需求确认清单](product/01-老板需求确认清单.md) → [第一阶段试点方案草案](product/02-第一阶段试点方案草案.md) → [第二阶段市场能力与差异化演进规划](product/03-第二阶段市场能力与差异化演进规划.md) |
| **演示四端完整闭环** | [混合 B2B 双板块演示手册](演示手册-混合B2B双板块.md) |
| **查看技术债清偿进展、有界妥协与并行工作树规范** | [技术债与架构瘦身总台账](../PONYTAIL-DEBT.md) |

---

## 二、核心权威文档全景

### 1. 核心工程三部曲（架构 / 开发 / 运维）

| # | 文档 | 职责与核心内容 |
|---:|---|---|
| 1 | **[architecture/01-ddd-7module-architecture.md](architecture/01-ddd-7module-architecture.md)** | **七模块 DDD 全景架构**：七模块编译边界与 39 条 ArchUnit 强守卫、44 表 `V1__baseline.sql` 与 `V2–V12` 增量演化及 ER 概览、3 类强敏感字段加密（7 表 7 列）、真 CQRS 投影与六大子表真 Diff 更新、7 项 P0/P1 并发与稳定性防线、Web 双宿主隔离与 17 页小程序统一架构 |
| 2 | **[development/01-local-dev-and-testing.md](development/01-local-dev-and-testing.md)** | **本地开发与三层测试金字塔**：JDK 17 / Maven / MySQL 8.4 / Node / Python / Playwright 环境准备、`run_demo.py` / `run_local.py` / `compose.yaml` 一键启动、Layer 1–3 测试金字塔（含 5 条 Playwright 黄金主链路）、OpenAPI 导出与客户端契约同步、Git Worktree 与 `pre_pr_check.py` 协作流程 |
| 3 | **[operations/01-production-deployment-and-runbook.md](operations/01-production-deployment-and-runbook.md)** | **生产部署与运维手册**：唯一生产 `Dockerfile` 与 `compose.prod.yaml`、数据库/RDS TDE 与 3 类 PII 在线轮换、OSS 公私双桶与严格 CSP 策略、微信 APIv3 与 PC 商城支付边界、5 个后台任务与租约围栏运维、`check_prod_env.py` 预检、加密备份恢复、应急回滚与外部待验收清单 |

### 2. 总览、产品规划与演示交付

| # | 文档 | 职责与当前状态 |
|---:|---|---|
| 4 | [docs/README.md](README.md) | **唯一文档权威总入口**与归档导航（本文档） |
| 5 | [product/00-产品现状与规划.md](product/00-产品现状与规划.md) | 产品方向、能力盘点与试点推进路线（尚未由业务方书面签收） |
| 6 | [product/01-老板需求确认清单.md](product/01-老板需求确认清单.md) | 业务拍板会待确认问题（Q1–Q5、P1–P11），结论须记确认人与日期 |
| 7 | [product/02-第一阶段试点方案草案.md](product/02-第一阶段试点方案草案.md) | 公司自营试点（Mode-A）范围拆解与决策台账（D1–D9） |
| 8 | [product/03-第二阶段市场能力与差异化演进规划.md](product/03-第二阶段市场能力与差异化演进规划.md) | **二/三阶段产品路线图（01–26）**：第一阶段交易可信加固、整批清仓部分赔付、六模运费、多商家开票、个人购买消保边界与“我要清仓”库存处置中心 |
| 9 | [微信接入与资金边界.md](微信接入与资金边界.md) | 微信登录、APIv3 `DIRECT`/`PARTNER` 候选适配、模拟器护栏与非收付通资金红线 |
| 10 | [演示手册-混合B2B双板块.md](演示手册-混合B2B双板块.md) | `python tools/run_demo.py` 一键演示与四端分幕剧本 |

### 3. 领域基线与 SDD 索引

| # | 文档 | 职责与当前状态 |
|---:|---|---|
| 11 | [01-产品PRD-v1.1-工程评审修订版.md](01-产品PRD-v1.1-工程评审修订版.md) | 业务内核对应的工程评审版 PRD v1.1（非业务书面签收文件） |
| 12 | [02-四色建模与DDD确认-v1.1.md](02-四色建模与DDD确认-v1.1.md) | 四条核心业务链路（配合 `docs/diagrams/01`～`04.mmd`）、状态机与不变量 |
| 13 | [04-需求实现验收追踪矩阵.md](04-需求实现验收追踪矩阵.md) | FR/AC → SDD → 代码 → 验证状态追踪表（显式保留外部待验缺口） |
| 14 | [sdd/README.md](sdd/README.md) | SDD 专项工程契约总索引（导航下述门禁锁定的 18 份 SDD 规范：`SDD-000`～`017`） |
| 15 | [技术债与架构瘦身总台账](../PONYTAIL-DEBT.md) | `#823`–`#860` 瘦身与工业库收口清偿结果、有意有界妥协（`shortcut:`）、反过度工程红线与并行调度规范 |

---

## 三、机器门禁锁定的契约与专项规范（原位保留）

以下目录受仓库自动化脚本与 CI 门禁校验保护，严禁手工改写或破坏相对路径：

- **自动导出 API 契约（`docs/api/`）**：[api/README.md](api/README.md)、[api/openapi.json](api/openapi.json)（88 个写命令 / 138 条路径 / 248 个 Schema）、[api/command-registry.json](api/command-registry.json)（88 个写命令）、[api/read-visibility.md](api/read-visibility.md)、[api/request-contracts.md](api/request-contracts.md)。由 Maven `OpenApiExportRunnerTest` 自动导出，禁止手工编辑 JSON。
- **专项系统设计文档（`docs/sdd/SDD-000`～`SDD-017`）**：共 18 份连续编号规范。其中 `SDD-000`～`014` 为核心工程契约；[SDD-017](sdd/SDD-017-第二阶段清仓部分赔付多模运费商家开票与个人购买规范-vNext.md) 的 Slice-2A～2D 已随 `#612`–`#703`（`V2–V7`）落地 `main`，而 [SDD-015](sdd/SDD-015-综合B2B领域边界与数据迁移-vNext.md)、[SDD-016](sdd/SDD-016-P0付款验收结算与费用契约-vNext.md) 及 Slice-3A 仍为后续阶段候选演进规范，须按拍板切片推进。
- **只读引用保留的 vNext 候选设计（`docs/baseline/06`～`07`）**：[06-b2b-p0-prd-vnext-dev-baseline.md](baseline/06-b2b-p0-prd-vnext-dev-baseline.md) 与 [07-pr00-requirements-interfaces-domain-acceptance-matrix.md](baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md) 因 `docs/api/README.md` 存在直接相对链接而原位保留，顶部已标注历史快照。

---

## 四、已被新版取代的旧版工程文档（已加注历史横幅）

为保持全仓历史链接 100% 有效，以下 5 份旧版架构/运维文档原位保留并在顶部添加了明显的历史快照横幅，请优先阅读对应新版权威文档：

| 旧版文档（历史快照） | 替代新版权威文档 |
|---|---|
| [architecture/01-backend-relational-v2.md](architecture/01-backend-relational-v2.md) | [architecture/01-ddd-7module-architecture.md](architecture/01-ddd-7module-architecture.md) |
| [architecture/02-frontend-design-tokens.md](architecture/02-frontend-design-tokens.md) | [architecture/01-ddd-7module-architecture.md](architecture/01-ddd-7module-architecture.md) |
| [architecture/03-specs-gates-and-performance.md](architecture/03-specs-gates-and-performance.md) | [development/01-local-dev-and-testing.md](development/01-local-dev-and-testing.md) · [architecture/01-ddd-7module-architecture.md](architecture/01-ddd-7module-architecture.md) |
| [operations/01-aliyun-production-deployment.md](operations/01-aliyun-production-deployment.md) | [operations/01-production-deployment-and-runbook.md](operations/01-production-deployment-and-runbook.md) |
| [operations/02-runbook-and-verification.md](operations/02-runbook-and-verification.md) | [operations/01-production-deployment-and-runbook.md](operations/01-production-deployment-and-runbook.md) · [development/01-local-dev-and-testing.md](development/01-local-dev-and-testing.md) |

此外，早期阶段快照、草案、审计与复盘档案统一归档于 [docs/archive/](archive/README.md)（零审计历史删除）。

---

## 五、常用术语防混淆对照

| 易混称呼 | 权威对应 |
|---|---|
| 商家工作台 | `/console/#merchant`，千牛橙 `#ff5000`，面向销售主体（`SELF_OPERATED` / `FACTORY` / `MERCHANT`） |
| 合作代发供应商门户 | `/console/#supplier`，千牛橙 `#ff5000`，面向自营一件代发合作厂（`Supplier`），脱敏隔离原始售价与非本厂订单 |
| 平台治理与财务后台 | `/console/#platform`，飞书蓝 `#2563eb`，面向平台审核、财务双人复核与系统巡检 |
| PC 买家商城 | `/`（`#market`），`StorefrontHost` 纯 Tailwind v4 + Base UI 独立物理分包（首屏 0 KB `antd`；`BuyerOrderCard` 已通过 `React.lazy` 懒加载 `OrderProcurementDocumentModal`，仅在查看《采购订单确认单》时按需拉入对应 chunk；已支持 PC 微信 Native 扫码支付、账密安全绑定/改密及整批清仓部分子资产退赔发起） |
| 现行唯一数据库基线 | `STORE_BACKEND=mysql-v2`，[db/migration-v2/V1__baseline.sql](../db/migration-v2/V1__baseline.sql) + `V2–V12`（44 张业务表 + 极简静态 RBAC `user_role` + RDS TDE + 3 类 7 表 7 列应用层加密 + `ngram FULLTEXT` 检索 + `V12` 虚拟列与覆盖索引） |
| `PR-00`～`PR-08` / vNext | 见 `docs/archive/baseline/04～05`、`docs/baseline/06～07` 及 `SDD-015`/`016`（长期候选设计，未签收前禁止擅自实现） |
