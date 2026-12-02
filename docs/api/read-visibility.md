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

## 逐路由执行证据

[机器可读覆盖表](response-coverage.csv) 的主键是 `kind, method, path, view`。表中有 73 项注册命令、32 条专用路由、29 个列表和 29 个详情。后两组分别展开同一个列表和详情入口，共对应 107 个 HTTP 操作。字段许可基线为 `e347345`。主体、授权源和模型列描述生产契约；每项动态断言另列测试 ID 和实际观测范围。

- `allowed_models` 引用 OpenAPI 的组件名，`inline:` 标识该操作成功信封的内联 `data` 结构。列表行列出 `items[]` 允许的模型。各响应码和媒体类型见 `success_formats`，包括面向同一已授权供应商对账报表的 CSV 分支。
- `first` 为成功首响；`replay` 为原请求回执重放（供应商业务单号及渠道通知按其业务身份识别重复）；`cross_role` 记录不同角色或业务关系的可见性；`cross_merchant` 要求有两个商家身份或已归属两个商家的资源；`revoked` 要求权限、绑定、账号或凭证变更后重新发起请求。普通同键测试只覆盖正常回执路径，异常回查的独立修复及其交错测试另见本页末节。
- `PASS:<ID>` 表示在生产路由上验证了 `observed_scope` 所列的数据或拒绝结果；一项字段断言只为所列场景提供证据。`STATUS:<ID>` 只为该维度的响应状态提供证据。重复请求两次均为 200 而未比较返回数据的测试也归入 STATUS。多个证据用竖线分隔。
- `NA:<原因>` 表示协议无此维度（如 GET 没有命令回执）。`GAP` 表示尚未关联到在本分支执行且足以核对该维度的 HTTP 测试。`case_witness` 提供已执行的用例层补充证据，单独计数。例如 T124 验证了供应商回传的重放、冲突、禁用和密钥撤销，T160 验证了财务双人复核。数据库锁调度、真实渠道、浏览器、自定义权限任意组合及业务字符串内容均超出本表的执行范围。

发票抬头保留 `e25b22d` 的权限差异。平台范围列表拒绝 ADMIN，ADMIN 可以按 ID 查看他人抬头，保存及删除仍要求抬头本人。商家商品列表的批发编辑权限允许读取 `_detail`，读取 `_inventory` 另需库存读、库存调整权限或 ADMIN。

专用路由的 32 行分别统计首响、回执重放、跨角色、跨商家和撤权。适用回执重放的三条路径为供应商发货的外部单号、微信通知的重复渠道事实，以及异常退款处置的幂等键。查单、模拟支付和常规退款的重复结果在对应行的观测说明中记录。凭证签发、公开目录和当前状态读取各按自身协议标出 NA。三个 admin 路由沿用维护门禁的见证。

专路测试将请求交给 ApiRouter，并核验响应数据、二进制正文或拒绝结果。微信通知使用合成签名、两个配置商户及移除收款账户后的相同通知；物流、预支付和退款使用本地适配器或模拟器。真实 MySQL 调度、浏览器交互、外部物流、微信真机及资金流水需要各自的验收记录。

[写命令逐主体实测记录](command-http-matrix.csv) 的每一行列出命令、JUnit 测试 ID、场景、主体、请求阶段、HTTP 状态、业务结果和已断言字段。测试直接调用生产 `ApiRouter.handle`，在内存仓储中准备已审核商品、有效成员绑定、订单、收退款和发票。每个成功命令的实际 JSON 都按发布契约递归核对对象键、数组元素和已出现的字典值类型，业务用例另行断言业务字段值。字典业务键和字符串内部语义以具体用例为限。

