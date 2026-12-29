# 聚方好货混合 B2B（批发 + 清仓）老板演示手册

> **对齐版本**：`main @ 618ad136`（2026-12-29；涵盖 `#612`–`#835`、`V1`–`V11` **44 张业务表**、**3 类 7 表 7 列 PII** 加密、Web 双宿主四端与 **17 页旗舰版原生微信小程序**）  
> **核心目标**：在一台演示电脑上，仅凭 **电脑浏览器** 即可免登录直逛 **PC 买家采购商城（`http://127.0.0.1:8080/`）**，并串联 **卖家工作台（`#merchant`）+ 代发门户（`#supplier`）+ 平台运营后台（`#platform`）**（亦可同步在微信开发者工具打开 17 页原生买家小程序），完整走通「自营 + 三大直营门店自提 + 合作产线一件代发 + 源头工厂 + 实力商行 + 双层包装/拿样 + 六模运费与大宗协商运费锁单 + 清仓实拍瑕疵热点打点/子资产分摊与定额折价还价 + 整批部分子资产退赔 + 自营/多主体开票与《采购订单确认单》 + 大额对公双人盲输复核」混合 B2B 双板块闭环。  
> **真实落库 vs 沙箱提示**：本机演示中所有商品、库存、议价、试算防重锁、订单、自提网点快照、代发派单、瑕疵打点与分摊、税票政策快照、电子发票、大额水单初审与售后预算均**真实落库 MySQL 8.4（`STORE_BACKEND=mysql-v2`）并执行全套不变量校验**；演示态微信支付/退款、电子面单、物流轨迹、微信发货同步与订阅通知走显式标注的**非生产沙箱模拟器（`LIVE_MODE=true` 时物理阻断启动）**。另注：阿里云生产环境（`https://mall.juyifanghao.com`，`LIVE_MODE=true`）已独立跑通真机小程序 JSAPI `0.01 元` 实付 + 回调验签 + 财务双人复核原路退款闭环（`live / real funds`）。

---

## 一、1 分钟一键启动与四大浏览器入口

`tools/run_demo.py` 当前以 **Spring Boot 宿主（`MarketApplication`）+ `STORE_BACKEND=mysql-v2`** 启动，因此启动前须准备本地隔离 MySQL 8.4（最简方式是通过根目录 `compose.yaml` 拉起 MySQL 容器）：

```powershell
# 0. 如尚未启动本地沙箱 MySQL 8.4（仅首次需初始化 .env 并填入隔离密码）
if (!(Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d mysql

# 1. 配置本地隔离测试库参数并一键启动演示环境
$env:JDBC_URL = 'jdbc:mysql://127.0.0.1:3307/yifulu_market_test?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'
$env:DB_USER = 'market'
$env:DB_PASSWORD = Read-Host '输入本地隔离测试数据库密码'
# 可选：注入全站公告横幅（将在 PC 商城与小程序首页顶部显示）
$env:SITE_NOTICE = '【试运行演示】支持自营门店自提、大宗协商运费锁单与自营电子开票'
python tools/run_demo.py
```

启动器会自动完成以下四步：
1. 若本地尚未构建 Web 静态产物（`static/console`）或尚未打包后端 fat-jar，自动调用 `tools/build_console.py` 与 Maven 打包；
2. 启动 Spring Boot（默认监听 `http://127.0.0.1:8080`，启用 `STORE_BACKEND=mysql-v2`、`LIVE_MODE=false`、`TEST_PAYMENTS_ENABLED=true`、`BANK_TRANSFER_ENABLED=true`、`WECHAT_PAY_SIMULATOR_ENABLED=true`、`WECHAT_SHIPPING_SIMULATOR_ENABLED=true`、`LOGISTICS_TRACKING_PROVIDER=SIMULATOR`、`WAYBILL_PROVIDER=SIMULATOR`、`ALLOWED_CATEGORIES=GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY`）；
3. 自动调用 `tools/seed_demo.py` 通过真实 HTTP API 幂等写入 **7 个受控类目、3 类混合卖家、3 家自营直营门店自提点、1 家自营合作一件代发供应商、560×560 棚拍级 JPEG 商品实图、17 个已上架商品（6 个清仓批次 + 11 个批发 SKU）、全角色账号，以及涵盖一期与 `#621`/`#703` 二期的待演示样例单据**；
4. 在终端打印中文汇总框（含四大 Web 入口、小程序联调配置、运行期派生的各角色账号口令、二号直营店 8 位提货码及预置样单 ID）。

