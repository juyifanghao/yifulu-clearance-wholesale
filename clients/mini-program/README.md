# 聚方好货买家微信小程序（清仓 + 批发）

本目录为原生微信小程序买家端源码（无第三方构建框架，可直接导入微信开发者工具运行），已完成 `#620`–`#624` 商业级 UI 精修及 `#637`、`#693`、`#703` 全栈适配。所有商品价格、阶梯折扣、混批门槛、六模式运费、税票快照与库存锁定均以服务端权威计算为准。

---

## 1. 15 个页面全景与核心商业能力（`main @ 75c3c4c6`）

### 1.1 页面清单（`app.json` · 5 个 Tab 页 + 10 个子页）

- **5 个底部 Tab 页**：`pages/home/index`（首页）、`pages/clearance/index`（企业清仓）、`pages/wholesale/index`（源头批发）、`pages/cart/index`（进货车）、`pages/orders/index`（订单列表）。
- **10 个功能子页**：`pages/detail/index`（商品详情）、`pages/shop/index`（店铺主页）、`pages/login/index`（登录页）、`pages/checkout/index`（确认订单）、`pages/order/index`（订单详情/付款/自提码/物流/开票）、`pages/aftersales/index`（售后与定额协商赔偿）、`pages/quotes/index`（清仓询盘与预约看货）、`pages/invoices/index`（电子发票与税号抬头档案）、`pages/account/index`（买家中心与常购清单）、`pages/privacy/index`（官方隐私授权引导页）。

### 1.2 已落地的核心商业与工程防线

1. **视觉精修与能力动态裁剪**：定制图标与 TabBar（`#620`–`#624`）；启动与切前台查询 `/api/health` 同步 `SITE_NOTICE` 全站公告横幅与部署范围开关（`ENABLED_SCENES` / `ALLOWED_SELLER_TYPES`），自动隐藏未开放板块与筛选标签。
2. **微信分享卡片（`utils/shareCard.js`）**：首页、清仓、批发、商品详情、店铺主页、进货车均实现 `onShareAppMessage` / `onShareTimeline`，生成带起批价/清仓成色的商品卡、源头店铺名片与脱敏采购清单卡片。
3. **双层包装、拿样与多规格切换**：支持 `baseUnit`/`unitsPerPackage` 双层计量换算展示、批发拿样试单价格与限量校验、同 SPU 兄弟 SKU 规格矩阵及 6 项服务端能力筛选。
4. **常购清单与一键复购（`pages/account/index` + `frequentCart.js`）**：展示历史已购商品并按起批量、步长与混批豁免规则计算增量，支持单款步长对齐加车与一键全加进货车。
5. **六模式运费、瑕疵知情确认与防重锁单**：
   - 支持 `FIXED`、`FREE`、`PER_UNIT`、`BY_WEIGHT`、`FREIGHT_COLLECT`（展示预估运费区间）、`NEGOTIATED_FREIGHT`（先锁单后卖方核定运费、买方确认再支付）及自提免运费展示；
   - 清仓商品结算强制勾选成色瑕疵与交接披露条款（`disclosureAcknowledged`）并选择采购用途声明（`ENTERPRISE_PROCUREMENT` / `STORE_RESTOCK` / `PERSONAL_USE`）；
   - `order.place` 携带 `expectedPreviewId`（对齐后端 V7 `trade_order.preview_id` 单次消费防重锁）与 `expectedTotalCents`，配合零 PII 本地恢复句柄（`utils/txRecovery.js`），断网或超时重进自动查询 `/api/command-receipts` 对账防重复建单。
6. **多主体电子发票与抬头档案（`pages/invoices/index` + `pages/order/index`）**：展示卖家税票政策与订单不可变快照，区分「平台自营开票」与「商家直开」，支持企业/个人抬头管理、`wx.chooseInvoiceTitle`（真机支持时）与 `wx.openDocument` 预览 PDF 发票。
7. **整批清仓定额折价协商赔偿（`pages/aftersales/index`）**：支持发起 `NEGOTIATED_COMPENSATION`（保留整批不退货按折价赔偿），展示商家反报价（`COUNTER_OFFERED`）并支持买家确认接受或升级平台仲裁。
8. **移动对公门槛与隐私合规门禁**：
   - `#703` 资金引导：订单详情页对总金额 **`< ¥2,000`（`< 200000` 分）** 的未付款订单不开放新建 `BANK` 对公银行转账，引导优先使用在线收款；
   - 隐私门禁：`app.json` 启用 `"__usePrivacyCheck__": true` 与 `"chooseAddress"` 声明，`app.js` 监听 `wx.onNeedPrivacyAuthorization` 并跳转 `pages/privacy/index` 调用 `wx.openPrivacyContract`。

---

## 2. 本地 / 局域网演示预览指南（微信开发者工具）

向老板或业务方现场演示时，无需申请正式企业 AppID 或公网备案域名，按以下 4 步即可连接本地或局域网后端：

### 第一步：启动本地后端

按 [根目录 README.md](../../README.md) §3 与 [混合 B2B 双板块演示手册](../../docs/演示手册-混合B2B双板块.md) 启动本地 Spring Boot + MySQL 8.4 演示宿主（`python tools/run_demo.py`）：

