package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import static com.yifulu.market.types.BusinessException.require;

/** 不可变六模式运费策略值对象（全链路整数分与整数克，零浮点）。 */
public record FreightPolicy(
        FreightMode mode,
        Long fixedFeeCents,
        Integer firstUnits,
        Long firstFeeCents,
        Integer nextUnits,
        Long nextFeeCents,
        Integer unitGrossWeightGrams,
        Integer firstWeightGrams,
        Integer stepWeightGrams,
        Long stepFeeCents,
        Long estimatedMinCents,
        Long estimatedMaxCents,
        String logisticsNote,
        String handlingTerms) {
    private static final int MAX_UNITS = 100_000;
    private static final int MAX_WEIGHT_GRAMS = 100_000_000;

    public FreightPolicy {
        require(mode != null, TradeErrorCode.INVALID_FREIGHT_POLICY);
        logisticsNote = optionalText(logisticsNote, "LOGISTICS_NOTE", 300);
        handlingTerms = optionalText(handlingTerms, "HANDLING_TERMS", 300);
        switch (mode) {
            case FIXED -> {
                if (fixedFeeCents != null) {
                    Checks.amount(fixedFeeCents);
                }
                firstUnits = null;
                firstFeeCents = null;
                nextUnits = null;
                nextFeeCents = null;
                unitGrossWeightGrams = null;
                firstWeightGrams = null;
                stepWeightGrams = null;
                stepFeeCents = null;
                estimatedMinCents = null;
                estimatedMaxCents = null;
                logisticsNote = "";
                handlingTerms = "";
            }
            case FREE -> {
                fixedFeeCents = null;
                firstUnits = null;
                firstFeeCents = null;
                nextUnits = null;
                nextFeeCents = null;
                unitGrossWeightGrams = null;
                firstWeightGrams = null;
                stepWeightGrams = null;
                stepFeeCents = null;
                estimatedMinCents = null;
                estimatedMaxCents = null;
                logisticsNote = "";
                handlingTerms = "";
            }
            case PER_UNIT -> {
                require(firstUnits != null && firstUnits >= 1 && firstUnits <= MAX_UNITS,
                        TradeErrorCode.INVALID_FREIGHT_POLICY);
                require(firstFeeCents != null && firstFeeCents >= 0, TradeErrorCode.INVALID_FREIGHT_POLICY);
                Checks.amount(firstFeeCents);
                require(nextUnits != null && nextUnits >= 1 && nextUnits <= MAX_UNITS,
                        TradeErrorCode.INVALID_FREIGHT_POLICY);
                require(nextFeeCents != null && nextFeeCents >= 0, TradeErrorCode.INVALID_FREIGHT_POLICY);
                Checks.amount(nextFeeCents);
                fixedFeeCents = null;
                unitGrossWeightGrams = null;
                firstWeightGrams = null;
                stepWeightGrams = null;
                stepFeeCents = null;
                estimatedMinCents = null;
                estimatedMaxCents = null;
                logisticsNote = "";
                handlingTerms = "";
            }
            case BY_WEIGHT -> {
                require(unitGrossWeightGrams != null && unitGrossWeightGrams >= 1
                        && unitGrossWeightGrams <= MAX_WEIGHT_GRAMS, TradeErrorCode.INVALID_FREIGHT_POLICY);
                require(firstWeightGrams != null && firstWeightGrams >= 1
                        && firstWeightGrams <= MAX_WEIGHT_GRAMS, TradeErrorCode.INVALID_FREIGHT_POLICY);
                require(firstFeeCents != null && firstFeeCents >= 0, TradeErrorCode.INVALID_FREIGHT_POLICY);
                Checks.amount(firstFeeCents);
                require(stepWeightGrams != null && stepWeightGrams >= 1
                        && stepWeightGrams <= MAX_WEIGHT_GRAMS, TradeErrorCode.INVALID_FREIGHT_POLICY);
                require(stepFeeCents != null && stepFeeCents >= 0, TradeErrorCode.INVALID_FREIGHT_POLICY);
                Checks.amount(stepFeeCents);
                validateWeightScheduleFee(unitGrossWeightGrams, firstWeightGrams, firstFeeCents,
                        stepWeightGrams, stepFeeCents);
                fixedFeeCents = null;
                firstUnits = null;
                nextUnits = null;
                nextFeeCents = null;
                estimatedMinCents = null;
                estimatedMaxCents = null;
                logisticsNote = "";
                handlingTerms = "";
            }
            case FREIGHT_COLLECT -> {
                if (estimatedMinCents != null) {
                    Checks.amount(estimatedMinCents);
                }
                if (estimatedMaxCents != null) {
                    Checks.amount(estimatedMaxCents);
                }
                if (estimatedMinCents != null && estimatedMaxCents != null) {
                    require(estimatedMaxCents >= estimatedMinCents, TradeErrorCode.INVALID_FREIGHT_POLICY);
                }
                fixedFeeCents = null;
                firstUnits = null;
                firstFeeCents = null;
                nextUnits = null;
                nextFeeCents = null;
                unitGrossWeightGrams = null;
                firstWeightGrams = null;
                stepWeightGrams = null;
                stepFeeCents = null;
                handlingTerms = "";
            }
            case NEGOTIATED_FREIGHT -> {
                fixedFeeCents = null;
                firstUnits = null;
                firstFeeCents = null;
                nextUnits = null;
                nextFeeCents = null;
                unitGrossWeightGrams = null;
                firstWeightGrams = null;
                stepWeightGrams = null;
                stepFeeCents = null;
                estimatedMinCents = null;
                estimatedMaxCents = null;
                logisticsNote = "";
            }
        }
    }

    public static FreightPolicy fixed(long fixedFeeCents) {
        return new FreightPolicy(FreightMode.FIXED, fixedFeeCents, null, null, null, null,
                null, null, null, null, null, null, "", "");
    }

    public static FreightPolicy free() {
        return new FreightPolicy(FreightMode.FREE, null, null, null, null, null,
                null, null, null, null, null, null, "", "");
    }

    public static FreightPolicy perUnit(int firstUnits, long firstFeeCents, int nextUnits, long nextFeeCents) {
        return new FreightPolicy(FreightMode.PER_UNIT, null, firstUnits, firstFeeCents, nextUnits, nextFeeCents,
                null, null, null, null, null, null, "", "");
    }

    public static FreightPolicy byWeight(
            int unitGrossWeightGrams,
            int firstWeightGrams,
            long firstFeeCents,
            int stepWeightGrams,
            long stepFeeCents) {
        return new FreightPolicy(FreightMode.BY_WEIGHT, null, null, firstFeeCents, null, null,
                unitGrossWeightGrams, firstWeightGrams, stepWeightGrams, stepFeeCents, null, null, "", "");
    }

    public static FreightPolicy freightCollect(Long estimatedMinCents, Long estimatedMaxCents, String logisticsNote) {
        return new FreightPolicy(FreightMode.FREIGHT_COLLECT, null, null, null, null, null,
                null, null, null, null, estimatedMinCents, estimatedMaxCents, logisticsNote, "");
    }

    public static FreightPolicy negotiatedFreight(String handlingTerms) {
        return new FreightPolicy(FreightMode.NEGOTIATED_FREIGHT, null, null, null, null, null,
                null, null, null, null, null, null, "", handlingTerms);
    }

    public long calculatePerUnitCents(int quantity) {
        require(mode == FreightMode.PER_UNIT, TradeErrorCode.INVALID_FREIGHT_POLICY);
        Checks.qty(quantity);
        long extraUnits = Math.max(0L, (long) quantity - firstUnits);
        long steps = extraUnits == 0L ? 0L : ((extraUnits - 1L) / nextUnits) + 1L;
        return Checks.addAmount(firstFeeCents, multiplyCheckedAmount(steps, nextFeeCents));
    }

    public long calculateWeightFeeForTotalGrams(long totalWeightGrams) {
        require(mode == FreightMode.BY_WEIGHT, TradeErrorCode.INVALID_FREIGHT_POLICY);
        require(totalWeightGrams >= 0L, CommonErrorCode.INVALID_AMOUNT);
        return validateWeightScheduleFee(
                totalWeightGrams, firstWeightGrams, firstFeeCents, stepWeightGrams, stepFeeCents);
    }

    public static long validateWeightScheduleFee(
            long totalWeightGrams,
            int firstWeightGrams,
            long firstFeeCents,
            int stepWeightGrams,
            long stepFeeCents) {
        long extraWeight = Math.max(0L, totalWeightGrams - firstWeightGrams);
        long steps = extraWeight == 0L ? 0L : ((extraWeight - 1L) / stepWeightGrams) + 1L;
        return Checks.addAmount(firstFeeCents, multiplyCheckedAmount(steps, stepFeeCents));
    }

    public static long multiplyCheckedAmount(long factor, long unitCents) {
        if (factor == 0L || unitCents == 0L) {
            return 0L;
        }
        try {
            return Checks.amount(Math.multiplyExact(factor, unitCents));
        } catch (ArithmeticException ex) {
            throw new BusinessException(CommonErrorCode.INVALID_AMOUNT);
        }
    }

    private static String optionalText(String value, String field, int max) {
        if (value == null || value.isBlank()) {
            return "";
        }
        return Checks.text(value, field, max);
    }
}
