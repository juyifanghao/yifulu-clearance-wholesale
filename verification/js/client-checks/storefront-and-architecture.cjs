/* 客户端契约检查分组：C036–C040 */
async function registerChecks(ctx) {
  const {
    test, assert, fs, path, vm, root, mini, webSrcRoot,
    assertWebErrorMapping, listWebDirFiles, readWebBundle,
    loadModule, mockApi, createScopedTimers, createMiniResolver, mockPage,
  } = ctx;
  await test(
    "C036",
    "PC/Web 1688买家商城默认免登录逛店、完整对接目录/进货单/门店自提/模拟支付/开票/议价真实契约且无CSP内联样式或生硬枚举泄露",
    () => {
      const sfDir = path.join(root, "clients/admin-web/src/pages/storefront");
      const requiredFiles = [
        "StorefrontApp.tsx",
        "StorefrontHeader.tsx",
        "CatalogGrid.tsx",
        "ProductDetailModal.tsx",
        "ShopView.tsx",
        "CartDrawer.tsx",
        "CheckoutModal.tsx",
        "BuyerCenterView.tsx",
        "AfterSalesOpenModal.tsx",
        "storefrontApi.ts",
        "storefrontFormat.ts",
        "storefrontRouting.ts",
        "StorefrontIcons.tsx",
        "storefrontTypes.ts",
      ];
      for (const file of requiredFiles) {
        assert(
          fs.existsSync(path.join(sfDir, file)),
          `missing storefront module ${file}`,
        );
      }
      assert(
        fs.existsSync(path.join(root, "clients/admin-web/src/storefront.css")),
        "missing storefront.css",
      );

      const appSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/App.tsx"),
        "utf8",
      );
      const buyerSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/Buyer.tsx"),
        "utf8",
      );
      const sfApiSrc = fs.readFileSync(
        path.join(sfDir, "storefrontApi.ts"),
        "utf8",
      );
      const detailSrc = readWebBundle(
        "pages/storefront/ProductDetailModal.tsx",
        "pages/storefront/product-detail",
      );
      const checkoutSrc = [
        fs.readFileSync(path.join(sfDir, "CheckoutModal.tsx"), "utf8"),
        ...fs
          .readdirSync(path.join(sfDir, "checkout"))
          .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
          .map((name) => fs.readFileSync(path.join(sfDir, "checkout", name), "utf8")),
      ].join("\n");
      const centerSrc = readWebBundle(
        "pages/storefront/BuyerCenterView.tsx",
        "pages/storefront/buyer-center",
      );

      // 1. 默认 /console/ 免登录进入 StorefrontApp，采用 HashRouter + QueryClientProvider 保留 #merchant/#supplier/#platform 工作台路由与 Buyer.tsx 兼容导出
      assert(appSrc.includes("<StorefrontApp"), "App.tsx must mount StorefrontApp");
      const navigationImports = appSrc.match(/import\s*\{([^}]*)\}\s*from "\.\/domain\/navigation"/)?.[1];
      for (const name of ["resolveSyncedHash", "sectionFromHash", "workspaceFromHash"]) {
        assert(navigationImports?.split(",").some(entry => entry.trim() === name), "App must import " + name);
      }
      const routerImports = appSrc.match(/import\s*\{([^}]*)\}\s*from "react-router-dom"/)?.[1];
      for (const name of ["HashRouter", "Route", "Routes", "useLocation", "useNavigate"]) {
        assert(routerImports?.split(",").some(entry => entry.trim() === name), "App must import " + name + " from react-router-dom");
      }
      assert(appSrc.includes('from "@tanstack/react-query"') && appSrc.includes("<QueryClientProvider"),
        "App.tsx must wrap root in TanStack QueryClientProvider");
      assert(appSrc.includes("<HashRouter") && appSrc.includes("<Routes>"),
        "App.tsx must render declarative HashRouter + Routes");
      assert(!appSrc.includes('window.addEventListener("hashchange"') && !appSrc.includes("window.history.replaceState"),
        "App.tsx must replace manual hashchange listener and history.replaceState with react-router-dom");
      assert(appSrc.includes("const workspace = workspaceFromHash(routeHash)") &&
        appSrc.includes("resolveSyncedHash(targetWorkspace, currentActualHash)"),
        "App.tsx must derive workspace from router location and sync canonical hash via resolveSyncedHash");
      const navigation = fs.readFileSync(path.join(webSrcRoot, "domain/navigation.ts"), "utf8");
      for (const hash of ["#market", "#merchant", "#platform", "#supplier"]) {
        assert(navigation.includes(JSON.stringify(hash)), "navigation must define " + hash);
      }
      for (const exp of ["export function LiveLogin", "export function LiveOnboarding", "export function BuyerApp"]) {
        assert(buyerSrc.includes(exp), `Buyer.tsx must keep backward-compatible ${exp}`);
      }

      // 2. 真实契约与命令全链路接线
      for (const route of [
        "/api/catalog",
        "/api/shops/",
        "/api/cart",
        "/api/media/",
        "/api/order-media/",
        "/api/pickup-code/",
        "/api/shipments/",
        "/api/wechat/prepay",
        "/api/wechat/simulator/pay",
      ]) {
        assert(sfApiSrc.includes(route), `storefrontApi.ts must wire ${route}`);
      }
      for (const cmd of [
        "cart.change",
        "checkout.preview",
        "order.place",
        "payment.create",
        "payment.voucher",
        "order.cancel",
        "shipment.receive",
        "quotation.request",
        "quotation.accept",
        "appointment.request",
        "aftersales.open",
        "invoice.profileSave",
        "invoice.request",
      ]) {
        assert(sfApiSrc.includes(`"${cmd}"`), `storefrontApi.ts must wire command ${cmd}`);
      }

      // 3. 诚实标注模拟支付、负向错误中文映射、清仓清单不暴露内部 assetRef、旧版微信阻断文案已移除
      assert(
        checkoutSrc.includes("演示免扣款") && checkoutSrc.includes("不产生真实扣款"),
        "CheckoutModal must clearly label simulated WeChat payment as demo/non-charging",
      );
      assert(!detailSrc.includes("asset.assetRef"), "ProductDetailModal must not expose raw assetRef");
      assert(detailSrc.includes("supportsPickup(detail)"), "ProductDetailModal must gate pickup points by supportsPickup");
      assert(centerSrc.includes("接受报价并下单"), "BuyerCenterView must support 1-click quote accept & order");
      assert(!buyerSrc.includes("（{cat.code}）"), "Buyer.tsx must not display raw English category code in parentheses");
      assert(!buyerSrc.includes("买家采购请使用微信小程序"), "Buyer.tsx must remove obsolete mini-program-only blocker");
      for (const negCode of [
        "BELOW_MINIMUM",
        "INVALID_PURCHASE_STEP",
        "PICKUP_POINT_REQUIRED",
        "INVOICE_SELF_OPERATED_ONLY",
        "CHECKOUT_QUOTE_EXPIRED",
      ]) {
        assertWebErrorMapping(sfApiSrc, "buyer", negCode);
      }

      // 4. 严格 CSP 门禁：递归扫描商城目录（含子模块）全部源码与 Buyer.tsx，严禁任何内联 style={{}} / style={}
      for (const [relPath, src] of listWebDirFiles("pages/storefront")) {
        assert(!src.includes("style={{"), `${relPath} must not use inline style={{}}`);
        assert(!/\bstyle=\{/.test(src), `${relPath} must not use inline style={}`);
      }
      assert(!buyerSrc.includes("style={{"), "Buyer.tsx must not use inline style={{}}");
      assert(!/\bstyle=\{/.test(buyerSrc), "Buyer.tsx must not use inline style={}");
    },
  );
  await test(
    "C037",
    "管理端完成产品化升级：真实商品与订单缩略图、商家实时统计聚合、快捷搜索与商城入口、极简发布核销且零晦涩术语与零内联样式",
    () => {
      const readWeb = (rel) =>
        fs.readFileSync(path.join(root, "clients/admin-web/src", rel), "utf8");
      const apiSrc = [
        "services/api.ts",
        "services/apiCore.ts",
        "services/apiMappers.ts",
        "services/apiProductMapper.ts",
        "services/platformReads.ts",
        "services/platformOpsReads.ts",
        "services/platformCommands.ts",
      ].map(readWeb).join("\n");
      const appSrc = readWeb("App.tsx");
      const uiSrc = readWeb("components/ui.tsx");
      const thumbSrc = readWeb("components/ProductThumb.tsx");
      const mpVisualSrc = readWeb("components/MerchantProductVisual.tsx");
      const supplierShellSrc = readWeb("components/SupplierShell.tsx");
      const dashSrc = readWeb("pages/Dashboards.tsx");
      const mgmtSrc = readWeb("pages/Management.tsx");
      const prodSrc = readWebBundle("pages/Products.tsx", "pages/products");
      const financeSrc = readWeb("pages/PlatformFinancePage.tsx");
      const portalSrc = readWeb("pages/SupplierPortalPage.tsx");
      const mDashSrc = readWeb("pages/merchant/MerchantDashboardPage.tsx");
      const offersSrc = readWebBundle("pages/merchant/OffersPage.tsx", "pages/merchant/offers");
      const lotsSrc = readWebBundle("pages/merchant/ClearanceLotsPage.tsx", "pages/merchant/clearance");
      const shipSrc = readWebBundle("pages/merchant/ShippingPage.tsx", "pages/merchant/shipping");
      const storeSrc = readWeb("pages/merchant/StoreSettingsPage.tsx");
      const inqSrc = readWeb("pages/merchant/InquiriesPage.tsx");
      const mAfSrc = readWeb("pages/merchant/MerchantAfterSalesPage.tsx");
      const supSrc = readWeb("pages/merchant/SuppliersPage.tsx");

      assert(
        apiSrc.includes("/api/media/") &&
          apiSrc.includes("/api/order-media/") &&
          apiSrc.includes("formatBuyerContact"),
        "api.ts must populate real product/order media URLs and humanized buyer contacts",
      );
      assert(
        thumbSrc.includes("<img") && mpVisualSrc.includes("<img"),
        "ProductThumb and MerchantProductVisual must render real <img> thumbnails with fallback",
      );
      assert(
        appSrc.includes("enrichedMerchants") &&
          appSrc.includes("publishedProducts") &&
          appSrc.includes("paidOrderCount"),
        "App.tsx must aggregate live merchant product counts and paid GMV",
      );
      assert(
        dashSrc.includes("PlatformComboChart") &&
          dashSrc.includes("platform-combo-chart"),
        "PlatformDashboard must render real 7d/30d SVG combo chart",
      );
      assert(
        uiSrc.includes("QuickSearchBar") &&
          uiSrc.includes('href="#market"') &&
          supplierShellSrc.includes('href="#market"') &&
          portalSrc.includes('href="#market"'),
        "Platform, Merchant, and Supplier headers must expose QuickSearchBar and #market storefront jump",
      );
      assert(
        offersSrc.includes("showCustomCodes") &&
          offersSrc.includes("WHOLESALE_UNIT_PILLS") &&
          lotsSrc.includes("CONDITION_OPTIONS") &&
          !lotsSrc.includes('placeholder="资产编号 assetRef"'),
        "Wholesale and Clearance publish drawers must auto-generate codes and eliminate manual assetRef inputs",
      );
      assert(
        shipSrc.includes("备妥通知自提") &&
          shipSrc.includes("inline-pickup-verify") &&
          shipSrc.includes('aria-label="列表快捷提货码输入"') &&
          shipSrc.includes("核对交付数量") &&
          shipSrc.includes("onClick={() => void handleStationConfirmHandover()}") &&
          shipSrc.includes("确认当面交付并核销"),
        "ShippingPage must provide pickup ready notification, inline code lookup and explicit handover confirmation",
      );

      const ownedBackofficeFiles = [
        ["ui.tsx", uiSrc],
        ["primitives.tsx", readWeb("components/primitives.tsx")],
        ["format.ts", readWeb("utils/format.ts")],
        ["ProductThumb.tsx", thumbSrc],
        ["MerchantProductVisual.tsx", mpVisualSrc],
        ["SupplierShell.tsx", supplierShellSrc],
        ["Dashboards.tsx", dashSrc],
        ["Management.tsx", mgmtSrc],
        ["Products.tsx", prodSrc],
        ["PlatformFinancePage.tsx", financeSrc],
        ["SupplierPortalPage.tsx", portalSrc],
        ["MerchantDashboardPage.tsx", mDashSrc],
        ["OffersPage.tsx", offersSrc],
        ["ClearanceLotsPage.tsx", lotsSrc],
        ["ShippingPage.tsx", shipSrc],
        ["StoreSettingsPage.tsx", storeSrc],
        ["InquiriesPage.tsx", inqSrc],
        ["MerchantAfterSalesPage.tsx", mAfSrc],
        ["SuppliersPage.tsx", supSrc],
        ["constants/domainLabels.ts", readWeb("constants/domainLabels.ts")],
        ...listWebDirFiles("pages/management"),
        ...listWebDirFiles("pages/finance"),
        ...listWebDirFiles("pages/products"),
        ...listWebDirFiles("pages/merchant/offers"),
        ...listWebDirFiles("pages/merchant/clearance"),
        ...listWebDirFiles("pages/merchant/shipping"),
      ];
      const forbiddenJargon = [
        "将在后续步骤提供",
        "需要帮助？",
        "当前接口尚未提供按日时间序列",
        "实时经营数据来自服务端聚合看板",
        "整批买断 TAKE_ALL",
        "按件清仓 PIECE",
      ];
      for (const [name, src] of ownedBackofficeFiles) {
        assert(!src.includes("style={{"), `${name} must not use inline style={{}}`);
        for (const phrase of forbiddenJargon) {
          assert(
            !src.includes(phrase),
            `${name} must not contain obsolete placeholder/jargon "${phrase}"`,
          );
        }
      }
    },
  );
  await test(
    "C038",
    "管理端大页面已完成按领域子模块拆分与共享枚举字典收敛（单文件行数门禁）",
    () => {
      const mgmtLines = fs
        .readFileSync(path.join(webSrcRoot, "pages/Management.tsx"), "utf8")
        .split(/\r?\n/).length;
      const finLines = fs
        .readFileSync(
          path.join(webSrcRoot, "pages/PlatformFinancePage.tsx"),
          "utf8",
        )
        .split(/\r?\n/).length;
      assert(
        mgmtLines <= 50,
        `Management.tsx barrel should be <=50 lines, got ${mgmtLines}`,
      );
      assert(
        finLines <= 600,
        `PlatformFinancePage.tsx coordinator should be <=600 lines, got ${finLines}`,
      );
      const mgmtSubFiles = listWebDirFiles("pages/management");
      const mgmtPageFiles = mgmtSubFiles.filter(([rel]) =>
        /^pages\/management\/[^/]+Page\.tsx$/.test(rel),
      );
      const finSubFiles = listWebDirFiles("pages/finance");
      const finSectionFiles = finSubFiles.filter(([rel]) =>
        /^pages\/finance\/[^/]+Section\.tsx$/.test(rel),
      );
      assert.strictEqual(mgmtPageFiles.length, 7, "expected 7 management sub-pages");
      assert.strictEqual(finSectionFiles.length, 5, "expected 5 finance sub-sections");
      for (const [subRel, text] of [...mgmtSubFiles, ...finSubFiles]) {
        const lineCount = text.split(/\r?\n/).length;
        assert(
          lineCount <= 1000,
          `${subRel} should stay <=1000 lines for parallel Agent safety, got ${lineCount}`,
        );
      }
      const labelsSrc = fs.readFileSync(
        path.join(webSrcRoot, "constants/domainLabels.ts"),
        "utf8",
      );
      for (const sym of [
        "PAYMENT_STATE_LABEL",
        "AFTERSALES_RAW_LABEL",
        "ACTOR_ROLE_LABEL",
        "ROLE_CODE_LABEL",
        "INVOICE_STATE_LABEL",
        "WECHAT_SHIPPING_SYNC_STATE_LABEL",
      ]) {
        assert(
          labelsSrc.includes(`export const ${sym}`),
          `domainLabels.ts must export ${sym}`,
        );
      }
    },
  );
  await test(
    "C039",
    "四端商业化深度体验门禁：全页面多规格矩阵、代发发布修订闭环、专票/关单口径修正、全站零内联样式与小程序微信原生地址抬头导入",
    () => {
      const readWeb = (rel) =>
        fs.readFileSync(path.join(webSrcRoot, rel), "utf8");

      // 1. 扫描整个 clients/admin-web/src 下全部源码（除 generated 外），强制 0 处内联 style={{ 与 0 处 window.confirm/prompt/alert
      const walkWeb = (dir) =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((entry) =>
            entry.isDirectory()
              ? walkWeb(path.join(dir, entry.name))
              : [path.join(dir, entry.name)],
          );
      for (const file of walkWeb(webSrcRoot).filter(
        (f) => /\.[jt]sx?$/.test(f) && !f.includes("generated"),
      )) {
        const rel = path.relative(webSrcRoot, file);
        const src = fs.readFileSync(file, "utf8");
        assert(!src.includes("style={{"), `${rel} must not use inline style={{}}`);
        assert(!/\bwindow\.(?:confirm|prompt|alert)\s*\(/.test(src), `${rel} must not use native browser confirm/prompt/alert`);
      }

      // 2. U1 PC 商城：全页面详情、多规格批量采购矩阵、用户隔离地址簿、看货预约闭环
      const sfApp = readWebBundle(
        "pages/storefront/StorefrontApp.tsx",
        "pages/storefront/app",
      );
      const sfDetail = readWebBundle(
        "pages/storefront/ProductDetailModal.tsx",
        "pages/storefront/product-detail",
      );
      const sfCheckout = readWebBundle(
        "pages/storefront/CheckoutModal.tsx",
        "pages/storefront/checkout",
      );
      const sfCenter = readWebBundle(
        "pages/storefront/BuyerCenterView.tsx",
        "pages/storefront/buyer-center",
      );
      assert(sfApp.includes('"product"'), "StorefrontApp must support full-page product view");
      assert(sfDetail.includes("siblingSkus"), "ProductDetailModal must wire multi-SKU sibling matrix");
      assert(!sfCheckout.includes("13857108800") || sfCheckout.includes("liveMode"), "CheckoutModal must not hardcode global phone into real user sessions");
      assert(sfCenter.includes("appointments"), "BuyerCenterView must wire buyer viewing appointments");

      // 3. U2 商家与代发工作台：PARTIALLY_SHIPPED 解锁、wholesale.revise 与代发履约选择器、多图上传预览
      const mApi = readWebBundle("pages/merchant/merchantApi.ts", "pages/merchant/api");
      const portal = readWeb("pages/SupplierPortalPage.tsx");
      const suppliers = readWeb("pages/merchant/SuppliersPage.tsx");
      assert(mApi.includes('"wholesale.revise"'), "merchantApi.ts must wire wholesale.revise");
      assert(portal.includes("PARTIALLY_SHIPPED") && suppliers.includes("PARTIALLY_SHIPPED"), "SupplierPortalPage and SuppliersPage must handle PARTIALLY_SHIPPED");
      assert(
        fs.existsSync(path.join(webSrcRoot, "pages/merchant/FulfillmentModeFields.tsx")) &&
          fs.existsSync(path.join(webSrcRoot, "pages/merchant/ProductGalleryUploader.tsx")),
        "Merchant pages must include FulfillmentModeFields and ProductGalleryUploader",
      );

      // 4. U3 平台与财务中台：增值税专票 SPECIAL 识别、未付关单「已关闭」口径、证照水单全屏灯箱与审计运行中心
      const apiSrc = [
        "services/api.ts",
        "services/apiCore.ts",
        "services/apiMappers.ts",
        "services/apiProductMapper.ts",
        "services/platformReads.ts",
        "services/platformOpsReads.ts",
        "services/platformCommands.ts",
      ].map(readWeb).join("\n");
      const invSec = readWeb("pages/finance/InvoicesSection.tsx");
      const settingsSrc = readWeb("pages/management/SettingsPage.tsx");
      const orderModel = readWeb("domain/orderModel.ts");
      assert(/const mapOrder\s*=[^;]+?=>\s*mapTradeOrder\(raw,/.test(apiSrc),
        "api.ts mapOrder must delegate to the canonical trade order mapper");
      assert(/state === "CANCELLED" \|\| \(state === "CLOSED" && paymentState !== "PAID"\)\) return "CLOSED"/.test(orderModel) &&
        /CLOSED:\s*"已关闭"/.test(orderModel), "Cancelled and unpaid closed orders must map to CLOSED / 已关闭");
      assert(invSec.includes('"SPECIAL"'), "InvoicesSection must recognize backend SPECIAL VAT invoices");
      assert(
        fs.existsSync(path.join(webSrcRoot, "components/Overlays.tsx")) &&
          fs.existsSync(path.join(webSrcRoot, "components/EvidenceImage.tsx")),
        "Shared Overlays.tsx (Drawer/ImageLightbox/Popconfirm) and EvidenceImage.tsx must exist",
      );
      assert(settingsSrc.includes("loadAuditLogs") && settingsSrc.includes("runSystemJobs"), "SettingsPage must wire platform audit logs and job scheduler");

      // 5. U4 微信小程序：隐藏常规校验英文追踪号、接入微信收货地址与发票抬头、补齐看货预约视图
      const stateWxml = fs.readFileSync(path.join(mini, "templates/state.wxml"), "utf8");
      const mpCheckout = fs.readFileSync(path.join(mini, "pages/checkout/index.js"), "utf8");
      const mpInvoices = fs.readFileSync(path.join(mini, "pages/invoices/index.js"), "utf8");
      const mpQuotes = fs.readFileSync(path.join(mini, "pages/quotes/index.js"), "utf8");
      assert(!stateWxml.includes("服务参考号："), "templates/state.wxml must not expose raw errorRef trace codes to buyers");
      assert(mpCheckout.includes("chooseAddress"), "mini-program checkout must support wx.chooseAddress");
      assert(mpInvoices.includes("chooseInvoiceTitle"), "mini-program invoices must support wx.chooseInvoiceTitle");
      assert(mpQuotes.includes("appointments"), "mini-program quotes page must wire viewing appointments");
    },
  );
  await test(
    "C040",
    "双向命令全量覆盖门禁与小程序原子加购/事务清车/改价二次确认行为校验",
    async () => {
      // 1. 双向命令覆盖门禁：后端注册表 70 个命令除历史兼容别名 merchant.member（已被 role.binding 替代）外，必须在四端手写业务源码中真实接入
      const cmdRegistry = JSON.parse(
        fs.readFileSync(path.join(root, "docs/api/command-registry.json"), "utf8"),
      );
      const walkHandwritten = (dir, exts) =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((entry) => {
            if (entry.name === "generated" || entry.name === "node_modules" || entry.name === "dist") {
              return [];
            }
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) return walkHandwritten(full, exts);
            return exts.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
          });
      const allClientSrc = [
        ...walkHandwritten(webSrcRoot, [".ts", ".tsx"]),
        ...walkHandwritten(mini, [".js"]),
      ]
        .map((f) => fs.readFileSync(f, "utf8"))
        .join("\n");
      const documentedLegacyAliases = new Set([
        "merchant.member",
        "aftersales.attributeRefundSource",
        "inventory.recordLegacyStocktake",
        "inventory.verifyLegacyFulfillment",
        "inventory.verifyLegacyRestockUnit",
        "shipment.attributeHistoricalRefund",
      ]);
      const unwired = Object.keys(cmdRegistry).filter(
        (cmd) =>
          !documentedLegacyAliases.has(cmd) &&
          !allClientSrc.includes(`"${cmd}"`) &&
          !allClientSrc.includes(`'${cmd}'`),
      );
      assert.deepStrictEqual(
        unwired,
        [],
        `后端命令注册表存在未接入前端UI的孤儿命令: ${unwired.join(", ")}`,
      );

      // 2. 小程序详情页加购走 cart.batchChange 增量 delta（不覆盖原车内件数）
      const batchCalls = [];
      const detailPage = mockPage("detail", {
        request: async (url) => {
          if (url === "/api/catalog/lst_mp_1") {
            return {
              id: "lst_mp_1",
              scene: "WHOLESALE",
              title: "加厚封箱胶带",
              merchantId: "mer_1",
              merchantName: "自营仓",
              sellerType: "SELF_OPERATED",
              unit: "箱",
              minOrderQty: 2,
              purchaseStep: 1,
              priceCents: 2000,
              available: 50,
              tiers: [{ threshold: 1, unitPriceCents: 2000 }],
              deliveryMethods: ["SHIP"],
              images: [],
            };
          }
          return { items: [] };
        },
        command: async (name, body) => {
          if (name === "cart.batchChange") {
            batchCalls.push(JSON.parse(JSON.stringify(body)));
            return { version: 2, items: [{ listingId: "lst_mp_1", quantity: 8, selected: true }] };
          }
          return {};
        },
      });
      detailPage.onLoad({ id: "lst_mp_1" });
      await detailPage.load("lst_mp_1");
      detailPage.setData({ qty: 3 });
      await detailPage.add();
      assert.strictEqual(batchCalls.length, 1);
      assert.strictEqual(batchCalls[0].items[0].delta, 3);

      // 3. 小程序结算页携带 fromCart 并在重核价金额变化时阻断自动提交、要求买家二次确认
      let previewSeq = 0;
      let placeCount = 0;
      const mpCheckoutPage = mockPage("checkout", {
        request: async (url) => {
          if (url === "/api/catalog/lst_mp_1") {
            return {
              id: "lst_mp_1",
              scene: "WHOLESALE",
              title: "加厚封箱胶带",
              merchantId: "mer_1",
              merchantName: "自营仓",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["SHIP"],
              tiers: [{ threshold: 1, unitPriceCents: 2000 }],
              priceCents: 2000,
            };
          }
          if (url === "/api/shops/mer_1" || url === "/api/catalog/shops/mer_1") {
            return {
              merchantId: "mer_1",
              legalName: "浙江易富路自营供应链有限公司",
              shopName: "自营仓",
              sellerType: "SELF_OPERATED",
              pickupPoints: [],
            };
          }
          return { items: [] };
        },
        command: async (name, body) => {
          if (name === "checkout.preview") {
            assert.strictEqual(body.fromCart, true, "购物车进入结算须携带 fromCart: true");
            previewSeq += 1;
            const goods = previewSeq === 1 ? 4000 : 5000;
            return {
              id: `quo_${previewSeq}`,
              goodsCents: goods,
              freightCents: 600,
              totalCents: goods + 600,
              expiresAt: "2027-02-01T12:00:00Z",
              lines: [{ listingId: "lst_mp_1", title: "加厚封箱胶带", quantity: 2, goodsCents: goods }],
              pricingBreakdown: [],
            };
          }
          if (name === "order.place") {
            if (previewSeq === 1) {
              const err = new Error("CHECKOUT_CHANGED_REPREVIEW");
              err.code = "CHECKOUT_CHANGED_REPREVIEW";
              throw err;
            }
            placeCount += 1;
            return { id: "ord_mp_ok" };
          }
          return {};
        },
      });
      mpCheckoutPage._storage.set("market.checkout.selections", [
        { listingId: "lst_mp_1", quantity: 2, quotationId: "" },
      ]);
      mpCheckoutPage._storage.set("market.checkout.fromCart", true);
      mpCheckoutPage.onLoad({});
      await new Promise((r) => setTimeout(r, 20));
      mpCheckoutPage.setData({
        receiver: "林采购",
        phone: "13800001111",
        address: "杭州市萧山区1号",
      });
      await mpCheckoutPage.preview();
      assert.strictEqual(mpCheckoutPage.data.quote.totalCents, 4600);
      await mpCheckoutPage.submit();
      assert.strictEqual(placeCount, 0, "价格变动时第1次点击不得直接创建订单");
      assert(Boolean(mpCheckoutPage.data.priceDiffNotice), "必须设置 priceDiffNotice 提示买家确认新价");
      await mpCheckoutPage.submit();
      assert.strictEqual(placeCount, 1, "买家二次点击确认后方可提交新价格订单");

      // 4. 小程序结算页捕获 CART_CHANGED_REPREVIEW（减量 10 -> 5 同步刷新并二次确认；移除/取消勾选空余时返回进货车）
      let cartSyncPlaceCount = 0;
      let cartSyncMode = "REDUCE";
      const navLog = [];
      const mpCartSyncPage = mockPage("checkout", {
        go: (url) => navLog.push(url),
        request: async (url) => {
          if (url === "/api/catalog/lst_mp_sync") {
            return {
              id: "lst_mp_sync",
              scene: "WHOLESALE",
              title: "测试批发胶带",
              merchantId: "mer_1",
              merchantName: "自营仓",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["SHIP"],
              tiers: [{ threshold: 1, unitPriceCents: 2800 }],
              priceCents: 2800,
            };
          }
          if (url === "/api/shops/mer_1" || url === "/api/catalog/shops/mer_1") {
            return {
              merchantId: "mer_1",
              legalName: "浙江易富路自营供应链有限公司",
              shopName: "自营仓",
              sellerType: "SELF_OPERATED",
              pickupPoints: [],
            };
          }
          if (url === "/api/cart") {
            if (cartSyncMode === "REDUCE") {
              return {
                items: [
                  { listingId: "lst_mp_sync", merchantId: "mer_1", quantity: 5, selected: true },
                  { listingId: "lst_other", merchantId: "mer_2", quantity: 4, selected: false },
                ],
                merchantGroups: [
                  {
                    merchantId: "mer_1",
                    lines: [{ listingId: "lst_mp_sync", title: "测试批发胶带", quantity: 5, selected: true }],
                  },
                ],
              };
            }
            return {
              items: [
                { listingId: "lst_mp_sync", merchantId: "mer_1", quantity: 5, selected: false },
              ],
              merchantGroups: [],
            };
          }
          return { items: [] };
        },
        command: async (name, body) => {
          if (name === "checkout.preview") {
            const qty = body.selections[0].quantity;
            const goods = qty * 2800;
            return {
              id: `quo_sync_${qty}`,
              goodsCents: goods,
              freightCents: 1000,
              totalCents: goods + 1000,
              expiresAt: "2027-02-01T12:00:00Z",
              lines: [{ listingId: "lst_mp_sync", title: "测试批发胶带", quantity: qty, goodsCents: goods }],
              pricingBreakdown: [],
            };
          }
          if (name === "order.place") {
            if (body.checkoutQuoteId === "quo_sync_10" || cartSyncMode === "UNSELECT") {
              const err = new Error("CART_CHANGED_REPREVIEW");
              err.code = "CART_CHANGED_REPREVIEW";
              throw err;
            }
            cartSyncPlaceCount += 1;
            return { id: "ord_mp_sync_5" };
          }
          return {};
        },
      });
      mpCartSyncPage._storage.set("market.checkout.selections", [
        { listingId: "lst_mp_sync", quantity: 10, quotationId: "" },
      ]);
      mpCartSyncPage._storage.set("market.checkout.fromCart", true);
      mpCartSyncPage.onLoad({});
      await new Promise((r) => setTimeout(r, 20));
      mpCartSyncPage.setData({
        receiver: "林采购",
        phone: "13800001111",
        address: "杭州市萧山区1号",
      });
      await mpCartSyncPage.preview();
      assert.strictEqual(mpCartSyncPage.data.quote.totalCents, 29000);
      await mpCartSyncPage.submit();
      assert.strictEqual(cartSyncPlaceCount, 0, "购物车减量后首次点击不得创建订单");
      assert.strictEqual(mpCartSyncPage.data.selections[0].quantity, 5, "selections 应刷新为最新数量 5");
      assert.strictEqual(mpCartSyncPage.data.previewItems[0].quantity, 5, "previewItems 数量应同步刷新为 5");
      assert.strictEqual(mpCartSyncPage.data.quote.totalCents, 15000, "应付金额应刷新为 150 元");
      assert(Boolean(mpCartSyncPage.data.cartChangeNotice), "必须设置 cartChangeNotice 提示购物车已变更");

      // 再测试取消勾选 -> 剩余为空时自动返回进货车
      cartSyncMode = "UNSELECT";
      await mpCartSyncPage.submit();
      assert.strictEqual(cartSyncPlaceCount, 0, "取消勾选后不得创建订单");
      assert.strictEqual(mpCartSyncPage.data.selections.length, 0, "无剩余待结商品时 selections 应清空");
      assert(
        navLog.some((u) => u === "/pages/cart/index") ||
          mpCartSyncPage._nav.some((u) => u.url === "/pages/cart/index"),
        "无剩余待结商品时应返回进货车",
      );

      // 重新走 10 -> 5 并确认提交成功
      cartSyncMode = "REDUCE";
      mpCartSyncPage.setData({
        selections: [{ listingId: "lst_mp_sync", quantity: 10, quotationId: "" }],
        fromCart: true,
        quote: null,
        cartChangeNotice: null,
      });
      await mpCartSyncPage.preview();
      await mpCartSyncPage.submit();
      assert.strictEqual(cartSyncPlaceCount, 0);
      await mpCartSyncPage.submit();
      assert.strictEqual(cartSyncPlaceCount, 1, "买家核对最新 5 件并二次确认后成功下单");
    },
  );
}

module.exports = { registerChecks };
