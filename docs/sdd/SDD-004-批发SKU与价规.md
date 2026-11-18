# SDD-004｜批发SKU与价规

**基线**：PRD v1.1 / 四色模型 v1.1 / v2.0候选实现。**需求**：FR-008,FR-009; AC-11/12/15。

## 1. 用例目标与入口
可持续供货SKU、起批步进、阶梯价及上架审核。

## 2. 发起者、权限与前置条件
商家CATALOG管理；REVIEWER独立审；普通买家无需企业资格。

## 3. 命令、参数及页面契约
wholesale.create/revise/reprice；listing.review/suspend/resubmit；inventory.adjust。

具体JSON字段、必填性和嵌套结构见同包`docs/api/openapi.json`，由实际Java record和路由注册表导出；单位是“销售单位整数”和“人民币分”，时间ISO-8601 UTC。不能使用旧v1.7同编号SDD代替本文件。

## 4. 聚合、规则与状态
WholesaleOffer / Listing / InventoryItem；spuId目前为分组引用，无独立完整SPU管理聚合。

**不可破坏的不变量**：q>=min且(q-min)%step=0；阶梯从1起且阈值递增价非递增。min1/step1验证49与50；min20/step10拒绝25。

## 5. 强一致范围、事件与失败恢复
改价强制下架重审、库存调整不能压到reserved以下；只有批发库存允许普通补货。新版本回执使旧CheckoutQuote失效。

命令成功之后才产生提交后的事实与只读投影。业务事件实现位于以下Case，通过CaseSupport写Audit/Outbox；失败不发布“成功”事件。查阅单个聚合的state字段而非推断前端标签等于资金到账。

## 6. 实现、负向测试与UI出口
**代码定位**：WholesaleOffer / CatalogCases.reprice / CheckoutCases。

**验证定位**：T024/026/027/038/084；H020/021。MySQL库存并发见M006。

**页面及业务验收**：SKU选择页同时显示起批、步进和各档价格，不展示客户端计算的折扣为权威价格。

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
