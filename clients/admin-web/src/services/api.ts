import type {
  AfterSalesItem,
  CategoryOption,
  DashboardSummary,
  LiveSession,
  LiveUser,
  Merchant,
  Order,
  Product,
  ProductMode,
  ProductStatus,
  Quote,
  ShopInfo,
} from "../types";
import type { CommandName, CommandPayloads } from "../generated/contracts";

type Page<T> = { items: T[]; nextCursor?: string | null };

const configuredBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");
const liveMode =
  String(import.meta.env.VITE_LIVE_MODE ?? "false") === "true" ||
  configuredBase.length > 0;
const tokenKey = "yifulu.market.console.token";
let token = sessionStorage.getItem(tokenKey) ?? "";

const errorMessages: Record<string, string> = {
  INVALID_CREDENTIALS: "账号或密码不正确，请核对后重试",
  LOGIN_ALREADY_EXISTS: "该登录名已被注册，请直接登录或更换登录名",
  INVALID_LOGIN: "登录名需为 3-80 位字母、数字或 _.-，且不能以 wx_ 开头",
  PASSWORD_TOO_SHORT: "密码长度至少需要 12 位字符",
  ACCOUNT_DISABLED: "当前账号已被停用，请联系平台管理员",
  RATE_LIMITED: "请求过于频繁，请稍后再试",
  FORBIDDEN: "当前账号没有执行该操作的权限",
  SELF_APPROVAL_FORBIDDEN: "职责分离限制：不能审核本人或所属商家的申请",
  UNIQUE_CLAIM_CONFLICT: "当前账号已提交过商家入驻申请，不可重复申请",
  CATEGORY_NOT_ALLOWED: "所选经营类目未启用或不在允许范围内",
};

const unwrap = async <T>(response: Response): Promise<T> => {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      token = "";
      sessionStorage.removeItem(tokenKey);
      window.dispatchEvent(new CustomEvent("market-auth-expired"));
    }
    const code = typeof body?.code === "string" ? body.code : "";
    const friendly = code ? errorMessages[code] : undefined;
    const rawMessage =
      typeof body?.message === "string" && body.message !== code
        ? body.message
        : "";
    const error = new Error(
      friendly || rawMessage || code || `请求失败（${response.status}）`,
    ) as Error & { code?: string; status?: number };
    error.code = code;
    error.status = response.status;
    throw error;
  }
  return (body?.data ?? body) as T;
};

const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  return unwrap<T>(response);
};

const command = async <N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  key = crypto.randomUUID(),
): Promise<T> =>
  request<T>(`/api/commands/${name}`, {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(payload),
  });

const text = (value: unknown, fallback = "") =>
  value == null ? fallback : String(value);
const centsToYuan = (value: unknown) => Number(value ?? 0) / 100;
const firstChar = (value: string) => value.trim().slice(0, 1) || "货";
const accentFor = (scene: string, index: number) =>
  scene === "CLEARANCE"
    ? ["ice", "steel", "blue", "wood"][index % 4]
    : ["mint", "dark", "orange", "purple"][index % 4];
const statusOf = (state: string): ProductStatus =>
  state === "PUBLISHED"
    ? "PUBLISHED"
    : state === "REJECTED"
      ? "REJECTED"
      : state === "SUSPENDED"
        ? "SUSPENDED"
        : "PENDING_REVIEW";

const mapMerchant = (raw: any): Merchant => ({
  id: text(raw.id),
  name: text(raw.legalName, "未命名商家"),
  owner: text(raw.ownerId, "负责人"),
  category: Array.isArray(raw.categories)
    ? raw.categories.join(" / ")
    : "待完善经营类目",
  status:
    raw.state === "ACTIVE"
      ? "ACTIVE"
      : raw.state === "SUSPENDED"
        ? "SUSPENDED"
        : "PENDING",
  products: Number(raw.products ?? 0),
  paidAmount: Number(raw.paidAmount ?? 0),
  joinedAt: text(raw.createdAt, "—").slice(0, 10),
  logo: firstChar(text(raw.legalName, "商")),
});

