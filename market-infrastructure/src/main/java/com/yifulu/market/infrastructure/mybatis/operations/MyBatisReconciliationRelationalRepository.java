package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.ReconciliationRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 资金流水对账报告（{@link Reconciliation}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>核心防线：
 * <ul>
 *   <li>主表与差异明细子表原子写入，读取全部在单次 {@code REPEATABLE_READ} 快照中完成；</li>
 *   <li>{@code payee_ref_enc} 绑定 {@code ("reconciliation", id, "payee_ref_enc")} AAD 并生成 {@code payee_ref_bidx}；</li>
 *   <li>每条差异明细 {@code detail_enc} 绑定 {@code ("reconciliation_mismatch", reconciliationId + ":" + seqNo, "detail_enc")} 精确行级 AAD；</li>
 *   <li>子表仅无锁快照读（列表查询采用批量 {@code IN} 消除 N+1），杜绝间隙锁死锁。</li>
 * </ul>
 */
public final class MyBatisReconciliationRelationalRepository implements ReconciliationRelationalRepository {
    static final String TABLE_NAME = "reconciliation";
    static final String MISMATCH_TABLE_NAME = "reconciliation_mismatch";
    static final String COL_PAYEE_REF = "payee_ref_enc";
    static final String COL_MISMATCH_DETAIL = "detail_enc";
    private static final int MAX_SOURCE_REFERENCE_LENGTH = 200;

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisReconciliationRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<Reconciliation> findById(String reconciliationId) {
        if (reconciliationId == null || reconciliationId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = reconciliationId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
            ReconciliationRow row = mapper.selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            List<ReconciliationMismatchRow> mismatchRows = mapper.selectMismatchesByReconciliationId(row.id());
            return Optional.of(toDomain(row, mismatchRows));
        });
    }

    @Override
    public Optional<Reconciliation> findByIdAndMerchantId(String reconciliationId, String merchantId) {
        if (reconciliationId == null || reconciliationId.isBlank() || merchantId == null) {
            return Optional.empty();
        }
        String normalizedId = reconciliationId.strip();
        String normalizedMerchant = merchantId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
            ReconciliationRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            if (row == null || !normalizedId.equals(row.id()) || !normalizedMerchant.equals(row.merchantId())) {
                return Optional.empty();
            }
            List<ReconciliationMismatchRow> mismatchRows = mapper.selectMismatchesByReconciliationId(row.id());
            return Optional.of(toDomain(row, mismatchRows));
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
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
            List<ReconciliationRow> fetched = cursorCreatedAt == null
                    ? mapper.selectByStatusFirstPage(status.name(), pageSize + 1)
                    : mapper.selectByStatusNextPage(
                            status.name(),
                            OperationsSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return hydrateKeysetPage(mapper, fetched, pageSize);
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
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
            List<ReconciliationRow> fetched = cursorCreatedAt == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, pageSize + 1)
                    : mapper.selectByMerchantNextPage(
                            normalizedMerchant,
                            OperationsSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return hydrateKeysetPage(mapper, fetched, pageSize);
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
        EncryptedPayeeRef payee = encryptPayeeRef(id, reconciliation.payeeRef());
        List<String> encryptedDetails = encryptMismatchDetails(id, reconciliation.mismatches());
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                ReconciliationMapper mapper = session.getMapper(ReconciliationMapper.class);
                mapper.insertReconciliation(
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
                        payee.ciphertext(),
                        payee.blindIndex(),
                        reconciliation.comparedPayments(),
                        reconciliation.comparedRefunds(),
                        reconciliation.status());
                for (int seqNo = 0; seqNo < encryptedDetails.size(); seqNo++) {
                    mapper.insertMismatch(id, seqNo, encryptedDetails.get(seqNo));
                }
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    private OperationsKeysetPage<Reconciliation> hydrateKeysetPage(
            ReconciliationMapper mapper,
            List<ReconciliationRow> fetched,
            int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<ReconciliationRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        Map<String, List<ReconciliationMismatchRow>> mismatchesByReport = loadMismatchesBatch(mapper, pageRows);
        var items = new ArrayList<Reconciliation>(pageRows.size());
        for (ReconciliationRow row : pageRows) {
            items.add(toDomain(row, mismatchesByReport.getOrDefault(row.id(), List.of())));
        }
        Reconciliation last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.createdAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    private static Map<String, List<ReconciliationMismatchRow>> loadMismatchesBatch(
            ReconciliationMapper mapper,
            List<ReconciliationRow> pageRows) {
        List<String> reportIds = pageRows.stream().map(ReconciliationRow::id).toList();
        List<ReconciliationMismatchRow> allMismatches = mapper.selectMismatchesByReconciliationIds(reportIds);
        var grouped = new LinkedHashMap<String, List<ReconciliationMismatchRow>>();
        for (ReconciliationMismatchRow mismatchRow : allMismatches) {
            grouped.computeIfAbsent(mismatchRow.reconciliationId(), ignored -> new ArrayList<>())
                    .add(mismatchRow);
        }
        return grouped;
    }

    private EncryptedPayeeRef encryptPayeeRef(String reconciliationId, String payeeRef) {
        if (payeeRef == null || payeeRef.isBlank()) {
            return new EncryptedPayeeRef(null, null);
        }
        FieldCryptoSupport.EncryptedField encrypted = cryptoSupport.encryptWithBlindIndex(
                TABLE_NAME, reconciliationId, COL_PAYEE_REF, BlindIndexScope.PAYEE_REF, payeeRef.strip());
        return new EncryptedPayeeRef(encrypted.ciphertext(), encrypted.blindIndex());
    }

    private List<String> encryptMismatchDetails(String reconciliationId, List<String> mismatches) {
        var encrypted = new ArrayList<String>(mismatches.size());
        for (int seqNo = 0; seqNo < mismatches.size(); seqNo++) {
            String detail = Objects.requireNonNull(mismatches.get(seqNo), "mismatch detail");
            encrypted.add(cryptoSupport.encryptField(
                    MISMATCH_TABLE_NAME, mismatchAadKey(reconciliationId, seqNo), COL_MISMATCH_DETAIL, detail));
        }
        return encrypted;
    }

    private Reconciliation toDomain(ReconciliationRow row, List<ReconciliationMismatchRow> mismatchRows) {
        String id = row.id();
        String payeeRef = cryptoSupport.decryptNullableField(TABLE_NAME, id, COL_PAYEE_REF, row.payeeRefEnc());
        var mismatches = new ArrayList<String>(mismatchRows.size());
        for (ReconciliationMismatchRow mismatchRow : mismatchRows) {
            String detail = cryptoSupport.decryptField(
                    MISMATCH_TABLE_NAME,
                    mismatchAadKey(id, mismatchRow.seqNo()),
                    COL_MISMATCH_DETAIL,
                    mismatchRow.detailEnc());
            mismatches.add(detail);
        }
        return new Reconciliation(
                id,
                row.version(),
                row.ownerId(),
                row.merchantId(),
                OperationsSqlErrors.fromUtcDateTime(row.createdAt()),
                row.sourceReference(),
                mismatches,
                row.comparedRows(),
                OperationsSqlErrors.fromNullableUtcDateTime(row.periodStart()),
                OperationsSqlErrors.fromNullableUtcDateTime(row.periodEnd()),
                row.channel(),
                payeeRef,
                row.comparedPayments(),
                row.comparedRefunds(),
                row.status());
    }

    static String mismatchAadKey(String reconciliationId, int seqNo) {
        return reconciliationId + ":" + seqNo;
    }

    private static void validateCounts(Reconciliation reconciliation) {
        if (reconciliation.comparedRows() < 0
                || reconciliation.comparedPayments() < 0
                || reconciliation.comparedRefunds() < 0) {
            throw new IllegalArgumentException("对账核对行数、支付笔数与退款笔数均不能为负数");
        }
    }

    private record EncryptedPayeeRef(String ciphertext, String blindIndex) {}
}
