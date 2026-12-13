package com.yifulu.market.domain.wholesale.model.valobj;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;

/**
 * 批发商品拿样策略值对象（未开启拿样时聚合上持 {@code null}）。
 */
public record SamplePolicy(long sampleUnitPriceCents, int maxSampleQty) {
    public static final int MAX_SAMPLE_QTY_LIMIT = 20;

    public SamplePolicy {
        Checks.amount(sampleUnitPriceCents);
        require(sampleUnitPriceCents > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        require(maxSampleQty >= 1 && maxSampleQty <= MAX_SAMPLE_QTY_LIMIT, WholesaleErrorCode.INVALID_SAMPLE_POLICY);
    }

    public static SamplePolicy resolveCreate(Long sampleUnitPriceCents, Integer maxSampleQty) {
        if (sampleUnitPriceCents == null && (maxSampleQty == null || maxSampleQty == 0)) {
            return null;
        }
        if (sampleUnitPriceCents == null || maxSampleQty == null) {
            throw new BusinessException(WholesaleErrorCode.INVALID_SAMPLE_POLICY);
        }
        return new SamplePolicy(sampleUnitPriceCents, maxSampleQty);
    }

    public static SamplePolicy resolveRevise(
            SamplePolicy current, Long sampleUnitPriceCents, Integer maxSampleQty) {
        if (sampleUnitPriceCents == null && maxSampleQty == null) {
            return current;
        }
        if (maxSampleQty != null && maxSampleQty == 0) {
            require(
                    sampleUnitPriceCents == null || sampleUnitPriceCents == 0L,
                    WholesaleErrorCode.INVALID_SAMPLE_POLICY);
            return null;
        }
        if (sampleUnitPriceCents == null && current == null) {
            throw new BusinessException(WholesaleErrorCode.INVALID_SAMPLE_POLICY);
        }
        if (maxSampleQty == null && current == null) {
            throw new BusinessException(WholesaleErrorCode.INVALID_SAMPLE_POLICY);
        }
        long resolvedPrice = sampleUnitPriceCents != null ? sampleUnitPriceCents : current.sampleUnitPriceCents();
        int resolvedMax = maxSampleQty != null ? maxSampleQty : current.maxSampleQty();
        return new SamplePolicy(resolvedPrice, resolvedMax);
    }
}