const mapProduct = (
  listing: any,
  detail: any,
  inventory: any,
  merchantName: string,
  index: number,
): Product => {
  const scene = text(listing.scene, "CLEARANCE").toUpperCase();
  const mode: ProductMode = scene === "WHOLESALE" ? "wholesale" : "clearance";
  const rawTiers = Array.isArray(detail?.tiers) ? detail.tiers : [];
  const tiers = rawTiers.map((tier: any) => ({
    threshold: Number(tier.threshold ?? 1),
    unitPrice: centsToYuan(tier.unitPriceCents),
  }));
  const priceCents =
    mode === "wholesale"
      ? (rawTiers[rawTiers.length - 1]?.unitPriceCents ??
        rawTiers[0]?.unitPriceCents)
      : detail?.unitOrLotPriceCents;
  const saleMode =
    mode === "clearance"
      ? (text(detail?.saleMode, "PIECE") as "PIECE" | "TAKE_ALL")
      : undefined;
  const fallbackOnHand =
    saleMode === "TAKE_ALL"
      ? 1
      : Number(detail?.assets?.[0]?.quantity ?? 0);
  const onHand =
    inventory != null ? Number(inventory.onHand ?? 0) : fallbackOnHand;
  const reserved = Number(inventory?.reserved ?? 0);
  const specs = detail?.specs && typeof detail.specs === "object"
    ? Object.entries(detail.specs)
        .map(([key, value]) => `${key}：${text(value)}`)
        .join(" · ")
    : "";
  return {
    id: text(listing.targetId, listing.id),
    listingId: text(listing.id),
    stockId: text(listing.stockId, text(listing.targetId, listing.id)),
    offerId: mode === "wholesale" ? text(detail?.id, listing.targetId) : undefined,
    offerVersion: mode === "wholesale" ? Number(detail?.version ?? 0) : undefined,
    listingVersion: Number(listing.version ?? 0),
    contentVersion: Number(detail?.version ?? listing.contentVersion ?? 0),
    inventoryVersion: Number(inventory?.version ?? 0),
    title: text(detail?.title, "待补充商品标题"),
    mode,
    status: statusOf(text(listing.state)),
    merchantId: text(listing.merchantId),
    merchantName,
    category: text(detail?.category, "未分类"),
    price: centsToYuan(priceCents),
    stock: Math.max(0, onHand - reserved),
    sold: Number(inventory?.sold ?? 0),
    updatedAt: text(
      listing.publishedAt ?? detail?.updatedAt,
      `版本 ${text(listing.version, "0")}`,
    ),
    cover: firstChar(text(detail?.title, "货")),
    accent: accentFor(scene, index),
    condition:
      mode === "clearance"
        ? text(detail?.disclosure?.condition, "待补充成色")
        : undefined,
    saleMode,
    minOrderQty:
      mode === "wholesale" ? Number(detail?.minOrderQty ?? 0) : undefined,
    purchaseStep:
      mode === "wholesale" ? Number(detail?.purchaseStep ?? 0) : undefined,
    skuCount: mode === "wholesale" ? 1 : undefined,
    skuCode: mode === "wholesale" ? text(detail?.skuCode, "") : undefined,
    specs: mode === "wholesale" ? specs : undefined,
    unit: mode === "wholesale" ? text(detail?.unit, "件") : undefined,
    tiers: mode === "wholesale" ? tiers : undefined,
    quoteStatus:
      text(listing.state) === "SUSPENDED" ||
      text(listing.state) === "REJECTED"
        ? "ABNORMAL"
        : text(listing.state) === "PENDING_REVIEW"
          ? "PENDING"
          : "NORMAL",
    stockSource: "SELF",
    reason: text(listing.reviewReason, "") || undefined,
  };
};

