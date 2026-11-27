package com.yifulu.market.domain.shared;
import java.util.function.Function;
/** 一个命令的聚合、库存、回执、审计和 Outbox 必须原子提交。禁止事务内调用外部支付。 */
public interface UnitOfWork extends AutoCloseable {
    record PiiEncryptionStatus(
            int sensitiveTypeCount,
            long unencryptedCount,
            long staleKeyCount,
            String activeKeyId,
            boolean allowPlaintextRead) {
        public boolean fullyEncrypted() {
            return unencryptedCount == 0 && staleKeyCount == 0;
        }
    }

    <T> T transact(Function<Repository, T> work);
    default <T> T readOnly(Function<ReadRepository, T> work) {
        return transact(work::apply);
    }
    default boolean healthy() {
        return true;
    }
    default int reencryptSensitiveAggregates(int batchLimit) {
        return 0;
    }
    default String activeEncryptionKeyId() {
        return "none";
    }
    default PiiEncryptionStatus piiEncryptionStatus() {
        return new PiiEncryptionStatus(0, 0L, 0L, activeEncryptionKeyId(), true);
    }
    default void close() {
    }
}
