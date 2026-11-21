# PR-01 第一批｜采购企业组织与动态权限落地记录

> 参照 `main@94eb66f`（PR #1 已合并）。本批为 **真实实现：组织、角色、授权及查询**；不宣称企业采购车和订单交易已打通。与原 PR-01 全量目标的差距见末节。

## 已实现代码

| 层 | 文件 | 变化 |
|---|---|---|
| Domain | `identity/BuyerOrganization.java` | 新增独立采购组织实体；创建时 verificationStatus 固定 `UNVERIFIED`，不把建档等同于认证 |
| Domain | `identity/BuyerRef.java` | PERSONAL / ORGANIZATION 显式买方引用；组织权限由服务端按当前数据复核 |
| Domain | `PermissionCatalog.java`、`RoleDefinition.java`、`RoleBinding.java`、`PermissionRevision.java` | BUYER_ORG 作用域及 buyer.* 权限；平台/商家/采购组织相互隔离；采购组织权限修订 |
| Case | `AuthorizationCases.java`、`CaseSupport.java` | 创建采购企业、自定义角色、绑定/撤销成员、读写授权，角色码使用唯一认领防重复；每次重新加载有效绑定 |
| Case | `QueryCases.java` | `/api/me` 可见当前用户拥有或已授权的采购组织及本人角色权限；机构详情、采购机构角色列表有独立数据过滤 |
| Trigger | `ApiRouter.java`、`Commands.java` | 新增实际命令 `buyer.organization.create`，复用 `role.create/role.update/role.binding` 管理 BUYER_ORG |
| Persistence | `AggregateTypes.java` | 注册采购企业聚合；沿用 v2.1 `aggregate_snapshot/unique_claim` |
| Verification | `CoreVerification.java`、`.github/workflows/pr01-java-verification.yml` | T200～T205 验证权限边界；CI 用 Java 17 编译、运行回归并检查 API 导出与注册表 |
| API | `docs/api/openapi.json`、`command-registry.json` | 从现有命令模式补录新命令，并由 CI 对比真实生成结果 |

## 当前可实际调用

1. `POST /api/commands/buyer.organization.create`：携带 `Idempotency-Key` 和 Bearer，body `{"legalName":"某采购企业","subjectType":"ENTERPRISE"}`；也允许 `SOLE_PROPRIETOR`。返回 `UNVERIFIED` 的组织聚合。
2. `POST /api/commands/role.create`：`scopeType="BUYER_ORG"`、`scopeId=采购企业ID`、仅 `buyer.*` 权限；仅拥有 `buyer.role.manage` 的成员或组织所有人可创建。
3. `POST /api/commands/role.binding`：`scopeType="BUYER_ORG"`，`roleId` 必须来自同一采购组织，`enabled=true/false` 授权或撤销；需要 `buyer.member.manage`。
4. `GET /api/me`：新增 `buyerOrganizations` 列表，包含组织基础信息、本人角色、权限及修订号；不是登录后直接把角色权限混到个人身份中。
5. `GET /api/resources/buyerOrganizations/{orgId}`：只对当前组织的所有人或有效成员开放。
6. `GET /api/query?view=roles&scope=buyerOrg&merchantId={orgId}` 及 `view=roleBindings`：分别要求 `buyer.role.manage` / `buyer.member.manage`；结果按组织过滤，分页指针可能跨过属于其他组织的记录，客户端必须遵守 nextCursor。

现阶段加入组织通过**已注册用户 + 角色绑定**完成，因此 `RoleBinding` 兼任会员授权载体；尚未引入独立的邀请/入驻审批流。组织拥有者拥有本组织管理权限，但不会自动获取其他采购组织或商家权限。

## 权限与安全不变量

- 对组织 ID 的传参只是待核验作用域，不是鉴权凭证；前端自行切换企业不使其获得权限。
- 创建组织不会直接成为 VERIFIED；后续企业专享价必须有独立认证审核门禁。
- 组织 A 的角色不能绑定到组织 B；普通平台管理员不能隐式读取采购企业角色配置。
- 采购组织角色码由数据库唯一认领避免并发创建同码；修改角色/成员使本组织权限修订递增，所有写入先校验当前权限再判断幂等回执。
- 原 PLATFORM 与 MERCHANT 的 role/roleBinding 查询按作用域过滤，不能混出 BUYER_ORG 信息。
- 用户停用、角色停用、成员解绑后权限应从实时查询中失效；不允许旧客户端缓存代表新授权。

## 交付与测试状态

- 真实 Java 17 CI 使用 `python3 tools/verify.py`，覆盖 Core、Wechat 行为回归与新 T200～T205；`ApiSchemaExporter` 与提交的 JSON 契约做语义一致性比较。
- CI 使用 `MemoryUnitOfWork` / 部分文件持久化替身，**不能冒充 MySQL 并发、跨进程、多节点、企业付款或实际微信实付测试**。
- 该仓库已有旧的 `FILE_MANIFEST` / 静态交付报告，新增业务源码/命令应在下一轮正式交付报表工作中同步更新，不能用历史汇总冒充本轮最新用例数。

## 下一批 PR-01 必补的交易主体链路

本批**尚未**改变 `Cart`、`CheckoutQuote`、`TradeOrder`、`PaymentOrder` 的 `ownerId=userId` 旧个人交易语义；因此当前创建组织并不代表已经可以以组织身份下单。下一批应：
1. 为企业采购车/询报价/结算报价/订单持久化 `BuyerRef` 或等价不可歧义主体；旧个人数据保持只读兼容，不追溯改归属；
2. 从企业订单创建、取消、支付、售后、发票查询的每个入口重校验组织成员、具体业务权限和资源归属；严禁仅在 `checkout.preview` 校验一次；
3. 保持每订单单一卖方，企业代付区分 `buyerOrg`、创建人、付款授权人与实际微信渠道付款人；
4. 用真实 MySQL 的组织 A/B 跨租户查询、撤权竞争、幂等回放与旧数据迁移用例验证，再继续接入商品报价、跨商家自动拆单。

**合并建议：本 PR 作为 PR-01-A 身份/RBAC 基础能力独立评审；严禁把它称为 PR-01 完整企业采购交易闭环。**
