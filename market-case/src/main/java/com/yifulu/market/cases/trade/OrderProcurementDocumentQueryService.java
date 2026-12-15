package com.yifulu.market.cases.trade;

import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import com.yifulu.market.api.dto.trade.OrderProcurementDocumentResponseDTO;
import com.yifulu.market.api.dto.trade.OrderProcurementDocumentResponseDTO.ProcurementLineDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 标准化企业采购单据（《采购订单确认单》）只读权威渲染服务：
 * 严格校验买家本人、归属商家成员或具备 {@code PLATFORM_ORDER_READ} 的平台角色访问权限，
 * 聚合订单快照、卖方法定主体、税票承诺与逐行商品规格/清仓披露并生成防伪 SHA-256 摘要。
 */
@Service
@Transactional(readOnly = true)
public class OrderProcurementDocumentQueryService {
    private static final Set<String> MERCHANT_ORDER_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_READ,
            PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_PICKUP_VERIFY);

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public OrderProcurementDocumentQueryService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public OrderProcurementDocumentQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public OrderProcurementDocumentResponseDTO document(Actor actor, String rawOrderId) {
        String orderId = Checks.text(rawOrderId, "ORDER", 80);
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            TradeOrder order = tx.get(TradeOrder.class, orderId);
            boolean allowed = order.ownerId().equals(actor.userId())
                    || authorization.hasMerchantAny(
                            tx, actor, order.merchantId(), MERCHANT_ORDER_READ_PERMISSIONS)
                    || authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_ORDER_READ);
            if (!allowed) {
                throw new BusinessException(CommonErrorCode.FORBIDDEN);
            }

            Merchant merchant = tx.get(Merchant.class, order.merchantId());
            var storefront = tx.find(Storefront.class, merchant.id());
            String shopName = storefront
                    .map(Storefront::shopName)
                    .filter(s -> !s.isBlank())
                    .orElse(merchant.legalName());
            String effectiveSellerType = !order.sellerType().isBlank()
                    ? order.sellerType()
                    : merchant.sellerType().name();
            String payeeRefSummary = summarizePayeeRef(order.payeeRef());

            MerchantTaxPolicy policy = order.effectiveTaxPolicy(merchant);
            MerchantTaxPolicyDTO taxPromise = new MerchantTaxPolicyDTO(
                    policy.supportedInvoiceTypes(),
                    policy.priceTaxInclusive(),
                    policy.freightInvoicable(),
                    policy.issueLeadDays());
            String taxPromiseSummary = summarizeTaxPromise(policy);

            var lineDtos = new ArrayList<ProcurementLineDTO>(order.lines().size());
            var fulfillmentModes = new LinkedHashSet<String>();
            var digestBuilder = new StringBuilder(512);
            String documentNo = "DOC-" + order.id().toUpperCase(Locale.ROOT);
            long refundedCents = order.refundBudget().refunded();
            long netPaidCents = order.isPaid()
                    ? Math.max(0L, Math.subtractExact(order.totalCents(), refundedCents))
                    : 0L;

            digestBuilder
                    .append(documentNo).append('|')
                    .append(order.id()).append('|')
                    .append(order.version()).append('|')
                    .append(order.ownerId()).append('|')
                    .append(order.merchantId()).append('|')
                    .append(merchant.legalName()).append('|')
                    .append(effectiveSellerType).append('|')
                    .append(payeeRefSummary).append('|')
                    .append(policy.toCsv()).append('|')
                    .append(policy.priceTaxInclusive()).append('|')
                    .append(policy.freightInvoicable()).append('|')
                    .append(policy.issueLeadDays()).append('|')
                    .append(order.goodsCents()).append('|')
                    .append(order.freightCents()).append('|')
                    .append(order.totalCents()).append('|')
                    .append(refundedCents).append('|')
                    .append(netPaidCents).append('|')
                    .append(order.delivery().method().name());

            for (OrderLine line : order.lines()) {
                long unitPriceCents = line.quantity() > 0 ? line.goodsCents() / line.quantity() : line.goodsCents();
                String summary = summarizeLineSnapshot(order.scene(), line);
                String fm = line.fulfillmentMode().name();
                fulfillmentModes.add(fm);
                lineDtos.add(new ProcurementLineDTO(
                        line.lineId(),
                        line.listingId(),
                        line.title(),
                        summary,
                        line.quantity(),
                        unitPriceCents,
                        line.priceBasis() == null ? "" : line.priceBasis(),
                        line.goodsCents(),
                        fm));
                digestBuilder
                        .append("|L:")
                        .append(line.lineId()).append(':')
                        .append(line.listingId()).append(':')
                        .append(line.contentVersion()).append(':')
                        .append(line.quantity()).append(':')
                        .append(line.goodsCents()).append(':')
                        .append(fm);
            }

            String antiCounterfeitSha256 = runtime.security().hash(digestBuilder.toString());
            Instant generatedAt = runtime.now();

            return new OrderProcurementDocumentResponseDTO(
                    documentNo,
                    antiCounterfeitSha256,
                    order.id(),
                    order.scene(),
                    order.state(),
                    order.paymentState(),
                    order.ownerId(),
                    order.merchantId(),
                    merchant.legalName(),
                    shopName,
                    effectiveSellerType,
                    payeeRefSummary,
                    taxPromise,
                    taxPromiseSummary,
                    List.copyOf(lineDtos),
                    order.goodsCents(),
                    order.freightCents(),
                    order.totalCents(),
                    refundedCents,
                    netPaidCents,
                    order.delivery().method().name(),
                    String.join(",", fulfillmentModes),
                    order.createdAt(),
                    generatedAt);
        });
    }

    private static String summarizePayeeRef(String payeeRef) {
        if (payeeRef == null || payeeRef.isBlank()) {
            return "未绑定收款引用";
        }
        String trimmed = payeeRef.strip();
        if (trimmed.length() <= 4) {
            return trimmed.charAt(0) + "***";
        }
        return trimmed.substring(0, 2) + "***" + trimmed.substring(trimmed.length() - 2);
    }

    private static String summarizeTaxPromise(MerchantTaxPolicy policy) {
        String taxBasis = policy.priceTaxInclusive() ? "报价含税" : "报价不含税";
        if (!policy.supportsOnlineInvoicing()) {
            return taxBasis + " · 暂不支持线上电子开票";
        }
        var types = new ArrayList<String>(2);
        if (policy.supportedInvoiceTypes().contains(InvoiceType.NORMAL.name())) {
            types.add("增值税普票");
        }
        if (policy.supportedInvoiceTypes().contains(InvoiceType.SPECIAL.name())) {
            types.add("增值税专票");
        }
        String freightCopy = policy.freightInvoicable() ? "运费可一并开票" : "运费不计入开票";
        return taxBasis + " · 支持" + String.join("/", types) + " · " + freightCopy
                + " · 承诺 " + policy.issueLeadDays() + " 个工作日内开具";
    }

    private String summarizeLineSnapshot(String scene, OrderLine line) {
        String raw = line.disclosureSnapshot();
        if (raw == null || raw.isBlank()) {
            return "";
        }
        Object parsed;
        try {
            parsed = runtime.codec().parse(raw);
        } catch (RuntimeException ex) {
            return "";
        }
        if (!(parsed instanceof Map<?, ?> map)) {
            return "";
        }
        var parts = new ArrayList<String>();
        if (MarketScene.CLEARANCE.name().equals(scene)) {
            if (map.get("saleMode") instanceof String saleMode && !saleMode.isBlank()) {
                parts.add("TAKE_ALL".equals(saleMode) ? "整批清仓" : "按件清仓");
            }
            if (map.get("disclosure") instanceof Map<?, ?> disc) {
                if (disc.get("condition") instanceof String cond && !cond.isBlank()) {
                    parts.add("成色:" + formatDisclosureCondition(cond));
                }
                if (disc.get("defects") instanceof String defects && !defects.isBlank()) {
                    parts.add("瑕疵披露:" + defects);
                }
                if (disc.get("publicLocation") instanceof String loc && !loc.isBlank()) {
                    parts.add("所在地:" + loc);
                }
                if (disc.get("handoverTerms") instanceof String handover && !handover.isBlank()) {
                    parts.add("交接:" + handover);
                }
            }
            return String.join("；", parts);
        }
        if (map.get("skuCode") instanceof String sku && !sku.isBlank()) {
            parts.add("货号:" + sku);
        }
        if (map.get("specs") instanceof Map<?, ?> specs && !specs.isEmpty()) {
            var specTokens = new ArrayList<String>();
            specs.forEach((k, v) -> {
                if (k != null && v != null && !v.toString().isBlank()) {
                    specTokens.add(k + ":" + v);
                }
            });
            if (!specTokens.isEmpty()) {
                parts.add("规格:" + String.join("/", specTokens));
            }
        }
        if (map.get("unit") instanceof String unit && !unit.isBlank()) {
            parts.add("单位:" + unit);
        }
        return String.join("；", parts);
    }

    private static String formatDisclosureCondition(String rawCondition) {
        String normalized = rawCondition.strip();
        return switch (normalized) {
            case "NEW_OVERSTOCK" -> "全新尾货/滞销库存";
            case "DISPLAY_SAMPLE" -> "展厅样机/试用品";
            case "USED_EQUIPMENT" -> "二手设备";
            case "MIXED_ASSETS" -> "混合资产包";
            case "OTHER" -> "其他成色";
            default -> normalized;
        };
    }
}
