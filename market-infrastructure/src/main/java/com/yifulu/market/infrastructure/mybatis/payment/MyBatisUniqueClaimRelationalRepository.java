package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.domain.shared.adapter.repository.UniqueClaimRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 通用跨聚合业务唯一占位（{@code unique_claim}）受控原生 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>核心防线：
 * <ul>
 *   <li>抢占冲突时以 {@code FOR SHARE} 当前读穿透 {@code REPEATABLE_READ} 读视图，
 *       仅在 {@code (namespace, claimKey, ownerId)} 大小写完全一致时幂等返回，其余一律抛
 *       {@code CommonErrorCode.UNIQUE_CLAIM_CONFLICT}；</li>
 *   <li>释放占位先按主键 {@code FOR UPDATE} 精确核验大小写再按主键点删，杜绝二级索引空删引发的间隙锁死锁。</li>
 * </ul>
 */
public final class MyBatisUniqueClaimRelationalRepository implements UniqueClaimRelationalRepository {
    private static final List<String> UNIQUE_CLAIM_HINTS = List.of("unique_claim", "primary");

    private final SqlSessionFactory sessionFactory;

    public MyBatisUniqueClaimRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public boolean acquire(String namespace, String claimKey, String ownerId, Instant createdAt) {
        String ns = PaymentSqlErrors.requireNonBlank(namespace, "namespace");
        String key = PaymentSqlErrors.requireNonBlank(claimKey, "claimKey");
        String owner = PaymentSqlErrors.requireNonBlank(ownerId, "ownerId");
        Objects.requireNonNull(createdAt, "createdAt");
        try {
            return PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                UniqueClaimMapper mapper = session.getMapper(UniqueClaimMapper.class);
                try {
                    mapper.insertUniqueClaim(ns, key, owner, PaymentSqlErrors.toUtcDateTime(createdAt));
                    return Boolean.TRUE;
                } catch (RuntimeException ex) {
                    if (!PaymentSqlErrors.isDuplicateKey(ex)) {
                        throw ex;
                    }
                    UniqueClaimRow existing = mapper.selectByPrimaryKeyForShare(ns, key);
                    if (existing != null
                            && ns.equals(existing.claimNamespace())
                            && key.equals(existing.claimKey())
                            && owner.equals(existing.ownerId())) {
                        return Boolean.FALSE;
                    }
                    throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                }
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(ex, CommonErrorCode.UNIQUE_CLAIM_CONFLICT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public Optional<String> findOwner(String namespace, String claimKey) {
        String ns = PaymentSqlErrors.normalizeNullable(namespace);
        String key = PaymentSqlErrors.normalizeNullable(claimKey);
        if (ns == null || key == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            UniqueClaimRow row = session.getMapper(UniqueClaimMapper.class).selectByPrimaryKey(ns, key);
            if (row == null || !ns.equals(row.claimNamespace()) || !key.equals(row.claimKey())) {
                return Optional.empty();
            }
            return Optional.of(row.ownerId());
        });
    }

    @Override
    public List<String> listKeysByOwner(String namespace, String ownerId) {
        String ns = PaymentSqlErrors.normalizeNullable(namespace);
        String owner = PaymentSqlErrors.normalizeNullable(ownerId);
        if (ns == null || owner == null) {
            return List.of();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            List<UniqueClaimOwnerRow> rows = session.getMapper(UniqueClaimMapper.class).selectByOwner(ns, owner);
            var keys = new ArrayList<String>(rows.size());
            for (UniqueClaimOwnerRow row : rows) {
                if (ns.equals(row.claimNamespace()) && owner.equals(row.ownerId())) {
                    keys.add(row.claimKey());
                }
            }
            return List.copyOf(keys);
        });
    }

    @Override
    public boolean releaseByPrimaryKey(String namespace, String claimKey, String expectedOwnerId) {
        String ns = PaymentSqlErrors.requireNonBlank(namespace, "namespace");
        String key = PaymentSqlErrors.requireNonBlank(claimKey, "claimKey");
        String owner = PaymentSqlErrors.requireNonBlank(expectedOwnerId, "expectedOwnerId");
        try {
            return PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                UniqueClaimMapper mapper = session.getMapper(UniqueClaimMapper.class);
                UniqueClaimRow existing = mapper.selectByPrimaryKeyForUpdate(ns, key);
                if (existing == null
                        || !ns.equals(existing.claimNamespace())
                        || !key.equals(existing.claimKey())
                        || !owner.equals(existing.ownerId())) {
                    return Boolean.FALSE;
                }
                return mapper.deleteByPrimaryKeyAndOwner(ns, key, owner) == 1;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_CLAIM_HINTS);
        }
    }
}
