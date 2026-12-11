import crypto from "node:crypto";
import { PNG_1X1_BASE64, apiCommand, apiRequest } from "./e2eDriver.mjs";

export async function payOrderViaSimulator(baseUrl, orderId, buyerToken) {
  const payment = await apiCommand(
    baseUrl,
    "payment.create",
    { orderId, channel: "WECHAT" },
    buyerToken,
  );
  await apiRequest(baseUrl, "POST", "/api/wechat/prepay", {
    body: { paymentId: payment.id },
    token: buyerToken,
  });
  return apiRequest(baseUrl, "POST", "/api/wechat/simulator/pay", {
    body: { paymentId: payment.id, outcome: "SUCCESS" },
    token: buyerToken,
  });
}

export async function placePaidOrderViaApi(
  baseUrl,
  {
    buyerToken,
    listingId,
    quantity,
    method = "SHIP",
    receiver = "周采购",
    phone = "13800138009",
    address = "浙江省杭州市钱塘区智能制造园8号",
    pickupPointId = null,
  },
) {
  const delivery =
    method === "PICKUP"
      ? { method: "PICKUP", receiver, phone, address: "" }
      : { method: "SHIP", receiver, phone, address };
  const preview = await apiCommand(
    baseUrl,
    "checkout.preview",
    {
      selections: [{ listingId, quantity }],
      delivery,
      pickupPointId,
      fromCart: false,
    },
    buyerToken,
  );
  const order = await apiCommand(
    baseUrl,
    "order.place",
    {
      selections: [{ listingId, quantity }],
      delivery,
      pickupPointId,
      fromCart: false,
      expectedTotalCents: preview.totalCents,
    },
    buyerToken,
  );
  const payment = await payOrderViaSimulator(baseUrl, order.id, buyerToken);
  return { order, payment, preview };
}

