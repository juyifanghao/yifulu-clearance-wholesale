# 通用读接口的许可矩阵

`GET /api/query` 按下表选择列表范围。商家和平台列中的权限简称分别带 `merchant.` 和 `platform.` 前缀，逗号表示满足其中之一。带完整前缀的单元格表示该视图优先检查固定权限，与传入 scope 无关。所有路径均要求账号有效。判断顺序见 `ReadAccessPolicy.listScope`，行过滤与字段投影见 `ResourceQueryService` 和 `ReadContracts`。

| view | 买家 / 默认 | 商家 | 平台 | 供应商 |
| --- | --- | --- | --- | --- |
| orders | 本人 | order.read, order.ship, pickup.verify | order.read, aftersales.decide, payment.verify | 拒绝 |
| merchants | platform.merchant.review | platform.merchant.review | platform.merchant.review | platform.merchant.review |
| storefronts | 拒绝 | shop.edit, staff.manage | merchant.review | 拒绝 |
| pickupPoints | 拒绝 | shop.edit, order.read, order.ship, pickup.verify, staff.manage | merchant.review, order.read, catalog.manage | 拒绝 |
| suppliers | 拒绝 | staff.manage, order.read, order.ship, wholesale.create, wholesale.edit, clearance.create, clearance.edit | merchant.review, order.read, reconciliation.read | 拒绝 |
| categories | platform.catalog.manage | platform.catalog.manage | platform.catalog.manage | platform.catalog.manage |
| reviews | 拒绝 | clearance.create, clearance.edit, wholesale.create, wholesale.edit, shop.edit, staff.manage | merchant.review, clearance.review, wholesale.review, audit.read | 拒绝 |
| roles | 拒绝 | staff.manage | role.manage | 拒绝 |
| roleBindings | 拒绝 | staff.manage | role.manage | 拒绝 |
| listings | 拒绝 | clearance.create, clearance.edit, wholesale.create, wholesale.edit, inventory.read | clearance.review, wholesale.review, catalog.manage | 拒绝 |
| lots | 拒绝 | clearance.create, clearance.edit, inventory.read | clearance.review, catalog.manage | 拒绝 |
| offers | 拒绝 | wholesale.create, wholesale.edit, inventory.read | wholesale.review, catalog.manage | 拒绝 |
| mixed | 拒绝 | wholesale.create, wholesale.edit, inventory.read | wholesale.review, catalog.manage | 拒绝 |
| inventory | 拒绝 | inventory.read, inventory.adjust | 拒绝 | 拒绝 |
| quotes | 本人 | quote.read, quote.reply | 拒绝 | 拒绝 |
| appointments | 本人 | quote.read, quote.reply | 拒绝 | 拒绝 |
| payments | 本人 | aftersales.read, aftersales.review, refund.request | payment.verify, reconciliation.read | 拒绝 |
| vouchers | 本人 | 拒绝 | payment.verify, reconciliation.read | 拒绝 |
| refunds | 本人 | aftersales.read, aftersales.review, refund.request | payment.verify, reconciliation.read | 拒绝 |
| shipments | 本人 | order.read, order.ship, pickup.verify | order.read, aftersales.decide | 所属派单或包裹 |
| dispatches | 拒绝 | order.read, order.ship | order.read, reconciliation.read | 所属派单或包裹 |
| wechatShipping | 拒绝 | order.read, order.ship | payment.verify, order.read | 拒绝 |
| aftersales | 本人 | aftersales.read, aftersales.review, refund.request | aftersales.decide | 拒绝 |
| invoiceProfiles | 本人 | 拒绝 | 拒绝 | 本人 |
| invoices | 本人 | order.read | payment.verify, reconciliation.read | 拒绝 |
| reconciliation | platform.reconciliation.read | platform.reconciliation.read | platform.reconciliation.read | platform.reconciliation.read |
| inbox | 本人 | 本人 | 本人 | 本人 |
| audit | platform.audit.read | platform.audit.read | platform.audit.read | platform.audit.read |
| outbox | ADMIN | ADMIN | ADMIN | ADMIN |

普通商家分支按指定商家过滤。供应商派单和包裹分支要求指定供应商的有效成员资格，省略供应商时按当前有效成员关系列表过滤。平台商品列表按可审核场景过滤；平台自提点列表支持指定商家。公共商品目录、类目和店铺走各自的专用路由。异常 scope 值沿用既有分支顺序，不从此表推导新权限。

## 资源详情与行字段

`GET /api/resources/{view}/{id}` 按实际资源判断，没有 scope 参数。有效账号本人拥有的资源可以读取，但 suppliers、dispatches、reviews、reconciliation、audit、outbox、roles、roleBindings 排除这条捷径。ADMIN 可读详情。其余授权由 `ReadAccessPolicy.authorizeResource` 针对资源类型、所属商家及场景裁决。以下差异影响客户端。

- 商家详情允许目标商家有任一权限的成员读取。vouchers、reconciliation、inbox、audit、outbox 没有按商家权限读取详情的分支。角色和绑定按目标的实际作用域检查管理权限。
- 平台订单列表和非买家、非商家读者的订单详情按查询服务遮盖配送信息。获得商家订单权限、ADMIN 或平台对账权限会影响供应商成本可见性。买家订单 DTO 省略供应商字段；受限的平台订单仍沿用包含可空成本的行结构。多重身份按原查询分支选择。
- shipments 的平台列表还接受售后裁决权限，详情的平台分支要求订单读取权限。供应商只能读分配给自己的代发包裹和派单。供应商派单视图中的行成本可为 null。
- 商品详情的审核权限按实际场景判定。enrich 的库存要求 ADMIN 或当前商家的库存读/调整权限。报价的买家扩展只交付公开批次披露，售后的关联订单沿用查询服务对当前读者的处理。
- 写命令和专用路由的访问条件由 OpenAPI 中各操作的 `x-access` 描述；交易状态、独立审批和对象归属仍由对应 case 检查。角色权限集合、商品规格、行数量等字典保留业务键并约束值类型。协议验证无法据此证明某个运行时自定义角色持有哪些权限，也无法判定字符串内容（含历史快照和外部打印载荷）的业务含义。