- `first` 和 `replay` 使用原请求、相同会话及幂等键，成功回放要求整份 `data` 相同。普通回执还在该业务场景结束时重试一次，见 `replay-after-workflow`。例如停用供应商、调整商品价格、确认退款、发票红冲后回读早期版本。
- `different-role-first`、`other-merchant-first` 在原主体首次成功前检查拒绝。后续 `different-role`、`other-merchant` 使用另一主体的有效会话和相同业务载荷、幂等键。购物车、普通上传和新建抬头等按主体创建资源的命令返回各自的所有者和不同 ID。全局权限的测试中，另一商家老板的身份只验证该角色缺少相应权限。主体为 `target-merchant-staff` 时具备 CATALOG、FULFILLMENT、AFTERSALES 预设；同店低权限成员只具备库存读取权限。
- `revoked` 行的 `ACCOUNT_DISABLED` 表示原账号已停用。其他用例实际移除商家成员权限、平台角色或分配供应商的成员资格。账号自助注销首响成功后原会话已撤销，同键重试得到 401。实际的权限撤销点、业务阶段和外部适配器替身见对应测试方法。
- `aftersales.review` 的商家审核和独立平台仲裁均支持同键回放。客服将 DISPUTED 裁定为 APPROVED 后，以原会话、载荷和键重试得到 200，整份裁定与首响相同。移除客服的平台权限后，同一请求得到 403。两次重试均未新增命令回执。
- 无渠道或收款方筛选的 `finance.reconcile` 首响及回放都保留 `channel: null`、`payeeRef: null`。两个键仍为必需字段。导出器和生成的客户端类型已与此既有响应对齐。

在仓库根目录运行以下本地检查。Maven 生成 Surefire XML，离线验证编译契约清单，最后一条命令按维度统计单元格。它逐视图比较编译后的响应模型，按操作检查注册表、OpenAPI 和媒体类型，并在测试报告中逐一查找 PASS 或 STATUS 引用。测试 ID 对应哪些业务断言仍需随测试变更复核。

```sh
mvn -o spotless:check test
python tools/verify.py
python tools/check_response_coverage.py --classes .build --reports market-app/target/surefire-reports
python tools/check_command_http_matrix.py --reports market-app/target/surefire-reports
```

## 资源详情与行字段

`GET /api/resources/{view}/{id}` 按实际资源判断，没有 scope 参数。有效账号本人拥有的资源可以读取，但 suppliers、dispatches、reviews、reconciliation、audit、outbox、roles、roleBindings 排除这条捷径。ADMIN 可读详情。其余授权由 `ReadAccessPolicy.authorizeResource` 针对资源类型、所属商家及场景裁决。以下差异影响客户端。

- 商家详情允许目标商家有任一权限的成员读取。vouchers、reconciliation、inbox、audit、outbox 没有按商家权限读取详情的分支。角色和绑定按目标的实际作用域检查管理权限。
- 平台订单列表和非买家、非商家读者的订单详情均遮盖买家手机号。仅有核款权限时，同时遮盖收件人、地址及供应商标识和 SKU。订单读取或售后裁决人员保留履约所需的交付字段。商家订单权限、ADMIN 或平台对账权限决定采购成本可见性。买家订单 DTO 省略供应商字段。平台订单行保留可空成本的契约。
- shipments 的平台列表与详情均允许订单读取或售后裁决权限。供应商只能读分配给自己的代发包裹和派单。供应商派单视图隐藏采购成本。平台订单读取人员撤去对账权限后，平台派单列表与详情的行成本均为 null，可发和冻结件数仍按同一订单计算。
- 商品详情的审核权限按实际场景判定。enrich 的库存要求 ADMIN 或当前商家的库存读/调整权限。报价的买家扩展只交付公开批次披露，售后的关联订单沿用查询服务对当前读者的处理。
- 财务与资金列表（`payments`、`vouchers`、`refunds`、`reconciliation`、`invoices`）在平台/商家作用域请求 `enrich=true` 时，在同一次只读事务中按页内去重商家 ID 批量附带非敏感显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营、工厂、普通商行及已停用/历史商家；不要求 `platform.merchant.review` 权限，也不暴露商家审核记录、资质、成员或店铺联系方式等 PII 字段。买家作用域保持基础投影。
- 成员角色绑定列表（`roleBindings`）在平台（`platform.role.manage`）或商家（本店 `merchant.staff.manage`）作用域请求 `enrich=true` 时，在同一次只读事务中按页内去重 `ownerId` 单次批量附带非 PII 成员登录账号名（`_ownerLogin`）与账号状态编码（`_ownerStatus`：`ACTIVE`/`DISABLED`/`DELETED`）；历史用户档案缺失或已自主注销时 `_ownerLogin` 返回 `null`，绝不暴露密码哈希、微信 OpenID、手机号或跨作用域平台角色。未传 `enrich=true` 时保持基础 7 字段契约。
- 写命令和专用路由的访问条件由 OpenAPI 中各操作的 `x-access` 描述；交易状态、独立审批和对象归属仍由对应 case 检查。角色权限集合、商品规格、行数量等字典保留业务键并约束值类型。协议验证无法据此证明某个运行时自定义角色持有哪些权限，也无法判定字符串内容（例如外部打印载荷）的业务含义。

