# 聚方好货买家微信小程序（Flagship v2 · 5 Tab + 3 分包）

本目录为原生微信小程序买家端源码（无第三方构建框架，可直接导入微信开发者工具运行）。所有商品价格、阶梯折扣、混批门槛、六模式运费、税票快照与库存锁定均以服务端权威计算为准，并保留完整的历史安全护栏、并发竞态保护与部署能力动态裁剪。

---

## 1. 目录与分包架构（`app.json` · 5 主 Tab + 3 功能分包）

- **5 个主包 Tab 页**（`pages/`）：
  - `pages/home/index`（首页：自定义暖橙顶栏、10 宫格金刚区、双轨分流、限时特价、热销榜单、快捷采购、精选推荐流）
  - `pages/category/index`（分类：双栏联动、场景/排序筛选、上拉分页）
  - `pages/cart/index`（购物车：按店分组、跨款混批进度条、失效商品清理、报批单导出、`CART_TAB_INDEX === 2`）
  - `pages/orders/index`（订单中心：5 Tab、3 态待付款合并、防竞态分页保护、`#597` 退款冻结屏蔽提货码、`#641` 切号重置）
  - `pages/mine/index`（我的：VIP 工作台、4 列看板、常购清单步长对齐复购 `frequentCart.js`、云端收藏、微信手机号可选绑定、PC 账密绑定/改密与注销）
- **3 个按需加载分包**（`subpackages/`）：
  - `catalog` 分包：`pages/detail/index`（批发阶梯价节流滑块 + 清仓瑕疵锚点/子资产分摊/议价抽屉 + 店铺税票政策披露）、`pages/clearance/index`（企业清仓专场）、`pages/shop/index`（源头店铺主页与税票摘要）
  - `trade` 分包：`pages/checkout/index`（`POST /api/buyer/checkout-context` 云端结算上下文、重型清仓自提点白名单、防重锁单 `txRecovery.js`）、`pages/order/index`（支付倒计时、`< ¥2,000` 对公转账拦截、8 位提货码、物流轨迹、《采购确认单》）、`pages/approval/index`（`POST /api/buyer/approval-sheet` 采购预算报批单）
  - `service` 分包：`pages/aftersales/index`（退货退款、定额折价协商赔偿、部分子资产退赔 `PARTIAL_ASSET_RETURN`、证据上传防取消误报）、`pages/invoices/index`（13% 数电专票/普票净额拆算预览、抬头档案、卖家不支持类型隔离）、`pages/quotes/index`（清仓议价单与到仓看货预约 `enrich=true` 实时过期）、`pages/addresses/index`（云端收货地址簿）、`pages/login/index`（动态能力副标题、密码空格原样保留）、`pages/privacy/index`（隐私授权引导页）
- **公共组件与 WXS 引擎**：
  - `components/`：`custom-navbar`、`fly-cart-orb`、`jf-icon`（离线 SVG 图标）、`jf-price`、`jf-product-card`、`page-skeleton`、`seller-badge`、`state-panel`
  - `wxs/pricing.wxs`：视图层阶梯批价匹配、整数分汇总与下一阶梯立省计算
  - `wxs/bargain.wxs`：整数折扣、省钱额与 `[22, 97]` 区间成交率计算
  - `utils/routes.js`：统一路由常量、12 条旧平铺路径无损 `normalizeRoute` 映射、Tab 意图总线、10 宫格配置与商品兜底图解析

---

## 2. 新增 / 对齐的后端接口依赖

| 接口 | 方法 | 用途 |
| --- | --- | --- |
| `/api/portal/home` | `GET` | 旗舰首页 CQRS 聚合（轮播、10 宫格、双轨计数、限时特价、热销榜、快捷复购） |
| `/api/buyer/checkout-context` | `POST` | 单次拉取云端结算上下文（商品、重型清仓自提点、云端地址、税票政策） |
| `/api/buyer/approval-sheet` | `POST` | 试算并生成《企业采购预算报批单》（账税守恒含不含税拆分） |
| `/api/buyer/addresses` | `GET` | 云端收货地址簿查询（配合 `buyer.addressSave` / `buyer.addressDelete`） |
| `/api/buyer/favorites` | `GET` | 云端商品收藏查询（配合 `buyer.favoriteToggle` / 失效清理） |
| `/api/auth/wechat-phone` | `POST` | 可选微信手机号快捷绑定 |

---

## 3. 核心安全与能力护栏

- **订阅消息同步手势**：`detail`、`checkout`、`aftersales` 均在点击同步栈通过 `subscribeNotify.requestSubscribeFromTap` 申请授权，对齐真实模板键（`QUOTATION_ISSUED` / `SHIPMENT_CREATED` / `PICKUP_PREPARED` / `AFTERSALES_RESULT`）。
- **防重锁单与 401 精细保护**：`order.place` 走 `txRecovery.js` + `/api/command-receipts`；`401 INVALID_CREDENTIALS` 保留会话，`wx.downloadFile` 返回 401 清理会话并进入 `LOGIN_REQUIRED`。
- **部署能力裁剪**：首页、分类、订单、我的、登录均读取 `/api/health` 动态同步 `enabledScenes` / `allowedSellerTypes`。
- **资金与账税红线**：`< ¥2,000` 新建订单禁止移动端新建 `BANK` 对公转账；所有金额统一整数分计算；`invoices` 13% 净额拆算满足 `exTaxCents + taxCents === netCents`。

---

## 4. 本地演示与质量门禁命令

1. **构建 npm 依赖（硬前置）**：`clients/mini-program/miniprogram_npm/` 已被 `.gitignore` 忽略。新拉取代码、切换干净 worktree 或导入微信开发者工具前，必须先在 `clients/mini-program/` 执行：
   ```bash
   npm run build:npm
   ```
   若当前目录缺少 `node_modules/`，请先执行 `npm install` 安装依赖，或将环境变量 `TDESIGN_DIST_SRC` 指向已安装的 `tdesign-miniprogram/miniprogram_dist` 目录后再执行 `npm run build:npm`。
2. **本地演示配置**：仅在本地未提交副本临时修改 `clients/mini-program/config.js`（禁止提交内网/本地 IP 或真实 AppID）。
3. **微信开发者工具**：导入 `clients/mini-program`，勾选「不校验合法域名…」后编译预览。
4. **自动化校验**：
   ```bash
   npm --prefix clients/admin-web run test:fe-all
   python tools/check_delivery.py
   python tools/pre_pr_check.py
   ```
