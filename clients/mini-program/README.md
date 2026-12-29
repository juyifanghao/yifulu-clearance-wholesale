# 聚方好货买家微信小程序（Flagship v2 · 17 页：5 Tab + 3 分包）

本目录为原生微信小程序买家端源码（无第三方构建框架，依赖 `tdesign-miniprogram@1.9.4` 运行时子集，可直接导入微信开发者工具运行）。所有商品价格、阶梯折扣、混批门槛、六模式运费、税票快照与库存锁定均以服务端权威计算为准，并保留完整的历史安全护栏、并发竞态保护与部署能力动态裁剪。

---

## 1. 目录与分包架构（`app.json` · 5 主 Tab + 3 功能分包共 17 页）

- **5 个主包 Tab 页**（`pages/`）：
  - `pages/home/index`（首页：自定义暖橙顶栏、10 宫格金刚区类目对齐 `#814`、双轨分流、限时特价、热销榜单、快捷采购、精选推荐流与 `#821` 减法交互精修）
  - `pages/category/index`（分类：双栏联动、场景/排序筛选、上拉分页、`#821` 精修）
  - `pages/cart/index`（购物车：按店分组、跨款混批进度条、**多批次分批结算底部抽屉 `#812`**、失效商品清理、报批单导出、`CART_TAB_INDEX === 2`）
  - `pages/orders/index`（订单中心：5 Tab、3 态待付款合并、防竞态分页保护、操作按钮降噪 `#812`、`#597` 退款冻结屏蔽提货码、`#641` 切号重置）
  - `pages/mine/index`（我的：企业会员工作台、核心数字看板、常购快补步长对齐复购 `frequentCart.js`、我的收藏半屏抽屉、**2×4 四字清爽采购服务宫格 `#822`**、电脑登录绑定/改密与注销；**`#813` 已主动移除收费 `open-type="getPhoneNumber"` 按钮**，未绑号时引导进入收货地址簿维护联系电话，仅保留已绑号脱敏回显）
- **3 个按需加载分包**（`subpackages/`，共 12 页）：
  - `catalog` 分包：`pages/detail/index`（批发阶梯价节流滑块 + 清仓实拍瑕疵锚点画布联动质检卡与子资产分摊 + **自营履约保障卡 `#814`** + 议价抽屉 + 店铺税票政策披露）、`pages/clearance/index`（企业清仓专场）、`pages/shop/index`（源头店铺主页与税票摘要）
  - `trade` 分包：`pages/checkout/index`（`POST /api/buyer/checkout-context` 云端结算上下文、重型清仓自提点白名单、防重锁单 `txRecovery.js`）、`pages/order/index`（支付倒计时、沙箱按钮 `模拟微信支付（沙箱演示）`、`< ¥2,000` 对公转账拦截、8 位提货码、物流轨迹、**脱敏版《采购确认单》预览与复制 `#820`**——剔除 `disclosureAckDigest` / `antiCounterfeitSha256`）、`pages/approval/index`（`POST /api/buyer/approval-sheet` 采购预算报批单，支持 `open-type="share"` 一键发微信给领导审批）
  - `service` 分包：`pages/aftersales/index`（退货退款、定额折价协商赔偿、部分子资产退赔 `PARTIAL_ASSET_RETURN`、**回寄单号抽屉提交 `#813`/`#822`**、证据上传防取消误报）、`pages/invoices/index`（13% 数电专票/普票净额拆算预览、抬头档案、卖家不支持类型隔离、**开票抽屉竞态修复 `#813`**）、`pages/quotes/index`（清仓议价单与到仓看货预约 `enrich=true` 实时过期）、`pages/addresses/index`（云端收货地址簿）、`pages/login/index`（**免收费 `wx.login` 一点即登 + 未勾选协议自动滑出半屏协议确认卡 `#812`/`#822`**、动态能力副标题、密码空格原样保留）、`pages/privacy/index`（隐私授权引导页）
