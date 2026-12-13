package com.yifulu.market.domain.catalog.model.valobj;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.types.Checks;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * 双层包装计量换算值对象（如 {@code 1 箱 = 24 瓶}）。
 *
 * <p>库存扣减与订单结算数量始终以 {@link #saleUnit()} 整数为唯一权威基准；
 * {@link #referenceBaseUnitPriceCents(long)} 与 {@link #referenceBaseUnitPriceText(long)} 仅用于采购折算展示，
 * 绝不使用二进制浮点数参与任何金额运算。
 */
public record PackagingRule(String baseUnit, String saleUnit, int unitsPerPackage) {
    public static final int MAX_UNITS_PER_PACKAGE = 100_000;

    public PackagingRule {
        saleUnit = Checks.text(saleUnit, "UNIT", 30);
        baseUnit = Checks.text(baseUnit, "BASE_UNIT", 30);
        require(
                unitsPerPackage >= 1 && unitsPerPackage <= MAX_UNITS_PER_PACKAGE,
                CatalogErrorCode.INVALID_PACKAGING_RULE);
    }

    public static PackagingRule single(String unit) {
        String normalized = Checks.text(unit, "UNIT", 30);
        return new PackagingRule(normalized, normalized, 1);
    }

    public static PackagingRule resolve(String saleUnit, String rawBaseUnit, Integer rawUnitsPerPackage) {
        String normalizedSaleUnit = Checks.text(saleUnit, "UNIT", 30);
        int ratio = rawUnitsPerPackage == null ? 1 : rawUnitsPerPackage;
        require(ratio >= 1 && ratio <= MAX_UNITS_PER_PACKAGE, CatalogErrorCode.INVALID_PACKAGING_RULE);
        if (rawBaseUnit == null || rawBaseUnit.isBlank()) {
            require(ratio == 1, CatalogErrorCode.INVALID_PACKAGING_RULE);
            return new PackagingRule(normalizedSaleUnit, normalizedSaleUnit, 1);
        }
        String normalizedBaseUnit = Checks.text(rawBaseUnit, "BASE_UNIT", 30);
        return new PackagingRule(normalizedBaseUnit, normalizedSaleUnit, ratio);
    }

    public static PackagingRule resolveRevise(
            PackagingRule current, String saleUnit, String rawBaseUnit, Integer rawUnitsPerPackage) {
        String normalizedSaleUnit = Checks.text(saleUnit, "UNIT", 30);
        PackagingRule effectiveCurrent = current == null ? single(normalizedSaleUnit) : current;
        if (rawBaseUnit == null && rawUnitsPerPackage == null) {
            if (effectiveCurrent.saleUnit().equals(normalizedSaleUnit)) {
                return effectiveCurrent;
            }
            return effectiveCurrent.hasMultiUnitConversion()
                    ? new PackagingRule(effectiveCurrent.baseUnit(), normalizedSaleUnit,
                            effectiveCurrent.unitsPerPackage())
                    : single(normalizedSaleUnit);
        }
        int nextRatio = rawUnitsPerPackage != null ? rawUnitsPerPackage : effectiveCurrent.unitsPerPackage();
        require(nextRatio >= 1 && nextRatio <= MAX_UNITS_PER_PACKAGE, CatalogErrorCode.INVALID_PACKAGING_RULE);
        if (nextRatio == 1 && (rawBaseUnit == null || rawBaseUnit.isBlank())) {
            return single(normalizedSaleUnit);
        }
        String candidateBase = rawBaseUnit != null
                ? rawBaseUnit
                : (effectiveCurrent.hasMultiUnitConversion() ? effectiveCurrent.baseUnit() : "");
        if (candidateBase.isBlank()) {
            throw new com.yifulu.market.types.BusinessException(CatalogErrorCode.INVALID_PACKAGING_RULE);
        }
        return new PackagingRule(Checks.text(candidateBase, "BASE_UNIT", 30), normalizedSaleUnit, nextRatio);
    }

    public boolean hasMultiUnitConversion() {
        return unitsPerPackage > 1;
    }

    public String packagingSpecText() {
        if (!hasMultiUnitConversion()) {
            return null;
        }
        return "1" + saleUnit + " = " + unitsPerPackage + baseUnit;
    }

    public long referenceBaseUnitPriceCents(long saleUnitPriceCents) {
        Checks.amount(saleUnitPriceCents);
        return saleUnitPriceCents / unitsPerPackage;
    }

    public String referenceBaseUnitPriceText(long saleUnitPriceCents) {
        Checks.amount(saleUnitPriceCents);
        if (!hasMultiUnitConversion()) {
            return null;
        }
        BigDecimal yuan = BigDecimal.valueOf(saleUnitPriceCents)
                .divide(BigDecimal.valueOf((long) unitsPerPackage * 100L), 2, RoundingMode.HALF_UP);
        return "折合 ¥" + yuan.toPlainString() + "/" + baseUnit;
    }
}
