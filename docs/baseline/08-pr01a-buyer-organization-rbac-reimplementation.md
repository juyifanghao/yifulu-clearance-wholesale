# PR-01-A｜采购组织与 RBAC 主线迁移记录

日期：2026-11-21

状态：代码已实现并通过本地核心验证；未合并、未执行真实 MySQL 和多角色浏览器 UAT

基线：`main@6cd37e7`

## 1. 迁移原因

原 PR #2 基于旧版 `QueryCases`，而最新主线已经拆分为：

- `QueryFacade`
- `ReadView`
- `ReadAccessPolicy`
- `ResourceQueryService`

旧分支同时落后主线并存在冲突，因此本批不直接合并 PR #2，而是保留其业务设计，在当前架构上重新落盘。

## 2. 本批支持范围

- 已登录用户可以创建企业或个体经营者采购组织；
- 新组织固定从 `UNVERIFIED` 状态开始，建档不代表认证通过；
- 组织所有人可以通过 `role.create` 创建 `BUYER_ORG` 作用域的自定义角色；
- 具有 `buyer.member.manage` 的组织所有人或成员可以通过 `role.binding` 添加、启用和撤销已注册用户；
- `GET /api/me` 返回当前用户拥有或有效加入的 `buyerOrganizations`；
- `GET /api/resources/buyerOrganizations/{id}` 仅向组织所有人或当前有效成员开放；
- `GET /api/query?view=roles&scope=buyerOrg&merchantId={orgId}` 与 `roleBindings` 按组织过滤；
- 组织角色权限修订号独立记录为 `BUYER_ORG:{orgId}`；
- 平台和商家的角色查询不会混入采购组织角色。

新增命令：

```text
POST /api/commands/buyer.organization.create
{
  "legalName": "某采购企业",
  "subjectType": "ENTERPRISE"
}
```

`subjectType` 当前支持：

- `ENTERPRISE`
- `SOLE_PROPRIETOR`

## 3. 明确未支持

- `Cart`、`CheckoutQuote`、`Quotation`、`TradeOrder`、`PaymentOrder` 仍以个人交易事实保存；
- 创建采购组织不代表可以以组织身份下单或代付；
- 没有企业认证审核、认证价准入、邀请流程或组织停用命令；
- 没有真实 MySQL 跨租户和并发验证；
- 没有采购端组织结构页面。

上述内容留给 PR-01-B 及后续批次，禁止把当前组织建档描述成完整企业采购闭环。

## 4. 权限与安全不变量

- 组织 ID 只是待核验作用域，不能代替登录会话和成员关系；
- `BUYER_ORG` 权限只允许 `buyer.*` 前缀；
- 组织所有人拥有全部受控 `buyer.*` 权限；
- 成员权限每次从有效 `RoleDefinition` 与 `RoleBinding` 实时解析；
- 撤销角色绑定后，组织资源读取和后续写入立即失效；
- 组织 A 的角色不能绑定到组织 B；
- 平台全局管理员不能通过通用角色资源路径读取采购组织角色；
- 同一组织角色码通过唯一认领防止并发重复；
- 组织创建命令沿用 Idempotency-Key 和请求指纹冲突检查；
- 新建组织不会自动变为 `VERIFIED`。

## 5. 数据与兼容

- `BuyerOrganization` 已注册到 `AggregateTypes`，可在 File 存储中重载；
- 没有修改既有数据库迁移；
- 现有 `PLATFORM` 和 `MERCHANT` 权限修订键保持不变；
- 既有个人账号、商家成员和平台角色继续兼容；
- 本批没有向交易历史写入或回填 `BuyerRef`。

## 6. 已执行验证

```text
python tools/verify.py
```

结果：

- Java 生产源码：`100`
- Core 行为测试：`125/125`
- WeChat 协议测试：`19/19`
- 实际 HTTP/进程重启：`38/38`
- 客户端契约：`18/18`
- 静态交付一致性：`74/74`
- Core + WeChat 总通过：`144`
- OpenAPI：`53` 条命令、`77` 条路径、`61` 个 schema

新增反例与恢复测试：

- T200 新组织默认未认证；
- T201 组织角色只影响目标组织；
- T202 撤销成员后立即失去读取权限；
- T203 跨组织创建/绑定、越域权限和重复角色码均被拒绝；
- T204 组织创建幂等，且 `BuyerRef` 不能冒用他人或外部组织；
- T205 平台管理员不能读取采购组织角色，查询结果按组织隔离；
- T206 组织数据可跨 File 存储重启恢复；
- T207 新命令可通过真实 `ApiRouter` HTTP 路由调用；
- T208 并发创建同组织同角色码只有一个成功；
- T209 并发绑定同一组织角色不会产生重复成员关系。

未执行：

- 真实 MySQL 迁移/并发；
- Maven/Spring Boot 完整构建；
- 多角色浏览器 UAT；
- 小程序真机；
- 真实支付或结算。

## 7. 下一批 PR-01-B

1. 为 Cart、Quotation、CheckoutQuote、TradeOrder、PaymentOrder 增加不可歧义 `BuyerRef`；
2. 历史个人交易保持 `PERSONAL` 兼容，不追溯改成企业订单；
3. 订单创建、支付、售后、开票和查询的每个入口重新校验组织成员和业务权限；
4. 区分采购组织、执行员工、付款授权人与真实渠道付款人；
5. 使用隔离 MySQL 测试组织 A/B、撤权竞争、幂等重放和旧数据迁移后再继续报价与拆单。