### 电脑浏览器四大入口（按演示推荐顺序）

| 顺序 | 业务端口 | 浏览器直达地址 | 核心看点 |
|---|---|---|---|
| **1（首推）** | **PC 买家采购商城 · 免登录直逛** | **`http://127.0.0.1:8080/`**（自动跳转 `/console/`，`StorefrontHost` 首屏 0 KB `antd`） | `/api/portal/home` 门户首屏（1280px Hero + 5 列商品卡 `#818`）、免登录直逛双板块、弹性 SKU 矩阵、清仓实拍瑕疵热点打点灯箱与批内子资产分摊交接表（`V11` + `#816`）、吸底进货单与防抖自动核价（`#817`）、PC 微信 `Native` 扫码付入口、整批清仓部分子资产退赔（`PARTIAL_ASSET_RETURN`）发起、可打印《采购订单确认单》 |
| **2** | **卖家工作台** | `http://127.0.0.1:8080/console/#merchant` | 自营 / 源头工厂 / 实力商行经营闭环：JSON 批量导品（`<=50`）、阶梯调价、核定大宗协商运费、回复清仓议价/预约（含联系电话）、快递发货/批量导入运单 CSV（RFC-4180 + GB18030 自动回退 `#825`）、8 位自提码核销、代发对账与协商折价还价 |
| **3** | **代发门户** | `http://127.0.0.1:8080/console/#supplier` | 自营合作供应商（`demo_supplier_partner`）专属工作台：自动接收付款拆分的代发派单（脱敏隐藏原始售价与内部成本）、单条录单或批量导入运单 CSV、签收前一次单号更正 |
| **4** | **平台运营后台** | `http://127.0.0.1:8080/console/#platform` | 商家准入与身份核定（`自营/工厂/商家`）、商品审核、财务与对账工作台（普通及 `>= ¥5,000` 大额对公水单双人盲输初审+复核、模拟微信退款、跨商家汇总对账、自营电子发票开具与红冲）、平台设置页 PII 加密状态面板、异常订单救火弹窗与售后仲裁 |

> **常用可选参数**：
> - 指定端口与独立数据目录：`python tools/run_demo.py --port 18080 --data-dir ./runtime-data/boss-demo`
> - 仅向已启动非生产服务重复灌数（幂等不冲突）：`python tools/seed_demo.py --base-url http://127.0.0.1:8080 --admin-login market_admin --admin-password <管理员密码>`
> - 自动化冒烟自检（启动→灌数→核验根路径重定向、560×560 JPEG 实图、多规格、3 门店、代发与发票种子→干净停机）：`python tools/run_demo.py --verify-only --port 18310`

---

## 二、预置角色与混合业态全景

所有演示密码均在首次启动时动态派生并打印在终端表格（同步保存在本地未入库的 `runtime-data/demo/demo-accounts.json` 中）：