- 同机演示（微信开发者工具与后端在同一台电脑）：使用 `http://127.0.0.1:8080`。
- 局域网演示（另一台电脑或局域网环境访问）：将后端 `BIND_HOST`（或 `--host`）设为 `0.0.0.0`，记录本机局域网地址 `http://<本机局域网IP>:8080`。

### 第二步：在本地未提交副本中配置 `config.js`

打开 `clients/mini-program/config.js`，**仅在本地工作区临时修改**（切勿提交到 Git）：

```js
module.exports = {
  apiBase: "http://127.0.0.1:8080", // 局域网演示改为 "http://<局域网IP>:8080"
  allowDevelopmentPassword: true,   // 开启本地演示账号密码登录入口
};
```

> **提交红线**：已入库的 `clients/mini-program/config.js` 必须保持 `apiBase: "https://REPLACE_WITH_YOUR_API_DOMAIN"` 与 `allowDevelopmentPassword: false`，禁止提交本地/内网 IP 或真实 AppID（`tools/check_prod_env.py` 会显式告警占位/本地域名）。演示结束后请立即恢复：
> ```bash
> git checkout -- clients/mini-program/config.js clients/mini-program/project.config.json
> ```

### 第三步：导入微信开发者工具并关闭域名校验

1. 打开 **微信开发者工具** → **导入项目**，目录选择 `clients/mini-program`。
2. AppID 保持默认的测试号 / 游客模式（`project.config.json` 中已设为 `touristappid`，也可在工具界面选择个人的测试号，但不要把个人 AppID 提交入库）。
3. 点击右上角 **详情 → 本地设置**，勾选 **「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」**，然后点击工具栏 **编译**。

### 第四步：推荐演示动线

1. **免登录逛货与分享**：在底部 `首页`、`清仓`、`批发` 浏览双板块商品缩略图、类目与能力筛选（拿样/混批/自提）；进入 `商品详情` 体验双层包装换算、多规格切换与微信分享卡片；进入 `店铺主页` 查看卖家类型与税票政策。
2. **登录演示买家账号**：切到底部 `订单`（或 `进货车`）→ 点击 `去登录`，勾选隐私条款并在“测试账号密码登录”卡片输入 `seed_demo.py` 生成的 `demo_buyer_shop` / `demo_buyer_personal` 账号密码。
3. **进货车按店结算与防重提交**：在 `进货车` 体验混批门槛与单店结算；在 `确认订单` 切换 `快递物流` / `到店自提`（或使用 `wx.chooseAddress`），勾选清仓瑕疵披露条款后提交订单（携带 `expectedPreviewId` + `txRecovery`）。
4. **订单闭环、常购复购与售后开票**：在 `订单详情` 体验模拟微信支付（不扣款）、查看 8 位自提码/物流轨迹、申请/预览 PDF 电子发票；在 `售后服务` 体验定额折价还价确认；在 `我的 → 常购清单` 体验一键批量加车。

---

## 3. 生产上线前置条件、当前差距与演进边界（诚实盘点）

### 3.1 发版前配置与合规前置条件

- **域名与 AppID 替换**：将 `clients/mini-program/config.js` 的占位域名 `https://REPLACE_WITH_YOUR_API_DOMAIN` 替换为经 ICP 备案的真实 HTTPS API 域名，保持 `allowDevelopmentPassword: false`；在 `project.config.json` / 开发者工具绑定正式企业主体小程序 AppID，并在微信公众平台配置 `request`、`uploadFile`、`downloadFile` 合法域名及小程序隐私保护指引审核。
- **后端实付前置**：后端必须完成 `LIVE_MODE=true`、企业商户号与 `WECHAT_PAY_ACCOUNTS_FILE` 配置，并真机完成 0.01 元真实 `wx.requestPayment`、微信发货同步与退款验证（详见 [微信接入与资金边界](../../docs/微信接入与资金边界.md) 与 [生产部署与运维手册](../../docs/operations/01-production-deployment-and-runbook.md)）。

### 3.2 当前主干差距（`main @ 75c3c4c6`）vs 并行 P0 PR 与 P1 演进项

- **P0 阻断（已在并行 PR `fix/p0-launch-blockers` 中修复，合入后一并提审）**：
  1. **重型清仓空自提网点下单拦截**：当自营卖家所有门店均为非重型自提点或清仓 `allowedPickupPointIds` 过滤后可用网点为空时，小程序端需要显式拦截并引导切回快递物流或联系商家；
  2. **《采购订单确认单》查看补齐**：当前 PC 商城已对接 `GET /api/orders/{orderId}/document`，小程序端查看入口正在 `fix/p0-launch-blockers` 中补齐；
  3. **占位域名发布拦截增强**：强化对 `config.js` 未替换占位域名的构建/预检阻断。
- **P1 后续演进项（当前未实现）**：
  - 未接入 `wx.requestSubscribeMessage` 订阅消息引导（后端订阅通知生产下发通道亦仍为 `DEFERRED_GATEWAY_UNIMPLEMENTED` 桩）；
  - 未接入 `wx.getPhoneNumber` 手机号快捷授权及短信验证码/找回密码能力；
  - 买家端尚未开放 `PARTIAL_ASSET_RETURN`（整批部分子资产退回赔付）主动发起入口；
  - 独立收货地址簿、商品收藏与浏览足迹的云端跨端同步将在后续阶段补齐；
  - 尚未开展真实企业 AppID 真机全流程与微信审核提审验收。
