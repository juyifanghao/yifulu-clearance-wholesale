import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ADMIN_WEB_DIR, PNG_1X1_BUFFER, REPO_ROOT } from "./e2eDriver.mjs";

const PLATFORM_ROLE_PERMS = {
  ADMIN: [
    "platform.merchant.review",
    "platform.clearance.review",
    "platform.wholesale.review",
    "platform.catalog.manage",
    "platform.order.read",
    "platform.aftersales.decide",
    "platform.payment.verify",
    "platform.reconciliation.read",
    "platform.role.manage",
    "platform.audit.read",
  ],
  REVIEWER: [
    "platform.merchant.review",
    "platform.clearance.review",
    "platform.wholesale.review",
    "platform.catalog.manage",
  ],
  FINANCE: [
    "platform.order.read",
    "platform.payment.verify",
    "platform.reconciliation.read",
  ],
  SUPPORT: ["platform.order.read", "platform.aftersales.decide"],
};

const MERCHANT_OWNER_PERMS = [
  "merchant.clearance.create",
  "merchant.clearance.edit",
  "merchant.wholesale.create",
  "merchant.wholesale.edit",
  "merchant.inventory.read",
  "merchant.inventory.adjust",
  "merchant.quote.read",
  "merchant.quote.reply",
  "merchant.order.read",
  "merchant.order.ship",
  "merchant.pickup.verify",
  "merchant.aftersales.read",
  "merchant.aftersales.review",
  "merchant.refund.request",
  "merchant.staff.manage",
  "merchant.shop.edit",
];

const STATIC_ROLES = [
  {
    id: "ADMIN",
    code: "ADMIN",
    name: "平台系统管理员",
    scopeType: "PLATFORM",
    scopeId: "",
    permissions: PLATFORM_ROLE_PERMS.ADMIN,
    enabled: true,
    version: 1,
  },
  {
    id: "REVIEWER",
    code: "REVIEWER",
    name: "平台审核员",
    scopeType: "PLATFORM",
    scopeId: "",
    permissions: PLATFORM_ROLE_PERMS.REVIEWER,
    enabled: true,
    version: 1,
  },
  {
    id: "FINANCE",
    code: "FINANCE",
    name: "平台财务专员",
    scopeType: "PLATFORM",
    scopeId: "",
    permissions: PLATFORM_ROLE_PERMS.FINANCE,
    enabled: true,
    version: 1,
  },
];

const MIME_BY_EXT = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const VALID_DISCLOSURE_CONDITIONS = new Set([
  "NEW_OVERSTOCK",
  "DISPLAY_SAMPLE",
  "USED_EQUIPMENT",
  "MIXED_ASSETS",
  "OTHER",
]);

const ACTIVE_AFTERSALES_STATES = new Set([
  "APPLIED",
  "APPROVED",
  "DISPUTED",
  "RETURN_SHIPPED",
  "REFUNDING",
]);

function resolveBuiltSpaDir({ required = true } = {}) {
  const candidates = [
    path.join(REPO_ROOT, "market-app/src/main/resources/static/console"),
    path.join(ADMIN_WEB_DIR, "dist"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) return dir;
  }
  if (!required) return null;
  throw new Error(
    "Built SPA index.html not found; run `npm --prefix clients/admin-web run build` or `python tools/build_console.py --skip-install` first",
  );
}