| 角色分组 | 登录账号 | 绑定主体 / 职责 | 推荐入口与演示看点 |
|---|---|---|---|
| 门店采购员买家 | `demo_buyer_shop` | 买家端（门店日常外采/自提/开票） | **`http://127.0.0.1:8080/`** 或小程序；已预置：清仓询盘、待发货快递单（含企业发票申请）、二号直营店待自提单、自营代发单、待确认大宗协商运费单（¥280 已核定）、待确认清仓折价还价单（¥450）及对公待核水单 |
| 个体进货买家 | `demo_buyer_personal` | 买家端（饮品店/小B进货） | **`http://127.0.0.1:8080/`** 或小程序；已预置：跨卖家 + 同店混批进货车、个体税号抬头档案、已签收注塑杯订单及待审破损售后单 |
| 自营卖家主账号 | `demo_seller_self` | **聚方好货自营供应链中心**（`SELF_OPERATED`） | `#merchant`；下挂 **一号总店 / 二号直营店 / 三号直营店** 3 个自提点与 **浙北塑业合作代发一厂**；支持普票/专票（运费可开票，3 个工作日）；经营撤场货架、不锈钢操作台（协商运费）、连锁货架 20 组（支持折价赔偿）、自营百货与代发胶带 |
| 源头工厂主账号 | `demo_seller_factory` | **源头精工五金塑包厂**（`FACTORY`） | `#merchant`；支持普票/专票；提供 500ml/700ml 注塑杯（`500只/箱` 双层包装 + 700ml 拿样与专线到付）、45mm/60mm 封箱胶带（同店满 10 箱混批）、38 件套筒组（拿样 + 按件运费）、劳保手套（`12双/打` + 拿样）与高位仓储货架（大宗协商运费） |
| 实力商行主账号 | `demo_seller_merchant` | **华南百货文具实力商行**（`MERCHANT`） | `#merchant`；仅支持普票（运费不可开票，5 个工作日）；提供 A4 复印纸（`8包/箱` + 按重阶梯运费）、中性签字笔（`12支/盒` + 全国包邮 + 拿样）与劳保工装夹克尾货清仓 |
| 自营合作代发商 | `demo_supplier_partner` | **浙北塑业合作代发一厂**（`SUPPLIER`） | `#supplier`；仅可见分配给本厂的代发派单（已预置 1 笔待发货派单），与原始交易单及内部成本严格隔离 |
| 平台审核员 | `demo_reviewer` | 准入与商品审核（`REVIEWER`） | `#platform`；独立审核商家入驻、核定 `自营/工厂/商家` 身份、审核清仓与批发商品（职责分离） |
| 平台财务经办 | `demo_finance` | 资金、退款与开票核验（`FINANCE`） | `#platform`；触发模拟微信退款、初审大额（`>= ¥5,000`）对公水单入 `PRE_VERIFIED`、上传 PDF 开具自营电子发票及红冲登记 |
| 平台财务复核 | `demo_finance_checker` | 双人复核专员（`FINANCE`） | `#platform`；对财务经办初审的大额对公水单（盲输二次核验）或仲裁退款单执行独立双人复核（四眼原则） |
| 平台客服专员 | `demo_support` | 售后争议裁决（`SUPPORT`） | `#platform`；介入买卖双方争议售后单（`DISPUTED`）仲裁 |
| 平台超级管理员 | `market_admin` | 平台全局监管（`ADMIN`） | `#platform`；平台 GMV 看板、受控类目治理、PII 加密状态面板、异常订单救火与操作权限控制 |

---

## 三、分幕演示脚本（建议总时长 15 分钟）

### 第一幕：PC 买家采购商城直逛（`http://127.0.0.1:8080/`）+ 可选微信小程序联调

1. **门户首屏免登录直逛与二期/三期亮点（零门槛开场）**：
   - 直接打开 **`http://127.0.0.1:8080/`**：`StorefrontHost` 首屏 **0 KB `antd`**，接入 `/api/portal/home` 门户聚合（1280px Hero、5 列精修商品卡 `#818`）；若启动时设置了 `SITE_NOTICE`，顶部展示全站公告横幅。
   - 在筛选条切换 **7 大受控品类** 与 **支持拿样 / 1件起购 / 同店混批 / 门店自提 / 支持看货** 能力标签（底层接入 `V9` `ngram FULLTEXT` 中文检索）；
   - 点开 **「加厚高透PP注塑奶茶饮品杯 700ml」**，演示 **弹性 SKU 矩阵**（`#816`）、**双层包装换算**（`500只/箱`）、**拿样试单**（`¥95/箱`，限 2 箱）、**六模式运费徽标**（`FREIGHT_COLLECT` 专线运费到付预估区间 `¥40–¥80`）及阶梯价联动；
   - 点开清仓批次商品，演示 **实拍瑕疵热点打点灯箱** 与 **批内子资产分摊交接表**（`V11` + `#816`）。
2. **买家登录、吸底进货单、防抖自动核价、部分退赔与确认单**：
   - 登录 **`demo_buyer_shop`**：
   - 打开 **进货单抽屉** 演示 **吸底结算条** 与结算页 **防抖自动核价**（`#817`）；
   - 打开 **「我的订单」** 查看预置的 **大宗协商运费待确认单**（`LOT-FAC-RACK-BULK`，工厂已核定专车运费 `¥280` 处于 `AWAITING_FREIGHT_CONFIRM`），演示解锁在线支付（PC 端已内置微信 `Native` 扫码付入口，商户后台开通权限后即用；沙箱演示态可体验模拟流程）与已付订单上的 **可打印《采购订单确认单》**（`GET /api/orders/{orderId}/document`，`OrderProcurementDocumentModal` 懒加载）；
   - 打开 **买家中心 →「售后与退款」** 查看预置的 **整批清仓定额折价还价单**（`LOT-SELF-RACK-COMP` 20 组货架，买家申请折价赔偿 `¥600`，自营商家还价 `¥450` 处于 `COUNTER_OFFERED`），同时演示整批清仓订单的 **部分子资产退赔（`PARTIAL_ASSET_RETURN`）** 买家发起入口；
   - 试选任意清仓商品（如 12 项资产货架包 `LOT-SELF-RACK-12`）进入结算页，演示 **采购用途声明** 与 **清仓成色瑕疵知情确认必勾选校验**（`disclosureAcknowledged`），以及 **重型清仓自提网点过滤**；
   - 打开 **买家中心（6 Tab 精修 `#817`）** 查看云端地址簿/收藏（`V8`）与 **常购清单** 一键步长对齐加车；或切换 **`demo_buyer_personal`** 在进货车演示 45mm+60mm 封箱胶带同店满 10 箱混批豁免。

