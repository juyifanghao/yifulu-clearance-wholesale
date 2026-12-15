package com.yifulu.market.domain.trade.service;

import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.valobj.FreightMode;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.FreightSettlement;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 六模式运费试算引擎：
 * <ul>
 *   <li>自提（PICKUP）恒免线上运费（PICKUP_FREE），且不触发协商锁单；</li>
 *   <li>FIXED 沿用同 SPU 取最高固定运费、跨 SPU 累加；</li>
 *   <li>FREE 免运费；PER_UNIT 按件阶梯；BY_WEIGHT 按同规则累计毛重阶梯；</li>
 *   <li>FREIGHT_COLLECT 线上 0 分并冻结 COLLECT_ON_DELIVERY 结算口径与预估区间；</li>
 *   <li>任一行命中 NEGOTIATED_FREIGHT 即进入待核定协商运费锁单态（freightPendingConfirmation=true）。</li>
 * </ul>
 */
public final class CheckoutFreight {
    public static final String PICKUP_FREE_MODE = "PICKUP_FREE";
    public static final String MIXED_MODE = "MIXED";

    public record Summary(
            long freightCents,
            String freightMode,
            String freightSettlement,
            boolean freightPendingConfirmation,
            Long estimatedFreightMinCents,
            Long estimatedFreightMaxCents,
            String freightNote,
            String handlingTerms) {}

    private record WeightSchedule(int firstWeightGrams, long firstFeeCents, int stepWeightGrams, long stepFeeCents) {}

    private final Map<String, Long> fixedFeeCentsByProductId = new TreeMap<>();
    private final Map<WeightSchedule, Long> totalGramsByWeightSchedule = new LinkedHashMap<>();
    private final Set<FreightMode> observedModes = EnumSet.noneOf(FreightMode.class);
    private final Set<String> collectNotes = new LinkedHashSet<>();
    private final Set<String> negotiatedHandlingTerms = new LinkedHashSet<>();
    private long perUnitFeeTotalCents = 0L;
    private boolean hasFreightCollect = false;
    private boolean hasNegotiatedFreight = false;
    private Long collectEstimatedMinCents = null;
    private Long collectEstimatedMaxCents = null;

    /** 兼容既有固定运费调用：同商品/SPU 取最高固定运费，不同商品累加。 */
    public void include(String productId, long deliveryFeeCents) {
        include(productId, 1, FreightPolicy.fixed(deliveryFeeCents));
    }

    public void include(String productId, int quantity, FreightPolicy policy) {
        require(productId != null && !productId.isBlank(), TradeErrorCode.INVALID_ORDER_LINE);
        Checks.qty(quantity);
        require(policy != null, TradeErrorCode.INVALID_FREIGHT_POLICY);
        observedModes.add(policy.mode());
        switch (policy.mode()) {
            case FIXED -> {
                long fee = policy.fixedFeeCents() == null ? 0L : policy.fixedFeeCents();
                fixedFeeCentsByProductId.merge(productId, fee, Math::max);
            }
            case FREE -> {
                // 包邮贡献 0 分
            }
            case PER_UNIT -> perUnitFeeTotalCents = Checks.addAmount(
                    perUnitFeeTotalCents, policy.calculatePerUnitCents(quantity));
            case BY_WEIGHT -> {
                long lineGrams = multiplyGrams(quantity, policy.unitGrossWeightGrams());
                WeightSchedule schedule = new WeightSchedule(
                        policy.firstWeightGrams(),
                        policy.firstFeeCents(),
                        policy.stepWeightGrams(),
                        policy.stepFeeCents());
                totalGramsByWeightSchedule.merge(schedule, lineGrams, CheckoutFreight::addGrams);
            }
            case FREIGHT_COLLECT -> {
                hasFreightCollect = true;
                if (policy.estimatedMinCents() != null) {
                    collectEstimatedMinCents = collectEstimatedMinCents == null
                            ? policy.estimatedMinCents()
                            : Checks.addAmount(collectEstimatedMinCents, policy.estimatedMinCents());
                }
                if (policy.estimatedMaxCents() != null) {
                    collectEstimatedMaxCents = collectEstimatedMaxCents == null
                            ? policy.estimatedMaxCents()
                            : Checks.addAmount(collectEstimatedMaxCents, policy.estimatedMaxCents());
                }
                if (!policy.logisticsNote().isBlank()) {
                    collectNotes.add(policy.logisticsNote());
                }
            }
            case NEGOTIATED_FREIGHT -> {
                hasNegotiatedFreight = true;
                if (!policy.handlingTerms().isBlank()) {
                    negotiatedHandlingTerms.add(policy.handlingTerms());
                }
            }
        }
    }

