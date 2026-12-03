/* 客户端契约检查分组：C041–C045 */
async function registerChecks(ctx) {
  const {
    test, assert, fs, path, vm, root, mini, webSrcRoot,
    assertWebErrorMapping, listWebDirFiles, readWebBundle,
    loadModule, mockApi, createScopedTimers, createMiniResolver, mockPage,
  } = ctx;
  await test(
    "C041",
    "P0 mini-program upload storage cap, orderId query filter, PII logout isolation, and storefront idempotency",
    async () => {
      // 1. Mini-program command() must NOT serialize huge base64 payloads into wx.setStorageSync, and prunes expired pending entries
      const m = mockApi();
      m.api.setSession({ token: "tok_p0", userId: "usr_p0" });
      const bigBase64 = "A".repeat(1_800_000);
      const pendingKey = "market.pending.v2.usr_p0";
      const stale = Array.from({ length: 60 }, (_, i) => ({
        scope: "old_" + i,
        name: "order.cancel",
        fingerprint: "{}",
        key: "k_" + i,
        createdAt: Date.now() - 31 * 60 * 1000,
      }));
      m.storage.set(pendingKey, stale);
      let storedDuringUpload = null;
      m.responses.push((r) => {
        storedDuringUpload = JSON.stringify(m.storage.get(pendingKey) || []);
        r.success({ statusCode: 200, data: { data: { id: "file_p0_1" } } });
      });
      const uploaded = await m.api.command(
        "evidence.upload",
        { mediaType: "image/png", base64: bigBase64, purpose: "PAYMENT" },
        "upload.p0",
      );
      assert.strictEqual(uploaded.id, "file_p0_1");
      assert(
        storedDuringUpload && storedDuringUpload.length < 2000,
        "evidence.upload pending storage must not contain raw multi-MB base64",
      );

      // 2. clearSession() must wipe legacy contact, checkout selections, and search history
      m.storage.set("market.checkout.contact", { receiver: "张三", phone: "13800001111" });
      m.storage.set("market.checkout.selections", [{ listingId: "lst_1", quantity: 1 }]);
      m.storage.set("market.checkout.fromCart", true);
      m.storage.set("market.search.history", ["货架"]);
      m.api.clearSession();
      assert.strictEqual(m.storage.has("market.checkout.contact"), false);
      assert.strictEqual(m.storage.has("market.checkout.selections"), false);
      assert.strictEqual(m.storage.has("market.checkout.fromCart"), false);
      assert.strictEqual(m.storage.has("market.search.history"), false);

      // 3. Mini-program order detail must pass orderId filter to /api/query and guard null session in historyImage
      const allCalls = [];
      let toastTitle = "";
      let queryCount = 0;
      const orderPage = mockPage(
        "order",
        {
          session: () => null,
          loginRequired: () => {
            const e = new Error("请先登录");
            e.code = "LOGIN_REQUIRED";
            e.status = 401;
            return e;
          },
          request: async (url) => {
            if (url === "/api/resources/orders/ord_p0_1") {
              return {
                id: "ord_p0_1",
                state: "PENDING_PAYMENT",
                paymentState: "UNPAID",
                merchantId: "mer_1",
                totalCents: 1000,
                goodsCents: 1000,
                freightCents: 0,
                lines: [],
                delivery: { method: "SHIP", receiver: "A", phone: "13800000000", address: "addr" },
                refundBudget: { held: 0, refunded: 0 },
                shipped: {},
                received: {},
              };
            }
            if (url === "/api/health") return { liveMode: false, wechatPayMode: "WECHAT_V3" };
            if (url === "/api/wechat/prepay") {
              return { timeStamp: "1", nonceStr: "n", packageValue: "p", signType: "RSA", paySign: "s" };
            }
            if (url === "/api/wechat/query") {
              queryCount += 1;
              return {};
            }
            return {};
          },
          all: async (view, extra) => {
            allCalls.push({ view, extra });
            return [];
          },
          command: async (name) => {
            if (name === "payment.create") return { id: "pay_ord_p0_1", channel: "WECHAT", state: "PENDING" };
            return {};
          },
        },
        {
          requestPayment: (opts) => opts.fail({ errMsg: "requestPayment:fail cancel" }),
          showToast: (opts) => {
            toastTitle = opts.title || "";
          },
        },
      );
      orderPage.onLoad({ id: "ord_p0_1" });
      await orderPage.load();
      for (const view of ["shipments", "payments", "aftersales", "invoices"]) {
        const hit = allCalls.find((c) => c.view === view);
        assert(
          hit && hit.extra && hit.extra.orderId === "ord_p0_1",
          `order detail must filter ${view} by orderId`,
        );
      }
      await orderPage.pay();
      assert.strictEqual(queryCount, 1, "cancelled wx.requestPayment must still reconcile via /api/wechat/query");
      assert.strictEqual(orderPage.data.error, "", "cancelled wx.requestPayment must not show red error banner");
      assert.strictEqual(toastTitle, "已取消支付");
      await orderPage.historyImage({ currentTarget: { dataset: { id: "img_1" } } });
      assert(orderPage.data.error.includes("请先登录"), "historyImage must guard null session");

      // 4. Mini-program checkout contact draft must be scoped by userId and hydrate on onShow after post-load login
      let lateSession = null;
      const checkoutP0 = mockPage("checkout", {
        session: () => lateSession,
        requireLogin: () => Boolean(lateSession),
      });
      checkoutP0._storage.set("market.checkout.contact.usr_iso_a", {
        receiver: "李采购",
        phone: "13900002222",
        address: "宁波市1号",
      });
      checkoutP0.onLoad({});
      assert.strictEqual(checkoutP0.data.receiver, "", "unauthenticated onLoad must not load another user's contact");
      lateSession = { userId: "usr_iso_a", token: "tok_a" };
      checkoutP0.onShow();
      assert.strictEqual(checkoutP0.data.receiver, "李采购", "onShow after login must hydrate user-scoped contact");
      checkoutP0.input({ currentTarget: { dataset: { field: "receiver" } }, detail: { value: "李采购" } });
      assert.equal(typeof checkoutP0._previewTimer, "number", "preview must use the page timer queue");
      checkoutP0._timers.flushTimers();
      assert.strictEqual(checkoutP0._previewTimer, null, "flush must run the pending preview callback");
      assert.strictEqual(
        checkoutP0._storage.has("market.checkout.contact"),
        false,
        "must not write unscoped market.checkout.contact",
      );

      // 5. Web storefrontApi idempotency map + session reset, CheckoutModal ref lock, and services/api.ts translations
      const sfApiSrc = fs.readFileSync(path.join(webSrcRoot, "pages/storefront/storefrontApi.ts"), "utf8");
      const checkoutSrc = fs.readFileSync(path.join(webSrcRoot, "pages/storefront/CheckoutModal.tsx"), "utf8");
      const svcApiSrc = fs.readFileSync(path.join(webSrcRoot, "services/api.ts"), "utf8");
      assert(sfApiSrc.includes("pendingStorefrontCommandKeys"), "storefrontApi must deduplicate pending Idempotency-Key");
      assert(sfApiSrc.includes("registerSessionResetListener"), "storefrontApi must clear pending keys on session reset");
      assert(checkoutSrc.includes("submittingRef"), "CheckoutModal must guard submit re-entrancy with ref");
      assert(svcApiSrc.includes("generateIdemKey"), "services/api.ts must provide non-HTTPS randomUUID fallback");
      for (const code of [
        "PRIVILEGE_ESCALATION_FORBIDDEN",
        "SELF_ROLE_BINDING_FORBIDDEN",
        "PRESET_ROLE_IMMUTABLE",
        "LAST_ADMIN_CANNOT_BE_REMOVED",
        "REFUND_APPROVAL_REQUIRED",
        "REFUND_NOT_REQUESTED",
      ]) {
        assertWebErrorMapping(svcApiSrc, "platform", code);
      }
    },
  );
  await test(
    "C042",
    "Degraded 503 /api/health preserves capability flags in mini-program and admin-web without blocking order detail",
    async () => {
      const m = mockApi();
      m.responses.push((r) =>
        r.success({
          statusCode: 503,
          data: {
            requestId: "req_deg_1",
            data: {
              status: "DOWN",
              storageStatus: "UP",
              diskStatus: "DOWN",
              schedulerStatus: "UP",
              liveMode: false,
              wechatPaySimulator: true,
              wechatPayMode: "SIMULATOR",
            },
          },
        }),
      );
      const degradedHealth = await m.api.request("/api/health");
      assert.strictEqual(degradedHealth.status, "DOWN");
      assert.strictEqual(degradedHealth.wechatPayMode, "SIMULATOR");

      const orderDegPage = mockPage("order", {
        session: () => ({ token: "tok_deg", userId: "usr_deg" }),
        request: async (url) => {
          if (url === "/api/health") throw new Error("502 Bad Gateway");
          if (url === "/api/resources/orders/ord_deg_1") {
            return {
              id: "ord_deg_1",
              state: "ACTIVE",
              paymentState: "PENDING",
              merchantId: "mer_1",
              totalCents: 1000,
              goodsCents: 1000,
              freightCents: 0,
              lines: [],
              delivery: { method: "SHIP", receiver: "A", phone: "13800000000", address: "addr" },
              refundBudget: { held: 0, refunded: 0 },
              shipped: {},
              received: {},
            };
          }
          return {};
        },
        all: async () => [],
      });
      orderDegPage.onLoad({ id: "ord_deg_1" });
      await orderDegPage.load();
      assert.strictEqual(orderDegPage.data.order.id, "ord_deg_1");
      assert.strictEqual(orderDegPage.data.error, "");

      const svcApiSrc = fs.readFileSync(path.join(webSrcRoot, "services/api.ts"), "utf8");
      assert(
        svcApiSrc.includes("response.status === 503"),
        "admin-web services/api.ts health() must decode 503 HealthStatus payload",
      );
    },
  );
  await test(
    "C043",
    "PR55 小程序隐私授权闭环、账号自助注销门禁、Mode-A PC商城开关重定向与 Vite React.lazy 按工作区拆包校验",
    async () => {
      // 1. Mini-program App privacy hook & pages/privacy/index authorization resolution
      let appDef = null;
      let privacyHook = null;
      const appNavs = [];
      vm.runInNewContext(fs.readFileSync(path.join(mini, "app.js"), "utf8"), {
        App: (d) => {
          appDef = d;
        },
        wx: {
          onNeedPrivacyAuthorization: (cb) => {
            privacyHook = cb;
          },
          navigateTo: (o) => {
            appNavs.push(o.url);
          },
        },
        encodeURIComponent,
      });
      assert(appDef && typeof appDef.onLaunch === "function");
      appDef.onLaunch();
      assert(typeof privacyHook === "function", "app.js must register wx.onNeedPrivacyAuthorization");
      let resolvedPayload = null;
      let secondResolvedPayload = null;
      privacyHook((payload) => {
        resolvedPayload = payload;
      }, { referrer: "chooseAddress" });
      // Duplicate privacy trigger while privacyOpen === true must queue resolver without duplicate navigateTo
      privacyHook((payload) => {
        secondResolvedPayload = payload;
      }, { referrer: "chooseMedia" });
      assert.strictEqual(
        appNavs.length,
        1,
        "concurrent privacy triggers must only push /pages/privacy/index once",
      );
      assert(
        appNavs[0].startsWith("/pages/privacy/index?pending=1"),
        "privacy trigger must navigate to /pages/privacy/index?pending=1",
      );
      appDef.resolvePrivacy(true, "agree-privacy-btn");
      assert.deepStrictEqual(JSON.parse(JSON.stringify(resolvedPayload)), {
        buttonId: "agree-privacy-btn",
        event: "agree",
      });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(secondResolvedPayload)), {
        buttonId: "agree-privacy-btn",
        event: "agree",
      });

      const privacyWxml = fs.readFileSync(
        path.join(mini, "pages/privacy/index.wxml"),
        "utf8",
      );
      assert(
        privacyWxml.includes('open-type="agreePrivacyAuthorization"') &&
          !privacyWxml.includes('bindtap="agreePrivacy"'),
        "agreePrivacyAuthorization button must not bind duplicate bindtap",
      );

      let contractOpened = false;
      const privacyPage = mockPage(
        "privacy",
        {},
        {
          openPrivacyContract: () => {
            contractOpened = true;
          },
        },
      );
      privacyPage.onLoad({ pending: "1", referrer: "chooseAddress" });
      assert.strictEqual(privacyPage.data.pending, true);
      privacyPage.openOfficialContract();
      assert.strictEqual(contractOpened, true);
      privacyPage.agreePrivacy();
      privacyPage.agreePrivacy(); // idempotent guard prevents double navigateBack
      assert.strictEqual(
        privacyPage._navCalls.filter((c) => c.type === "navigateBack").length,
        1,
        "agreePrivacy must only call wx.navigateBack once",
      );
      assert.strictEqual(privacyPage.data.pending, false);

      // Swipe-back / top-left Back onUnload resolves pending privacy queue as disagree
      let swipeDisagreed = null;
      privacyHook((payload) => {
        swipeDisagreed = payload;
      }, { referrer: "chooseAddress" });
      let unloadDef = null;
      vm.runInNewContext(
        fs.readFileSync(path.join(mini, "pages/privacy/index.js"), "utf8"),
        {
          Page: (p) => {
            unloadDef = p;
          },
          require: () => ({ go: () => {} }),
          getApp: () => appDef,
          wx: { navigateBack: () => {} },
          String,
          Boolean,
          Array,
        },
      );
      const swipePage = Object.assign({}, unloadDef, {
        data: Object.assign({}, unloadDef.data),
        setData(p) {
          Object.assign(this.data, p);
        },
      });
      swipePage.onLoad({ pending: "1", referrer: "chooseAddress" });
      swipePage.onUnload();
      assert.deepStrictEqual(JSON.parse(JSON.stringify(swipeDisagreed)), {
        event: "disagree",
      });
      assert.strictEqual(appDef.globalData.privacyOpen, false);

      // Read-only visit to pages/privacy/index must NOT lock privacyOpen=true, and openAccount uses redirect:true
      let lastGoArgs = null;
      let readOnlyDef = null;
      vm.runInNewContext(
        fs.readFileSync(path.join(mini, "pages/privacy/index.js"), "utf8"),
        {
          Page: (p) => {
            readOnlyDef = p;
          },
          require: () => ({
            go: (u, opts) => {
              lastGoArgs = [u, opts];
            },
          }),
          getApp: () => appDef,
          wx: { navigateBack: () => {} },
          String,
          Boolean,
          Array,
        },
      );
      const readOnlyPage = Object.assign({}, readOnlyDef, {
        data: Object.assign({}, readOnlyDef.data),
        setData(p) {
          Object.assign(this.data, p);
        },
      });
      readOnlyPage.onLoad({});
      assert.strictEqual(readOnlyPage.data.pending, false);
      assert.strictEqual(
        appDef.globalData.privacyOpen,
        false,
        "read-only privacy page must not set privacyOpen=true",
      );
      readOnlyPage.openAccount();
      assert.deepStrictEqual(JSON.parse(JSON.stringify(lastGoArgs)), [
        "/pages/account/index",
        { redirect: true },
      ]);

      // clearSession() wipes user-scoped pending idempotency queue & checkout contact
      const sessionMock = mockApi();
      sessionMock.api.setSession({ token: "tok_clean_55", userId: "usr_clean_55" });
      sessionMock.storage.set("market.pending.v2.usr_clean_55", [{ key: "k1" }]);
      sessionMock.storage.set("market.checkout.contact.usr_clean_55", { receiver: "陈" });
      sessionMock.api.clearSession();
      assert.strictEqual(sessionMock.storage.has("market.pending.v2.usr_clean_55"), false);
      assert.strictEqual(sessionMock.storage.has("market.checkout.contact.usr_clean_55"), false);

      // Cart status labels & openable guard for Mode-A disabled scene / sellerType
      const mpCartPage = mockPage("cart", {
        session: () => ({ token: "tok_c", userId: "usr_c" }),
        request: async () => ({
          version: 1,
          items: [{ listingId: "off_tp_1", quantity: 2, selected: true }],
          merchantGroups: [
            {
              merchantId: "mer_tp",
              merchantName: "第三方店",
              sellerType: "MERCHANT",
              merchantActive: true,
              canCheckout: false,
              selectedCount: 1,
              selectedGoodsCents: 1800,
              mixedProgress: [],
              lines: [
                {
                  listingId: "off_tp_1",
                  title: "第三方胶带",
                  quantity: 2,
                  unit: "箱",
                  minOrderQty: 1,
                  purchaseStep: 1,
                  unitPriceCents: 900,
                  lineSubtotalCents: 1800,
                  selected: true,
                  purchasable: false,
                  statusCode: "SELLER_TYPE_NOT_ENABLED",
                },
              ],
            },
          ],
        }),
      });
      await mpCartPage.load();
      const renderedLine = mpCartPage.data.groups[0].lines[0];
      assert.strictEqual(renderedLine.statusText, "当前卖家类型暂未开放");
      assert.strictEqual(renderedLine.openable, false);

      // 2. Mini-program pages/account/index account deletion confirmation & active-order 409 handling
      let sessionCleared = false;
      let shouldRejectObligations = true;
      const delCmdCalls = [];
      const accountPage = mockPage(
        "account",
        {
          session: () =>
            sessionCleared ? null : { token: "tok_acc_1", userId: "usr_acc_1" },
          clearSession: () => {
            sessionCleared = true;
          },
          command: async (name, body) => {
            delCmdCalls.push([name, body]);
            if (shouldRejectObligations) {
              const err = new Error(
                "当前账号存在未完结的订单、售后退款或开票申请，请全部完结后再申请注销",
              );
              err.code = "ACCOUNT_HAS_ACTIVE_OBLIGATIONS";
              err.status = 409;
              err.ref = "ACCOUNT_HAS_ACTIVE_OBLIGATIONS";
              throw err;
            }
            return { id: "usr_acc_1", enabled: false };
          },
        },
        {
          showModal: (opts) => opts.success({ confirm: true }),
          showToast: () => {},
        },
      );
      accountPage.onShow();
      assert.strictEqual(accountPage.data.current.userId, "usr_acc_1");
      accountPage.openDeleteConfirm();
      accountPage.setData({ confirmation: "wrong" });
      await accountPage.submitDeleteAccount();
      assert.strictEqual(delCmdCalls.length, 0, "invalid confirmation must not dispatch network command");
      assert(accountPage.data.error.includes("DELETE"));

      accountPage.setData({ confirmation: "DELETE" });
      await accountPage.submitDeleteAccount();
      assert.strictEqual(delCmdCalls.length, 1);
      assert.strictEqual(delCmdCalls[0][0], "identity.deleteAccount");
      assert.strictEqual(sessionCleared, false, "409 active obligations must preserve buyer session");
      assert(accountPage.data.error.includes("未完结"));

      shouldRejectObligations = false;
      await accountPage.submitDeleteAccount();
      assert.strictEqual(delCmdCalls.length, 2);
      assert.strictEqual(sessionCleared, true, "successful deletion must clear buyer session");
      assert.strictEqual(accountPage.data.current, null);
      assert(accountPage.data.deletedNotice.includes("注销"));

      // 3. Admin-web Mode-A pcStorefrontEnabled guard, addressBook wipe & Vite React.lazy multi-chunk bundle check
      const appSrc = fs.readFileSync(path.join(webSrcRoot, "App.tsx"), "utf8");
      const addrPanelSrc = fs.readFileSync(
        path.join(webSrcRoot, "pages/storefront/BuyerAddressBookPanel.tsx"),
        "utf8",
      );
      const sfFormatSrc = fs.readFileSync(
        path.join(webSrcRoot, "pages/storefront/storefrontFormat.ts"),
        "utf8",
      );
      assert(appSrc.includes("pcStorefrontEnabled") && appSrc.includes("healthChecking"), "App.tsx must gate StorefrontApp mount on healthChecking & pcStorefrontEnabled");
      assert(appSrc.includes("lazy(") && appSrc.includes("<Suspense"), "App.tsx must lazy-split workspaces with React.lazy + Suspense");
      assert(
        addrPanelSrc.includes("localStorage.removeItem(addressStorageKeyOf(userId))"),
        "BuyerAddressBookPanel must purge user-scoped localStorage address book on deleteAccount",
      );
      assert(
        sfFormatSrc.includes("SCENE_NOT_ENABLED") &&
          sfFormatSrc.includes("SELLER_TYPE_NOT_ENABLED"),
        "storefrontFormat.ts must map SCENE_NOT_ENABLED and SELLER_TYPE_NOT_ENABLED cart status labels",
      );

      const distAssetsDir = path.join(root, "clients/admin-web/dist/assets");
      if (fs.existsSync(distAssetsDir)) {
        const jsFiles = fs
          .readdirSync(distAssetsDir)
          .filter((f) => f.endsWith(".js"));
        assert(
          jsFiles.length >= 10,
          `expected >= 10 code-split JS chunks in dist/assets, got ${jsFiles.length}`,
        );
        const entryJs = jsFiles.find((f) => /^index-.*\.js$/.test(f));
        assert(entryJs, "expected entry index-*.js chunk in dist/assets");
        assert(
          jsFiles.some((f) => /^mock-.*\.js$/.test(f)),
          "expected mock.ts to be isolated in its own lazy chunk",
        );
        const entryBytes = fs.statSync(path.join(distAssetsDir, entryJs)).size;
        assert(
          entryBytes < 350_000,
          `expected entry chunk < 350KB after React.lazy splitting, got ${entryBytes} bytes`,
        );
      }
    },
  );
  await test(
    "C044",
    "PR62 对公实收时间/专户披露、微信异常退款收口、Mode-A静默收窄、水单驳回重传、订单快照鉴权缩略图与零平台代收门禁",
    async () => {
      const webSrcRoot = path.join(root, "clients/admin-web/src");
      const readWeb = (rel) =>
        fs.readFileSync(path.join(webSrcRoot, rel), "utf8");
      const paymentsSrc = readWeb("pages/finance/PaymentsSection.tsx");
      const refundsSrc = readWeb("pages/finance/RefundsSection.tsx");
      const reconSrc = readWeb("pages/finance/ReconciliationSection.tsx");
      const finPageSrc = readWeb("pages/PlatformFinancePage.tsx");
      const checkoutWebSrc = readWeb("pages/storefront/CheckoutModal.tsx");
      const listingAvailabilitySrc = readWeb("domain/listingAvailability.ts");
      const buyerCenterSrc = readWeb("pages/storefront/BuyerCenterView.tsx");
      const widgetsSrc = readWeb("pages/storefront/StorefrontWidgets.tsx");
      const settingsSrc = readWeb("pages/management/SettingsPage.tsx");
      const merchantsSrc = readWeb("pages/management/MerchantsPage.tsx");
      const appSrc = readWeb("App.tsx");
      const buyerPageSrc = readWeb("pages/Buyer.tsx");
      const mpCheckoutSrc = fs.readFileSync(
        path.join(mini, "pages/checkout/index.js"),
        "utf8",
      );
      const mpApiSrc = fs.readFileSync(path.join(mini, "utils/api.js"), "utf8");

      // 1. Eliminate illegal 平台代收 wording across web & mini-program
      assert(!checkoutWebSrc.includes("平台代收"), "CheckoutModal must not claim 平台代收");
      assert(!listingAvailabilitySrc.includes("平台代收"), "listingAvailability must not claim 平台代收");
      assert(!mpCheckoutSrc.includes("平台代收"), "Mini-program checkout must not claim 平台代收");
      assert(
        checkoutWebSrc.includes("resolveCommercialDisclosures") &&
          listingAvailabilitySrc.includes("按商家登记收款主体直收"),
      );
      assert(mpCheckoutSrc.includes("商家直收"));

      // 2. PaymentsSection bank arrival timestamp, amount confirmation, PAYMENT_EXCEPTION warning & UTC+8
      assert(
        !paymentsSrc.includes("receivedAt: new Date().toISOString()"),
        "PaymentsSection must not hardcode new Date().toISOString() for bank arrival time",
      );
      assert(
        paymentsSrc.includes("bankReceivedAt") &&
          paymentsSrc.includes("bankAmountYuan") &&
          paymentsSrc.includes("超过锁库截止时间已转入异常收款") &&
          paymentsSrc.includes("formatShanghaiDateTime"),
        "PaymentsSection must wire receivedAt input, amount confirmation, late arrival warning & Shanghai time",
      );

      // 3. RefundsSection WeChat ABNORMAL offline resolution + safe channel fallback + page-2 payment hydration
      assert(
        refundsSrc.includes("resolveWechatAbnormalRefund") &&
          refundsSrc.includes("登记线下退款收口") &&
          !refundsSrc.includes('payment?.channel ?? "TEST"'),
        "RefundsSection must wire abnormal refund offline resolution and never default missing payment channel to TEST",
      );
      assert(
        finPageSrc.includes('"SUBMITTED"') &&
          finPageSrc.includes('tab === "refunds"') &&
          finPageSrc.includes("missingIds"),
        "PlatformFinancePage must fetch SUBMITTED vouchers and hydrate PaymentOrders on refunds load-more",
      );
      assert(reconSrc.includes("formatShanghaiDateTime"));

      // 4. WebP exclusion, iOS compressed JPEG, Settings PII card, Merchants allowedSellerTypes, App fail-closed
      assert(!widgetsSrc.includes("image/webp"), "StorefrontWidgets must reject image/webp");
      assert(!checkoutWebSrc.includes("WebP"), "CheckoutModal must not advertise WebP");
      assert(!buyerPageSrc.includes("WebP"), "Buyer.tsx must not advertise WebP");
      assert(mpApiSrc.includes('sizeType: ["compressed"]'), "Mini-program chooseMedia must pass compressed sizeType");
      assert(
        settingsSrc.includes("loadPiiEncryptionStatus") &&
          settingsSrc.includes("reencryptPii"),
        "SettingsPage must expose PII encryption status and key rotation controls for ADMIN",
      );
      assert(
        merchantsSrc.includes("allowedSellerTypes"),
        "MerchantsPage must filter/default sellerType options from /api/health allowedSellerTypes",
      );
      assert(
        appSrc.includes("() => !api.isLive()") &&
          buyerCenterSrc.includes("水单已驳回"),
        "App.tsx must fail-closed on pcStorefrontEnabled and BuyerCenterView must show rejected voucher reason",
      );

      // Strict CSP check on all touched TSX files
      for (const rel of [
        "pages/finance/PaymentsSection.tsx",
        "pages/finance/RefundsSection.tsx",
        "pages/finance/ReconciliationSection.tsx",
        "pages/PlatformFinancePage.tsx",
        "pages/storefront/CheckoutModal.tsx",
        "pages/storefront/BuyerCenterView.tsx",
        "pages/storefront/StorefrontWidgets.tsx",
        "pages/management/SettingsPage.tsx",
        "pages/management/MerchantsPage.tsx",
        "App.tsx",
        "pages/Buyer.tsx",
      ]) {
        const content = readWeb(rel);
        assert(!content.includes("style={{"), `${rel} must not contain inline style={{}}`);
        assert(!/\bstyle=\{/.test(content), `${rel} must not contain inline style={}`);
      }

      // 5. Mini-Program login health guard, clearance SCENE_NOT_ENABLED empty state, order bankPayee & rejected voucher & order-media fallback
      const loginPage = mockPage("login", {
        session: () => null,
        request: async (u) =>
          u === "/api/health" ? { wechatLogin: false, liveMode: false } : {},
      });
      loginPage.onShow();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(loginPage.data.wechatLogin, false);

      let switchedToWholesale = "";
      const clearanceModeAPage = mockPage("clearance", {
        request: async () => {
          const err = new Error("当前板块暂未开放");
          err.code = "SCENE_NOT_ENABLED";
          throw err;
        },
      });
      await clearanceModeAPage.search();
      assert.strictEqual(clearanceModeAPage.data.sceneDisabled, true);
      assert.strictEqual(clearanceModeAPage.data.error, "");

      const homeModeAPage = mockPage("home", {
        session: () => null,
        request: async (u) => {
          if (u === "/api/health") return { enabledScenes: ["WHOLESALE"] };
          if (u === "/api/categories") return [{ code: "GENERAL", name: "综合百货" }];
          return { items: [], nextCursor: null };
        },
      });
      await homeModeAPage.search();
      assert.strictEqual(homeModeAPage.data.clearanceEnabled, false);

      let downloadedAuthHeader = "";
      let downloadedUrl = "";
      const mpOrderBankPage = mockPage("order", {
        session: () => ({ token: "tok_ord_62", userId: "usr_ord_62" }),
        request: async (u) =>
          u === "/api/health"
            ? {
                liveMode: true,
                bankTransfer: true,
                bankPayee: {
                  accountName: "浙江易富路实业有限公司",
                  bankBranch: "招行萧山支行",
                  accountNo: "571988889999",
                  simulated: false,
                },
              }
            : {
                id: "ord_bank_62",
                state: "PENDING_PAYMENT",
                paymentState: "UNPAID",
                totalCents: 8800,
                lines: [
                  {
                    lineId: "ln_1",
                    listingId: "off_suspended_1",
                    title: "已下架商品",
                    quantity: 2,
                    goodsCents: 8800,
                    disclosureSnapshot: JSON.stringify({ images: ["file_snap_62"] }),
                  },
                ],
                delivery: { method: "SHIP", receiver: "王", phone: "13800000000", address: "萧山" },
              },
        all: async (view) => {
          if (view === "payments") {
            return [{ id: "pay_ord_bank_62", orderId: "ord_bank_62", channel: "BANK", state: "PENDING" }];
          }
          if (view === "vouchers") {
            return [
              {
                id: "voc_rej_62",
                version: 1,
                paymentId: "pay_ord_bank_62",
                state: "REJECTED",
                bankReference: "REJECT:回单流水号模糊请重拍",
                submittedAt: "2026-11-27T08:00:00Z",
              },
            ];
          }
          return [];
        },
        downloadOrderMedia: async (orderId, evId) => {
          downloadedUrl = `/api/order-media/${orderId}/${evId}`;
          downloadedAuthHeader = "Bearer tok_ord_62";
          return "wxfile://tmp/order-snap-62.png";
        },
      });
      mpOrderBankPage.onLoad({ id: "ord_bank_62" });
      await mpOrderBankPage.load();
      assert.strictEqual(mpOrderBankPage.data.bankPayee.accountNo, "571988889999");
      assert.strictEqual(mpOrderBankPage.data.latestVoucher.state, "REJECTED");
      assert.strictEqual(mpOrderBankPage.data.latestVoucher.rejectReason, "回单流水号模糊请重拍");
      await mpOrderBankPage.onThumbError({
        currentTarget: {
          dataset: {
            orderId: "ord_bank_62",
            lineId: "ln_1",
            evidenceId: "file_snap_62",
          },
        },
      });
      assert.strictEqual(downloadedUrl, "/api/order-media/ord_bank_62/file_snap_62");
      assert.strictEqual(downloadedAuthHeader, "Bearer tok_ord_62");
      assert.strictEqual(
        mpOrderBankPage.data.order.lines[0].thumb,
        "wxfile://tmp/order-snap-62.png",
      );
      void switchedToWholesale;

      // PR #63: UTC+8 (Asia/Shanghai) deterministic timestamp formatting + dev login healthLoaded/catch guard
      const resolveFrom = createMiniResolver({
        timers: createScopedTimers(),
        baseApi: { session: () => null, request: async () => ({}) },
        configMod: {},
        wx: {},
      });
      const uiMod = resolveFrom("index.js")("./utils/ui");
      assert.strictEqual(uiMod.timeText("2026-11-27T16:30:00Z"), "2026-11-28 00:30");
      assert.strictEqual(uiMod.timeText("2026-11-27T01:05:59.123Z"), "2026-11-27 09:05");
      assert.strictEqual(uiMod.timeText("2026-11-27 19:05"), "2026-11-27 19:05");

      let resolvePendingHealth;
      const pendingHealthLoginPage = mockPage("login", {
        session: () => null,
        request: (u) =>
          u === "/api/health"
            ? new Promise((r) => {
                resolvePendingHealth = r;
              })
            : Promise.resolve({}),
      });
      pendingHealthLoginPage.setData({ dev: true });
      pendingHealthLoginPage.onShow();
      await Promise.resolve();
      assert.strictEqual(pendingHealthLoginPage.data.healthLoaded, false);
      resolvePendingHealth({ wechatLogin: true, liveMode: false });
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(pendingHealthLoginPage.data.healthLoaded, true);
      assert.strictEqual(pendingHealthLoginPage.data.wechatLogin, true);

      const failedHealthLoginPage = mockPage("login", {
        session: () => null,
        request: async (u) => {
          if (u === "/api/health") throw new Error("network down");
          return {};
        },
      });
      failedHealthLoginPage.setData({ dev: true });
      failedHealthLoginPage.onShow();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(failedHealthLoginPage.data.healthLoaded, true);
      assert.strictEqual(failedHealthLoginPage.data.wechatLogin, false);
      const loginWxml = fs.readFileSync(path.join(mini, "pages/login/index.wxml"), "utf8");
      assert(loginWxml.includes("dev && !healthLoaded"), "login/index.wxml must guard dev before healthLoaded");
    },
  );
  await test("C045", "买家按包裹净量签收并将指定包裹提交给售后", async () => {
    const commands = [];
    const api = {
      command: async (name, payload) => {
        commands.push({ name, payload: JSON.parse(JSON.stringify(payload)) });
        return { id: "refund" };
      },
    };
    const page = mockPage("order", api, { showModal: ({ success }) => success({ confirm: true }) });
    page.load = async () => {};
    const first = { id: "first", quantities: { chair: 3, desk: 1 }, received: { chair: 1 } };
    const second = { id: "second", quantities: { chair: 2 } };
    page.setData({
      order: { shipped: { chair: 5, desk: 1 }, refundBudget: { inTransitRefundedQty: { chair: 1 } } },
      shipments: [first, second],
    });
    const event = { currentTarget: { dataset: { id: first.id } } };
    await page.receive(event);
    assert.deepStrictEqual(commands.pop(), {
      name: "shipment.receive", payload: { shipmentId: "first", cumulative: { desk: 1 } },
    });
    first.inTransitRefunded = { chair: 1 };
    await page.receive(event);
    assert.deepStrictEqual(commands.pop(), {
      name: "shipment.receive", payload: { shipmentId: "first", cumulative: { chair: 2, desk: 1 } },
    });

    page.data.order.refundBudget.frozenByShipment = { first: { chair: 1 } };
    await page.receive(event);
    assert.deepStrictEqual(commands.pop(), {
      name: "shipment.receive", payload: { shipmentId: "first", cumulative: { desk: 1 } },
    });
    const after = mockPage("aftersales", api);
    after.load = async () => {};
    after.setData({
      orderId: "order", type: "REFUND_ONLY", rows: [{ id: "chair", quantity: 1 }],
      reason: "在途包裹退款", evidenceIds: ["proof"], includeFreight: false,
      refundTargets: [{ value: "first" }, { value: "second" }], refundTargetIndex: 1,
    });
    await after.submit();
    assert.deepStrictEqual(commands.pop(), {
      name: "aftersales.open", payload: {
        orderId: "order", type: "REFUND_ONLY", quantities: { chair: 1 }, includeFreight: false,
        reason: "在途包裹退款", evidenceIds: ["proof"], refundPool: "PRE_RECEIPT", shipmentId: "second",
      },
    });
  });
}

module.exports = { registerChecks };