> **可选补充：微信开发者工具 17 页原生旗舰小程序联调**  
> 导入 `clients/mini-program`（5 主 Tab + `catalog`/`trade`/`service` 3 分包 12 页，共 17 页）。因 `miniprogram_npm/` 已被 `.gitignore` 忽略，**导入前必跑构建依赖命令**：
> ```powershell
> npm --prefix clients/mini-program install
> npm --prefix clients/mini-program run build:npm
> ```
> （若已在微信开发者工具打开，也可执行「工具 → 构建 npm」；或通过环境变量 `TDESIGN_DIST_SRC` 指向已安装的 `tdesign-miniprogram/miniprogram_dist`。）  
> 勾选「不校验合法域名」，仅在本地临时修改 `clients/mini-program/config.js`（切勿提交 Git）：  
> `module.exports = { apiBase: "http://127.0.0.1:8080", allowDevelopmentPassword: true };`  
> 小程序端可同步体验最新 `#812`–`#822` 交互精修：**免收费 `wx.login` 一点即登 + 未勾选协议自动滑出半屏协议确认卡**、**进货车多批次分批结算底部抽屉**、**商品卡自营徽标与商详瑕疵锚点联动 + 自营履约保障卡**、**《企业采购预算报批单》一键微信转发领导审批（`open-type="share"`）**、**订单详情脱敏版《采购确认单》**（剔除 `disclosureAckDigest`/`antiCounterfeitSha256`）、**`< ¥2,000` 移动对公转账门槛引导**（`MOBILE_BANK_FLOOR_CENTS = 200000`）、**沙箱按钮 `模拟微信支付（沙箱演示）`**，以及 **部分受损子资产退赔（`PARTIAL_ASSET_RETURN`）与回寄单号回填**。

---

### 第二幕：卖家工作台（`#merchant`）与合作代发门户（`#supplier`）履约闭环

1. **自营卖家工作台（`http://127.0.0.1:8080/console/#merchant`，登录 `demo_seller_self`）**：
   - **批量导品与门店重货属性**：在左侧菜单「商品与报价」/「清仓批次」分别演示 **「批量导入」** 与 **「批量导入清仓」**（粘贴 JSON 预检，单批 `<=50` 条提交审核，查重已走覆盖索引点查 `#824`）；在「店铺与门店」（页面「店铺与自提网点」）查看三家直营门店的重型清仓承载配置（`supportsHeavyClearance`）。
   - **回复清仓议价**：在「客户询盘」对门店采购员的 12 项撤场货架询盘（原价 `¥6,800`）报出包批价（如 `¥6,200`）。
   - **二号直营店 8 位提货码核销**：在「订单发货」找到二号直营店待自提单，先故意输错 1 位演示 `422` 拦截，再输入正确 8 位提货码核销完成交付（`COMPLETED`）；同时可演示 **「批量导入运单」**（CSV 批量打单发货，兼容 RFC-4180 与 GB18030 自动回退 `#825`）。
   - **代发供应商管理与对账**：在「代发与对账」查看已绑定的 **浙北塑业合作代发一厂**、已自动拆分推送的待代发派单及 UTF-8 CSV 对账报表。
2. **合作代发供应商门户（`http://127.0.0.1:8080/console/#supplier`，登录 `demo_supplier_partner`）**：
   - 登录后仅展示分配给 **浙北塑业合作代发一厂** 的待发派单（原始订单售价与内部成本严格脱敏隔离）；
   - 点击预置派单右侧 **「录单发货」**（或使用「批量导入代发运单（CSV）」），并在买家签收前演示 **最多一次运单号纠错**。