const mapOrder = (raw: any, merchantNames: Map<string, string>): Order => {
  const state = text(raw.state);
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  const shipped = raw.shipped && typeof raw.shipped === "object" ? raw.shipped : {};
  const received =
    raw.received && typeof raw.received === "object" ? raw.received : {};
  const orderLines = lines.map((line: any) => ({
    id: text(line.lineId, line.id),
    listingId: text(line.listingId),
    stockId: text(line.stockId),
    title: text(line.title, "订单商品"),
    quantity: Number(line.quantity ?? 0),
    shipped: Number(shipped[text(line.lineId)] ?? 0),
    received: Number(received[text(line.lineId)] ?? 0),
    amount: centsToYuan(line.goodsCents),
  }));
  const totalQuantity = orderLines.reduce(
    (sum: number, line: { quantity: number }) => sum + line.quantity,
    0,
  );
  const shippedQuantity = orderLines.reduce(
    (sum: number, line: { shipped: number }) => sum + line.shipped,
    0,
  );
  const paymentState = text(raw.paymentState);
  const status =
    state === "COMPLETED" || state === "CLOSED"
      ? "已完成"
      : paymentState !== "PAID"
        ? "待付款"
        : state === "CANCELLED"
          ? "已完成"
          : shippedQuantity === 0
            ? "待发货"
            : shippedQuantity >= totalQuantity
              ? "已发货"
              : "部分发货";
  return {
    id: text(raw.id),
    buyer: text(raw.ownerId, "买家").slice(0, 12),
    merchant:
      merchantNames.get(text(raw.merchantId)) ?? text(raw.merchantId, "商家"),
    merchantId: text(raw.merchantId),
    mode: text(raw.scene) === "WHOLESALE" ? "wholesale" : "clearance",
    item:
      orderLines
        .map((line: { title: string; quantity: number }) =>
          `${line.title} × ${line.quantity}`,
        )
        .join("、") || "订单商品",
    amount: centsToYuan(raw.totalCents),
    status,
    createdAt: text(raw.createdAt, "—").replace("T", " ").slice(0, 16),
    delivery: text(raw.delivery?.method) === "PICKUP" ? "自提" : "物流",
    state,
    paymentState,
    version: Number(raw.version ?? 0),
    lines: orderLines,
    deliveryInfo: {
      receiver: text(raw.delivery?.receiver, "—"),
      phone: text(raw.delivery?.phone, "—"),
      address: text(raw.delivery?.address, "—"),
    },
    warehouse: text(raw.warehouse, "默认仓"),
    expiresAt: text(raw.expiresAt, ""),
  };
};

const mapQuote = (raw: any, lot?: any): Quote => {
  const quantity = Number(raw.quantity ?? 0);
  return {
    id: text(raw.id),
    buyer: text(raw.ownerId, "买家").slice(0, 12),
    product: text(lot?.title, text(raw.lotId, "清仓批次")),
    quantity,
    target:
      quantity > 0 ? centsToYuan(raw.goodsTotalCents) / quantity : 0,
    status:
      raw.state === "REQUESTED"
        ? "待回复"
        : raw.state === "ISSUED"
          ? "已报价"
          : raw.state === "ACCEPTED" || raw.state === "CONSUMED"
            ? "已接受"
            : "已过期",
    expires: text(raw.expiresAt, "—").replace("T", " ").slice(0, 16),
    lotId: text(raw.lotId),
    merchantId: text(raw.merchantId),
    version: Number(raw.version ?? 0),
    saleMode: text(raw.saleMode),
    message: text(raw.message),
    unit: "件",
    region: text(lot?.disclosure?.publicLocation, "待补充"),
    createdAt: "—",
    expectedDelivery: "请在报价前与采购方确认",
  };
};

const mapAfterSales = (raw: any, order?: any): AfterSalesItem => {
  const state = text(raw.state);
  const status: AfterSalesItem["status"] =
    state === "APPLIED"
      ? "待处理"
      : state === "DISPUTED"
        ? "平台介入"
        : ["REFUNDED", "CLOSED"].includes(state)
          ? "已处理"
          : "处理中";
  const lines = Array.isArray(order?.lines) ? order.lines : [];
  return {
    id: text(raw.id),
    order: text(raw.orderId),
    buyer: text(raw.ownerId, "买家").slice(0, 12),
    item:
      lines
        .map(
          (line: any) =>
            `${text(line.title, "订单商品")} × ${Number(line.quantity ?? 0)}`,
        )
        .join("、") || "订单商品",
    reason: text(raw.reason, "售后申请"),
    status,
    time: text(raw.createdAt, "—").replace("T", " ").slice(0, 16),
  };
};