export async function seedGoldenFixture(baseUrl, { adminLogin, adminPassword }) {
  const tag = crypto.randomBytes(3).toString("hex");
  const adminSess = await apiRequest(baseUrl, "POST", "/api/auth/login", {
    body: { login: adminLogin, password: adminPassword },
  });
  const adminToken = adminSess.token;

  const existingCategories = (await apiRequest(baseUrl, "GET", "/api/categories")) ?? [];
  const existingCodes = new Set(existingCategories.map((c) => c.code));
  for (const [code, name, sortOrder] of [
    ["GENERAL", "日用百货", 10],
    ["PACKAGING", "包装耗材", 20],
    ["HARDWARE", "五金工具", 30],
    ["EQUIPMENT", "商用设备", 40],
    ["APPAREL", "服装鞋帽", 50],
  ]) {
    if (!existingCodes.has(code)) {
      await apiCommand(
        baseUrl,
        "category.save",
        {
          code,
          name,
          parentCode: "",
          scenes: ["WHOLESALE", "CLEARANCE"],
          sortOrder,
          enabled: true,
        },
        adminToken,
      );
    }
  }

  const registerUser = async (prefix) => {
    const login = `${prefix}_${tag}_${crypto.randomBytes(2).toString("hex")}`;
    const password = `YfE2e_${crypto.randomBytes(8).toString("hex")}!9A`;
    const reg = await apiRequest(baseUrl, "POST", "/api/auth/register", {
      body: { login, password },
    });
    return { userId: reg.userId, token: reg.token, login, password };
  };

  const reviewer = await registerUser("e2e_rev");
  const financeMaker = await registerUser("e2e_fin_m");
  const financeChecker = await registerUser("e2e_fin_c");
  const merchantSeller = await registerUser("e2e_mer");
  const pendingApplicant = await registerUser("e2e_apply");
  const buyer = await registerUser("e2e_buyer");
  const staffCandidate = await registerUser("e2e_staff");

  await apiCommand(
    baseUrl,
    "platform.roles",
    { userId: reviewer.userId, roles: ["REVIEWER"] },
    adminToken,
  );
  await apiCommand(
    baseUrl,
    "platform.roles",
    { userId: financeMaker.userId, roles: ["FINANCE"] },
    adminToken,
  );
  await apiCommand(
    baseUrl,
    "platform.roles",
    { userId: financeChecker.userId, roles: ["FINANCE"] },
    adminToken,
  );

  const uploadPng = async (token, purpose) =>
    (
      await apiCommand(
        baseUrl,
        "evidence.upload",
        { mediaType: "image/png", base64: PNG_1X1_BASE64, purpose },
        token,
      )
    ).id;

  // 1. Active SELF_OPERATED merchant with storefront & pickup point
  const merchantQualId = await uploadPng(merchantSeller.token, "QUALIFICATION");
  const appliedMerchant = await apiCommand(
    baseUrl,
    "merchant.apply",
    {
      legalName: `浙江易富路自营旗舰仓_${tag}`,
      qualificationRef: merchantQualId,
      categories: ["GENERAL", "PACKAGING", "HARDWARE", "EQUIPMENT"],
    },
    merchantSeller.token,
  );
  const activeMerchant = await apiCommand(
    baseUrl,
    "merchant.review",
    {
      merchantId: appliedMerchant.id,
      approve: true,
      sellerType: "SELF_OPERATED",
      payeeRef: `payee_self_${tag}`,
      reason: "自营旗舰仓资质核验通过",
    },
    reviewer.token,
  );
  const shopName = `易富路自营旗舰仓_${tag}`;
  const logoId = await uploadPng(merchantSeller.token, "PRODUCT");
  await apiCommand(
    baseUrl,
    "merchant.storefront",
    {
      merchantId: activeMerchant.id,
      shopName,
      logoRef: logoId,
      intro: "源头直供支持多规格混批与门店8位码自提",
      servicePhone: "0571-88009900",
      pickupAddress: "杭州市萧山区通惠北路188号自提总仓",
    },
    merchantSeller.token,
  );
  const pickupPoint = await apiCommand(
    baseUrl,
    "merchant.pickupPointCreate",
    {
      merchantId: activeMerchant.id,
      name: "杭州萧山一号自提网点",
      address: "杭州市萧山区通惠北路188号",
      contactPhone: "0571-88001111",
      businessHours: "08:30-19:30",
    },
    merchantSeller.token,
  );

  // 2. Multi-SKU wholesale SPU (SKU A + SKU B) + 1 approved clearance lot
  const prodImgId = await uploadPng(merchantSeller.token, "PRODUCT");
  const spuId = `spu_tape_${tag}`;
  const createApprovedWholesale = async ({ skuCode, title, priceCents, specs }) => {
    const offer = await apiCommand(
      baseUrl,
      "wholesale.create",
      {
        merchantId: activeMerchant.id,
        spuId,
        skuCode,
        title,
        category: "PACKAGING",
        unit: "箱",
        minOrderQty: 2,
        mixedGroupId: "",
        purchaseStep: 1,
        stock: 200,
        tiers: [
          { threshold: 1, unitPriceCents: priceCents },
          { threshold: 20, unitPriceCents: priceCents - 200 },
        ],
        deliveryMethods: ["SHIP", "PICKUP"],
        deliveryFeeCents: 600,
        description: `${title} 高粘现货整箱直发`,
        images: [prodImgId],
        specs,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
      merchantSeller.token,
    );
    const listing = await apiCommand(
      baseUrl,
      "listing.review",
      {
        listingId: offer.id,
        expectedContentVersion: offer.version ?? 1,
        approve: true,
        reason: "阶梯价与规格核验通过",
      },
      reviewer.token,
    );
    return { offer, listing };
  };

  const skuA = await createApprovedWholesale({
    skuCode: `TAPE-48-${tag.toUpperCase()}`,
    title: `加厚高粘封箱胶带48mm_${tag}`,
    priceCents: 2000,
    specs: { 宽度: "48mm透明", 厚度: "52u" },
  });
  const skuB = await createApprovedWholesale({
    skuCode: `TAPE-60-${tag.toUpperCase()}`,
    title: `加厚高粘封箱胶带60mm_${tag}`,
    priceCents: 2400,
    specs: { 宽度: "60mm米黄", 厚度: "52u" },
  });

  const future30d = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const clearanceTitle = `商超撤场双层不锈钢工作台_${tag}`;
  const clearanceLot = await apiCommand(
    baseUrl,
    "clearance.create",
    {
      merchantId: activeMerchant.id,
      title: clearanceTitle,
      category: "EQUIPMENT",
      saleMode: "TAKE_ALL",
      priceCents: 260000,
      negotiable: true,
      assets: [{ assetRef: `AST-${tag}`, name: "双层304不锈钢操作台", quantity: 2, unit: "台" }],
      disclosure: {
        condition: "USED_EQUIPMENT",
        defects: "台面细微划痕，结构稳固完好",
        manufactureYear: 2025,
        publicLocation: "杭州萧山中心仓",
        images: [prodImgId],
        handoverTerms: "支持门店自提或同城物流",
        afterSalesTerms: "当面清点验收",
        policyVersion: "vNext-D",
      },
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      expiresAt: future30d,
      fulfillmentMode: "COMPANY_WAREHOUSE",
    },
    merchantSeller.token,
  );
  await apiCommand(
    baseUrl,
    "listing.review",
    {
      listingId: clearanceLot.id,
      expectedContentVersion: clearanceLot.version ?? 1,
      approve: true,
      reason: "清仓披露完整准予上架",
    },
    reviewer.token,
  );

  // 3. Pending merchant application for Flow 05 governance review
  const pendingQualId = await uploadPng(pendingApplicant.token, "QUALIFICATION");
  const pendingMerchant = await apiCommand(
    baseUrl,
    "merchant.apply",
    {
      legalName: `泉州源头精密五金制造厂_${tag}`,
      qualificationRef: pendingQualId,
      categories: ["HARDWARE"],
    },
    pendingApplicant.token,
  );

  return {
    tag,
    adminLogin,
    adminPassword,
    adminToken,
    adminUserId: adminSess.userId,
    reviewer,
    financeMaker,
    financeChecker,
    merchantSeller,
    pendingApplicant,
    buyer,
    staffCandidate,
    merchant: { ...activeMerchant, shopName },
    pickupPoint,
    skuA,
    skuB,
    clearanceTitle,
    pendingMerchant,
  };
}