- **公共组件、WXS 引擎与自动生成领域模块**：
  - `components/`：`custom-navbar`、`fly-cart-orb`、`jf-icon`（离线 SVG 图标）、`jf-price`、`jf-product-card`（高对比自营徽标 `#814`/`#821`）、`page-skeleton`、`seller-badge`、`state-panel`
  - `wxs/pricing.wxs`：视图层阶梯批价匹配、整数分汇总与下一阶梯立省计算
  - `wxs/bargain.wxs`：整数折扣与比挂牌省钱额计算
  - `utils/routes.js`：统一路由常量、12 条旧平铺路径无损 `normalizeRoute` 映射、Tab 意图总线、金刚区类目配置与商品兜底图解析
  - **`generated/` 自动生成文件（`#831` 单一 TS 源收敛，严禁手工编辑）**：
    - `generated/afterSalesPoolCap.js`：由 `tools/sync_shared_client_domain.py` 从 `clients/admin-web/src/domain/afterSalesPoolCap.ts` 自动生成
    - `generated/checkoutCartSync.js`：由 `tools/sync_shared_client_domain.py` 从 `clients/admin-web/src/domain/checkoutCartSync.ts` 自动生成
    - 两者均由 `tools/check_delivery.py` 执行一致性校验，修改共享规则请仅改 `clients/admin-web/src/domain/*.ts` 后重跑 `python tools/sync_shared_client_domain.py`（同目录下亦包含自动生成的 `generated/brand.js` 与 `generated/commands.js`）。

---

## 2. 新增 / 对齐的后端接口依赖

| 接口 | 方法 | 用途与当前状态 |
| --- | --- | --- |
| `/api/portal/home` | `GET` | 旗舰首页 CQRS 聚合（轮播、金刚区类目、双轨计数、限时特价、热销榜、快捷复购） |
| `/api/buyer/checkout-context` | `POST` | 单次拉取云端结算上下文（商品、重型清仓自提点、云端地址、税票政策） |
| `/api/buyer/approval-sheet` | `POST` | 试算并生成《企业采购预算报批单》（账税守恒含不含税拆分） |
| `/api/buyer/addresses` | `GET` | 云端收货地址簿查询（配合 `buyer.addressSave` / `buyer.addressDelete`） |
| `/api/buyer/favorites` | `GET` | 云端商品收藏查询（配合 `buyer.favoriteToggle` / 失效清理） |
| `/api/auth/wechat-phone` | `POST` | **后端保留接口（`V10`）**；小程序前端已于 `#813` 主动移除收费 `open-type="getPhoneNumber"` 按钮，仅保留已绑号脱敏回显（`maskPhone` / `fetchBoundPhone`） |

---

## 3. 核心安全与能力护栏

- **订阅消息同步手势**：`detail`、`checkout`、`aftersales` 均在点击同步栈通过 `subscribeNotify.requestSubscribeFromTap` 申请授权，对齐真实模板键（`QUOTATION_ISSUED` / `SHIPMENT_CREATED` / `PICKUP_PREPARED` / `AFTERSALES_RESULT`）。
- **防重锁单与 401 精细保护**：`order.place` 走 `txRecovery.js` + `/api/command-receipts`；`401 INVALID_CREDENTIALS` 保留会话，`wx.downloadFile` 返回 401 清理会话并进入 `LOGIN_REQUIRED`。
- **部署能力裁剪**：首页、分类、订单、我的、登录均读取 `/api/health` 动态同步 `enabledScenes` / `allowedSellerTypes`。
- **资金、账税与确认单脱敏红线**：`< ¥2,000` 新建订单禁止移动端新建 `BANK` 对公转账（`MOBILE_BANK_FLOOR_CENTS = 200000`）；所有金额统一整数分计算；`invoices` 13% 净额拆算满足 `exTaxCents + taxCents === netCents`；《采购确认单》前端展示与摘要复制已剔除内部摘要字段 `disclosureAckDigest` 与 `antiCounterfeitSha256`（`#820`）。

---

## 4. 本地演示与质量门禁命令

1. **构建 npm 依赖（硬前置）**：`clients/mini-program/miniprogram_npm/` 已被 `.gitignore` 忽略。新拉取代码、切换干净 worktree 或导入微信开发者工具前，必须先在 `clients/mini-program/` 执行：
   ```bash
   npm install && npm run build:npm
   ```
   （或从仓库根目录执行 `npm --prefix clients/mini-program install && npm --prefix clients/mini-program run build:npm`；若已有依赖，也可将环境变量 `TDESIGN_DIST_SRC` 指向已安装的 `tdesign-miniprogram/miniprogram_dist` 目录后再执行 `npm run build:npm`。）
2. **本地演示配置**：仅在本地未提交副本临时修改 `clients/mini-program/config.js`（禁止提交内网/本地 IP 或真实私钥；仓库默认指向正式域名 `https://mall.juyifanghao.com` 且 `allowDevelopmentPassword: false`）。
3. **微信开发者工具**：导入 `clients/mini-program`，勾选「不校验合法域名…」后编译预览。
4. **自动化校验**：
   ```bash
   npm --prefix clients/admin-web run test:fe-all
   python tools/check_delivery.py
   python tools/pre_pr_check.py
   ```
