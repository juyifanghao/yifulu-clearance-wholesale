package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.shared.UnitOfWork.PiiEncryptionStatus;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;

/**
 * V1–V4 关系表字段级 PII 加密状态统计与在线密钥轮换执行器。
 *
 * <p>依据 {@link FieldCipher} 密文前缀 {@code v1:<activeKeyId>:} 逐表扫描全部敏感加密列：
 * <ul>
 *   <li>{@link #status()} 返回未加密行数、陈旧密钥行数与当前活跃密钥 ID，支撑启动期
 *       {@code PII_ALLOW_PLAINTEXT_READ=false} 强门禁与 {@code /api/admin/pii-encryption} 巡检；</li>
 *   <li>{@link #reencryptBatch(int)} 按主键分批解密并绑定原始 {@code (tableName, primaryKey, columnName)} AAD
 *       以当前活跃密钥重加密，并通过旧密文 CAS 比对原地更新，避免覆盖并发业务写入。</li>
 * </ul>
 */
final class RelationalPiiRotationService {
    private static final int SENSITIVE_TABLE_COUNT = countDistinctSensitiveTables();
    private static final int MAX_PAGE_SIZE = 200;

    private final SpringMyBatisTx tx;
    private final FieldCipher fieldCipher;
    private final boolean allowPlaintextRead;

