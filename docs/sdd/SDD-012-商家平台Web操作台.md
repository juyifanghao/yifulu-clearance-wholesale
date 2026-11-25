# SDD-012｜商家平台Web操作台

**基线**：PRD v1.1 / 四色模型 v1.1 / v2.1 实现（2026-11-25 同步至 `main@b5acd6b`）。**需求**：FR-004/005/008/016～019; AC-05/24/27。

## 1. 用例目标与入口
统一 React/Vite Web SPA（`clients/admin-web`，构建输出至 `market-app/src/main/resources/static/console/`），按 URL Hash 与动态权限提供 **PC 买家商城（`/` / `#market`）、商家工作台（`#merchant`）、合作代发供应商门户（`#supplier`）与平台运营财务后台（`#platform`）**，沿统一接口完成核心动作，提供可读错误与审计留痕。历史原型 `merchant.html` / `platform.html` 已移至 `tools/legacy-operator/`，不随应用发布。

## 2. 发起者、权限与前置条件
Web 菜单按 `/api/me` 返回的受控权限码与角色作用域辅助隐藏；后端始终在事务内复查。客户端仅保存会话令牌与非权威草稿（如本地地址簿缓存），不用作交易、价格或权限权威账本。

## 3. 命令、参数及页面契约
- `#market`：免登录浏览双板块、多规格原子批量加购、结算预览与变价二次确认、订单/询盘/售后/自营电子发票。
- `#merchant`：商家入驻、商品发布/调价、清仓报价、快递发货与 8 位自提码单步核查、库存、代发供应商与对账导出、售后与成员权限。
- `#supplier`：合作代发供应商隔离派单、分批录单发货与对账 CSV 导出。
- `#platform`：商家与商品审核、动态 RBAC 授权、银行水单核验、异常单处置、退款、渠道对账、自营 PDF 电子发票开具与红冲、微信发货同步重试与审计日志。

具体 JSON 字段、必填性和嵌套结构见同包 `docs/api/openapi.json`，由实际 Java record 和路由注册表导出；单位是“销售单位整数”和“人民币分”，时间 ISO-8601 UTC。不能使用旧 v1.7 同编号 SDD 代替本文件。

## 4. 聚合、规则与状态
页面是读模型和命令适配器，不能修改聚合 JSON 直接保存。

**不可破坏的不变量**：遵循严格 CSP（零内联脚本/样式），CSV 导出做公式注入转义；财务确认必须填写真实引用；生产模式（`LIVE_MODE=true`）严格禁用测试支付与沙箱模拟按钮。

## 5. 强一致范围、事件与失败恢复
所有修改走 `/api/commands` 与幂等键；网络失败允许同键重试，不能无条件连续提交新 key。请求切换作用域时通过请求代次隔离防止慢响应串台。

命令成功之后才产生提交后的事实与只读投影。业务事件实现位于以下 Case，通过 `CaseSupport` 写 Audit/Outbox；失败不发布“成功”事件。查阅单个聚合的 `state` 字段而非推断前端标签等于资金到账。

## 6. 实现、负向测试与UI出口
**代码定位**：`clients/admin-web/`（权威源码）→ `python tools/build_console.py` → `market-app/src/main/resources/static/console/`（生成产物，不入库） / `ApiRouter`。

**验证定位**：`oxlint --deny-warnings` + `tsc -b` + `client-verification.cjs`（40 项含 `C040` 双向命令覆盖）+ `http_acceptance.py`（71 项）+ 无头 Chrome Playwright 四角色行为 E2E `live-behavioral-e2e.cjs`（9 项 `B001–B009`，基于本地 `LocalServer` + `FileUnitOfWork`）；生产 Spring+MySQL 环境浏览器验收与人工视觉 UAT 仍需独立执行。

**页面及业务验收**：审查员与财务需不同账户验证职责分离（Maker-Checker）；PC 端生产态微信 Native 扫码支付与服务端跨端地址簿仍在上线差距清单中。

## 7. 统一事务、错误与可观测契约

- 写请求携带 `Idempotency-Key`（限定单用户/单命令），保存规范化body指纹。同键异内容409；权限撤销优先于回执复用。
- `actorId` 来自认证会话；请求中的merchantId/orderId只是定位，不能证明归属。查询亦有范围过滤。
- 规范化响应：`{requestId,data}`；错误`{requestId,code,message}`。401登录无效，403无权限，404隐去无权资源，409版本/幂等/库存冲突，422规则拒绝，503通道未配置，500内部故障不回传敏感堆栈。
- 数据对象写入、唯一索引、命令回执、Audit和Outbox由同一个 `UnitOfWork`提交；领域不可直接调用远程HTTP。
- 聚合持久化传旧expectedVersion与明确新version；测试覆盖同用例多次行为引起的版本跳跃。MySQL真实执行结果单列，不能由File/Memory推断。
- 所有时间使用注入Clock；金额整数分；幂等判断不以浏览器按钮禁用作为保障。

## 8. 存储与恢复

首期适配使用统一`aggregate_snapshot(aggregate_type,id,owner_id,merchant_id,state,version,payload)`和`unique_claim(scope,claim_key,aggregate_id)`，不是另外给每个模块制造虚假的完整关系表。类型注册、序列化、查询范围和CAS均有代码。业务的规范化索引/报表、迁移兼容、连接池与热点性能仍须MySQL验收，不承诺大规模容量。

新增失败可回滚；外部资金请求失败则保存意图并查原请求单号。不可用“重试创建新单”掩盖未知响应。受控失败保留审计；非业务异常只向客户端返回requestId。

## 9. 研发与验收状态

本SDD与随包实现/自动测试逐项映射，不是独立第三方审计结论。完成条件分为“规则与代码已交付”“本地已执行”“真实环境待验”，见`docs/04-需求实现验收追踪矩阵.md`与`verification/results/`。资金、品类、隐私上线政策不得由本次工程复审替经营方签字。