3. **工厂卖家处理破损售后（`#merchant`，切换登录 `demo_seller_factory`）**：
   - 在「售后服务」审核通过个体买家提交的 2 箱受损注塑杯仅退款申请（`refund.request` → `REQUESTED`），流转至平台财务独立核准；在「订单发货」可演示对新下单的 `LOT-FAC-RACK-BULK` 核定专车运费。

---

### 第三幕：平台运营与财务开票后台（`#platform` · 职责分离与治理）

打开 **`http://127.0.0.1:8080/console/#platform`**，依次演示最小权限与职责分离（Maker-Checker）：

1. **准入与商品审核员（`demo_reviewer`）**：
   - 在 **商家管理** 核验 `SELF_OPERATED 自营 / FACTORY 源头工厂 / MERCHANT 实力商家` 三类主体（自审或自封自营一律 `403` 拒绝）；
   - 在 **「企业清仓审核」** 与 **「批发商品审核」**（及「类目与商品」）查看商品图与参数并执行通过或驳回（对 0 成交废品可由卖家/管理员执行 `listing.archive` 归档释放店内 SKU 占用）。
2. **平台财务双人复核与电子发票（`demo_finance` + `demo_finance_checker`）**：
   - **大额对公转账双人盲输复核（`#703`）**：由环境变量 `BANK_DUAL_CHECK_THRESHOLD_CENTS` 控制（**默认值 `500000`，即 `>= ¥5,000`，支持按环境变量调整**）。在「财务与对账 → 收款核验」查看预置对公水单（注：预置样单约 `¥644` 为小额常规单次核验样单；如需现场演示 `>= ¥5,000` 双人盲输复核，可先用买家新下一笔 `LOT-SELF-RACK-12` `¥6,800` 自营对公单或临时调低 `BANK_DUAL_CHECK_THRESHOLD_CENTS`）：当金额达到阈值时，由 `demo_finance` 录入银行流水号与金额初审入 **`PRE_VERIFIED`**，再切换 **`demo_finance_checker`** 盲输同一流水号/金额完成二次核验入账（单人连审直接 `403` 拒绝）；
   - **跨商家汇总对账与电子发票工作台**：支持单商家与平台级跨商家汇总对账（`merchantId: ""`）；在 **「财务与对账 → 自营开票」** 查看 **杭州城西联营生活超市有限公司** 自营开票申请（`REQUESTED`），上传 PDF 并填写发票号完成开具（`ISSUED`）；已开发票订单后续若发生退款入账，同事务自动置为 **`RED_FLUSH_REQUIRED`（待红冲）** 供财务登记红字发票；
   - **模拟微信原路退款**：对处于 `REQUESTED` 状态的退款单执行模拟微信原路退款（`/api/wechat/refund`），生成 `SIMULATED_*` 渠道回执并扣减退款预算。
3. **售后客服（`demo_support`）与超级管理员（`market_admin`）**：
   - `demo_support` 裁决争议售后单（`DISPUTED`）；
   - `market_admin` 查看全平台实时经营大盘、微信发货信息同步队列、7 大受控类目、系统设置页中的 **PII 加密状态面板（`PiiEncryptionPanel`）**，并可在 **「订单监管」** 演示 **异常订单救火操作**（延迟付款截止 / 发货前修改收货地址）。

---

## 四、诚实边界表：已落地能力 vs 演示态模拟 vs 待开通外部前置项

向老板汇报时请严格按以下事实口径说明（范围口径与 [产品现状与规划](product/00-产品现状与规划.md) 保持一致，**绝不把模拟通道或沙箱桩宣称为真实承运商、税局直连或已开通外部权限**）：

