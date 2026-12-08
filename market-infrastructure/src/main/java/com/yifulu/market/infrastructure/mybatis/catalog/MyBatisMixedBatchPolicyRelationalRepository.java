package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.wholesale.adapter.repository.MixedBatchPolicyRelationalRepository;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.MixedBatchPolicyMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;

/** 批发混批策略关系型 MyBatis 仓储实现。 */
public final class MyBatisMixedBatchPolicyRelationalRepository implements MixedBatchPolicyRelationalRepository {
    private final MixedBatchPolicyMapper mapper;

    public MyBatisMixedBatchPolicyRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(MixedBatchPolicyMapper.class);
    }

    @Override
    public Optional<MixedBatchPolicy> findById(String id) {
        String normalizedId = Checks.text(id, "POLICY_ID", 80);
        MixedBatchPolicyRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public Optional<MixedBatchPolicy> findByIdAndMerchantId(String id, String merchantId) {
        String normalizedId = Checks.text(id, "POLICY_ID", 80);
        String normalizedMerchant = Checks.text(merchantId, "MERCHANT_ID", 80);
        MixedBatchPolicyRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public MixedBatchPolicy insert(MixedBatchPolicy policy) {
        Objects.requireNonNull(policy, "policy");
        String normalizedQuantityUnit = UtcDateTimeCodec.nonNullString(policy.quantityUnit());
        mapper.insertPolicy(
                policy.id(),
                policy.version(),
                policy.merchantId(),
                policy.thresholdType(),
                policy.minimum(),
                UtcDateTimeCodec.toTinyInt(policy.waiveSkuMinimum()),
                normalizedQuantityUnit,
                UtcDateTimeCodec.toTinyInt(policy.enabled()));
        return new MixedBatchPolicy(
                policy.id(),
                policy.version(),
                policy.merchantId(),
                policy.thresholdType(),
                policy.minimum(),
                policy.waiveSkuMinimum(),
                normalizedQuantityUnit,
                policy.enabled());
    }

    @Override
    public MixedBatchPolicy updateWithOptimisticLock(MixedBatchPolicy policy, long expectedVersion) {
        Objects.requireNonNull(policy, "policy");
        int updated = mapper.updatePolicyOptimistic(
                policy.id(),
                policy.thresholdType(),
                policy.minimum(),
                UtcDateTimeCodec.toTinyInt(policy.waiveSkuMinimum()),
                UtcDateTimeCodec.nonNullString(policy.quantityUnit()),
                UtcDateTimeCodec.toTinyInt(policy.enabled()),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        return new MixedBatchPolicy(
                policy.id(),
                expectedVersion + 1,
                policy.merchantId(),
                policy.thresholdType(),
                policy.minimum(),
                policy.waiveSkuMinimum(),
                UtcDateTimeCodec.nonNullString(policy.quantityUnit()),
                policy.enabled());
    }

    private static MixedBatchPolicy toDomain(MixedBatchPolicyRow row) {
        return new MixedBatchPolicy(
                row.id(),
                row.version(),
                row.merchantId(),
                row.thresholdType(),
                row.minimumValue(),
                row.waiveSkuMinimum(),
                UtcDateTimeCodec.nonNullString(row.quantityUnit()),
                row.enabled());
    }
}
