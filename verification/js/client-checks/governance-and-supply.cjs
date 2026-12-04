/* 客户端契约检查分组：C032–C035 */
async function registerChecks(ctx) {
  const {
    test, assert, fs, path, vm, root, mini, webSrcRoot,
    assertWebErrorMapping, listWebDirFiles, readWebBundle,
    loadModule, mockApi, createScopedTimers, createMiniResolver, mockPage,
  } = ctx;
  await test(
    "C032",
    "管理端平台治理与财务工作台全部对接真实命令契约并明确标注模拟资金通道",
    () => {
      const management = readWebBundle(
        "pages/Management.tsx",
        "pages/management",
      );
      const products = readWebBundle(
        "pages/Products.tsx",
        "pages/products",
      );
      const finance = readWebBundle(
        "pages/PlatformFinancePage.tsx",
        "pages/finance",
      );
      const apiSrc = [
        "services/api.ts",
        "services/apiCore.ts",
        "services/apiMappers.ts",
        "services/apiProductMapper.ts",
        "services/platformReads.ts",
        "services/platformOpsReads.ts",
        "services/platformCommands.ts",
      ]
        .map((rel) => fs.readFileSync(path.join(webSrcRoot, rel), "utf8"))
        .join("\n");

      for (const cmd of [
        "merchant.review",
        "merchant.sellerType",
        "merchant.suspend",
        "merchant.restore",
        "listing.review",
        "category.save",
      ]) {
        assert(
          apiSrc.includes(`"${cmd}"`),
          `api.ts must wire command ${cmd}`,
        );
      }
      assert(
        apiSrc.includes('"/api/wechat/refund"'),
        "api.ts must wire POST /api/wechat/refund",
      );
      assert(
        apiSrc.includes("expectedContentVersion"),
        "listing.review rejection must pass expectedContentVersion",
      );

      for (const cmd of [
        "payment.testConfirm",
        "payment.verifyBank",
        "refund.confirm",
        "finance.reconcile",
      ]) {
        assert(
          finance.includes(`"${cmd}"`),
          `PlatformFinancePage must wire command ${cmd}`,
        );
      }
      assert(finance.includes("providerTradeNo"));
      assert(finance.includes("bankReference"));
      assert(finance.includes("externalReference"));
      assert(
        finance.includes("非真实资金") && finance.includes("SIMULATOR"),
        "PlatformFinancePage must clearly label simulated channels as non-real funds",
      );

      for (const cmd of [
        "aftersales.review",
        "refund.request",
        "platform.roles",
        "role.binding",
        "role.create",
      ]) {
        assert(
          management.includes(`"${cmd}"`),
          `Management.tsx must wire command ${cmd}`,
        );
      }
      assert(products.includes("CategoryDictionaryModal"));
    },
  );
  await test(
    "C033",
    "管理端平台权限门禁、职责分离负向错误映射完整且平台页面无CSP内联样式违规",
    () => {
      const accessSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/domain/accessControl.ts"),
        "utf8",
      );
      const apiSrc = [
        "services/api.ts",
        "services/apiCore.ts",
        "services/apiMappers.ts",
        "services/apiProductMapper.ts",
        "services/platformReads.ts",
        "services/platformOpsReads.ts",
        "services/platformCommands.ts",
      ]
        .map((rel) => fs.readFileSync(path.join(webSrcRoot, rel), "utf8"))
        .join("\n");
      assert(
        accessSrc.includes(
          'finance: ["platform.payment.verify", "platform.reconciliation.read"]',
        ),
        "finance section must be gated by platform.payment.verify / platform.reconciliation.read",
      );
      for (const code of [
        "SELF_APPROVAL_FORBIDDEN",
        "SELF_ARBITRATION_FORBIDDEN",
        "MAKER_CHECKER_REQUIRED",
        "CONTENT_VERSION_CONFLICT",
        "SELLER_TYPE_UNCHANGED",
        "REFUND_CHANNEL_ADAPTER_REQUIRED",
      ]) {
        assertWebErrorMapping(apiSrc, "platform", code);
      }
      for (const rel of [
        "clients/admin-web/src/pages/Dashboards.tsx",
        "clients/admin-web/src/pages/Management.tsx",
        "clients/admin-web/src/pages/Products.tsx",
        "clients/admin-web/src/pages/PlatformFinancePage.tsx",
        "clients/admin-web/src/constants/domainLabels.ts",
      ]) {
        const text = fs.readFileSync(path.join(root, rel), "utf8");
        assert(
          !text.includes("style={{"),
          `${rel} must not use inline style={{}} under strict style-src 'self' CSP`,
        );
      }
      for (const [subRel, text] of [
        ...listWebDirFiles("pages/management"),
        ...listWebDirFiles("pages/finance"),
        ...listWebDirFiles("pages/products"),
      ]) {
        assert(
          !text.includes("style={{"),
          `clients/admin-web/src/${subRel} must not use inline style={{}} under strict style-src 'self' CSP`,
        );
      }
      const refundsSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/finance/RefundsSection.tsx"),
        "utf8",
      );
      const paymentsSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/finance/PaymentsSection.tsx"),
        "utf8",
      );
      assert(
        refundsSrc.includes("本人发起的退款需另一位财务复核") &&
          refundsSrc.includes("refund.requestedBy === currentUserId") &&
          refundsSrc.includes("申请人") &&
          refundsSrc.includes("复核人"),
        "RefundsSection.tsx must enforce dual-person finance maker-checker UI guard and show requester/approver",
      );
      assert(
        !paymentsSrc.includes('"refund.confirm"'),
        "PaymentsSection.tsx must not perform single-user reverseLate + refund.confirm bypass",
      );
    },
  );
  await test(
    "C034",
    "管理端完整对接代发供应商、独立供应商门户、自营开票与微信发货同步真实契约且无CSP内联样式",
    () => {
      const finance = readWebBundle(
        "pages/PlatformFinancePage.tsx",
        "pages/finance",
      );
      const suppliers = readWebBundle(
        "pages/merchant/SuppliersPage.tsx",
        "pages/merchant/suppliers",
      );
      const portal = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/SupplierPortalPage.tsx"),
        "utf8",
      );
      const apiSrc = [
        "services/api.ts",
        "services/apiCore.ts",
        "services/apiMappers.ts",
        "services/apiProductMapper.ts",
        "services/platformReads.ts",
        "services/platformOpsReads.ts",
        "services/platformCommands.ts",
      ]
        .map((rel) => fs.readFileSync(path.join(webSrcRoot, rel), "utf8"))
        .join("\n");
      for (const cmd of [
        "invoice.issue",
        "invoice.reject",
        "invoice.markRedFlushed",
        "wechatShipping.retry",
      ]) {
        assert(finance.includes(`"${cmd}"`), `PlatformFinancePage must wire ${cmd}`);
      }
      for (const cmd of [
        "supplier.create",
        "supplier.update",
        "supplier.setState",
        "supplier.setMembers",
        "supplier.revokeApiKey",
      ]) {
        assert(suppliers.includes(`"${cmd}"`), `SuppliersPage must wire ${cmd}`);
      }
      for (const cmd of ["dispatch.ship", "shipment.correctTracking"]) {
        assert(portal.includes(`"${cmd}"`), `SupplierPortalPage must wire ${cmd}`);
      }
      assert(
        apiSrc.includes("/api/suppliers/") &&
          apiSrc.includes("/api/reports/supplier-reconciliation"),
        "api.ts must wire supplier API key rotation and reconciliation export",
      );
      for (const code of [
        "INVOICE_SELF_OPERATED_ONLY",
        "INVOICE_AMOUNT_STALE",
        "WECHAT_SHIPPING_NOT_CONFIGURED",
        "TRACKING_CORRECTION_LIMIT_REACHED",
      ]) {
        assertWebErrorMapping(apiSrc, "platform", code);
      }
      for (const [name, src] of [
        ["PlatformFinancePage.tsx", finance],
        ["SuppliersPage.tsx", suppliers],
        ["SupplierPortalPage.tsx", portal],
      ]) {
        assert(!src.includes("style={{"), `${name} must not use inline style={{}}`);
      }
    },
  );
  await test(
    "C035",
    "小程序完整对接自营开票抬头/申请/PDF查看与包裹物流轨迹（含未配置降级）",
    async () => {
      const m = mockApi();
      for (const [code, keyword] of [
        ["INVOICE_SELF_OPERATED_ONLY", "自营"],
        ["SPECIAL_INVOICE_FIELDS_REQUIRED", "开户行"],
        ["LOGISTICS_TRACKING_NOT_CONFIGURED", "物流轨迹"],
        ["DROPSHIP_PICKUP_NOT_SUPPORTED", "代发"],
      ]) {
        const err = m.errors.fromResponse(422, {
          code,
          requestId: "req-" + code,
        });
        assert(
          err.message.includes(keyword),
          "expected keyword " + keyword + " for " + code + ", got " + err.message,
        );
      }

      // 1. Test pages/invoices/index.js (profile save/delete + PDF open)
      const invCmds = [];
      let openedPdf = "";
      const invoicesPage = mockPage(
        "invoices",
        {
          session: () => ({ userId: "buyer_1", token: "tok" }),
          requireLogin: () => true,
          all: async (view) => {
            if (view === "invoices") {
              return [
                {
                  id: "inv_ord_self",
                  orderId: "ord_self",
                  amountCents: 12800,
                  invoiceType: "NORMAL",
                  buyerKind: "ENTERPRISE",
                  title: "测试采购有限公司",
                  taxId: "91330100MA2ABCDE12",
                  state: "ISSUED",
                  invoiceNo: "24332000000123456789",
                  evidenceId: "ev_pdf_1",
                  issuedAt: "2026-11-22T10:00:00Z",
                },
              ];
            }
            if (view === "invoiceProfiles") {
              return [
                {
                  id: "invp_1",
                  invoiceType: "NORMAL",
                  buyerKind: "ENTERPRISE",
                  title: "测试采购有限公司",
                  taxId: "91330100MA2ABCDE12",
                  email: "fin@example.com",
                  state: "ACTIVE",
                },
                {
                  id: "invp_deleted",
                  invoiceType: "NORMAL",
                  buyerKind: "PERSONAL",
                  title: "旧抬头",
                  state: "DELETED",
                },
              ];
            }
            return [];
          },
          command: async (name, body) => {
            invCmds.push([name, body]);
            return { id: "ok" };
          },
          openEvidencePdf: async (evId) => {
            openedPdf = evId;
          },
        },
        {
          showModal: (o) => o.success && o.success({ confirm: true }),
          showToast: () => {},
        },
      );
      await invoicesPage.load();
      assert.equal(invoicesPage.data.records.length, 1);
      assert.equal(invoicesPage.data.records[0].amountText, "128.00");
      assert.equal(invoicesPage.data.profiles.length, 1);
      // Client-side guard blocks special invoice missing bank/address fields
      invoicesPage.openCreate();
      invoicesPage.pickInvoiceType({ currentTarget: { dataset: { value: "SPECIAL" } } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "title" } }, detail: { value: "专票企业" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "taxId" } }, detail: { value: "91330100MA2ABCDE12" } });
      await invoicesPage.saveProfile();
      assert(invoicesPage.data.error.includes("开户行"));
      assert.equal(invCmds.length, 0);
      // Complete special fields and save
      invoicesPage.onField({ currentTarget: { dataset: { field: "bankName" } }, detail: { value: "工商银行杭州分行" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "bankAccount" } }, detail: { value: "6222000011112222" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "registerAddress" } }, detail: { value: "杭州市滨江区1号" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "registerPhone" } }, detail: { value: "0571-88886666" } });
      await invoicesPage.saveProfile();
      assert.equal(invCmds[0][0], "invoice.profileSave");
      assert.equal(invCmds[0][1].invoiceType, "SPECIAL");
      assert.equal(invCmds[0][1].buyerKind, "ENTERPRISE");
      await invoicesPage.deleteProfile({ currentTarget: { dataset: { id: "invp_1" } } });
      assert.equal(invCmds[1][0], "invoice.profileDelete");
      assert.equal(invCmds[1][1].profileId, "invp_1");
      await invoicesPage.openPdf({ currentTarget: { dataset: { evidenceId: "ev_pdf_1" } } });
      assert.equal(openedPdf, "ev_pdf_1");

      // 2. Test pages/order/index.js (invoice.request + tracking success & unconfigured degradation)
      const orderCmds = [];
      let trackingMode = "OK";
      const orderPage = mockPage(
        "order",
        {
          session: () => ({ userId: "buyer_1", token: "tok" }),
          requireLogin: () => true,
          request: async (url) => {
            if (url === "/api/health") {
              return {
                wechatPayments: false,
                wechatPaySimulator: true,
                wechatPayMode: "SIMULATOR",
                bankTransfer: false,
                logisticsTrackingConfigured: true,
              };
            }
            if (url === "/api/resources/orders/ord_self") {
              return {
                id: "ord_self",
                merchantId: "m_self",
                state: "ACTIVE",
                paymentState: "PAID",
                totalCents: 25600,
                lines: [{ lineId: "l1", title: "自营清仓批", quantity: 2, goodsCents: 25600 }],
                delivery: { method: "SHIP", receiver: "张三", phone: "13800000000", address: "杭州市西湖区" },
              };
            }
            if (url === "/api/shops/m_self") {
              return { merchantId: "m_self", sellerType: "SELF_OPERATED", shopName: "平台自营店" };
            }
            return {};
          },
          all: async (view) => {
            if (view === "shipments") {
              return [
                {
                  id: "ship_1",
                  orderId: "ord_self",
                  method: "SHIP",
                  state: "SHIPPED",
                  carrier: "顺丰速运",
                  trackingNo: "SF1234567890",
                  fulfillmentMode: "SUPPLIER_DROPSHIP",
                  trackingCorrectionCount: 1,
                  previousCarrier: "圆通",
                  previousTrackingNo: "YT0001",
                  quantities: { l1: 2 },
                },
              ];
            }
            if (view === "invoiceProfiles") {
              return [
                {
                  id: "invp_1",
                  invoiceType: "NORMAL",
                  buyerKind: "ENTERPRISE",
                  title: "测试采购有限公司",
                  taxId: "91330100MA2ABCDE12",
                  state: "ACTIVE",
                },
              ];
            }
            return [];
          },
          command: async (name, body) => {
            orderCmds.push([name, body]);
            return { id: "inv_ord_self", state: "REQUESTED" };
          },
          shipmentTracking: async (sid) => {
            assert.equal(sid, "ship_1");
            if (trackingMode === "UNCONFIGURED") {
              const e = new Error("当前环境暂未开通实时物流轨迹查询服务");
              e.code = "LOGISTICS_TRACKING_NOT_CONFIGURED";
              throw e;
            }
            return {
              provider: "KD100",
              carrierCode: "shunfeng",
              trackingNo: "SF1234567890",
              state: "IN_TRANSIT",
              fetchedAt: "2026-11-22T09:00:00Z",
              events: [
                {
                  time: "2026-11-22T08:30:00Z",
                  status: "IN_TRANSIT",
                  description: "快件已到达杭州转运中心",
                  location: "杭州市",
                },
              ],
            };
          },
        },
        { showToast: () => {} },
      );
      orderPage.onLoad({ id: "ord_self" });
      await orderPage.load();
      assert.equal(orderPage.data.merchantSellerType, "SELF_OPERATED");
      assert.equal(orderPage.data.shipments[0].isDropship, true);
      assert.equal(orderPage.data.shipments[0].hasCorrectedTracking, true);
      // Submit invoice request using saved profile
      orderPage.openInvoiceForm();
      assert.equal(orderPage.data.selectedProfileId, "invp_1");
      await orderPage.submitInvoiceRequest();
      assert.equal(orderCmds[0][0], "invoice.request");
      assert.deepEqual(orderCmds[0][1], { orderId: "ord_self", profileId: "invp_1" });
      // Tracking success
      await orderPage.loadTracking({ currentTarget: { dataset: { id: "ship_1" } } });
      assert.equal(orderPage.data.trackingByShipment.ship_1.error, "");
      assert.equal(orderPage.data.trackingByShipment.ship_1.events.length, 1);
      assert(orderPage.data.trackingByShipment.ship_1.events[0].description.includes("杭州转运中心"));
      // Tracking unconfigured degrades gracefully without breaking page error
      trackingMode = "UNCONFIGURED";
      await orderPage.loadTracking({ currentTarget: { dataset: { id: "ship_1" } } });
      assert(orderPage.data.trackingByShipment.ship_1.error.includes("未开通实时物流轨迹查询"));
      assert.equal(orderPage.data.error, "");
    },
  );
}

module.exports = { registerChecks };
