package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.CommandReceiptRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 写命令幂等回执（{@link CommandReceipt}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>核心防线：
 * <ul>
 *   <li>{@code result_enc} 严格绑定 {@code ("command_receipt", id, "result_enc")} AAD 加解密；</li>
 *   <li>{@link #insertIfAbsent(CommandReceipt)} 基于主键唯一约束并发抢占，仅捕获主键冲突返回 {@code false}，
 *       绝不向外泄漏原始 {@code SQLIntegrityConstraintViolationException}；</li>
 *   <li>{@link #findByIdAndOwnerId(String, String)} 在 SQL 与 Java 层双重执行严格大小写隔离校验；</li>
 *   <li>从数据库行还原既有 {@link CommandReceipt} 时复用与 {@code RecordJsonCodec} 一致的公开规范构造器反序列化路径，
 *       保持 {@code CodeHygieneArchitectureTest} 对业务层新建回执的 GUARD-05 守卫不被削弱。</li>
 * </ul>
 */
public final class MyBatisCommandReceiptRelationalRepository implements CommandReceiptRelationalRepository {
    static final String TABLE_NAME = "command_receipt";
    static final String COL_RESULT = "result_enc";
    private static final Constructor<CommandReceipt> RECEIPT_CONSTRUCTOR = resolveReceiptConstructor();

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisCommandReceiptRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<CommandReceipt> findById(String receiptId) {
        if (receiptId == null || receiptId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = receiptId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            CommandReceiptRow row = session.getMapper(CommandReceiptMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<CommandReceipt> findByIdAndOwnerId(String receiptId, String ownerId) {
        if (receiptId == null || receiptId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = receiptId.strip();
        String normalizedOwner = ownerId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            CommandReceiptRow row = session.getMapper(CommandReceiptMapper.class)
                    .selectByIdAndOwnerId(normalizedId, normalizedOwner);
            if (row == null || !normalizedId.equals(row.id()) || !normalizedOwner.equals(row.ownerId())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public boolean insertIfAbsent(CommandReceipt receipt) {
        Objects.requireNonNull(receipt, "receipt");
        OperationsSqlErrors.requireInitialVersion(receipt.version());
        String id = OperationsSqlErrors.requireNonBlank(receipt.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(receipt.ownerId(), "ownerId");
        String command = OperationsSqlErrors.requireNonBlank(receipt.command(), "command");
        String fingerprint = OperationsSqlErrors.requireNonBlank(receipt.fingerprint(), "fingerprint");
        String resultType = OperationsSqlErrors.requireNonBlank(receipt.resultType(), "resultType");
        String resultJson = Objects.requireNonNull(receipt.resultJson(), "resultJson");
        String resultEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_RESULT, resultJson);
        if (OperationsWriteTx.hasActiveWriteSession(sessionFactory)) {
            return insertIfAbsentInSession(
                    OperationsWriteTx.requireActiveWriteSession(sessionFactory),
                    id, receipt, ownerId, command, fingerprint, resultType, resultEnc);
        }
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                boolean inserted = insertIfAbsentInSession(
                        session, id, receipt, ownerId, command, fingerprint, resultType, resultEnc);
                if (inserted) {
                    session.commit();
                } else {
                    session.rollback(true);
                }
                return inserted;
            } catch (RuntimeException ex) {
                session.rollback(true);
                throw OperationsSqlErrors.translate(ex, CommonErrorCode.IDEMPOTENCY_CONFLICT, List.of());
            }
        }
    }

    @Override
    public void updateWithOptimisticLock(CommandReceipt receipt, long expectedVersion) {
        Objects.requireNonNull(receipt, "receipt");
        OperationsSqlErrors.requireNextVersion(receipt.version(), expectedVersion);
        String id = OperationsSqlErrors.requireNonBlank(receipt.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(receipt.ownerId(), "ownerId");
        String resultType = OperationsSqlErrors.requireNonBlank(receipt.resultType(), "resultType");
        String resultJson = Objects.requireNonNull(receipt.resultJson(), "resultJson");
        String resultEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_RESULT, resultJson);
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                int updated = session.getMapper(CommandReceiptMapper.class)
                        .updateOptimistic(id, ownerId, resultType, resultEnc, expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    @Override
    public OperationsKeysetPage<CommandReceipt> listByOwnerKeyset(
            String ownerId,
            Instant cursorCreatedAt,
            String cursorId,
            int limit) {
        String normalizedOwner = OperationsSqlErrors.requireNonBlank(ownerId, "ownerId");
        OperationsSqlErrors.requireValidCursorPair(cursorCreatedAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            CommandReceiptMapper mapper = session.getMapper(CommandReceiptMapper.class);
            List<CommandReceiptRow> fetched = cursorCreatedAt == null
                    ? mapper.selectByOwnerFirstPage(normalizedOwner, pageSize + 1)
                    : mapper.selectByOwnerNextPage(
                            normalizedOwner,
                            OperationsSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return toKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public int deleteCreatedBefore(Instant cutoff, int limit) {
        Objects.requireNonNull(cutoff, "cutoff");
        int maxRows = OperationsSqlErrors.requirePageLimit(limit);
        try {
            return OperationsWriteTx.inWriteUnit(sessionFactory, session -> session
                    .getMapper(CommandReceiptMapper.class)
                    .deleteCreatedBefore(OperationsSqlErrors.toUtcDateTime(cutoff), maxRows));
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    private boolean insertIfAbsentInSession(
            SqlSession session,
            String id,
            CommandReceipt receipt,
            String ownerId,
            String command,
            String fingerprint,
            String resultType,
            String resultEnc) {
        try {
            session.getMapper(CommandReceiptMapper.class).insertReceipt(
                    id,
                    receipt.version(),
                    ownerId,
                    command,
                    fingerprint,
                    resultType,
                    resultEnc,
                    OperationsSqlErrors.toUtcDateTime(receipt.createdAt()));
            return true;
        } catch (RuntimeException ex) {
            if (OperationsSqlErrors.isDuplicateKey(ex)) {
                return false;
            }
            throw OperationsSqlErrors.translate(ex, CommonErrorCode.IDEMPOTENCY_CONFLICT, List.of());
        }
    }

    private OperationsKeysetPage<CommandReceipt> toKeysetPage(List<CommandReceiptRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<CommandReceiptRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<CommandReceipt> items = pageRows.stream().map(this::toDomain).toList();
        CommandReceipt last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.createdAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    private CommandReceipt toDomain(CommandReceiptRow row) {
        String resultJson = cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_RESULT, row.resultEnc());
        return rehydrateReceipt(
                row.id(),
                row.version(),
                row.ownerId(),
                row.command(),
                row.fingerprint(),
                row.resultType(),
                resultJson,
                OperationsSqlErrors.fromUtcDateTime(row.createdAt()));
    }

    private static CommandReceipt rehydrateReceipt(
            String id,
            long version,
            String ownerId,
            String command,
            String fingerprint,
            String resultType,
            String resultJson,
            Instant createdAt) {
        try {
            return RECEIPT_CONSTRUCTOR.newInstance(
                    id, version, ownerId, command, fingerprint, resultType, resultJson, createdAt);
        } catch (ReflectiveOperationException ex) {
            Throwable cause = ex instanceof InvocationTargetException ite && ite.getCause() != null
                    ? ite.getCause()
                    : ex;
            if (cause instanceof RuntimeException runtime) {
                throw runtime;
            }
            throw new IllegalStateException("从持久化行还原 CommandReceipt 聚合失败", cause);
        }
    }

    private static Constructor<CommandReceipt> resolveReceiptConstructor() {
        try {
            return CommandReceipt.class.getConstructor(
                    String.class,
                    long.class,
                    String.class,
                    String.class,
                    String.class,
                    String.class,
                    String.class,
                    Instant.class);
        } catch (NoSuchMethodException ex) {
            throw new IllegalStateException("CommandReceipt 公开规范构造器签名不匹配", ex);
        }
    }
}