平台看板的成交额、到账笔数、分日趋势与退款金额要求 `platform.reconciliation.read`，店铺看板要求本店 `merchant.order.read`。这些字段按权限省略。成交按正常成交订单关联的渠道到账时间入账，退款按渠道退款发生时间入账，历史无外部时间沿用已确认时间。趋势按上海自然日分桶。财务总览取平台看板 `window=all`：`confirmedPaymentCents` 包含已到账的迟到款，`refundedCents` 包含已成功的冲正退款；`netPaidCents` 仅按有效成交的收、退款发生时间计算净流量。核款或对账岗可读当前待办：`pendingPayments` 计待支付指令和仍有异常的订单，`pendingRefunds` 计未结退款，`pendingInvoices` 含待开、待红冲和待核红冲，`pendingRedFlushVerifications` 是其中待核实足额红冲的子集。对账差异数按商家、账期、渠道和收款方取窗口内最新对账结果；无账期的历史结果还按来源引用区分，同一时刻结果矛盾时保留差异。商家订单分布按订单当前状态统计，低库存以可用量（在库减预占）不超过 5 件计数。

银行核实关单与微信关单均在返回时检查角色。买家本人可在微信关单响应中查看自己的收件信息。核款员收到脱敏收件信息，兼有对账读取权限才返回采购行字段。供应商对账 JSON 与 CSV 仅按所属代发行核算退款件数和净履约成本，同单其他行退款不计入该供应商的退款订单数。成交行与派单行都缺少成本时，三项行成本为 `null`，CSV 对应单元格为空。报表范围内含任一缺价行时，已发和签收参考成本总额均为 `null`；明确登记的零成本保留为数值 0。

## 字符串中的历史 JSON

订单行的 `disclosureSnapshot` 和审核记录的 `snapshotJson` 在 HTTP 中均为字符串。投影读取已保存的文本，按外层订单场景或审核目标选取下表字段。旧文档缺失的字段保持缺失，已知字段显式的 `null` 保留。跳过未知字段、类型错误的值和数组中的无效元素。根类型错误、解析失败或未知场景/目标返回字符串 `"{}"`。这套规则只用于响应。