    public Summary evaluate(DeliveryMethod method) {
        if (method == DeliveryMethod.PICKUP) {
            return new Summary(
                    0L,
                    PICKUP_FREE_MODE,
                    FreightSettlement.PREPAID_ONLINE.name(),
                    false,
                    null,
                    null,
                    "",
                    "");
        }
        if (hasNegotiatedFreight) {
            String terms = negotiatedHandlingTerms.isEmpty()
                    ? "大宗/整车运费及装卸条款待商家核定"
                    : joinCapped(negotiatedHandlingTerms, 500);
            return new Summary(
                    0L,
                    FreightMode.NEGOTIATED_FREIGHT.name(),
                    FreightSettlement.PREPAID_ONLINE.name(),
                    true,
                    null,
                    null,
                    terms,
                    terms);
        }
        long fixedTotal = fixedFeeCentsByProductId.values().stream()
                .mapToLong(Long::longValue)
                .reduce(0L, Checks::addAmount);
        long weightTotal = 0L;
        for (var entry : totalGramsByWeightSchedule.entrySet()) {
            WeightSchedule s = entry.getKey();
            long totalGrams = entry.getValue();
            long scheduleFee = FreightPolicy.validateWeightScheduleFee(
                    totalGrams, s.firstWeightGrams(), s.firstFeeCents(), s.stepWeightGrams(), s.stepFeeCents());
            weightTotal = Checks.addAmount(weightTotal, scheduleFee);
        }
        long totalOnlineFreight = Checks.addAmount(Checks.addAmount(fixedTotal, perUnitFeeTotalCents), weightTotal);
        boolean mixedWithCollect = hasFreightCollect && totalOnlineFreight > 0L;
        String settlement = mixedWithCollect
                ? FreightSettlement.MIXED.name()
                : (hasFreightCollect
                        ? FreightSettlement.COLLECT_ON_DELIVERY.name()
                        : FreightSettlement.PREPAID_ONLINE.name());
        String mode = resolveOnlineMode(totalOnlineFreight);
        String note = hasFreightCollect
                ? resolveCollectNote(totalOnlineFreight)
                : "";
        return new Summary(
                totalOnlineFreight,
                mode,
                settlement,
                false,
                collectEstimatedMinCents,
                collectEstimatedMaxCents,
                note,
                "");
    }

    public long totalCents(DeliveryMethod method) {
        return evaluate(method).freightCents();
    }

    private String resolveOnlineMode(long totalOnlineFreight) {
        if (hasFreightCollect) {
            return totalOnlineFreight > 0L ? MIXED_MODE : FreightMode.FREIGHT_COLLECT.name();
        }
        if (observedModes.isEmpty()) {
            return FreightMode.FIXED.name();
        }
        if (observedModes.size() == 1) {
            return observedModes.iterator().next().name();
        }
        Set<FreightMode> nonFree = EnumSet.copyOf(observedModes);
        nonFree.remove(FreightMode.FREE);
        if (nonFree.size() == 1) {
            return nonFree.iterator().next().name();
        }
        return MIXED_MODE;
    }

    private String resolveCollectNote(long totalOnlineFreight) {
        if (!collectNotes.isEmpty()) {
            return joinCapped(collectNotes, 500);
        }
        return totalOnlineFreight > 0L
                ? "部分商品物流专线运费到付（货到后与物流线下结算），其余商品运费随单在线支付"
                : "物流专线运费到付（货到后与物流线下结算）";
    }

    private static long multiplyGrams(long quantity, long unitGrams) {
        try {
            return Math.multiplyExact(quantity, unitGrams);
        } catch (ArithmeticException ex) {
            throw new BusinessException(CommonErrorCode.INVALID_AMOUNT);
        }
    }

    private static long addGrams(long left, long right) {
        try {
            return Math.addExact(left, right);
        } catch (ArithmeticException ex) {
            throw new BusinessException(CommonErrorCode.INVALID_AMOUNT);
        }
    }

    private static String joinCapped(Set<String> items, int maxLength) {
        String joined = String.join("；", items);
        if (joined.length() <= maxLength) {
            return joined;
        }
        return joined.substring(0, maxLength);
    }
}