export const api = {
  isLive: () => liveMode,
  hasSession: () => Boolean(token),
  clearSession: () => {
    token = "";
    sessionStorage.removeItem(tokenKey);
  },
  async login(login: string, password: string): Promise<LiveSession> {
    const result = await request<LiveSession>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ login, password }),
    });
    token = result.token;
    sessionStorage.setItem(tokenKey, token);
    return result;
  },
  async register(login: string, password: string): Promise<LiveSession> {
    const result = await request<LiveSession>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ login, password }),
    });
    token = result.token;
    sessionStorage.setItem(tokenKey, token);
    return result;
  },
  async logout() {
    if (token)
      await request("/api/auth/logout", { method: "POST", body: "{}" }).catch(
        () => undefined,
      );
    this.clearSession();
  },
  async me(): Promise<LiveUser> {
    return request<LiveUser>("/api/me");
  },
  async health() {
    return request<{
      status: string;
      liveMode: boolean;
      testPayments: boolean;
    }>("/api/health");
  },
  async query<T = any>(
    view: string,
    scope: "platform" | "merchant" | "buyer" = "buyer",
    merchantId?: string,
    state?: string,
  ): Promise<Page<T>> {
    const params = new URLSearchParams({ view, scope });
    if (merchantId) params.set("merchantId", merchantId);
    if (state) params.set("state", state);
    return request<Page<T>>(`/api/query?${params.toString()}`);
  },
  async loadDashboard(
    scope: "platform" | "merchant",
    merchantId?: string,
    window = "7d",
  ): Promise<DashboardSummary> {
    const params = new URLSearchParams({ scope, window });
    if (merchantId) params.set("merchantId", merchantId);
    return request<DashboardSummary>(`/api/dashboard?${params.toString()}`);
  },
  async resource<T = any>(kind: string, id: string): Promise<T> {
    return request<T>(`/api/resources/${kind}/${encodeURIComponent(id)}`);
  },
  async loadShop(merchantId: string): Promise<ShopInfo | null> {
    return request<ShopInfo>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
    ).catch(() => null);
  },
  async loadCategories(scene?: string): Promise<CategoryOption[]> {
    const query = scene ? `?scene=${encodeURIComponent(scene)}` : "";
    return request<CategoryOption[]>(`/api/categories${query}`);
  },
  async loadMerchants(
    scope: "platform" | "merchant" = "platform",
    merchantId?: string,
  ): Promise<Merchant[]> {
    const page = await this.query("merchants", scope, merchantId);
    return page.items.map(mapMerchant);
  },
  async loadProducts(
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    includeInventory = true,
  ): Promise<Product[]> {
    const page = await this.query<any>("listings", scope, merchantId);
    const names = new Map(merchants.map((m) => [m.id, m.name]));
    const mapped = await Promise.all(
      page.items.map(async (listing, index) => {
        const kind = text(listing.scene) === "WHOLESALE" ? "offers" : "lots";
        const targetId = text(listing.targetId);
        const stockId = text(listing.stockId, targetId);
        const [detail, inventory] = await Promise.all([
          this.resource(kind, targetId).catch(() => undefined),
          includeInventory
            ? this.resource("inventory", stockId).catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
        if (!detail) return null;
        return mapProduct(
          listing,
          detail,
          inventory,
          names.get(text(listing.merchantId)) ??
            text(listing.merchantId, "商家"),
          index,
        );
      }),
    );
    return mapped.filter((item): item is Product => item !== null);
  },
  async loadOrders(
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
  ): Promise<Order[]> {
    const page = await this.query<any>("orders", scope, merchantId);
    return page.items.map((row) =>
      mapOrder(row, new Map(merchants.map((m) => [m.id, m.name]))),
    );
  },
  async loadQuotes(
    scope: "platform" | "merchant",
    merchantId?: string,
  ): Promise<Quote[]> {
    const page = await this.query<any>("quotes", scope, merchantId);
    return Promise.all(
      page.items.map(async (row) => {
        const lot = await this.resource<any>("lots", text(row.lotId)).catch(
          () => undefined,
        );
        return mapQuote(row, lot);
      }),
    );
  },
  async loadAfterSales(
    scope: "platform" | "merchant",
    merchantId?: string,
  ): Promise<AfterSalesItem[]> {
    const page = await this.query<any>("aftersales", scope, merchantId);
    return Promise.all(
      page.items.map(async (row) => {
        const order = await this.resource<any>(
          "orders",
          text(row.orderId),
        ).catch(() => undefined);
        return mapAfterSales(row, order);
      }),
    );
  },
  async uploadEvidence(
    file: File,
    purpose = "PRODUCT",
  ): Promise<{ id: string }> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return command<"evidence.upload", { id: string }>("evidence.upload", {
      mediaType: file.type,
      base64: btoa(binary),
      purpose,
    });
  },
  async createClearance(payload: CommandPayloads["clearance.create"]) {
    return command("clearance.create", payload);
  },
  async createWholesale(payload: CommandPayloads["wholesale.create"]) {
    return command("wholesale.create", payload);
  },
  async updateProductStatus(product: Product, status: ProductStatus) {
    if (!liveMode) return { ...product, status };
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    if (status === "PUBLISHED")
      await command("listing.review", {
        listingId: product.listingId,
        approve: true,
        expectedContentVersion: product.contentVersion ?? 0,
        reason: "工作台审核通过",
      });
    else if (status === "SUSPENDED")
      await command("listing.suspend", {
        listingId: product.listingId,
        reason: "工作台下架",
      });
    else throw new Error("当前页面只允许审核通过或下架");
    return { ...product, status };
  },
  async repriceWholesale(
    product: Product,
    payload: {
      minOrderQty: number;
      purchaseStep: number;
      tiers: Array<{ threshold: number; unitPrice: number }>;
    },
  ): Promise<Product> {
    if (!liveMode) {
      return {
        ...product,
        minOrderQty: payload.minOrderQty,
        purchaseStep: payload.purchaseStep,
        tiers: payload.tiers,
        price: payload.tiers[payload.tiers.length - 1]?.unitPrice ?? product.price,
        status: "PENDING_REVIEW",
        updatedAt: "刚刚",
      };
    }
    const offerId = product.offerId ?? product.id;
    const tiers = payload.tiers.map((tier) => ({
      threshold: tier.threshold,
      unitPriceCents: Math.round(tier.unitPrice * 100),
    }));
    const result = await command<"wholesale.reprice", any>("wholesale.reprice", {
      offerId,
      expectedVersion: product.offerVersion ?? product.contentVersion ?? 0,
      minOrderQty: payload.minOrderQty,
      purchaseStep: payload.purchaseStep,
      tiers,
    });
    return {
      ...product,
      offerVersion: Number(result?.version ?? (product.offerVersion ?? 0) + 1),
      contentVersion: Number(result?.version ?? (product.contentVersion ?? 0) + 1),
      minOrderQty: payload.minOrderQty,
      purchaseStep: payload.purchaseStep,
      tiers: payload.tiers,
      price: payload.tiers[payload.tiers.length - 1]?.unitPrice ?? product.price,
      status: "PENDING_REVIEW",
      updatedAt: "刚刚",
      reason: "价规变更重新审核",
    };
  },
  async issueQuote(
    quote: Quote,
    payload: { unitPrice: number; expiresAt: string },
  ): Promise<Quote> {
    if (!liveMode) {
      return {
        ...quote,
        target: payload.unitPrice,
        expires: payload.expiresAt.replace("T", " ").slice(0, 16),
        status: "已报价",
        version: (quote.version ?? 0) + 1,
      };
    }
    if (!quote.lotId) throw new Error("询价单缺少清仓批次标识");
    await command("quotation.issue", {
      quotationId: quote.id,
      goodsCents: Math.round(payload.unitPrice * quote.quantity * 100),
      expiresAt: payload.expiresAt,
    });
    return {
      ...quote,
      target: payload.unitPrice,
      expires: payload.expiresAt.replace("T", " ").slice(0, 16),
      status: "已报价",
      version: (quote.version ?? 0) + 1,
    };
  },
  async shipOrder(
    order: Order,
    payload: {
      quantities: Record<string, number>;
      carrier: string;
      trackingNo: string;
      pickupLocation: string;
      pickupExpiresAt: string;
    },
  ): Promise<Order> {
    if (!liveMode) {
      const lines = (order.lines ?? []).map((line) => ({
        ...line,
        shipped: Math.min(
          line.quantity,
          line.shipped + (payload.quantities[line.id] ?? 0),
        ),
      }));
      const total = lines.reduce((sum, line) => sum + line.quantity, 0);
      const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
      return {
        ...order,
        lines,
        status:
          shipped >= total
            ? "已发货"
            : shipped > 0
              ? "部分发货"
              : order.status,
        version: (order.version ?? 0) + 1,
      };
    }
    await command("shipment.create", {
      orderId: order.id,
      quantities: payload.quantities,
      carrier: payload.carrier,
      trackingNo: payload.trackingNo,
      pickupLocation: payload.pickupLocation,
      pickupExpiresAt: payload.pickupExpiresAt,
    });
    const lines = (order.lines ?? []).map((line) => ({
      ...line,
      shipped: Math.min(
        line.quantity,
        line.shipped + (payload.quantities[line.id] ?? 0),
      ),
    }));
    const total = lines.reduce((sum, line) => sum + line.quantity, 0);
    const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
    return {
      ...order,
      lines,
      status:
        shipped >= total
          ? "已发货"
          : shipped > 0
            ? "部分发货"
            : order.status,
      version: (order.version ?? 0) + 1,
    };
  },
  async runCommand<N extends CommandName, T = unknown>(
    name: N,
    payload: CommandPayloads[N],
  ): Promise<T> {
    return command<N, T>(name, payload);
  },
};
