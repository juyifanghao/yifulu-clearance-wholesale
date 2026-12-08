> **[历史快照 / 长期候选未签收]** 本文档为未签收的综合 B2B 长期候选设计稿，因只读生成目录 `docs/api/README.md` 存在路径引用而原位保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../README.md)。

> **2026-11-22 状态更正：** 本文是综合 B2B 的**候选设计**，不是当前已签收的开发范围。截至目前没有老板或业务方书面需求，当前优先级见 [产品现状与规划](../product/00-产品现状与规划.md)。文中的“已确认”“已冻结”仅表示当时整理的候选决策，实施前需重新确认。

# PR-00｜需求 → SDD → API → 领域 → 验收追踪矩阵（vNext 设计版）

> 范围：**设计交付、非实现验收**。产品规范以 [06 vNext PRD](06-b2b-p0-prd-vnext-dev-baseline.md) 为准，差异以 [04](../archive/baseline/04-v2.1-to-b2b-p0-delta-migration.md) 为准，执行计划以 [05](../archive/baseline/05-b2b-p0-implementation-migration-plan.md) 为准。旧代码版本 `main@7c618a3`；以下新增 API **均不在当前可执行路由中**。
>
> 具体候选接口见 [openapi-p0-vnext-proposal.json](../api/openapi-p0-vnext-proposal.json)；该文件 `version=0.0.0-pr00-proposal`、`x-implementation-status=proposal-only`，与 `docs/api/openapi.json` 的真实导出分离。先实现再更新导出物，不能反过来宣称 API 已存在。

## 1. 需求与契约对照

| 需求及冻结决策 | 受影响 SDD | 设计中的主要 API / 域命令 | 领域事实与关键不变量 | 责任 PR | PR-00 当前状态 |
|---|---|---|---|---|---|
| POS-001/POS-002 B / ORG-001～008 | 015、001、014 | `buyer.organization.create`、`buyer.organization.member.change` | BuyerRef/BuyerOrganization/Membership，个人与企业多组织隔离、动态撤权 | 01 | 设计，未实现 |
| ORG-PAY-001 B | 016、007 | 复用 `payment.create`，扩展买方/授权人/真实付款人事实 | 企业订单≠员工个人订单；微信原路退款 | 06 | 设计，未实现 |
| UNIT-001～008 B、QUANTITY-TECH-001 A | 015、004、005、006 | `cart.scope.change`，后续 `wholesale.*` 兼容升级 | SKU 数量精度 0～3、单价精度 6、固定换算、分币金额与退款守恒 | 02 | 设计，未实现 |
| PUBLIC/VERIFIED/INQUIRY、QUOTE-001 A | 015、003、004 | `offer.quote.request/issue/accept` | 报价单 1 SKU；未授权价不泄露、单次消费、版本/主体匹配 | 02/05 | 设计，未实现 |
| CART-001～008 A | 015、005、006 | `checkout.groups.preview`、`order.submission.create`、`GET /api/vnext/order-submissions/{id}` | 多商家拆单，组级幂等与部分失败恢复，一销售订单一卖家 | 05 | 设计，未实现 |
| CLEAR-SPLIT-001 B | 015、002、003 | `clearance.split-plan.create` | 父源资产量守恒、子 lot 不重叠、整包/拆售互斥、重新审核 | 03/04 | 设计，未实现 |
| FREIGHT-001 A | 015、005、006 | 复用/扩展 `checkout.groups.preview` | 首件/续件或首重/续重，按子订单独立运费；特殊货物未定价不能付款 | 02/05 | 设计，未实现 |
| BANK-001 B / BANK-HOLD-001 A | 016、007 | `bank.hold.start`、`bank.proof.submit`；现有 `bank.verify`需适配 | 自营两个工作日发起；按时凭证后最多两工作日银行核验；UNKNOWN 人工核实 | 06 | 设计，未实现 |
| ACCEPT-001 B / ACCEPT-TIME-001 A | 016、008、009 | `order.acceptance.confirm`、`GET /api/vnext/orders/{id}/acceptance`；内部 Worker 不公开暴露 | 标准商品全部证据+有效通知较晚时刻起七自然日；特殊商品人工；争议阻断 | 06 | 设计，未实现 |
| 第三方有效整单验收 +7 自然日结算 | 016、007、010 | `settlement.review`，授权定时任务与出站通道 | 接受事实≠资格≠已划款；延迟、争议冻结与幂等放款 | 07 | 设计，未实现 |
| FEE-001 A | 016、010 | 后续费用政策登记（仅财务/商家合同有权创建）；现草案不开放公众保存费率接口 | 自营无第三方佣金、第三方商品净实收为建议基数；费率/税基合同签收 | 07 | 设计，未实现 |
| P0 发票登记与交付 | 016、010 | `invoice.register`，后续作废/红冲另配审计命令 | 真实销售方开票、平台服务费独立开票、已作废记录不删历史 | 07 | 设计，未实现 |
| 可用性、三端流程 | 011、012、015、016 | 以上命令和读模型与三端页面关联 | 下单/报价/发货/验收可操作，断网/并发/重试/空态/权限都能正确反馈 | 08 | 设计，未实现 |