| 生产者和场景 | 允许字段及嵌套结构 |
| --- | --- |
| `CheckoutCases` 清仓订单、预览 | `id version merchantId title category saleMode assets unitOrLotPriceCents negotiable disclosure deliveryMethods deliveryFeeCents expiresAt fulfillmentMode`。每项资产含 `assetRef name quantity unit`。披露含 `condition defects manufactureYear publicLocation images handoverTerms afterSalesTerms policyVersion ownershipDeclaration`。图片和交付方式是字符串数组。 |
| `CheckoutCases` 批发订单、预览 | `id version merchantId spuId skuCode title category unit minOrderQty purchaseStep tiers mixedGroupId deliveryMethods deliveryFeeCents description images specs fulfillmentMode`。每档价格含 `threshold unitPriceCents`。规格保留任意业务键及其字符串值。图片和交付方式是字符串数组。 |
| `ListingLifecycleCases.reviewListing` 审核清仓或批发内容 | `CLEARANCE_LISTING`、`WHOLESALE_LISTING` 各自采用对应的商品结构，另含审核当时的 `supplierId supplierSkuCode supplierCostCents`。 |
| `MerchantOnboardingCases` 入驻审核、变更卖家类型、暂停、恢复 | `MERCHANT` 含变更前的 `id version ownerId legalName qualificationRef categories members state reason payeeRef selfOperated sellerType`。类目是字符串数组。历史成员表保留账号键及其角色字符串数组。 |
| `PaymentCases.verifyBank` 凭证核验留痕 | `PaymentVoucher` 含核验前的 `id version ownerId merchantId paymentId evidenceIds payerNote state reviewedBy bankReference submittedAt`。凭证引用是字符串数组。 |
| `PaymentCases.claimBank` 银行到账认领 | `PaymentOrder` 含确认后的 `id version ownerId merchantId orderId channel payeeRef amountCents state providerTradeNo paidAt refundedCents voucherDeadlineAt verificationDeadlineAt prepayRequestedAt`。银行认领使用银行流水号，微信付款人标识不属于该响应。 |

提交 `1a3d339` 将结算生产者从整份商品记录改为 `publicDisclosureMap()`。例如早期清仓披露可以缺少权属声明，批发快照可以缺少规格或履约方式。小程序的交易快照弹窗读取成交时的清仓披露或批发规格和价规，商城、商家工作台及小程序从快照提取首图。买家写命令、回执重放和订单读视图均输出同一公开商品结构。外层订单行继续依当前角色省略、遮盖或提供供应商成本。审核记录经 `ReadAccessPolicy` 授权后由列表、详情读取，平台审核/审计权限及目标商家相应权限见上表；买家没有自己的审核记录视图。审核快照保留当次审核的资质、供货或凭证字段。

### 其他载荷

独立运营以平台权限查询售后详情并请求 `enrich=true` 时，`_historicalShipmentOptions` 按订单行返回可核实归属的包裹及数量。`_historicalShipmentEvidenceOptions` 列出缺少时间顺序证据、需要原退款回单和承运凭证的候选。买家及商家售后视图均省略这两个字段。包裹归属写响应与重放返回同一包裹投影，内部退款事实、候选快照及核对凭证保存在服务端。

旧清仓盘点的订单清单仅供持有 `platform.aftersales.decide`、与原售后买卖双方独立的运营人员使用。平台售后查询指定 `enrich=true` 时，`_legacyStockReviews` 按售后行返回库存 ID、版本、在库及预占数量、可核实额度、是否需要实盘和待核订单 ID。买家及商家售后列表不包含此字段。盘点照片、实物标签和判定依据不进入库存命令响应。

运营先在原售后页通过 `inventory.recordLegacyStocktake` 登记仓内实盘总数，再通过 `inventory.verifyLegacyFulfillment` 核实已有订单的实物。两个命令均要求当前库存版本、运营本人上传的售后凭证、核实理由和幂等键。仍有可核实的旧额度时，`inventory.verifyLegacyRestockUnit` 继续按原售后行、件序号及实物标签办理。

盘点命令的可选 `units` 明细记录原售后编号、订单行、行内件序号、实物标签及来源。`PREVIOUSLY_BOOKED` 用于有历史入账依据的件，`NEW_RETURN` 用于本次盘点确认的新增旧售后返仓件，`REFUND_CREDIT` 用于已有明确退款额度对应的实物。

