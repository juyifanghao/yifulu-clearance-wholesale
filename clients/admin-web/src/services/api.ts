import type {
  AfterSalesItem,
  LiveSession,
  LiveUser,
  Merchant,
  Order,
  Product,
  ProductMode,
  ProductStatus,
  Quote,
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

const unwrap = async <T>(response: Response): Promise<T> => {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      token = "";
      sessionStorage.removeItem(tokenKey);
      window.dispatchEvent(new CustomEvent("market-auth-expired"));
    }
    throw new Error(
      body?.message || body?.code || `请求失败（${response.status}）`,
    );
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
  const scene = text(listing.scene, "CLEARANCE");
  const mode: ProductMode = scene === "WHOLESALE" ? "wholesale" : "clearance";
  const tiers = Array.isArray(detail?.tiers) ? detail.tiers : [];
  const priceCents =
    mode === "wholesale"
      ? tiers[0]?.unitPriceCents
      : detail?.unitOrLotPriceCents;
  const onHand = Number(inventory?.onHand ?? 0);
  const reserved = Number(inventory?.reserved ?? 0);
  const saleMode =
    mode === "clearance"
      ? (text(detail?.saleMode, "PIECE") as "PIECE" | "TAKE_ALL")
      : undefined;
  return {
    id: text(listing.targetId, listing.id),
    listingId: text(listing.id),
    contentVersion: Number(listing.contentVersion ?? detail?.version ?? 0),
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
    reason: text(listing.reviewReason, "") || undefined,
  };
};

const mapOrder = (raw: any, merchantNames: Map<string, string>): Order => {
  const state = text(raw.state);
  const status =
    state === "COMPLETED"
      ? "已完成"
      : state === "PENDING_PAYMENT" || state === "CLOSING"
        ? "待付款"
        : state === "ACTIVE"
          ? "待发货"
          : "配送中";
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  return {
    id: text(raw.id),
    buyer: text(raw.ownerId, "买家").slice(0, 12),
    merchant:
      merchantNames.get(text(raw.merchantId)) ?? text(raw.merchantId, "商家"),
    mode: text(raw.scene) === "WHOLESALE" ? "wholesale" : "clearance",
    item:
      lines
        .map(
          (line: any) =>
            `${text(line.title, "商品")} × ${Number(line.quantity ?? 0)}`,
        )
        .join("、") || "订单商品",
    amount: centsToYuan(raw.totalCents),
    status,
    createdAt: text(raw.createdAt, "—").replace("T", " ").slice(0, 16),
    delivery: text(raw.delivery?.method) === "PICKUP" ? "自提" : "物流",
  };
};

const mapQuote = (raw: any): Quote => ({
  id: text(raw.id),
  buyer: text(raw.ownerId, "买家").slice(0, 12),
  product: text(raw.lotId, "清仓批次"),
  quantity: Number(raw.quantity ?? 0),
  target: centsToYuan(raw.goodsTotalCents),
  status:
    raw.state === "REQUESTED"
      ? "待回复"
      : raw.state === "ISSUED"
        ? "已报价"
        : raw.state === "ACCEPTED" || raw.state === "CONSUMED"
          ? "已接受"
          : "已过期",
  expires: text(raw.expiresAt, "—").replace("T", " ").slice(0, 16),
});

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
  async resource<T = any>(kind: string, id: string): Promise<T> {
    return request<T>(`/api/resources/${kind}/${encodeURIComponent(id)}`);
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
  ): Promise<Product[]> {
    const page = await this.query<any>("listings", scope, merchantId);
    const names = new Map(merchants.map((m) => [m.id, m.name]));
    return Promise.all(
      page.items.map(async (listing, index) => {
        const kind = text(listing.scene) === "WHOLESALE" ? "offers" : "lots";
        const [detail, inventory] = await Promise.all([
          this.resource(kind, text(listing.targetId)),
          this.resource("inventory", text(listing.targetId)),
        ]);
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
    return page.items.map(mapQuote);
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
  async runCommand<N extends CommandName, T = unknown>(
    name: N,
    payload: CommandPayloads[N],
  ): Promise<T> {
    return command<N, T>(name, payload);
  },
};