export async function startSimulatedContractServer({ requireSpa = true } = {}) {
  const spaDir = resolveBuiltSpaDir({ required: requireSpa });
  const adminLogin = "e2e_sim_admin";
  const adminPassword = `SimAdm_${crypto.randomBytes(8).toString("hex")}!9`;

  let seq = 100;
  const nextId = (prefix) => `${prefix}_${++seq}`;

  const usersById = new Map();
  const usersByLogin = new Map();
  const sessions = new Map();
  const categories = new Map();
  const evidences = new Map();
  const merchants = new Map();
  const shops = new Map();
  const pickupPoints = new Map();
  const offers = new Map();
  const lots = new Map();
  const listings = new Map();
  const inventories = new Map();
  const mixedPolicies = new Map();
  const orders = new Map();
  const payments = new Map();
  const shipments = new Map();
  const pickupCodeByShipment = new Map();
  const shipmentByPickupCode = new Map();
  const afterSales = new Map();
  const refunds = new Map();
  const reconciliations = new Map();
  const roleBindings = new Map();
  const favoritesByOwner = new Map();
  const addressesByOwner = new Map();
  const cartsByOwner = new Map();

  const buildCartView = (ownerId) => {
    const cartState = cartsByOwner.get(ownerId) ?? { version: 1, entries: [] };
    const items = [];
    const groupsMap = new Map();
    for (const entry of cartState.entries) {
      if (!entry || entry.quantity <= 0) continue;
      const lst = listings.get(entry.listingId);
      if (!lst) continue;
      const mer = merchants.get(lst.merchantId);
      const off = lst.scene === "WHOLESALE" ? offers.get(lst.targetId) : null;
      const lot = lst.scene === "CLEARANCE" ? lots.get(lst.targetId) : null;
      const inv = inventories.get(lst.stockId);
      const available = Math.max(
        0,
        (inv?.onHand ?? (lst.scene === "WHOLESALE" ? (off?.stock ?? 0) : 1)) - (inv?.reserved ?? 0),
      );
      const unitPriceCents = off
        ? computeTierUnitPrice(off, entry.quantity)
        : Number(lot?.priceCents ?? 0);
      const selected = entry.selected !== false;
      const statusCode =
        mer?.state !== "ACTIVE"
          ? "MERCHANT_INACTIVE"
          : lst.state !== "PUBLISHED"
            ? "UNPUBLISHED"
            : available <= 0
              ? "OUT_OF_STOCK"
              : "OK";
      const purchasable = statusCode === "OK";
      const lineSubtotalCents = unitPriceCents * entry.quantity;
      items.push({
        listingId: lst.id,
        merchantId: lst.merchantId,
        quantity: entry.quantity,
        seenVersion: lst.version ?? 1,
        selected,
      });
      if (!groupsMap.has(lst.merchantId)) {
        const shop = shops.get(lst.merchantId);
        groupsMap.set(lst.merchantId, {
          merchantId: lst.merchantId,
          merchantName: shop?.shopName || mer?.legalName || lst.merchantId,
          merchantActive: mer?.state === "ACTIVE",
          sellerType: mer?.sellerType ?? "SELF_OPERATED",
          selectedCount: 0,
          selectedGoodsCents: 0,
          canCheckout: false,
          mixedProgress: [],
          lines: [],
        });
      }
      const group = groupsMap.get(lst.merchantId);
      if (selected && purchasable) {
        group.selectedCount += 1;
        group.selectedGoodsCents += lineSubtotalCents;
        group.canCheckout = true;
      }
      group.lines.push({
        listingId: lst.id,
        merchantId: lst.merchantId,
        quantity: entry.quantity,
        seenVersion: lst.version ?? 1,
        selected,
        versionChanged: false,
        title: off?.title ?? lot?.title ?? lst.title ?? "商品",
        unit: off?.unit ?? "件",
        firstImage: (off?.images ?? lot?.disclosure?.images ?? [])[0] ?? "",
        skuCode: off?.skuCode ?? "",
        spuId: off?.spuId ?? "",
        specs: off?.specs ?? null,
        minOrderQty: off?.minOrderQty ?? 1,
        purchaseStep: off?.purchaseStep ?? 1,
        mixedGroupId: off?.mixedGroupId ?? "",
        deliveryMethods: off?.deliveryMethods ?? lot?.deliveryMethods ?? ["SHIP"],
        available,
        unitPriceCents,
        matchedTierThreshold: 1,
        lineSubtotalCents,
        purchasable,
        statusCode,
        waiveSkuMinimum: false,
      });
    }
    return {
      id: "cart_01",
      version: cartState.version,
      ownerId: ownerId ?? "",
      items,
      merchantGroups: [...groupsMap.values()],
    };
  };

  const adminUser = {
    id: "usr_admin_01",
    login: adminLogin,
    password: adminPassword,
    status: "ACTIVE",
    platformRoles: ["ADMIN"],
  };
  usersById.set(adminUser.id, adminUser);
  usersByLogin.set(adminLogin, adminUser);

  const authUser = (req) => {
    const header = String(req.headers.authorization ?? "");
    const tok = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    return tok ? sessions.get(tok) ?? null : null;
  };

  const buildMe = (user) => {
    const permSet = new Set();
    for (const r of user.platformRoles) {
      for (const p of PLATFORM_ROLE_PERMS[r] ?? []) permSet.add(p);
    }
    for (const rb of roleBindings.values()) {
      if (rb.enabled && rb.ownerId === user.id && rb.scopeType === "PLATFORM") {
        for (const p of PLATFORM_ROLE_PERMS[rb.roleId] ?? []) permSet.add(p);
      }
    }
    const ownedMerchants = [...merchants.values()]
      .filter((m) => m.ownerId === user.id)
      .map((m) => ({
        id: m.id,
        name: shops.get(m.id)?.shopName || m.legalName,
        owner: true,
        permissions: MERCHANT_OWNER_PERMS,
        revision: m.version,
        roles: ["OWNER"],
        sellerType: m.sellerType,
        state: m.state,
      }));
    const workspaces = ["buyer"];
    if (permSet.size > 0 || user.platformRoles.length > 0) workspaces.push("platform");
    if (ownedMerchants.length > 0) workspaces.push("merchant");
    return {
      id: user.id,
      login: user.login,
      merchants: ownedMerchants,
      permissions: [...permSet],
      platformRevision: 1,
      platformRoles: [...user.platformRoles],
      suppliers: [],
      workspaces,
    };
  };

  const computeTierUnitPrice = (offer, qty) => {
    let price = offer.tiers[0]?.unitPriceCents ?? 0;
    for (const t of offer.tiers) {
      if (qty >= t.threshold) price = t.unitPriceCents;
    }
    return price;
  };

  const isCategoryEnabled = (code) => {
    const visited = new Set();
    let cur = String(code ?? "").trim();
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const cat = categories.get(cur);
      if (!cat) return true;
      if (cat.enabled === false) return false;
      cur = String(cat.parentCode ?? "").trim();
    }
    return true;
  };

  const hasBlockingAfterSales = (ord) => {
    if (!ord) return false;
    if (Number(ord.refundHeldCents ?? 0) > 0) return true;
    for (const asCase of afterSales.values()) {
      if (asCase.orderId === ord.id && ACTIVE_AFTERSALES_STATES.has(asCase.state)) {
        return true;
      }
    }
    return false;
  };

  const remainingQtyOfShipment = (shp, lineId) =>
    Math.max(0, Number(shp?.quantities?.[lineId] ?? 0) - Number(shp?.received?.[lineId] ?? 0));

  const willPickupCompleteOrder = (ord, shp) => {
    if (!ord || !shp) return false;
    for (const ln of ord.lines ?? []) {
      const ordered = Number(ln.quantity ?? 0);
      const alreadyReceived = Number(ord.received?.[ln.lineId] ?? 0);
      const delta = remainingQtyOfShipment(shp, ln.lineId);
      const refundedQty = Number(ord.refunded?.[ln.lineId] ?? 0);
      if (alreadyReceived + delta + refundedQty < ordered) {
        return false;
      }
    }
    return true;
  };

  const buildCatalogItem = (lst) => {
    const mer = merchants.get(lst.merchantId);
    const shop = shops.get(lst.merchantId);
    const inv = inventories.get(lst.stockId);
    const pts = [...pickupPoints.values()].filter((p) => p.merchantId === lst.merchantId && p.enabled);
    if (lst.scene === "WHOLESALE") {
      const off = offers.get(lst.targetId);
      const siblings = [...listings.values()]
        .filter((x) => x.scene === "WHOLESALE" && x.state === "PUBLISHED" && offers.get(x.targetId)?.spuId === off.spuId)
        .map((x) => {
          const sOff = offers.get(x.targetId);
          const sInv = inventories.get(x.stockId);
          return {
            availability: "AVAILABLE",
            available: Math.max(0, (sInv?.onHand ?? 0) - (sInv?.reserved ?? 0)),
            deliveryFeeCents: sOff.deliveryFeeCents,
            fulfillmentMode: sOff.fulfillmentMode,
            listingId: x.id,
            minOrderQty: sOff.minOrderQty,
            mixedGroupId: sOff.mixedGroupId,
            offerId: sOff.id,
            priceCents: sOff.tiers[0]?.unitPriceCents ?? 0,
            purchaseStep: sOff.purchaseStep,
            skuCode: sOff.skuCode,
            specs: sOff.specs ?? {},
            tiers: sOff.tiers,
            title: sOff.title,
            unit: sOff.unit,
          };
        });
      return {
        id: lst.id,
        targetId: off.id,
        scene: "WHOLESALE",
        category: off.category,
        title: off.title,
        description: off.description,
        skuCode: off.skuCode,
        spuId: off.spuId,
        specs: off.specs ?? {},
        unit: off.unit,
        minOrderQty: off.minOrderQty,
        purchaseStep: off.purchaseStep,
        tiers: off.tiers,
        priceCents: off.tiers[0]?.unitPriceCents ?? 0,
        available: Math.max(0, (inv?.onHand ?? 0) - (inv?.reserved ?? 0)),
        availability: "AVAILABLE",
        deliveryMethods: off.deliveryMethods,
        deliveryFeeCents: off.deliveryFeeCents,
        fulfillmentMode: off.fulfillmentMode,
        images: off.images,
        listingVersion: lst.version,
        merchantId: lst.merchantId,
        merchantName: shop?.shopName || mer?.legalName || lst.merchantId,
        sellerType: mer?.sellerType || "MERCHANT",
        mixedGroupId: off.mixedGroupId || "",
        mixedPolicy: null,
        negotiable: false,
        pickupPoints: pts,
        saleMode: "",
        siblingSkus: siblings,
        expiresAt: "",
      };
    }
    const lot = lots.get(lst.targetId);
    return {
      id: lst.id,
      targetId: lot.id,
      scene: "CLEARANCE",
      category: lot.category,
      title: lot.title,
      description: lot.disclosure?.defects ?? "",
      skuCode: "",
      spuId: "",
      specs: null,
      unit: lot.assets?.[0]?.unit || "批",
      minOrderQty: 1,
      purchaseStep: 1,
      tiers: [],
      priceCents: lot.unitOrLotPriceCents,
      available: Math.max(0, (inv?.onHand ?? 1) - (inv?.reserved ?? 0)),
      availability: "AVAILABLE",
      deliveryMethods: lot.deliveryMethods,
      deliveryFeeCents: lot.deliveryFeeCents,
      fulfillmentMode: lot.fulfillmentMode,
      images: lot.disclosure?.images ?? [],
      disclosure: lot.disclosure,
      assets: lot.assets,
      listingVersion: lst.version,
      merchantId: lst.merchantId,
      merchantName: shop?.shopName || mer?.legalName || lst.merchantId,
      sellerType: mer?.sellerType || "MERCHANT",
      mixedGroupId: "",
      mixedPolicy: null,
      negotiable: lot.negotiable,
      pickupPoints: pts,
      saleMode: lot.saleMode,
      siblingSkus: [],
      expiresAt: lot.expiresAt,
    };
  };

  const sendJson = (res, status, data, envelope = false) => {
    const payload = JSON.stringify(envelope ? { ok: status < 400, txOutcome: status < 400 ? "COMMITTED" : "REJECTED", data } : data);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(payload);
  };

  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          resolve({});
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;
    const method = req.method ?? "GET";

    if (!pathname.startsWith("/api/") && !pathname.startsWith("/actuator/")) {
      if (!spaDir) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      let relPath = pathname.startsWith("/console/")
        ? pathname.slice("/console/".length)
        : pathname === "/console"
          ? "index.html"
          : pathname.replace(/^\/+/, "");
      if (!relPath || relPath.endsWith("/")) relPath += "index.html";
      const targetFile = path.resolve(spaDir, relPath);
      if (targetFile.startsWith(spaDir) && fs.existsSync(targetFile) && fs.statSync(targetFile).isFile()) {
        const ext = path.extname(targetFile).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream" });
        res.end(fs.readFileSync(targetFile));
        return;
      }
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    if (method === "GET" && (pathname === "/api/health" || pathname === "/actuator/health/readiness")) {
      sendJson(res, 200, {
        status: "UP",
        storageStatus: "UP",
        liveMode: false,
        pcStorefrontEnabled: true,
        testPayments: true,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        waybillConfigured: true,
        waybillProvider: "SIMULATOR",
        enabledScenes: ["WHOLESALE", "CLEARANCE"],
        allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/media/")) {
      const rest = pathname.slice("/api/media/".length);
      const slashIdx = rest.indexOf("/");
      const listingId = decodeURIComponent(slashIdx >= 0 ? rest.slice(0, slashIdx) : rest);
      const lst = listings.get(listingId);
      const target = offers.get(listingId) ?? lots.get(listingId);
      if (lst || target) {
        const state = lst?.state ?? target?.state;
        const merchantId = lst?.merchantId ?? target?.merchantId;
        const mer = merchantId ? merchants.get(merchantId) : null;
        const expired =
          lst?.scene === "CLEARANCE" &&
          target?.expiresAt &&
          Number.isFinite(Date.parse(target.expiresAt)) &&
          Date.parse(target.expiresAt) <= Date.now();
        if (state !== "PUBLISHED" || (mer && mer.state !== "ACTIVE") || expired) {
          sendJson(res, 422, { code: "LISTING_NOT_PUBLISHED", message: "商品当前非在售状态" });
          return;
        }
      }
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(PNG_1X1_BUFFER);
      return;
    }

    if (
      method === "GET" &&
      (pathname.startsWith("/api/evidence/") ||
        pathname.startsWith("/api/order-media/"))
    ) {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(PNG_1X1_BUFFER);
      return;
    }

    if (method === "POST" && pathname === "/api/evidence/upload") {
      // Drain multipart body before responding
      await new Promise((resolve) => {
        req.on("data", () => {});
        req.on("end", resolve);
      });
      const actorForUpload = authUser(req);
      const ev = {
        id: nextId("ev"),
        purpose: "UPLOAD",
        mediaType: "image/png",
        ownerId: actorForUpload?.id ?? "",
      };
      evidences.set(ev.id, ev);
      sendJson(res, 200, ev, true);
      return;
    }

    const body = method === "POST" ? await readBody(req) : {};
    const actor = authUser(req);

    if (method === "POST" && pathname === "/api/auth/login") {
      const login = String(body.login ?? "").trim().toLowerCase();
      const u = usersByLogin.get(login);
      if (!u || u.password !== body.password) {
        sendJson(res, 401, { code: "INVALID_CREDENTIALS", message: "账号或密码错误" });
        return;
      }
      const token = `tok_${crypto.randomUUID()}`;
      sessions.set(token, u);
      sendJson(res, 200, { userId: u.id, token, platformRoles: u.platformRoles });
      return;
    }

    if (method === "POST" && pathname === "/api/auth/register") {
      const login = String(body.login ?? "").trim().toLowerCase();
      const u = { id: nextId("usr"), login, password: String(body.password ?? ""), status: "ACTIVE", platformRoles: [] };
      usersById.set(u.id, u);
      usersByLogin.set(login, u);
      const token = `tok_${crypto.randomUUID()}`;
      sessions.set(token, u);
      sendJson(res, 200, { userId: u.id, token, platformRoles: [] });
      return;
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      sendJson(res, 200, { loggedOut: true });
      return;
    }

    if (method === "GET" && pathname === "/api/me") {
      if (!actor) {
        sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
        return;
      }
      sendJson(res, 200, buildMe(actor));
      return;
    }

    if (method === "GET" && pathname === "/api/categories") {
      const sceneFilter = parsedUrl.searchParams.get("scene");
      const enabledCategories = [...categories.values()]
        .filter((c) => isCategoryEnabled(c.code))
        .filter((c) => !sceneFilter || !Array.isArray(c.scenes) || c.scenes.includes(sceneFilter))
        .sort(
          (a, b) =>
            Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) ||
            String(a.code ?? "").localeCompare(String(b.code ?? "")),
        );
      sendJson(res, 200, enabledCategories);
      return;
    }

    if (method === "GET" && pathname === "/api/portal/home") {
      const nowMs = Date.now();
      const flashWindowMs = 8 * 3600 * 1000;
      const publishedItems = [...listings.values()]
        .filter((l) => {
          if (l.state !== "PUBLISHED") return false;
          const mer = merchants.get(l.merchantId);
          return !mer || mer.state === "ACTIVE";
        })
        .map(buildCatalogItem)
        .filter((item) => isCategoryEnabled(item.category));
      const wholesaleItems = publishedItems.filter((it) => it.scene === "WHOLESALE");
      const clearanceItems = publishedItems.filter((it) => it.scene === "CLEARANCE");
      const wholesalePrices = wholesaleItems
        .map((it) => Number(it.lowestUnitPriceCents ?? it.priceCents ?? 0))
        .filter((c) => c > 0);
      const countsByCategory = new Map();
      for (const it of publishedItems) {
        countsByCategory.set(it.category, (countsByCategory.get(it.category) ?? 0) + 1);
      }
      const enabledCategories = [...categories.values()]
        .filter((c) => isCategoryEnabled(c.code))
        .sort(
          (a, b) =>
            Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) ||
            String(a.code ?? "").localeCompare(String(b.code ?? "")),
        )
        .slice(0, 10)
        .map((c) => ({
          code: c.code,
          name: c.name,
          iconKey: c.code,
          listingCount: countsByCategory.get(c.code) ?? 0,
        }));
      sendJson(res, 200, {
        serverNowEpochMs: nowMs,
        brandName: "聚方好货",
        legalEntityName: "江西聚方好智能科技有限公司",
        supportPhone: "400-800-1688",
        siteNotice: "",
        enabledScenes: ["WHOLESALE", "CLEARANCE"],
        allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
        banners: [],
        kingkongCategories: enabledCategories,
        dualChannels: {
          wholesaleCount: wholesaleItems.length,
          clearanceCount: clearanceItems.length,
          clearanceNegotiableCount: clearanceItems.filter((it) => Boolean(it.negotiable)).length,
          lowestWholesalePriceCents: wholesalePrices.length > 0 ? Math.min(...wholesalePrices) : 0,
        },
        flashEndsAtEpochMs: (Math.floor(nowMs / flashWindowMs) + 1) * flashWindowMs,
        flashDeals: [],
        hotRankings: wholesaleItems.slice(0, 8).map((it, idx) => ({
          image: (Array.isArray(it.images) && it.images[0]) || "",
          listingId: it.id,
          merchantName: it.merchantName || "",
          minOrderQty: Math.max(1, Number(it.minOrderQty ?? 1)),
          rank: idx + 1,
          scene: it.scene,
          soldCount: 0,
          title: it.title,
          unit: it.unit || "件",
          unitPriceCents: Number(it.moqUnitPriceCents ?? it.priceCents ?? 0),
        })),
        quickRebuy: [],
      });
      return;
    }

    if (method === "GET" && pathname === "/api/cart") {
      sendJson(res, 200, buildCartView(actor?.id ?? ""));
      return;
    }

    if (method === "GET" && pathname === "/api/buyer/addresses") {
      if (!actor) {
        sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
        return;
      }
      const list = [...(addressesByOwner.get(actor.id) ?? [])].sort(
        (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)),
      );
      sendJson(res, 200, list);
      return;
    }

    if (method === "POST" && pathname === "/api/buyer/checkout-context") {
      if (!actor) {
        sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
        return;
      }
      const sels = Array.isArray(body.selections) ? body.selections : [];
      if (sels.length === 0) {
        sendJson(res, 422, { code: "INVALID_SELECTIONS", message: "请选择结算商品" });
        return;
      }
      const lines = [];
      let allowShip = true;
      let allowPickup = true;
      let requiresDisclosureAck = false;
      let blockedReason = "";
      let firstLst = null;
      let firstMer = null;
      let firstLot = null;

      for (const sel of sels) {
        const lst = listings.get(sel.listingId);
        const mer = lst ? merchants.get(lst.merchantId) : null;
        if (!firstLst && lst) firstLst = lst;
        if (!firstMer && mer) firstMer = mer;
        if (!lst || lst.state !== "PUBLISHED" || (mer && mer.state !== "ACTIVE")) {
          lines.push({
            listingId: sel.listingId,
            scene: lst?.scene ?? "WHOLESALE",
            title: "商品已下架或暂不可售",
            firstImage: "",
            quantity: Number(sel.quantity ?? 1),
            unit: "",
            unitPriceCents: 0,
            lineGoodsCents: 0,
            availability: "UNAVAILABLE",
            available: false,
            disclosureSummary: "",
          });
          allowShip = false;
          allowPickup = false;
          if (!blockedReason) blockedReason = "商品已下架或暂不可售";
          continue;
        }
        const inv = inventories.get(lst.stockId);
        const availQty = Math.max(0, (inv?.onHand ?? 0) - (inv?.reserved ?? 0));
        const qty = Number(sel.quantity ?? 1);
        if (lst.scene === "CLEARANCE") {
          const lot = lots.get(lst.targetId);
          if (!firstLot) firstLot = lot;
          const dMethods = lot?.deliveryMethods ?? ["SHIP"];
          allowShip = allowShip && dMethods.includes("SHIP");
          allowPickup = allowPickup && dMethods.includes("PICKUP");
          const cond = String(lot?.disclosure?.condition ?? "NEW").toUpperCase();
          const defects = String(lot?.disclosure?.defects ?? "").trim();
          const needsAck =
            !["NEW", "BRAND_NEW", "NEW_OVERSTOCK"].includes(cond) ||
            (defects !== "" && !["无", "无瑕疵", "无缺陷", "none"].includes(defects.toLowerCase()));
          requiresDisclosureAck = requiresDisclosureAck || needsAck;
          const goodsCents =
            lot?.saleMode === "TAKE_ALL"
              ? Number(lot?.priceCents ?? 0)
              : Number(lot?.priceCents ?? 0) * qty;
          const available = availQty >= qty;
          if (!available && !blockedReason) blockedReason = "库存不足";
          lines.push({
            listingId: lst.id,
            scene: "CLEARANCE",
            title: lot?.title ?? "",
            firstImage: lot?.disclosure?.images?.[0] ?? "",
            quantity: qty,
            unit: lot?.assets?.[0]?.unit ?? "批",
            unitPriceCents: qty > 0 ? Math.floor(goodsCents / qty) : Number(lot?.priceCents ?? 0),
            lineGoodsCents: goodsCents,
            availability: available ? "AVAILABLE" : "SOLD_OUT",
            available,
            disclosureSummary: defects ? `${lot?.disclosure?.condition ?? ""}｜${defects}` : (lot?.disclosure?.condition ?? ""),
          });
        } else {
          const off = offers.get(lst.targetId);
          const dMethods = off?.deliveryMethods ?? ["SHIP"];
          allowShip = allowShip && dMethods.includes("SHIP");
          allowPickup = allowPickup && dMethods.includes("PICKUP");
          const unitPrice = computeTierUnitPrice(off, qty);
          const goodsCents = unitPrice * qty;
          const available = availQty >= qty;
          if (!available && !blockedReason) blockedReason = "库存不足";
          lines.push({
            listingId: lst.id,
            scene: "WHOLESALE",
            title: off?.title ?? "",
            firstImage: off?.images?.[0] ?? "",
            quantity: qty,
            unit: off?.unit ?? "件",
            unitPriceCents: unitPrice,
            lineGoodsCents: goodsCents,
            availability: available ? "AVAILABLE" : "SOLD_OUT",
            available,
            disclosureSummary: "",
          });
        }
      }

      const merchantId = firstLst?.merchantId ?? "";
      const shop = merchantId ? shops.get(merchantId) : null;
      const servicePhone = String(shop?.servicePhone ?? "").trim();
      const pickupAddress = String(shop?.pickupAddress ?? "").trim();
      const merchantPoints = [...pickupPoints.values()].filter((p) => p.merchantId === merchantId);
      const allPts = merchantPoints.filter((p) => p.enabled);
      let filteredPts = allPts;
      if (allowPickup && firstLot) {
        if (Array.isArray(firstLot.allowedPickupPointIds) && firstLot.allowedPickupPointIds.length > 0) {
          const allowSet = new Set(firstLot.allowedPickupPointIds);
          filteredPts = allPts.filter((p) => allowSet.has(p.id));
        } else if (firstLot.saleMode === "TAKE_ALL") {
          filteredPts = allPts.filter((p) => Boolean(p.supportsHeavyClearance));
        }
      }
      const availablePickupPoints = allowPickup
        ? filteredPts.map((p) => ({
            id: p.id,
            merchantId: p.merchantId,
            name: p.name,
            address: p.address,
            contactPhone: p.contactPhone ?? "",
            businessHours: p.businessHours ?? "",
            supportsHeavyClearance: Boolean(p.supportsHeavyClearance),
          }))
        : [];
      let pickupUnavailableReason = "";
      if (!allowPickup) {
        pickupUnavailableReason = "所选商品不支持自提";
      } else if (availablePickupPoints.length === 0) {
        if (allPts.length > 0) {
          pickupUnavailableReason =
            firstLot?.saleMode === "TAKE_ALL"
              ? "该整批重货暂无支持的自提网点"
              : "当前商品暂无可用自提网点";
        } else if (!pickupAddress && merchantPoints.length > 0) {
          pickupUnavailableReason = "当前商家暂无可用自提网点";
        }
      }
      const effectiveAllowPickup = allowPickup && !pickupUnavailableReason;
      const hasUnavailableLine = lines.some((l) => l.availability === "UNAVAILABLE");
      const deliveryConflict = !hasUnavailableLine && lines.length > 1 && !allowShip && !allowPickup;
      if (!blockedReason && deliveryConflict) {
        blockedReason = "所选商品配送方式冲突，请分开下单";
      } else if (!blockedReason && !allowShip && !effectiveAllowPickup) {
        blockedReason = pickupUnavailableReason;
      }
      const defaultMethod = allowShip
        ? "SHIP"
        : effectiveAllowPickup && (availablePickupPoints.length > 0 || !pickupUnavailableReason)
          ? "PICKUP"
          : "";
      const savedAddresses = [...(addressesByOwner.get(actor.id) ?? [])].sort(
        (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)),
      );
      sendJson(res, 200, {
        lines,
        merchantId,
        shopName: shop?.shopName || firstMer?.legalName || "",
        legalName: firstMer?.legalName || shop?.shopName || "",
        servicePhone,
        pickupAddress,
        sellerType: firstMer?.sellerType || "SELF_OPERATED",
        taxPolicy: firstMer?.taxPolicy ?? {
          supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
          priceTaxInclusive: true,
          freightInvoicable: true,
          issueLeadDays: 7,
        },
        scene: firstLst?.scene || "WHOLESALE",
        requiresDisclosureAck,
        allowShip,
        allowPickup: effectiveAllowPickup,
        deliveryConflict,
        defaultMethod,
        availablePickupPoints,
        blockedReason,
        pickupUnavailableReason,
        savedAddresses,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/buyer/favorites") {
      if (!actor) {
        sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
        return;
      }
      const favIds = [...(favoritesByOwner.get(actor.id) ?? new Set())];
      const items = [];
      const staleListingIds = [];
      for (const listingId of favIds) {
        const lst = listings.get(listingId);
        const mer = lst ? merchants.get(lst.merchantId) : null;
        if (!lst || lst.state !== "PUBLISHED" || (mer && mer.state !== "ACTIVE")) {
          staleListingIds.push(listingId);
          items.push({
            listingId,
            scene: "",
            title: "",
            firstImage: "",
            unitPriceCents: null,
            unit: "",
            merchantId: "",
            shopName: "",
            sellerType: "",
            availability: "UNAVAILABLE",
            available: false,
            status: "stale",
            createdAt: new Date().toISOString(),
          });
          continue;
        }
        const view = buildCatalogItem(lst);
        const firstImage =
          view.scene === "CLEARANCE"
            ? (view.disclosure?.images?.[0] ?? "")
            : (view.images?.[0] ?? "");
        items.push({
          listingId: view.id,
          scene: view.scene,
          title: view.title,
          firstImage,
          unitPriceCents: view.priceCents ?? 0,
          unit: view.unit ?? "",
          merchantId: view.merchantId,
          shopName: view.merchantName ?? "",
          sellerType: view.sellerType ?? "",
          availability: view.availability ?? "AVAILABLE",
          available: Number(view.available ?? 0) > 0 && view.availability !== "SOLD_OUT",
          status: "available",
          createdAt: new Date().toISOString(),
        });
      }
      sendJson(res, 200, { items, staleListingIds });
      return;
    }

    if (method === "GET" && pathname === "/api/catalog") {
      const sceneFilter = (parsedUrl.searchParams.get("scene") ?? "").trim();
      const categoryFilter = (parsedUrl.searchParams.get("category") ?? "").trim();
      const merchantIdFilter = (parsedUrl.searchParams.get("merchantId") ?? "").trim();
      const qFilter = (parsedUrl.searchParams.get("q") ?? "").trim().toLowerCase();
      const items = [...listings.values()]
        .filter((l) => {
          if (l.state !== "PUBLISHED") return false;
          if (sceneFilter && l.scene !== sceneFilter) return false;
          if (merchantIdFilter && l.merchantId !== merchantIdFilter) return false;
          const mer = merchants.get(l.merchantId);
          if (mer && mer.state !== "ACTIVE") return false;
          return true;
        })
        .map(buildCatalogItem)
        .filter((item) => {
          if (!isCategoryEnabled(item.category)) return false;
          if (categoryFilter && item.category !== categoryFilter) return false;
          if (!qFilter) return true;
          const mer = merchants.get(item.merchantId);
          const shop = shops.get(item.merchantId);
          return [item.title, item.skuCode, shop?.shopName, mer?.legalName]
            .filter((v) => typeof v === "string" && v.length > 0)
            .some((v) => v.toLowerCase().includes(qFilter));
        });
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/catalog/")) {
      const id = decodeURIComponent(pathname.slice("/api/catalog/".length));
      const lst = listings.get(id);
      if (!lst) {
        sendJson(res, 404, { code: "NOT_FOUND", message: "商品不存在" });
        return;
      }
      sendJson(res, 200, buildCatalogItem(lst));
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/shops/")) {
      const mid = decodeURIComponent(pathname.slice("/api/shops/".length));
      const mer = merchants.get(mid);
      const shop = shops.get(mid);
      const pts = [...pickupPoints.values()].filter((p) => p.merchantId === mid && p.enabled);
      const visibleCategories = (mer?.categories ?? []).filter((code) => isCategoryEnabled(code));
      sendJson(res, 200, {
        merchantId: mid,
        legalName: mer?.legalName ?? "",
        shopName: shop?.shopName || mer?.legalName || mid,
        logoRef: shop?.logoRef ?? "",
        intro: shop?.intro ?? "",
        servicePhone: shop?.servicePhone ?? "",
        pickupAddress: shop?.pickupAddress ?? "",
        sellerType: mer?.sellerType ?? "MERCHANT",
        categories: visibleCategories,
        pickupPoints: pts,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/dashboard") {
      const scope = parsedUrl.searchParams.get("scope") ?? "platform";
      const win = parsedUrl.searchParams.get("window") ?? "7d";
      if (scope === "buyer") {
        const buyerOrders = actor
          ? [...orders.values()].filter((o) => o.ownerId === actor.id)
          : [];
        const buyerAfterSales = actor
          ? [...afterSales.values()].filter((a) => a.ownerId === actor.id)
          : [];
        const buyerShipments = actor
          ? [...shipments.values()].filter((s) =>
              buyerOrders.some((o) => o.id === s.orderId),
            )
          : [];
        sendJson(res, 200, {
          scope,
          window: win,
          pendingPay: buyerOrders.filter((o) => o.paymentState !== "PAID" && o.state === "ACTIVE").length,
          pendingReceive: buyerShipments.filter((s) => s.method === "EXPRESS" && s.state === "SHIPPED").length,
          pendingPickup: buyerShipments.filter((s) => s.method === "PICKUP" && s.state === "READY").length,
          pendingQuotes: 0,
          pendingAppointments: 0,
          pendingAfterSales: buyerAfterSales.filter((a) => ACTIVE_AFTERSALES_STATES.has(a.state)).length,
          invoiceCount: 0,
        });
        return;
      }
      const paidList = [...orders.values()].filter((o) => o.paymentState === "PAID");
      const gmv = paidList.reduce((s, o) => s + o.totalCents, 0);
      sendJson(res, 200, {
        scope,
        window: win,
        paidGmvCents: gmv,
        paidOrders: paidList.length,
        activeMerchants: [...merchants.values()].filter((m) => m.state === "ACTIVE").length,
        pendingMerchantReviews: [...merchants.values()].filter((m) => m.state === "APPLIED").length,
        publishedClearanceListings: [...listings.values()].filter((l) => l.scene === "CLEARANCE" && l.state === "PUBLISHED").length,
        publishedWholesaleListings: [...listings.values()].filter((l) => l.scene === "WHOLESALE" && l.state === "PUBLISHED").length,
        pendingClearanceReviews: 0,
        pendingWholesaleReviews: 0,
        pendingShipments: paidList.filter((o) => o.state === "ACTIVE").length,
        disputedAfterSales: 0,
        dailySales: [{ date: "2026-12-10", amountCents: gmv, orderCount: paidList.length }],
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/orders/") && pathname.endsWith("/aftersales-pools")) {
      const orderId = decodeURIComponent(pathname.slice("/api/orders/".length, -"/aftersales-pools".length));
      const ord = orders.get(orderId);
      const linesMap = {};
      for (const ln of ord?.lines ?? []) {
        const shippedQty = ord.shipped?.[ln.lineId] ?? 0;
        const receivedQty = ord.received?.[ln.lineId] ?? 0;
        const unshippedQty = Math.max(0, ln.quantity - shippedQty);
        const inTransitQty = Math.max(0, shippedQty - receivedQty);
        linesMap[ln.lineId] = {
          lineId: ln.lineId,
          ordered: ln.quantity,
          shipped: shippedQty,
          received: receivedQty,
          wholeRemaining: unshippedQty + inTransitQty + receivedQty,
          unshippedAvailable: unshippedQty,
          preReceiptAutoAvailable: unshippedQty + inTransitQty,
          postReceiptAvailable: receivedQty,
          postReceiptOccupied: 0,
          requiresPoolSelection: false,
          requiresShipmentSelection: false,
          blockedCode: "",
          shipments: {},
        };
      }
      sendJson(res, 200, { orderId, lines: linesMap });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/pickup-code/")) {
      const shpId = decodeURIComponent(pathname.slice("/api/pickup-code/".length));
      const shp = shipments.get(shpId);
      const ord = shp ? orders.get(shp.orderId) : null;
      if (ord && hasBlockingAfterSales(ord)) {
        sendJson(res, 422, {
          code: "AFTERSALES_BLOCKS_HANDOVER",
          message: "当前订单存在处理中的售后申请，暂不可核销提货",
        });
        return;
      }
      sendJson(res, 200, { code: pickupCodeByShipment.get(shpId) ?? "" });
      return;
    }

    if (method === "POST" && pathname === "/api/pickup-code/lookup") {
      const shpId = shipmentByPickupCode.get(String(body.code ?? "").trim());
      const shp = shpId ? shipments.get(shpId) : null;
      if (!shp) {
        sendJson(res, 404, { code: "PICKUP_CODE_INVALID", message: "提货码无效或已核销" });
        return;
      }
      const ord = orders.get(shp.orderId);
      if (hasBlockingAfterSales(ord)) {
        sendJson(res, 422, {
          code: "AFTERSALES_BLOCKS_HANDOVER",
          message: "当前订单存在处理中的售后申请，暂不可核销提货",
        });
        return;
      }
      sendJson(res, 200, {
        shipmentId: shp.id,
        orderId: ord.id,
        merchantId: shp.merchantId,
        receiver: ord.delivery.receiver,
        phone: ord.delivery.phone,
        pickupLocation: shp.pickupLocation || "杭州萧山一号自提网点",
        pickupExpiresAt: shp.pickupExpiresAt,
        willCompleteOrder: willPickupCompleteOrder(ord, shp),
        lines: ord.lines
          .filter((l) => remainingQtyOfShipment(shp, l.lineId) > 0)
          .map((l) => ({
            lineId: l.lineId,
            title: l.title,
            orderedQty: l.quantity,
            shipmentQty: remainingQtyOfShipment(shp, l.lineId),
            receivedQty: ord.received?.[l.lineId] ?? 0,
          })),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/waybills/issue") {
      const trackingNo = `SF${String(Date.now()).slice(-10)}`;
      sendJson(res, 200, {
        waybillId: nextId("wb"),
        orderId: body.orderId,
        carrierCode: body.carrierCode || "SF",
        carrierName: "顺丰速运",
        trackingNo,
        provider: "SIMULATOR",
        routingCode: "571-HZ-01",
        issuedAt: new Date().toISOString(),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/wechat/prepay") {
      sendJson(res, 200, { nonceStr: "n", packageValue: "p", paySign: "s", signType: "RSA", timeStamp: "1" });
      return;
    }

    if (method === "POST" && pathname === "/api/wechat/native-prepay") {
      sendJson(res, 200, {
        codeUrl: `weixin://wxpay/bizpayurl?pr=SIM_${String(body.paymentId ?? "pay")}`,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        outTradeNo: `SIM_${String(body.paymentId ?? "pay")}`,
        simulated: true,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/wechat/simulator/pay") {
      const pay = payments.get(body.paymentId);
      pay.state = "SUCCEEDED";
      pay.paidAt = new Date().toISOString();
      pay.providerTradeNo = `WX_SIM_${pay.id}`;
      const ord = orders.get(pay.orderId);
      ord.paymentState = "PAID";
      ord.state = "ACTIVE";
      ord.version += 1;
      sendJson(res, 200, pay);
      return;
    }

    if (method === "POST" && pathname === "/api/wechat/refund") {
      const ref = refunds.get(body.refundId);
      if (ref.requestedBy && actor?.id === ref.requestedBy) {
        sendJson(res, 403, { code: "MAKER_CHECKER_VIOLATION", message: "本人发起的退款需另一位财务复核" });
        return;
      }
      ref.state = "SUCCEEDED";
      ref.providerStatus = "SUCCESS";
      ref.providerRefundNo = `WX_REF_${ref.id}`;
      ref.authorizedBy = actor?.id ?? "";
      ref.confirmedAt = new Date().toISOString();
      ref.providerRefundedAt = ref.confirmedAt;
      const pay = payments.get(ref.paymentId);
      if (pay) pay.refundedCents = (pay.refundedCents ?? 0) + ref.amountCents;
      const asCase = ref.afterSalesId ? afterSales.get(ref.afterSalesId) : null;
      if (asCase) {
        asCase.state = "REFUNDED";
        const ord = orders.get(asCase.orderId);
        if (ord) {
          ord.refundHeldCents = Math.max(0, Number(ord.refundHeldCents ?? 0) - Number(ref.amountCents ?? 0));
          ord.refunded = ord.refunded ?? {};
          for (const [lid, qty] of Object.entries(asCase.allocation?.quantities ?? {})) {
            ord.refunded[lid] = Number(ord.refunded[lid] ?? 0) + Number(qty);
          }
        }
      }
      sendJson(res, 200, ref);
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/resources/orders/")) {
      const oid = decodeURIComponent(pathname.slice("/api/resources/orders/".length));
      sendJson(res, 200, orders.get(oid) ?? {});
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/resources/merchants/")) {
      const mid = decodeURIComponent(pathname.slice("/api/resources/merchants/".length));
      const mer = merchants.get(mid);
      sendJson(res, 200, {
        ...(mer ?? { id: mid, state: "ACTIVE", sellerType: "MERCHANT", categories: [] }),
        readinessState: mer?.state === "ACTIVE" ? "READY_FOR_TRADE" : "APPLIED",
        readinessMissingItems: [],
        taxPolicy: {
          supportedInvoiceTypes: ["NORMAL"],
          priceTaxInclusive: true,
          freightInvoicable: true,
          issueLeadDays: 7,
        },
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/resources/storefronts/")) {
      const mid = decodeURIComponent(pathname.slice("/api/resources/storefronts/".length));
      const shop = shops.get(mid);
      sendJson(res, 200, shop ?? { id: mid, merchantId: mid, version: 0, shopName: "" });
      return;
    }

    if (method === "GET" && pathname === "/api/query") {
      const view = parsedUrl.searchParams.get("view") ?? "";
      const scope = parsedUrl.searchParams.get("scope") ?? "";
      const merchantId = parsedUrl.searchParams.get("merchantId") ?? "";
      const enrich = parsedUrl.searchParams.get("enrich") === "true";
      const orderIdFilter = parsedUrl.searchParams.get("orderId") ?? "";
      const shopNameOf = (mid) =>
        shops.get(mid)?.shopName || merchants.get(mid)?.legalName || "";
      const sellerTypeOf = (mid) => merchants.get(mid)?.sellerType ?? null;
      const taxPolicyOf = (mid) => merchants.get(mid)?.taxPolicy ?? null;
      const firstListingImage = (listingId, scene) => {
        const listing = listings.get(listingId);
        const detail =
          scene === "CLEARANCE"
            ? lots.get(listing?.targetId ?? listingId)
            : offers.get(listing?.targetId ?? listingId);
        const imgs =
          scene === "CLEARANCE" ? detail?.disclosure?.images : detail?.images;
        return Array.isArray(imgs) && imgs[0] ? String(imgs[0]) : "";
      };
      const toBuyerShipmentSummary = (s) => ({
        id: s.id,
        orderId: s.orderId ?? "",
        merchantId: s.merchantId ?? "",
        method: s.method ?? "SHIP",
        state: s.state ?? "SHIPPED",
        fulfillmentMode: s.fulfillmentMode ?? "COMPANY_WAREHOUSE",
        carrier: s.carrier ?? "",
        trackingNo: s.trackingNo ?? "",
        previousCarrier: s.previousCarrier ?? "",
        previousTrackingNo: s.previousTrackingNo ?? "",
        trackingCorrectionCount: Number(s.trackingCorrectionCount ?? 0),
        pickupLocation: s.pickupLocation ?? "",
        quantities: s.quantities ?? {},
        received: s.received ?? {},
        inTransitRefunded: s.inTransitRefunded ?? {},
        pickupExpiresAt: s.pickupExpiresAt ?? null,
        shippedAt: s.shippedAt ?? null,
      });
      if (view === "listings") {
        const items = [...listings.values()]
          .filter((l) => !merchantId || l.merchantId === merchantId)
          .map((l) => ({
            ...l,
            _merchantActive: merchants.get(l.merchantId)?.state === "ACTIVE",
            _sellerType: merchants.get(l.merchantId)?.sellerType ?? "MERCHANT",
            _inventory: inventories.get(l.stockId),
            _detail: l.scene === "WHOLESALE" ? offers.get(l.targetId) : lots.get(l.targetId),
          }));
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      if (view === "mixed") {
        const items = [...mixedPolicies.values()].filter((m) => !merchantId || m.merchantId === merchantId);
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      if (view === "orders") {
        const baseOrders = [...orders.values()].filter((o) =>
          (scope === "buyer" ? o.ownerId === actor?.id : !merchantId || o.merchantId === merchantId) &&
          (!orderIdFilter || o.id === orderIdFilter),
        );
        if (scope === "buyer" && enrich) {
          const allPayments = [...payments.values()].filter((p) => p.ownerId === actor?.id);
          const allShipments = [...shipments.values()].filter((s) => s.ownerId === actor?.id);
          const nowMs = Date.now();
          const items = baseOrders.map((o) => {
            const oShipments = allShipments.filter((s) => s.orderId === o.id);
            const oPayments = allPayments
              .filter((p) => p.orderId === o.id)
              .sort((a, b) => String(b.paidAt ?? b.id).localeCompare(String(a.paidAt ?? a.id)));
            const latestPayment =
              oPayments.find((p) => p.state === "SUCCEEDED") ?? oPayments[0] ?? null;
            const lineImages = {};
            for (const line of o.lines ?? []) {
              const first = firstListingImage(line.listingId, o.scene);
              if (first && !lineImages[line.listingId]) lineImages[line.listingId] = first;
            }
            const actions = [];
            if (o.state === "AWAITING_FREIGHT_CONFIRM") actions.push("CONFIRM_FREIGHT");
            if (o.paymentState === "UNPAID" && o.state === "PENDING_PAYMENT") actions.push("PAY");
            if (o.paymentState === "UNPAID" && (o.state === "PENDING_PAYMENT" || o.state === "AWAITING_FREIGHT_QUOTE")) {
              actions.push("CANCEL");
            }
            if (oShipments.some((s) => s.state === "SHIPPED" && s.method === "SHIP")) actions.push("CONFIRM_RECEIPT");
            if (
              o.state === "ACTIVE" &&
              Number(o.refundBudget?.held ?? 0) === 0 &&
              oShipments.some(
                (s) =>
                  s.state === "READY" &&
                  s.method === "PICKUP" &&
                  s.pickupExpiresAt &&
                  Date.parse(s.pickupExpiresAt) > nowMs,
              )
            ) {
              actions.push("VIEW_PICKUP_CODE");
            }
            const remaining =
              Number(o.totalCents ?? 0) -
              Number(o.refundBudget?.held ?? 0) -
              Number(o.refundBudget?.refunded ?? 0);
            if (o.paymentState === "PAID" && (o.state === "ACTIVE" || o.state === "COMPLETED") && remaining > 0) {
              actions.push("OPEN_AFTERSALES");
            }
            if (o.paymentState === "PAID" && o.state === "COMPLETED") actions.push("APPLY_INVOICE");
            return {
              ...o,
              _shopName: shopNameOf(o.merchantId),
              _sellerType: sellerTypeOf(o.merchantId),
              _taxPolicy: taxPolicyOf(o.merchantId),
              _lineImages: lineImages,
              _shipments: oShipments.map(toBuyerShipmentSummary),
              _latestPayment: latestPayment,
              _latestVoucher: null,
              _invoiceState: null,
              _latestInvoice: null,
              _allowedActions: actions,
            };
          });
          sendJson(res, 200, { items, nextCursor: null });
          return;
        }
        sendJson(res, 200, { items: baseOrders, nextCursor: null });
        return;
      }
      if (view === "shipments") {
        const items = [...shipments.values()].filter((s) =>
          scope === "buyer" ? s.ownerId === actor?.id : !merchantId || s.merchantId === merchantId,
        );
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      if (view === "aftersales") {
        const items = [...afterSales.values()]
          .filter((a) => (scope === "buyer" ? a.ownerId === actor?.id : !merchantId || a.merchantId === merchantId))
          .map((a) => ({
            ...a,
            _order: orders.get(a.orderId) ?? null,
            ...(scope === "buyer" && enrich
              ? {
                  _shopName: shopNameOf(a.merchantId),
                  _sellerType: sellerTypeOf(a.merchantId),
                }
              : {}),
          }));
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      if (scope === "buyer" && (view === "quotes" || view === "appointments" || view === "invoices" || view === "invoiceProfiles")) {
        sendJson(res, 200, { items: [], nextCursor: null });
        return;
      }
      if (view === "payments") {
        const items = [...payments.values()].filter((p) => !orderIdFilter || p.orderId === orderIdFilter);
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      if (view === "refunds") {
        sendJson(res, 200, { items: [...refunds.values()], nextCursor: null });
        return;
      }
      if (view === "reconciliation" || view === "reconciliations") {
        sendJson(res, 200, { items: [...reconciliations.values()], nextCursor: null });
        return;
      }
      if (view === "merchants") {
        sendJson(res, 200, { items: [...merchants.values()], nextCursor: null });
        return;
      }
      if (view === "roles") {
        sendJson(res, 200, { items: STATIC_ROLES, nextCursor: null });
        return;
      }
      if (view === "roleBindings") {
        const items = [...roleBindings.values()].map((rb) => ({
          ...rb,
          _ownerLogin: usersById.get(rb.ownerId)?.login ?? rb.ownerId,
          _ownerStatus: "ACTIVE",
        }));
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      if (view === "pickupPoints") {
        const items = [...pickupPoints.values()].filter((p) => !merchantId || p.merchantId === merchantId);
        sendJson(res, 200, { items, nextCursor: null });
        return;
      }
      sendJson(res, 200, { items: [], nextCursor: null });
      return;
    }

    if (method === "POST" && pathname.startsWith("/api/commands/")) {
      const cmd = pathname.slice("/api/commands/".length);
      if (cmd === "cart.change" || cmd === "cart.batchChange") {
        if (!actor) {
          sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
          return;
        }
        const cur = cartsByOwner.get(actor.id) ?? { version: 1, entries: [] };
        const byId = new Map(cur.entries.map((e) => [e.listingId, { ...e }]));
        const muts = cmd === "cart.batchChange" ? (Array.isArray(body.items) ? body.items : []) : [body];
        for (const m of muts) {
          const listingId = String(m?.listingId ?? "").trim();
          if (!listingId) continue;
          const prev = byId.get(listingId);
          const nextQty =
            typeof m.delta === "number"
              ? Math.max(0, (prev?.quantity ?? 0) + Math.floor(m.delta))
              : Math.max(0, Math.floor(Number(m.quantity ?? 0)));
          if (nextQty <= 0) {
            byId.delete(listingId);
          } else {
            byId.set(listingId, {
              listingId,
              quantity: nextQty,
              selected: m.selected !== undefined && m.selected !== null ? Boolean(m.selected) : (prev?.selected ?? true),
            });
          }
        }
        const nextState = { version: cur.version + 1, entries: [...byId.values()] };
        cartsByOwner.set(actor.id, nextState);
        const view = buildCartView(actor.id);
        sendJson(res, 200, { id: view.id, ownerId: actor.id, version: view.version, items: view.items }, true);
        return;
      }
      if (cmd === "buyer.addressSave") {
        if (!actor) {
          sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
          return;
        }
        const list = addressesByOwner.get(actor.id) ?? [];
        const existingId = String(body.id ?? "").trim();
        const receiver = String(body.receiver ?? "").trim();
        const phone = String(body.phone ?? "").trim();
        const address = String(body.address ?? "").trim();
        const nowIso = new Date().toISOString();
        let target;
        if (existingId) {
          const idx = list.findIndex((item) => item.id === existingId);
          if (idx < 0) {
            sendJson(res, 404, { code: "NOT_FOUND", message: "收货地址不存在" });
            return;
          }
          const makeDefault = body.isDefault ?? list[idx].isDefault;
          target = {
            ...list[idx],
            version: (list[idx].version ?? 1) + 1,
            receiver,
            phone,
            address,
            isDefault: Boolean(makeDefault),
            updatedAt: nowIso,
          };
          const next = list.map((item, i) =>
            i === idx ? target : makeDefault ? { ...item, isDefault: false } : item,
          );
          if (!next.some((item) => item.isDefault)) next[0].isDefault = true;
          addressesByOwner.set(actor.id, next);
        } else {
          if (list.length >= 12) {
            sendJson(res, 422, { code: "ADDRESS_LIMIT_REACHED", message: "最多保存 12 条常用收货地址，请先删除不再使用的地址" });
            return;
          }
          const makeDefault = body.isDefault ?? list.length === 0;
          target = {
            id: nextId("addr"),
            version: 1,
            receiver,
            phone,
            address,
            isDefault: Boolean(makeDefault || list.length === 0),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const next = target.isDefault
            ? [target, ...list.map((item) => ({ ...item, isDefault: false }))]
            : [...list, target];
          addressesByOwner.set(actor.id, next);
        }
        sendJson(res, 200, target, true);
        return;
      }
      if (cmd === "buyer.addressDelete") {
        if (!actor) {
          sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
          return;
        }
        const targetId = String(body.id ?? "").trim();
        const list = addressesByOwner.get(actor.id) ?? [];
        const target = list.find((item) => item.id === targetId);
        if (!target) {
          sendJson(res, 404, { code: "NOT_FOUND", message: "收货地址不存在" });
          return;
        }
        const next = list.filter((item) => item.id !== targetId);
        let promotedDefaultId = "";
        if (target.isDefault && next.length > 0) {
          next[0] = { ...next[0], isDefault: true };
          promotedDefaultId = next[0].id;
        }
        addressesByOwner.set(actor.id, next);
        sendJson(res, 200, { id: targetId, deleted: true, promotedDefaultId }, true);
        return;
      }
      if (cmd === "buyer.favoriteToggle") {
        if (!actor) {
          sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
          return;
        }
        const listingId = String(body.listingId ?? "").trim();
        let set = favoritesByOwner.get(actor.id);
        if (!set) {
          set = new Set();
          favoritesByOwner.set(actor.id, set);
        }
        let favorited = false;
        if (set.has(listingId)) {
          set.delete(listingId);
        } else {
          set.add(listingId);
          favorited = true;
        }
        sendJson(res, 200, { listingId, favorited, totalCount: set.size }, true);
        return;
      }
      if (cmd === "buyer.favoriteClearStale") {
        if (!actor) {
          sendJson(res, 401, { code: "UNAUTHORIZED", message: "未登录" });
          return;
        }
        const set = favoritesByOwner.get(actor.id) ?? new Set();
        const staleIds = [...set].filter((id) => {
          const lst = listings.get(id);
          const mer = lst ? merchants.get(lst.merchantId) : null;
          return !lst || lst.state !== "PUBLISHED" || (mer && mer.state !== "ACTIVE");
        });
        if (!body.dryRun) {
          for (const id of staleIds) set.delete(id);
        }
        sendJson(
          res,
          200,
          { removedCount: body.dryRun ? 0 : staleIds.length, removedListingIds: staleIds, totalCount: set.size },
          true,
        );
        return;
      }
      if (cmd === "category.save") {
        const cat = { id: body.code, version: 1, ...body };
        categories.set(cat.code, cat);
        sendJson(res, 200, cat, true);
        return;
      }
      if (cmd === "platform.roles") {
        const u = usersById.get(body.userId);
        u.platformRoles = [...(body.roles ?? [])];
        sendJson(res, 200, { id: u.id, login: u.login, platformRoles: u.platformRoles, status: "ACTIVE" }, true);
        return;
      }
      if (cmd === "evidence.upload") {
        const ev = { id: nextId("ev"), purpose: body.purpose, mediaType: body.mediaType, ownerId: actor?.id ?? "" };
        evidences.set(ev.id, ev);
        sendJson(res, 200, ev, true);
        return;
      }
      if (cmd === "merchant.apply") {
        const mer = {
          id: nextId("mer"),
          version: 1,
          ownerId: actor.id,
          legalName: body.legalName,
          qualificationRef: body.qualificationRef,
          categories: body.categories ?? [],
          state: "APPLIED",
          sellerType: "MERCHANT",
          selfOperated: false,
          payeeRef: "",
          reason: "",
          members: {},
          createdAt: new Date().toISOString(),
        };
        merchants.set(mer.id, mer);
        sendJson(res, 200, mer, true);
        return;
      }
      if (cmd === "merchant.review") {
        const mer = merchants.get(body.merchantId);
        mer.state = body.approve ? "ACTIVE" : "REJECTED";
        if (body.sellerType) mer.sellerType = body.sellerType;
        mer.selfOperated = mer.sellerType === "SELF_OPERATED";
        mer.payeeRef = body.payeeRef || `payee_${mer.id}`;
        mer.reason = body.reason ?? "";
        mer.version += 1;
        sendJson(res, 200, mer, true);
        return;
      }
      if (cmd === "merchant.storefront") {
        const shop = { ...body };
        shops.set(body.merchantId, shop);
        sendJson(res, 200, shop, true);
        return;
      }
      if (cmd === "merchant.pickupPointCreate") {
        const pp = { id: nextId("pp"), version: 1, enabled: true, updatedAt: new Date().toISOString(), ...body };
        pickupPoints.set(pp.id, pp);
        sendJson(res, 200, pp, true);
        return;
      }
      if (cmd === "wholesale.create") {
        const id = nextId("off");
        const stockId = nextId("stk");
        const off = { ...body, id, stockId, state: "PENDING_REVIEW", reviewReason: "", publishedAt: null, version: 1 };
        offers.set(id, off);
        inventories.set(stockId, { id: stockId, merchantId: body.merchantId, onHand: body.stock ?? 100, reserved: 0, sold: 0, replenishable: true, refundRestockQuota: 0, version: 1 });
        listings.set(id, { id, targetId: id, stockId, merchantId: body.merchantId, scene: "WHOLESALE", state: "PENDING_REVIEW", contentVersion: 1, reviewReason: "", publishedAt: null, version: 1 });
        sendJson(res, 200, off, true);
        return;
      }
      if (cmd === "wholesale.mixed") {
        const mp = { id: nextId("mbp"), version: 1, enabled: true, ...body };
        mixedPolicies.set(mp.id, mp);
        sendJson(res, 200, mp, true);
        return;
      }
      if (cmd === "wholesale.reprice") {
        const off = offers.get(body.offerId);
        off.tiers = body.tiers;
        off.minOrderQty = body.minOrderQty;
        off.purchaseStep = body.purchaseStep;
        off.state = "PENDING_REVIEW";
        off.version += 1;
        const lst = listings.get(off.id);
        if (lst) {
          lst.state = "PENDING_REVIEW";
          lst.contentVersion = off.version;
          lst.version += 1;
        }
        sendJson(res, 200, off, true);
        return;
      }
      if (cmd === "listing.suspend") {
        const lst = listings.get(body.listingId);
        if (!lst) {
          sendJson(res, 404, { code: "NOT_FOUND", message: "商品不存在" });
          return;
        }
        lst.state = "SUSPENDED";
        lst.version += 1;
        const target = lst.scene === "WHOLESALE" ? offers.get(lst.targetId) : lots.get(lst.targetId);
        if (target) target.state = "SUSPENDED";
        sendJson(res, 200, lst, true);
        return;
      }
      if (cmd === "merchant.suspend") {
        const mer = merchants.get(body.merchantId);
        if (!mer) {
          sendJson(res, 404, { code: "NOT_FOUND", message: "商家不存在" });
          return;
        }
        mer.state = "SUSPENDED";
        mer.version += 1;
        sendJson(res, 200, mer, true);
        return;
      }
      if (cmd === "clearance.create") {
        const condition =
          typeof body.disclosure?.condition === "string"
            ? body.disclosure.condition.trim()
            : "";
        if (!VALID_DISCLOSURE_CONDITIONS.has(condition)) {
          sendJson(res, 422, {
            txOutcome: "REJECTED",
            code: "INVALID_CONDITION",
            message: "清仓资产成色枚举无效",
          });
          return;
        }
        const id = nextId("lot");
        const stockId = nextId("stk");
        const qty = body.saleMode === "TAKE_ALL" ? 1 : (body.assets?.[0]?.quantity ?? 1);
        const lot = { ...body, id, stockId, unitOrLotPriceCents: body.priceCents, state: "PENDING_REVIEW", reviewReason: "", publishedAt: null, version: 1 };
        lots.set(id, lot);
        inventories.set(stockId, { id: stockId, merchantId: body.merchantId, onHand: qty, reserved: 0, sold: 0, replenishable: false, refundRestockQuota: 0, version: 1 });
        listings.set(id, { id, targetId: id, stockId, merchantId: body.merchantId, scene: "CLEARANCE", state: "PENDING_REVIEW", contentVersion: 1, reviewReason: "", publishedAt: null, version: 1 });
        sendJson(res, 200, lot, true);
        return;
      }
      if (cmd === "listing.review") {
        const lst = listings.get(body.listingId);
        lst.state = body.approve ? "PUBLISHED" : "REJECTED";
        lst.publishedAt = new Date().toISOString();
        lst.version += 1;
        const target = lst.scene === "WHOLESALE" ? offers.get(lst.targetId) : lots.get(lst.targetId);
        if (target) target.state = lst.state;
        sendJson(res, 200, lst, true);
        return;
      }
      if (cmd === "checkout.preview" || cmd === "order.place") {
        const firstSel = body.selections?.[0];
        const lst = listings.get(firstSel.listingId);
        const mer = merchants.get(lst.merchantId);
        let goodsCents = 0;
        let freightCents = 0;
        const lines = [];
        const breakdown = [];
        for (const [idx, sel] of (body.selections ?? []).entries()) {
          const itemLst = listings.get(sel.listingId);
          const off = offers.get(itemLst.targetId);
          const unitPrice = computeTierUnitPrice(off, sel.quantity);
          const lineCents = unitPrice * sel.quantity;
          goodsCents += lineCents;
          if (body.delivery?.method !== "PICKUP") {
            freightCents = Math.max(freightCents, off.deliveryFeeCents ?? 0);
          }
          const lineId = `ln_${idx + 1}`;
          lines.push({
            lineId,
            listingId: itemLst.id,
            title: off.title,
            quantity: sel.quantity,
            goodsCents: lineCents,
            unitPriceCents: unitPrice,
            fulfillmentMode: off.fulfillmentMode,
          });
          breakdown.push({
            lineId,
            listingId: itemLst.id,
            quantity: sel.quantity,
            unitPriceCents: unitPrice,
            goodsCents: lineCents,
            matchedTierThreshold: 1,
            minOrderQty: off.minOrderQty,
            purchaseStep: off.purchaseStep,
            mixedGroupId: off.mixedGroupId || "",
            ruleCode: "TIER",
            explanation: "阶梯计价",
            scene: "WHOLESALE",
            waiveSkuMinimum: false,
          });
        }
        const pp = body.pickupPointId ? pickupPoints.get(body.pickupPointId) : null;
        const delivery = {
          method: body.delivery?.method || "SHIP",
          receiver: body.delivery?.receiver || "",
          phone: body.delivery?.phone || "",
          address: body.delivery?.method === "PICKUP" ? (pp?.address || "自提点") : (body.delivery?.address || ""),
          pickupPointId: pp?.id ?? null,
          pickupPointName: pp?.name ?? null,
          pickupPointPhone: pp?.contactPhone ?? null,
          pickupPointHours: pp?.businessHours ?? null,
        };
        const totalCents = goodsCents + freightCents;
        if (cmd === "checkout.preview") {
          sendJson(
            res,
            200,
            {
              id: nextId("chk"),
              version: 1,
              ownerId: actor.id,
              merchantId: lst.merchantId,
              payeeRef: mer.payeeRef,
              scene: lst.scene,
              goodsCents,
              freightCents,
              totalCents,
              fromCart: Boolean(body.fromCart),
              expiresAt: new Date(Date.now() + 900_000).toISOString(),
              boundVersions: {},
              delivery,
              lines,
              pricingBreakdown: breakdown,
            },
            true,
          );
          return;
        }
        if (Number(body.expectedTotalCents) !== totalCents) {
          sendJson(res, 409, { txOutcome: "REJECTED", code: "PRICE_CHANGED", message: "价格已变更" });
          return;
        }
        const ord = {
          id: nextId("ord"),
          version: 1,
          ownerId: actor.id,
          merchantId: lst.merchantId,
          sellerType: mer.sellerType,
          scene: lst.scene,
          state: "PENDING_PAYMENT",
          paymentState: "UNPAID",
          goodsCents,
          freightCents,
          totalCents,
          refundHeldCents: 0,
          createdAt: new Date().toISOString(),
          delivery,
          lines,
          shipped: {},
          received: {},
          refunded: {},
        };
        orders.set(ord.id, ord);
        if (body.fromCart) {
          const orderedIds = new Set((body.selections ?? []).map((s) => s.listingId));
          const curCart = cartsByOwner.get(actor.id);
          if (curCart) {
            cartsByOwner.set(actor.id, {
              version: curCart.version + 1,
              entries: curCart.entries.filter((e) => !orderedIds.has(e.listingId)),
            });
          }
        }
        sendJson(res, 200, ord, true);
        return;
      }
      if (cmd === "payment.create") {
        const ord = orders.get(body.orderId);
        const mer = merchants.get(ord.merchantId);
        const pay = {
          id: nextId("pay"),
          version: 1,
          orderId: ord.id,
          ownerId: actor.id,
          merchantId: ord.merchantId,
          payeeRef: mer.payeeRef,
          channel: body.channel || "WECHAT",
          amountCents: ord.totalCents,
          refundedCents: 0,
          state: "PENDING",
          paidAt: null,
          providerTradeNo: null,
        };
        payments.set(pay.id, pay);
        sendJson(res, 200, pay, true);
        return;
      }
      if (cmd === "shipment.create") {
        const ord = orders.get(body.orderId);
        const isPickup = ord.delivery.method === "PICKUP";
        const shp = {
          id: nextId("shp"),
          version: 1,
          orderId: ord.id,
          ownerId: ord.ownerId,
          merchantId: ord.merchantId,
          method: ord.delivery.method,
          carrier: body.carrier || "",
          carrierCode: body.carrierCode || "",
          trackingNo: body.trackingNo || "",
          pickupLocation: body.pickupLocation || ord.delivery.address || "杭州萧山一号自提网点",
          pickupExpiresAt: body.pickupExpiresAt || new Date(Date.now() + 7 * 86_400_000).toISOString(),
          quantities: body.quantities,
          received: {},
          state: isPickup ? "READY" : "SHIPPED",
          fulfillmentMode: "COMPANY_WAREHOUSE",
        };
        shipments.set(shp.id, shp);
        for (const [lid, q] of Object.entries(body.quantities ?? {})) {
          ord.shipped[lid] = (ord.shipped[lid] ?? 0) + Number(q);
        }
        ord.state = "SHIPPED";
        ord.version += 1;
        if (isPickup) {
          const code = String(crypto.randomInt(10_000_000, 99_999_999));
          pickupCodeByShipment.set(shp.id, code);
          shipmentByPickupCode.set(code, shp.id);
        }
        sendJson(res, 200, shp, true);
        return;
      }
      if (cmd === "shipment.pickup") {
        const shp = shipments.get(body.shipmentId);
        const expectedCode = pickupCodeByShipment.get(shp?.id);
        if (!shp || String(body.code ?? "").trim() !== expectedCode) {
          sendJson(res, 400, { code: "PICKUP_CODE_INVALID", message: "核销码错误" });
          return;
        }
        const ord = orders.get(shp.orderId);
        if (hasBlockingAfterSales(ord)) {
          sendJson(res, 422, {
            code: "AFTERSALES_BLOCKS_HANDOVER",
            message: "当前订单存在处理中的售后申请，暂不可核销提货",
          });
          return;
        }
        const completesOrder = willPickupCompleteOrder(ord, shp);
        for (const [lid, q] of Object.entries(shp.quantities ?? {})) {
          const delta = remainingQtyOfShipment(shp, lid);
          shp.received[lid] = Number(shp.received[lid] ?? 0) + delta;
          ord.received[lid] = Number(ord.received[lid] ?? 0) + delta;
        }
        shp.state = "RECEIVED";
        shipmentByPickupCode.delete(expectedCode);
        if (completesOrder) {
          ord.state = "COMPLETED";
        }
        ord.version += 1;
        sendJson(res, 200, shp, true);
        return;
      }
      if (cmd === "aftersales.open") {
        const ord = orders.get(body.orderId);
        const cents = {};
        let heldAmount = body.includeFreight ? Number(ord.freightCents ?? 0) : 0;
        for (const [lid, qty] of Object.entries(body.quantities ?? {})) {
          const ln = ord.lines.find((x) => x.lineId === lid);
          const unit = Math.round(ln.goodsCents / ln.quantity);
          const lineCents = unit * Number(qty);
          cents[lid] = lineCents;
          heldAmount += lineCents;
        }
        const asCase = {
          id: nextId("as"),
          version: 1,
          ownerId: actor.id,
          merchantId: ord.merchantId,
          orderId: ord.id,
          type: body.type || "REFUND_ONLY",
          reason: body.reason,
          evidenceIds: body.evidenceIds ?? [],
          allocation: { quantities: body.quantities, cents, freightCents: body.includeFreight ? ord.freightCents : 0 },
          state: "APPLIED",
          createdAt: new Date().toISOString(),
          timeline: [{ occurredAt: new Date().toISOString(), actorId: actor.id, actorRole: "BUYER", action: "APPLY", targetState: "APPLIED", note: body.reason }],
        };
        ord.refundHeldCents = Number(ord.refundHeldCents ?? 0) + heldAmount;
        afterSales.set(asCase.id, asCase);
        sendJson(res, 200, asCase, true);
        return;
      }
      if (cmd === "aftersales.review") {
        const asCase = afterSales.get(body.afterSalesId);
        asCase.state = body.approve ? "APPROVED" : "REJECTED";
        asCase.version += 1;
        if (!body.approve) {
          const ord = orders.get(asCase.orderId);
          if (ord) {
            const heldAmount =
              Object.values(asCase.allocation?.cents ?? {}).reduce((s, n) => s + Number(n), 0) +
              Number(asCase.allocation?.freightCents ?? 0);
            ord.refundHeldCents = Math.max(0, Number(ord.refundHeldCents ?? 0) - heldAmount);
          }
        }
        sendJson(res, 200, asCase, true);
        return;
      }
      if (cmd === "refund.request") {
        const asCase = afterSales.get(body.afterSalesId);
        const pay = [...payments.values()].find((p) => p.orderId === asCase.orderId);
        const amountCents = Object.values(asCase.allocation.cents).reduce((s, n) => s + Number(n), 0) + (asCase.allocation.freightCents ?? 0);
        const ref = {
          id: nextId("ref"),
          version: 1,
          afterSalesId: asCase.id,
          orderId: asCase.orderId,
          ownerId: asCase.ownerId,
          merchantId: asCase.merchantId,
          paymentId: pay.id,
          amountCents,
          settlementChannel: pay.channel,
          state: "REQUESTED",
          providerStatus: "PENDING",
          providerRefundNo: null,
          providerRefundedAt: null,
          requestedBy: actor.id,
          authorizedBy: null,
          confirmedAt: null,
        };
        asCase.state = "REFUNDING";
        refunds.set(ref.id, ref);
        sendJson(res, 200, ref, true);
        return;
      }
      if (cmd === "finance.reconcile") {
        const rec = {
          id: nextId("rec"),
          version: 1,
          ownerId: actor.id,
          merchantId: body.merchantId,
          sourceReference: body.sourceReference,
          channel: body.channel ?? null,
          payeeRef: body.payeeRef ?? null,
          periodStart: body.periodStart ?? null,
          periodEnd: body.periodEnd ?? null,
          comparedRows: (body.rows ?? []).length,
          comparedPayments: (body.rows ?? []).filter((r) => (r.paidCents ?? 0) > 0).length,
          comparedRefunds: (body.rows ?? []).filter((r) => (r.refundedCents ?? 0) > 0).length,
          mismatches: [],
          status: "MATCHED",
          createdAt: new Date().toISOString(),
        };
        reconciliations.set(rec.id, rec);
        sendJson(res, 200, rec, true);
        return;
      }
      if (cmd === "role.binding") {
        const key = `${body.userId}:${body.roleId}:${body.scopeType}:${body.scopeId ?? ""}`;
        const existing = roleBindings.get(key);
        const rb = existing
          ? { ...existing, enabled: Boolean(body.enabled), version: existing.version + 1 }
          : {
              id: nextId("rb"),
              version: 1,
              ownerId: body.userId,
              roleId: body.roleId,
              scopeType: body.scopeType,
              scopeId: body.scopeId ?? "",
              enabled: Boolean(body.enabled),
            };
        roleBindings.set(key, rb);
        sendJson(res, 200, rb, true);
        return;
      }
      sendJson(res, 400, { code: "UNSUPPORTED_SIM_COMMAND", message: cmd });
      return;
    }

    sendJson(res, 404, { code: "NOT_FOUND", message: `${method} ${pathname}` });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    adminLogin,
    adminPassword,
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