批次找回件单独填 `originalUnits`，填写资产编号、件序号、实物标签、批次入库凭证 ID、单件来源判定和已核实凭证的确认值。`ORIGINAL_UNSOLD` 表示已经核实从未售出，`SOURCE_UNRESOLVED` 表示能确定批次、仍无法判明单件来源。后者保留来源未明记录，完成成色复审后方可恢复销售，返仓额度不增加。两类明细均省略或为空时沿用原五字段指纹。盘点命令和库存读视图均不返回明细。

批次入库单使用 `WAREHOUSE_RECEIPT` 上传，支持 PNG、JPEG 或 PDF，上传及回执重放要求当前持有 `platform.aftersales.decide` 权限。运营上传的实盘照片仍使用 `AFTERSALES`。两份文件分别留存，仓库单据只能通过授权的凭证下载入口读取。

有找回件等待成色复审时，清仓审核员在平台 `listings` 增强列表收到 `_conditionReviewRequired=true`，原库存读权限继续单独校验。工作台从批量通过列表排除该挂牌，审核员打开详情核实成色后确认上架。找回件登记会推进挂牌内容版本，登记前的审核请求不能批准新版本。

- `OutboxEvent.payload` 的历史及现行生产者 `CaseSupport.emit` 写入 `ownerId`，`ReliabilityJobs` 用它定位收件人。ADMIN 的 outbox 列表和详情仅投影这个键，空载荷仍为空对象。
- 面单适配器 `HTTP_JSON` 从承运商 JSON 信封提取 `printPayload` 字符串，内容可以是 ZPL。模拟器自行编码标签 JSON。面单响应均逐字返回原字符串。微信预支付返回各自签名字段，通知原始报文用于入站验签。证据下载的二进制内容走独立响应。
- 订单行数量、金额分摊及绑定版本的字典以行或资源标识为键；商品规格、旧成员角色表也使用业务键。字段许可约束值的结构，无法判断业务字符串本身的含义。变更角色授权或增加历史生产者需另外审核。库内快照、命令回执及指纹继续使用原编码路径。

## 写回执的授权时间点

普通命令在写事务中检查账号、执行调用者 guard，再查找该账号、命令及幂等键的回执。已提交回执还要匹配命令参数指纹及结果类型。HTTP 首次执行和重放共用响应映射。财务人员上传发票后撤销财务权限，普通重放应返回 403，且文件数和回执数不再增长。供应商停用或签发密钥撤销后，以原运单号和原参数普通重放应分别返回 SUPPLIER_DISABLED 或 UNAUTHORIZED。

在 API 切片基线 `e25b22d` 上，73 个注册命令和微信异常退款登记共用 `CaseSupport.write`，74 个调用点中有 10 个空 guard。其余 guard 通过仓储读取、权限查询和条件校验完成授权。文件写入、发事件和业务状态变更位于命令执行路径。evidence 分支的 `fbfe23d` 已将证据上传移到独立的发布事务中，并在读取回执及发布时检查上传资格。

普通命令在原事务读取已有回执，事务冲突后在新的只读快照重新检查当前账号及回执读取权限。两条路径均校验载荷指纹和结果类型。售后审核按已提交裁定的时间线识别商家或平台审核方，再检查现时权限、资源归属和利益冲突。早于时间线的历史回执仅在裁定状态和版本能识别原审核方时允许回放。供应商运单回放重新校验当前密钥、启用状态和派单归属。旧运单缺少派单 ID 时，按原请求的派单核对供应商、商家和订单。

`ReceiptRecoveryAuthorizationTest` 用两个并行请求和可控的内存事务提交冲突验证回退时重新授权。财务撤权、账号禁用、仲裁权限撤销、供应商停用、密钥轮换和两条路径的载荷冲突均被拒绝。权限持续有效时，两个请求得到同一已提交结果，运单数量和派单发货数量各记一次。套件另含旧审核时间线、空派单 ID 和角色绑定回执。该套件验证应用层回退行为，MySQL 锁调度和线上渠道不在这组测试的证据范围内。