| 维度 | `main @ 618ad136` **已落地能力** | 演示态显式模拟 / 尚未开通的**外部商务与运维前置项** |
|---|---|---|
| **混合卖家、自提与代发** | 平台受控核定 `SELF_OPERATED / FACTORY / MERCHANT`；自营下挂 3 家门店自提点与 `#703` 重货清仓网点白名单解耦；8 位随机自提码 + `pickup_code_hash` O(1) 核销（含 429 防爆破限流）；合作代发自动拆单、成本隔离、ERP 密钥回调、CSV 对账导出与 RFC-4180/GB18030 批量运单解析（`#825`） | 演示态物流轨迹（`SIMULATOR`）、电子面单（`SIMULATOR`）与微信发货同步走沙箱；**外部前置**：待配置**真实第三方物流/电子面单网关**（主流快递原生协议适配器按需后置） |
| **商品、二期/三期能力与双端体验** | PC 商城（`StorefrontHost` 首屏 0 KB `antd`、`/api/portal/home`、`#816`–`#818` 弹性 SKU 矩阵、瑕疵热点打点灯箱、子资产交接表、吸底进货单与防抖核价）+ **17 页旗舰版微信小程序**（`#812`–`#822` 精修、`#831` 双端单一 TS 源生成 `afterSalesPoolCap.js` / `checkoutCartSync.js`）；`V8` 云端地址簿/收藏；`V9` `ngram FULLTEXT` 中文检索；`V11` 瑕疵热点与首页 CQRS；PC 与小程序均已开放 `PARTIAL_ASSET_RETURN` 整批部分子资产退赔发起入口、脱敏版《采购订单确认单》与《企业采购预算报批单》（一键转发审批） | **外部前置**：**老板书面签收 D1–D9 与法务条款、录入首批真实商品**（营业执照未增项「旧货销售」前仅开放自营批发）；**后续演进**：小数计量、跨店自动拆单、浏览足迹云端同步与「我要清仓」委托处置中心 |
| **买家身份、公告与微信消息** | Bearer 会话鉴权、静态 RBAC、审核/核款/开票职责分离（自审 403）、`SITE_NOTICE` 全站公告、小程序一点即登 + 半屏协议确认卡（`#812`/`#822`）、`wx_*` 跨端账密绑定与安全改密/重置；`V10` 后端已保留 `user_account.phone_enc`/`phone_bidx` 与 `/api/auth/wechat-phone`（小程序 `#813` 已移除收费 `getPhoneNumber` 按钮）；`ConfigurableWechatSubscriptionNotifier` **已接入真实 `cgi-bin/stable_token` + `cgi-bin/message/subscribe/send` HTTP 网关**且小程序已接入 `wx.requestSubscribeMessage` | **外部前置**：待在微信后台配置**正式订阅消息模板 ID** 方可真发（未配置时受控降级，非生产可走模拟器）；**后续演进**：短信验证码/找回密码、PC 微信开放平台扫码登录、唤醒归档 `archive/buyer-org-rbac-v2` 企业多席位采购审批 |
| **支付、对公与开票** | 完整 `PaymentOrder / RefundBudget / RefundOrder` 状态机、`preview_id` 单次消费防重锁、`BANK` 限自营、`BANK_DUAL_CHECK_THRESHOLD_CENTS=500000`（`>= ¥5,000` 可调）大额对公双人盲输初审+复核、小程序 `< ¥2,000` 移动对公门槛（`MOBILE_BANK_FLOOR_CENTS=200000`）、税票政策快照（V6）、多主体开票与红冲、跨商家汇总对账（`merchantId: ""`）；**PC 微信 `Native` 扫码付代码已就绪**；**生产环境 `https://mall.juyifanghao.com` 已完成真机小程序 JSAPI `0.01 元` 实付 + APIv3 回调验签 + 财务双人复核原路退款闭环（`live / real funds`）** | 演示态仍使用 `WechatPaySimulator`（`模拟微信支付（沙箱演示）`，`LIVE_MODE=true` 强制拒绝启动）；**外部前置**：待**管局小程序 ICP 备案过审后正式提审 `v1.0.3`**、待**微信商户后台按需点开 PC `Native` 扫码支付产品权限**；**后续演进**：手机浏览器 H5 支付、`/v3/certificates` 自动轮换、`tradebill` 自动拉取、Mode-B 持牌分账与数电税控直连 |
| **运行宿主、缓存限流与上线运维** | Spring Boot `3.5.16` + `mysql-v2`（MySQL 8.4 **`V1–V11` 44 张业务表**）+ **3 类 7 表 7 列 PII 应用层加密**（含 `PiiEncryptionPanel` 挂入设置页）+ `#723` P0 上线硬阻断（DR 备份恢复适配 `mysql-v2`/S3、`compose.prod.yaml` S3/CDN 透传、Nginx 路由/单 CSP、Prometheus/S3 探活超时收紧、Trivy 阻断门禁）+ **`RedissonWechatTokenStore`（`#826`/`#829`）与 `RedissonRateLimitBackend`（`#832`）Fail-Open 分布式后端**（`REDIS_ENABLED=true` 时生效） | 当前阿里云生产为单机拓扑（`REDIS_ENABLED=false` 默认关闭）；**运维前置**：**多机水平扩容时启用 `REDIS_ENABLED=true`** 并对齐双上游部署、按需切换托管 RDS TDE / OSS 公私双桶 + CDN 与容量压测 |
