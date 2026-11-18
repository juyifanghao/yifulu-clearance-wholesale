# SDD-014｜动态 RBAC 与数据作用域（实施版）

## 1. 目标

在平台工作台和商家工作台共用代码的前提下，建立服务端可复核的权限目录、角色组合和数据作用域。前端菜单只负责减少误操作，不能承担授权责任。

本轮先落地受控权限目录与现有平台角色/商家成员权限的统一映射，并增加 `RoleDefinition`、`RoleBinding` 两类持久化聚合；权限码本身仍由代码目录约束，后续再补独立的 `RolePermission` 和 `DataScope` 表以支持更大规模的管理查询。

## 2. 不变量

- 权限码必须来自 `PermissionCatalog`，不能由前端或数据库管理员创建可执行的新权限。
- `ADMIN` 可以管理平台角色，但不能通过商家成员关系获得平台审核身份。
- 商家负责人只能管理自己的商家成员；成员只能访问当前商家资源。
- 平台审核员不能审核自己作为成员的商家。
- 用户被禁用或撤权后，下一次请求重新读取权威权限，不依赖旧菜单缓存。
- 查询作用域和写入作用域都由服务端检查；返回 404 隐藏无权资源，写入无权操作返回 403。

## 3. 权限目录

权限目录位于 `market-domain/.../identity/PermissionCatalog.java`，分为：

- 平台：商家审核、清仓审核、批发审核、订单监管、资金核验、售后仲裁、角色管理。
- 商家：清仓发布、批发发布、库存调整、询价报价、订单发货、自提核销、售后处理、员工管理。

现有 `REVIEWER`、`FINANCE`、`SUPPORT`、`CATALOG`、`FULFILLMENT`、`AFTERSALES` 角色继续兼容；它们只映射到受控权限集合。

## 4. 数据模型演进

当前聚合和下一步数据库表：

```text
auth_role(id, scope_type, scope_id, code, name, enabled, version)
auth_permission(code, resource, operation, risk_level)
auth_role_permission(role_id, permission_code)
auth_user_role(user_id, role_id, scope_type, scope_id, version)
auth_data_scope(role_id, scope_type, scope_id, owner_mode)
auth_revision(scope_type, scope_id, revision)
```

当前可用命令：`role.create`、`role.update`、`role.binding`、`platform.userStatus`。平台角色与账户启停只能由 `ADMIN` 管理，商家角色只能由商家负责人或被授予 `merchant.staff.manage` 的成员管理；平台合规审计日志通过 `platform.audit.read` 授权只读访问。

权限码由代码注册，数据库只保存启用状态、角色组合、作用域及单调递增的 `PermissionRevision` 修订号。菜单表只引用受控 `routeKey`，不能通过数据库注入前端脚本或后端命令。

## 5. 请求鉴权顺序

```text
校验 Bearer 会话（未登录/伪造头 → 401）
→ 读取用户状态（已禁用 → 403 ACCOUNT_DISABLED）
→ 构建无状态 AccessContext（WorkspaceType + MerchantScope + PermissionRevision）
→ 检查目标操作权限码
→ 检查资源 merchantId / ownerId / 自审回避
→ 执行领域 Case
→ 审计、PermissionRevision 与 Outbox 同事务提交
```

## 6. 缓存与立即生效

每次权限、成员或账号状态发生变更时，在同事务内递增对应作用域（`PLATFORM` 或 `MERCHANT:{id}`）的 `PermissionRevision`（`/api/me` 同步返回 `platformRevision` 与各商家 `revision`）。高风险操作（审核、资金核验、退款仲裁、角色授权）始终由服务端实时复核权威存储。

## 7. 验收

- 未登录或仅传伪造 `X-User-Id` / `X-Role` / `X-Workspace` 头访问受保护接口返回 401；账号被禁用后旧会话立即返回 403（`ACCOUNT_DISABLED`）。
- 商家 A 成员读取商家 B 订单或库存返回 404（列表查询返回 403）。
- 商家成员访问平台审核接口返回 403；单点授权成员越权访问本商家其他写命令返回 403。
- 平台审核员审核自己所属商家（含静态成员与动态 `RoleBinding` 成员）返回 `SELF_APPROVAL_FORBIDDEN`。
- 撤销成员绑定或停用角色定义后，旧页面按钮可能仍存在，但提交接口与 `/api/me` 立即反映新权限并拒绝越权调用。
- 角色权限集合包含未知权限码或跨 `PLATFORM`/`MERCHANT` 作用域混用时，角色保存失败。
- 平台角色、多个商家成员角色和普通买家身份在同一账号上可经 `AccessContext` 并存，但作用域绝不串联。
- 自动化回归：`T092`～`T102`（见 `CoreVerification.java`）。
