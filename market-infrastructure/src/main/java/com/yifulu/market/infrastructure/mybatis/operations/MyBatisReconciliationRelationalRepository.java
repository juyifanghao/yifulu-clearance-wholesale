package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.ReconciliationRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 资金流水对账报告（{@link Reconciliation}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>V1 透明基线明文存储 {@code payee_ref} 并将差异明细合并至单表 {@code mismatches_json}，
 * 消除 {@code reconciliation_mismatch} 子表与加密开销。
 */
public final class MyBatisReconciliationRelationalRepository implements ReconciliationRelationalRepository {
    private static final int MAX_SOURCE_REFERENCE_LENGTH = 300;

    private final SpringMyBatisTx tx;

    public MyBatisReconciliationRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisReconciliationRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    /** 兼容既有双参构造签名（不再对 {@code payee_ref} 或差异明细做列级加密）。 */
    public MyBatisReconciliationRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    /** 兼容既有双参构造签名（不再对 {@code payee_ref} 或差异明细做列级加密）。 */
    public MyBatisReconciliationRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<Reconciliation> findById(String reconciliationId) {
        if (reconciliationId == null || reconciliationId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = reconciliationId.strip();
        return tx.inReadSnapshot(session -> {
            ReconciliationRow row = session.getMapper(ReconciliationMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Reconciliation> findByIdAndMerchantId(String reconciliationId, String merchantId) {
        if (reconciliationId == null || reconciliationId.isBlank() || merchantId == null) {
            return Optional.empty();
        }
        String normalizedId = reconciliationId.strip();
        String normalizedMerchant = merchantId.strip();
        return tx.inReadSnapshot(session -> {
            ReconciliationRow row = session.getMapper(ReconciliationMapper.class)
                    .selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            if (row == null || !normalizedId.equals(row.id()) || !normalizedMerchant.equals(row.merchantId())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public OperationsKeysetPage<Reconciliation> listByStatusKeyset(
            ReconciliationStatus status,
            Instant cursorCreatedAt,
            String cursorId,
            int limit) {
        Objects.requireNonNull(status, "status");
        OperationsSqlErrors.requireValidCursorPair(cursorCreatedAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return tx.inReadSnapshot(session -> {
            ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
            List<ReconciliationRow> fetched = cursorCreatedAt == null
                    ? mapper.selectByStatusFirstPage(status.name(), pageSize + 1)
                    : mapper.selectByStatusNextPage(
                            status.name(),
                            OperationsSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return hydrateKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public OperationsKeysetPage<Reconciliation> listByMerchantKeyset(
            String merchantId,
            Instant cursorCreatedAt,
            String cursorId,
            int limit) {
        String normalizedMerchant = OperationsSqlErrors.normalizeOptionalScope(merchantId, "merchantId");
        OperationsSqlErrors.requireValidCursorPair(cursorCreatedAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return tx.inReadSnapshot(session -> {
            ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
            List<ReconciliationRow> fetched = cursorCreatedAt == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, pageSize + 1)
                    : mapper.selectByMerchantNextPage(
                            normalizedMerchant,
                            OperationsSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return hydrateKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public void insert(Reconciliation reconciliation) {
        Objects.requireNonNull(reconciliation, "reconciliation");
        OperationsSqlErrors.requireInitialVersion(reconciliation.version());
        String id = OperationsSqlErrors.requireNonBlank(reconciliation.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(reconciliation.ownerId(), "ownerId");
        String sourceReference = OperationsSqlErrors.requireNonBlankWithMaxLen(
                reconciliation.sourceReference(), "sourceReference", MAX_SOURCE_REFERENCE_LENGTH);
        validateCounts(reconciliation);
        String payeeRef = reconciliation.payeeRef() == null || reconciliation.payeeRef().isBlank()
                ? null
                : reconciliation.payeeRef().strip();
        String mismatchesJson = MyBatisJson.writeStringList(reconciliation.mismatches());
        try {
            tx.inWriteTransaction(session -> {
                session.getMapper(ReconciliationMapper.class).insertReconciliation(
                        id,
                        reconciliation.version(),
                        ownerId,
                        OperationsSqlErrors.normalizeOptionalId(reconciliation.merchantId()),
                        OperationsSqlErrors.toUtcDateTime(reconciliation.createdAt()),
                        sourceReference,
                        reconciliation.comparedRows(),
                        OperationsSqlErrors.toNullableUtcDateTime(reconciliation.periodStart()),
                        OperationsSqlErrors.toNullableUtcDateTime(reconciliation.periodEnd()),
                        reconciliation.channel(),
                        payeeRef,
                        reconciliation.comparedPayments(),
                        reconciliation.comparedRefunds(),
                        mismatchesJson,
                        reconciliation.status());
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    private static OperationsKeysetPage<Reconciliation> hydrateKeysetPage(
            List<ReconciliationRow> fetched,
            int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<ReconciliationRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<Reconciliation> items = pageRows.stream()
                .map(MyBatisReconciliationRelationalRepository::toDomain)
                .toList();
        Reconciliation last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.createdAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    public static Reconciliation toDomain(ReconciliationRow row) {
        return new Reconciliation(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                OperationsSqlErrors.fromUtcDateTime(row.createdAt()),
                row.sourceReference(),
                MyBatisJson.readStringList(row.mismatchesJson()),
                row.comparedRows(),
                OperationsSqlErrors.fromNullableUtcDateTime(row.periodStart()),
                OperationsSqlErrors.fromNullableUtcDateTime(row.periodEnd()),
                row.channel(),
                row.payeeRef(),
                row.comparedPayments(),
                row.comparedRefunds(),
                row.status());
    }

    private static void validateCounts(Reconciliation reconciliation) {
        if (reconciliation.comparedRows() < 0
                || reconciliation.comparedPayments() < 0
                || reconciliation.comparedRefunds() < 0) {
            throw new IllegalArgumentException("对账核对行数、支付笔数与退款笔数均不能为负数");
        }
    }
}
