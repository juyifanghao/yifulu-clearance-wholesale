import { formatShanghaiDateTime } from "../domain/dateTime";
import {
  centsToYuan,
  multiplyYuanQtyToCents,
  parseYuanToCents,
} from "../domain/money";
import { shipmentStatusFields } from "../domain/orderModel";
import type {
  CategoryOption,
  Merchant,
  Order,
  PiiReencryptResult,
  PlatformRefundItem,
  Product,
  ProductStatus,
  Quote,
  SystemJobsResult,
} from "../types";
import type {
  CommandName,
  CommandPayloads,
  CommandResponsesCategory,
  CommandResponsesClearanceLot,
  CommandResponsesInventoryItem,
  CommandResponsesMerchant,
  CommandResponsesWholesaleOffer,
} from "../generated/contracts";
import {
  command,
  configuredBase,
  liveMode,
  postIdempotent,
  request,
} from "./apiCore";
import { mapMerchant, text } from "./apiMappers";

export const platformCommandMethods = {
  async createClearance(payload: CommandPayloads["clearance.create"]) {
    return command<"clearance.create", CommandResponsesClearanceLot>(
      "clearance.create",
      payload,
    );
  },
  async createWholesale(payload: CommandPayloads["wholesale.create"]) {
    return command<"wholesale.create", CommandResponsesWholesaleOffer>(
      "wholesale.create",
      payload,
    );
  },
  async updateProductStatus(product: Product, status: ProductStatus) {
    const nextQuoteStatus: Product["quoteStatus"] =
      status === "REJECTED"
        ? "ABNORMAL"
        : status === "PENDING_REVIEW"
          ? "PENDING"
          : "NORMAL";
    const nextReason =
      status === "PUBLISHED"
        ? product.conditionReviewRequired
          ? "已核实本批次找回件的实物成色和披露"
          : "工作台审核通过"
        : status === "SUSPENDED"
          ? "工作台下架"
          : product.reason;
    if (!liveMode) {
      return {
        ...product,
        status,
        quoteStatus: nextQuoteStatus,
        reason: nextReason,
      };
    }
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    if (status === "PUBLISHED")
      await command("listing.review", {
        listingId: product.listingId,
        approve: true,
        expectedContentVersion: product.contentVersion ?? 0,
        reason: nextReason ?? "工作台审核通过",
      });
    else if (status === "SUSPENDED")
      await command("listing.suspend", {
        listingId: product.listingId,
        reason: nextReason ?? "工作台下架",
      });
    else throw new Error("当前页面只允许审核通过或下架");
    const nextImageUrl =
      status === "PUBLISHED" && product.evidenceId && product.listingId
        ? `${configuredBase}/api/media/${encodeURIComponent(product.listingId)}/${encodeURIComponent(product.evidenceId)}`
        : product.imageUrl;
    return {
      ...product,
      status,
      quoteStatus: nextQuoteStatus,
      reason: nextReason,
      imageUrl: nextImageUrl,
    };
  },
  async repriceWholesale(
    product: Product,
    payload: {
      minOrderQty: number;
      purchaseStep: number;
      tiers: Array<{ threshold: number; unitPrice: number | string }>;
    },
  ): Promise<Product> {
    const tiers = payload.tiers.map((tier) => {
      const unitPriceCents = parseYuanToCents(tier.unitPrice);
      if (unitPriceCents === null || unitPriceCents <= 0) {
        throw new Error("请填写大于 0 的有效单价");
      }
      return { threshold: tier.threshold, unitPriceCents };
    });
    const displayTiers = tiers.map(({ threshold, unitPriceCents }) => ({
      threshold,
      unitPrice: centsToYuan(unitPriceCents),
    }));
    const price = displayTiers.at(-1)?.unitPrice ?? product.price;
    if (!liveMode) {
      return {
        ...product,
        minOrderQty: payload.minOrderQty,
        purchaseStep: payload.purchaseStep,
        tiers: displayTiers,
        price,
        status: "PENDING_REVIEW",
        updatedAt: "刚刚",
      };
    }
    const offerId = product.offerId ?? product.id;
    const result = await command<
      "wholesale.reprice",
      CommandResponsesWholesaleOffer
    >("wholesale.reprice", {
      offerId,
      expectedVersion: product.offerVersion ?? product.contentVersion ?? 0,
      minOrderQty: payload.minOrderQty,
      purchaseStep: payload.purchaseStep,
      tiers,
    });
    return {
      ...product,
      offerVersion: Number(result?.version ?? (product.offerVersion ?? 0) + 1),
      contentVersion: Number(
        result?.version ?? (product.contentVersion ?? 0) + 1,
      ),
      minOrderQty: payload.minOrderQty,
      purchaseStep: payload.purchaseStep,
      tiers: displayTiers,
      price,
      status: "PENDING_REVIEW",
      updatedAt: "刚刚",
      reason: "价规变更重新审核",
    };
  },
  async issueQuote(
    quote: Quote,
    payload: { unitPrice: number | string; expiresAt: string },
  ): Promise<Quote> {
    const goodsCents = multiplyYuanQtyToCents(
      payload.unitPrice,
      quote.quantity,
    );
    if (goodsCents === null) throw new Error("请填写有效的含税单价");
    if (!liveMode) {
      return {
        ...quote,
        target: Number(payload.unitPrice),
        expires: formatShanghaiDateTime(payload.expiresAt),
        expiresAtIso: payload.expiresAt,
        rawState: "ISSUED",
        effectiveState: "ISSUED",
        invalidReason: null,
        expired: false,
        actionable: true,
        status: "已报价",
        version: (quote.version ?? 0) + 1,
      };
    }
    if (!quote.lotId) throw new Error("询价单缺少清仓批次标识");
    await command("quotation.issue", {
      quotationId: quote.id,
      goodsCents,
      expiresAt: payload.expiresAt,
    });
    return {
      ...quote,
      target: Number(payload.unitPrice),
      expires: formatShanghaiDateTime(payload.expiresAt),
      expiresAtIso: payload.expiresAt,
      rawState: "ISSUED",
      effectiveState: "ISSUED",
      invalidReason: null,
      expired: false,
      actionable: true,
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
    if (liveMode) {
      await command("shipment.create", {
        orderId: order.id,
        quantities: payload.quantities,
        carrier: payload.carrier,
        trackingNo: payload.trackingNo,
        pickupLocation: payload.pickupLocation,
        pickupExpiresAt: payload.pickupExpiresAt,
      });
    }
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
      ...shipmentStatusFields(order, shipped, total),
      version: (order.version ?? 0) + 1,
    };
  },
  async runCommand<N extends CommandName, T = unknown>(
    name: N,
    payload: CommandPayloads[N],
  ): Promise<T> {
    return command<N, T>(name, payload);
  },
  async reviewMerchant(
    payload: CommandPayloads["merchant.review"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.review", CommandResponsesMerchant>(
      "merchant.review",
      payload,
    );
    return mapMerchant(raw);
  },
  async changeMerchantSellerType(
    payload: CommandPayloads["merchant.sellerType"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.sellerType", CommandResponsesMerchant>(
      "merchant.sellerType",
      payload,
    );
    return mapMerchant(raw);
  },
  async suspendMerchant(
    payload: CommandPayloads["merchant.suspend"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.suspend", CommandResponsesMerchant>(
      "merchant.suspend",
      payload,
    );
    return mapMerchant(raw);
  },
  async restoreMerchant(
    payload: CommandPayloads["merchant.restore"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.restore", CommandResponsesMerchant>(
      "merchant.restore",
      payload,
    );
    return mapMerchant(raw);
  },
  async rejectListing(product: Product, reason: string): Promise<Product> {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("请填写商品审核驳回原因");
    if (!liveMode) {
      return { ...product, status: "REJECTED", reason: trimmed };
    }
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    await command("listing.review", {
      listingId: product.listingId,
      approve: false,
      expectedContentVersion: product.contentVersion ?? 0,
      reason: trimmed,
    });
    return { ...product, status: "REJECTED", reason: trimmed };
  },
  async suspendListingWithReason(
    product: Product,
    reason: string,
  ): Promise<Product> {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("请填写下架原因");
    if (!liveMode) {
      return { ...product, status: "SUSPENDED", reason: trimmed };
    }
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    await command("listing.suspend", {
      listingId: product.listingId,
      reason: trimmed,
    });
    return { ...product, status: "SUSPENDED", reason: trimmed };
  },
  async saveCategory(
    payload: CommandPayloads["category.save"],
  ): Promise<CategoryOption> {
    const raw = await command<"category.save", CommandResponsesCategory>(
      "category.save",
      payload,
    );
    return {
      code: text(raw.code, payload.code),
      name: text(raw.name, payload.name),
      parentCode: text(raw.parentCode, payload.parentCode),
      scenes: Array.isArray(raw.scenes)
        ? (raw.scenes as CategoryOption["scenes"])
        : payload.scenes,
      sortOrder: Number(raw.sortOrder ?? payload.sortOrder),
      enabled: raw.enabled != null ? Boolean(raw.enabled) : payload.enabled,
      version: Number(raw.version ?? 0),
    };
  },
  async wechatRefund(refundId: string): Promise<PlatformRefundItem> {
    return request<PlatformRefundItem>("/api/wechat/refund", {
      method: "POST",
      body: JSON.stringify({ refundId }),
    });
  },
  async resolveWechatAbnormalRefund(payload: {
    refundId: string;
    offlineReference: string;
    amountCents: number;
    refundedAt: string | null;
  }): Promise<PlatformRefundItem> {
    const serialized = JSON.stringify(payload);
    return postIdempotent<PlatformRefundItem>(
      "/api/wechat/refund-abnormal-resolve",
      `wechat.refundAbnormalResolve:${serialized}`,
      serialized,
      undefined,
      true,
    );
  },
  async reencryptPii(batchLimit = 200): Promise<PiiReencryptResult> {
    return request<PiiReencryptResult>("/api/admin/reencrypt-pii", {
      method: "POST",
      body: JSON.stringify({ batchLimit }),
    });
  },
  async rotateSupplierApiKey(
    supplierId: string,
  ): Promise<{ supplierId: string; apiKey: string; apiKeyPrefix: string }> {
    return request<{
      supplierId: string;
      apiKey: string;
      apiKeyPrefix: string;
    }>(`/api/suppliers/${encodeURIComponent(supplierId)}/api-key`, {
      method: "POST",
    });
  },
  async issueWaybill(
    payload: {
      merchantId?: string;
      orderId?: string;
      supplierId?: string;
      dispatchId?: string;
      carrierCode: string;
    },
    shippedQuantity: number,
  ): Promise<{
    provider: string;
    waybillId: string;
    carrierCode: string;
    trackingNo: string;
    printPayload: string;
  }> {
    return request("/api/waybills/issue", {
      method: "POST",
      headers: {
        "Idempotency-Key": `waybill-${payload.dispatchId ?? payload.orderId}-${shippedQuantity}-${payload.carrierCode}`,
      },
      body: JSON.stringify(payload),
    });
  },
  async adjustInventory(
    product: Product,
    delta: number,
    reason: string,
  ): Promise<Product> {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("请填写库存盘点或调整原因");
    if (!Number.isInteger(delta) || delta === 0) {
      throw new Error("调整数量需为非零整数");
    }
    if (!liveMode) {
      const nextStock = Math.max(0, product.stock + delta);
      return {
        ...product,
        stock: nextStock,
        inventoryVersion: (product.inventoryVersion ?? 0) + 1,
        updatedAt: "刚刚",
      };
    }
    const stockId = product.stockId ?? product.id;
    const raw = await command<
      "inventory.adjust",
      CommandResponsesInventoryItem
    >("inventory.adjust", {
      stockId,
      delta,
      expectedVersion: product.inventoryVersion ?? 0,
      reason: trimmed,
    });
    const onHand = Number(raw?.onHand ?? product.stock + delta);
    const reserved = Number(raw?.reserved ?? 0);
    return {
      ...product,
      stock: Math.max(0, onHand - reserved),
      sold: Number(raw?.sold ?? product.sold),
      replenishable:
        typeof raw?.replenishable === "boolean"
          ? raw.replenishable
          : product.replenishable,
      frozenLegacyRestockQuota: Number(raw?.frozenLegacyRestockQuota ?? 0),
      refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
      inventoryVersion: Number(
        raw?.version ?? (product.inventoryVersion ?? 0) + 1,
      ),
      updatedAt: "刚刚",
    };
  },
  async runSystemJobs(): Promise<SystemJobsResult> {
    return request<SystemJobsResult>("/api/admin/run-jobs", {
      method: "POST",
      body: "{}",
    });
  },
};