    RelationalPiiRotationService(
            SpringMyBatisTx tx,
            FieldCipher fieldCipher,
            boolean allowPlaintextRead) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.fieldCipher = Objects.requireNonNull(fieldCipher, "fieldCipher");
        this.allowPlaintextRead = allowPlaintextRead;
    }

    String activeKeyId() {
        return fieldCipher.activeKeyId();
    }

    PiiEncryptionStatus status() {
        String activePrefixPattern = buildActivePrefixPattern();
        long[] totals = tx.inReadSnapshot(session -> {
            long unencryptedTotal = 0L;
            long staleKeyTotal = 0L;
            RelationalEnginePiiMapper mapper = session.getMapper(RelationalEnginePiiMapper.class);
            for (PiiEncryptedColumn column : PiiEncryptedColumn.values()) {
                PiiStatusCountRow counts = mapper.countPiiColumnStatus(column, activePrefixPattern);
                if (counts != null) {
                    unencryptedTotal = Math.addExact(unencryptedTotal, counts.unencryptedCount());
                    staleKeyTotal = Math.addExact(staleKeyTotal, counts.staleKeyCount());
                }
            }
            return new long[]{unencryptedTotal, staleKeyTotal};
        });
        return new PiiEncryptionStatus(
                SENSITIVE_TABLE_COUNT,
                totals[0],
                totals[1],
                fieldCipher.activeKeyId(),
                allowPlaintextRead);
    }

    int reencryptBatch(int batchLimit) {
        if (batchLimit <= 0) {
            throw new IllegalArgumentException("batchLimit 必须大于 0");
        }
        String activePrefixPattern = buildActivePrefixPattern();
        int updatedTotal = 0;
        for (PiiEncryptedColumn column : PiiEncryptedColumn.values()) {
            if (updatedTotal >= batchLimit) {
                break;
            }
            int remaining = batchLimit - updatedTotal;
            updatedTotal += column.numericPk()
                    ? reencryptReconciliationMismatches(activePrefixPattern, remaining)
                    : reencryptStringPkColumn(column, activePrefixPattern, remaining);
        }
        return updatedTotal;
    }

    private int reencryptStringPkColumn(
            PiiEncryptedColumn column,
            String activePrefixPattern,
            int remainingLimit) {
        String cursorPk = "";
        int updated = 0;
        int pageSize = Math.min(Math.max(remainingLimit, 32), MAX_PAGE_SIZE);
        while (updated < remainingLimit) {
            String startCursor = cursorPk;
            int budget = remainingLimit - updated;
            BatchResult<PiiColumnRow> step = tx.inWriteTransaction(session -> {
                RelationalEnginePiiMapper mapper = session.getMapper(RelationalEnginePiiMapper.class);
                List<PiiColumnRow> batch = mapper.selectStalePiiColumnBatch(
                        column, activePrefixPattern, startCursor, pageSize);
                if (batch.isEmpty()) {
                    return new BatchResult<>(batch, 0);
                }
                int count = applyStringPkUpdates(mapper, column, batch, budget);
                return new BatchResult<>(batch, count);
            });
            if (step.rows().isEmpty()) {
                break;
            }
            updated += step.updated();
            cursorPk = step.rows().get(step.rows().size() - 1).primaryKey();
            if (step.rows().size() < pageSize) {
                break;
            }
        }
        return updated;
    }

    private int applyStringPkUpdates(
            RelationalEnginePiiMapper mapper,
            PiiEncryptedColumn column,
            List<PiiColumnRow> batch,
            int limit) {
        int updated = 0;
        for (PiiColumnRow row : batch) {
            if (updated >= limit) {
                break;
            }
            String plaintext = decryptOrAcceptPlaintext(
                    column.tableName(), row.primaryKey(), column.encColumn(), row.encryptedValue());
            String reencrypted = fieldCipher.encrypt(
                    column.tableName(), row.primaryKey(), column.encColumn(), plaintext);
            int affected = mapper.updatePiiColumnValue(
                    column, row.primaryKey(), reencrypted, row.encryptedValue());
            if (affected == 1) {
                updated++;
            }
        }
        return updated;
    }

    private int reencryptReconciliationMismatches(String activePrefixPattern, int remainingLimit) {
        long cursorId = 0L;
        int updated = 0;
        int pageSize = Math.min(Math.max(remainingLimit, 32), MAX_PAGE_SIZE);
        while (updated < remainingLimit) {
            long startCursor = cursorId;
            int budget = remainingLimit - updated;
            BatchResult<PiiMismatchColumnRow> step = tx.inWriteTransaction(session -> {
                RelationalEnginePiiMapper mapper = session.getMapper(RelationalEnginePiiMapper.class);
                List<PiiMismatchColumnRow> batch = mapper.selectStaleReconciliationMismatchBatch(
                        activePrefixPattern, startCursor, pageSize);
                if (batch.isEmpty()) {
                    return new BatchResult<>(batch, 0);
                }
                int count = applyMismatchUpdates(mapper, batch, budget);
                return new BatchResult<>(batch, count);
            });
            if (step.rows().isEmpty()) {
                break;
            }
            updated += step.updated();
            cursorId = step.rows().get(step.rows().size() - 1).rowId();
            if (step.rows().size() < pageSize) {
                break;
            }
        }
        return updated;
    }

    private record BatchResult<R>(List<R> rows, int updated) {}

    private int applyMismatchUpdates(
            RelationalEnginePiiMapper mapper,
            List<PiiMismatchColumnRow> batch,
            int limit) {
        int updated = 0;
        for (PiiMismatchColumnRow row : batch) {
            if (updated >= limit) {
                break;
            }
            String aadKey = row.reconciliationId() + ":" + row.seqNo();
            String plaintext = decryptOrAcceptPlaintext(
                    "reconciliation_mismatch", aadKey, "detail_enc", row.encryptedValue());
            String reencrypted = fieldCipher.encrypt(
                    "reconciliation_mismatch", aadKey, "detail_enc", plaintext);
            int affected = mapper.updateReconciliationMismatchCiphertext(
                    row.rowId(), reencrypted, row.encryptedValue());
            if (affected == 1) {
                updated++;
            }
        }
        return updated;
    }

    private String decryptOrAcceptPlaintext(
            String tableName, String primaryKey, String columnName, String storedValue) {
        if (hasCipherEnvelopePrefix(storedValue)) {
            return fieldCipher.decrypt(tableName, primaryKey, columnName, storedValue);
        }
        if (!allowPlaintextRead) {
            throw new IllegalStateException("禁止在 PII_ALLOW_PLAINTEXT_READ=false 时读取未加密明文列: "
                    + tableName + "." + columnName);
        }
        return storedValue;
    }

    private static boolean hasCipherEnvelopePrefix(String storedValue) {
        String versionPrefix = FieldCipher.CIPHER_VERSION + ":";
        return storedValue.startsWith(versionPrefix)
                && storedValue.indexOf(':', versionPrefix.length()) >= versionPrefix.length();
    }

    private String buildActivePrefixPattern() {
        return FieldCipher.CIPHER_VERSION + ":" + escapeLikeLiteral(fieldCipher.activeKeyId()) + ":%";
    }

    static String escapeLikeLiteral(String literal) {
        return literal.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }

    private static int countDistinctSensitiveTables() {
        var tables = new HashSet<String>();
        for (PiiEncryptedColumn column : PiiEncryptedColumn.values()) {
            tables.add(column.tableName());
        }
        return tables.size();
    }
}