## 2. 新旧 API 兼容说明

**真实当前 API**：`docs/api/openapi.json` 由 `ApiSchemaExporter` 依据 `market-case/Commands.java` 和实际 `ApiRouter` 导出；如 `POST /api/commands/checkout.preview`、`order.place`、`bank.verify`、`GET /api/query` 等原接口仍以运行时代码为准。所有命令保留 Bearer、`Idempotency-Key`、`{requestId,data}` / `{requestId,code,message}`、资源作用域授权及不同请求指纹 409。

**未来提案（全部未实现）**：新命令的路径名与字段在实现 PR 确认；新接口应尽量附加，不无声破坏旧客户端。新增 `buyerRef` 在请求体仅用于明确目标作用域，**不能代替登录鉴权和会员关系核验**。数量和单价采用十进制字符串，金额仍为分 `int64`，每个 SKU 需服务端执行精度和转换校验。出站支付/人工核验并非普通用户 HTTP 命令。

**草案尚未完全覆盖但必需另补**：商品发布与运费模板维护、真实 WMS Port 协议、银行核验的具体兼容扩展、结算费率生效/签约、退款与发票红冲的所有写命令、买家通知渠道回执、开发工具和 PC 读模型。上述工作不能因为当前提案中没有路径就从 P0 删除；由 PR-02/03/06/07 补充并完成同版本 API 导出。

## 3. 存储设计与迁移验收入口

| 数据关系 | 一致性/唯一性要求 | 旧数据处理 |
|---|---|---|
| 采购组织及成员 | orgId+userId 唯一，版本递增、停用撤权即时生效 | 历史 `ownerId` 解释为 `PERSONAL`，不追溯改企业 |
| 商品 SKU/Offer | 同销售方 SKU 编码唯一、计量单位版本固定、价规版本可追踪 | 旧 `WholesaleOffer` 保留可读，订单价快照不可更改 |
| 源资产与子 lot | 同一真实资产一个权威来源，分配量/预占/成交守恒，回收资产必须可靠核实 | 旧 `ClearanceLot` 来源资产唯一约束保持，升级后兼容映射 |
| 组级订单提交 | buyerRef+idempotency+请求指纹唯一，分组成功部分可重放 | 旧单商家订单不加伪造的跨商家父资金单 |
| 银行核验与有效验收 | 银行真实流水唯一，验收事实单订单唯一当前版本，证据与通知可追溯 | 旧 `COMPLETED` 不直接回填 `effectiveAcceptedAt` |
| 结算账本和开票 | 订单+结算期+业务操作幂等、费率版本、退款回冲和变更留痕 | 已完成的历史账不得用新费率追溯扣款 |

## 4. 验收用例 ID（执行 PR 应补自动化）

- **V-ORG-01～04**：个人/企业 A/B 数据隔离，撤权生效，企业代付付款人真实归属。
- **V-UNIT-01～05**：0～3 位精度、6 位单价、单位换算、阶梯边界、分币及退款尾差守恒。
- **V-CLEAR-01～05**：两子 lot 并发抢占、整包/拆售互斥、修改重审、固定组合一次定价、未知外部库存不放货。
- **V-CART-01～05**：三个销售组分别结算、两组成功一组失败、同幂等键重复、无效组不丢项、跨组织拒绝。
- **V-BANK-01～06**：跨周末/节假日、两段保留、图片不等于到账、重复银行流水、UNKNOWN 人工流程、迟到款处理。
- **V-ACC-01～06**：分批交付、通知延迟、七自然日届满、特殊设备人工、争议阻断、重复 Worker 不重复验收。
- **V-SETTLE-01～06**：验收后七自然日、争议冻结、退款净实收及合同版本、无费率不扣佣、放款未知不重复转账、发票权限与红冲审计。
- **V-UI-01～04**：微信小程序三大采购路径、商家发货与报价、平台异常处理、浏览器+真机多角色与断网恢复。

## 5. PR-00 验收与 PR-01 开发准入

**PR-00 通过条件（当前仅文档自检）：**
- 有正式需求基线 06、差异 04、计划 05、领域设计 SDD-015、资金验收设计 SDD-016、增量 OpenAPI 提案及本追踪表；
- 所有新接口有清楚的 **proposal-only** 标识且不污染 `docs/api/openapi.json`；无假造运行结果；
- 关键不变量、权限/资金/库存一致性与未来测试编号清晰，生产未签收门禁可定位；
- 后续 PR 实施时按代码同步 API/SDD/表与测试，并对旧版 v2.1 的数据库迁移/验收逐项复跑。

**当前已完成：文档层级的需求与设计汇总。** **当前未完成：原有 Java 接口重构、数据库升级、真实 MySQL 测试、真机实付、合同签收与经营验收。** 不允许把文档 PR 当作已交付产品。
