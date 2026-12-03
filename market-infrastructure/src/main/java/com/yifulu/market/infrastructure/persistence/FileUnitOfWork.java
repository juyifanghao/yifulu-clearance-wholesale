package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Codec;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.nio.charset.StandardCharsets;

/** 本地验收用持久化：进程锁 + 敏感聚合 AES-256-GCM 信封加密 + 整体事务快照 + fsync + 原子替换。不可用于多实例生产。 */
public final class FileUnitOfWork extends MemoryUnitOfWork {
    // Schema 3 writers omit verified red invoice amounts and the last shipping report when rewriting a snapshot.
    private static final int FILE_SCHEMA_VERSION = 4;
    private final Path file;
    private final Codec codec;
    private final AggregateEnvelopeCipher cipher;
    private final Map<String, Object> rawValues = new HashMap<>();
    private volatile FileChannel lockChannel;
    private volatile FileLock lock;

    public FileUnitOfWork(Path file, Codec codec) {
        this(file, codec, AggregateEnvelopeCipher.defaultDevCipher(codec));
    }

    @SuppressWarnings("unchecked")
    public FileUnitOfWork(Path file, Codec codec, AggregateEnvelopeCipher cipher) {
        try {
            this.file = file.toAbsolutePath();
            this.codec = Objects.requireNonNull(codec, "codec");
            this.cipher = Objects.requireNonNull(cipher, "cipher");
            Files.createDirectories(this.file.getParent());
            if (Files.isSymbolicLink(this.file))
                throw new IllegalArgumentException("Symlink database rejected");
            lockChannel = FileChannel.open(Path.of(this.file + ".lock"), StandardOpenOption.CREATE,
                    StandardOpenOption.WRITE);
            lock = lockChannel.tryLock();
            if (lock == null)
                throw new IllegalStateException("Database already in use");
            if (Files.exists(this.file)) {
                if (Files.size(this.file) > 64_000_000)
                    throw new IllegalStateException("Demo database size limit");
                Map<String, Object> root = (Map<String, Object>) codec.parse(Files.readString(this.file));
                int schemaVersion = Integer.parseInt(root.get("schemaVersion").toString());
                if (schemaVersion < 1 || schemaVersion > FILE_SCHEMA_VERSION)
                    throw new IllegalStateException("Unsupported local schema");
                long maxUpdatedAt = 0L;
                for (Object row : (List<?>) root.get("aggregates")) {
                    Map<String, Object> record = (Map<String, Object>) row;
                    String typeName = (String) record.get("type");
                    Class<? extends Aggregate> type = AggregateTypes.type(typeName);
                    String recordId = record.get("id") instanceof String s ? s : null;
                    Object rawVal = record.get("value");
                    Object plainObj = cipher.decryptValueIfNeeded(typeName, recordId, rawVal);
                    Aggregate a = codec.convertSnapshot(plainObj, type);
                    if (recordId != null && !recordId.equals(a.id()))
                        throw new IllegalStateException(AggregateEnvelopeCipher.FAILURE_CODE);
                    String key = typeName + ":" + a.id();
                    long rowUpdatedAt = record.get("updatedAtMs") instanceof Number n ? n.longValue() : 0L;
                    data.put(key, a);
                    rawValues.put(key, rawVal);
                    updatedAt.put(key, rowUpdatedAt);
                    if (rowUpdatedAt > maxUpdatedAt)
                        maxUpdatedAt = rowUpdatedAt;
                }
                advanceUpdatedSeqFloor(maxUpdatedAt);
                ((Map<String, Object>) root.get("claims")).forEach((k, v) -> claims.put(k, (String) v));
            }
        } catch (Exception initializationFailure) {
            try {
                if (lock != null && lock.isValid())
                    lock.release();
                if (lockChannel != null && lockChannel.isOpen())
                    lockChannel.close();
            } catch (Exception close) {
                initializationFailure.addSuppressed(close);
            }
            if (initializationFailure instanceof IllegalStateException ise
                    && (AggregateEnvelopeCipher.FAILURE_CODE.equals(ise.getMessage())
                            || AggregateEnvelopeCipher.PLAINTEXT_FORBIDDEN_CODE.equals(ise.getMessage()))) {
                throw ise;
            }
            throw new IllegalStateException("Cannot open local database (never auto-reset corrupt data)",
                    initializationFailure);
        }
    }

    @Override
    protected void commit(Map<String, Aggregate> next, Map<String, String> nextClaims,
            Map<String, Long> nextUpdatedAt) {
        // An authorized historical replay must not rewrite the file or advance its writer format.
        if (data.equals(next) && claims.equals(nextClaims) && updatedAt.equals(nextUpdatedAt))
            return;
        try {
            var nextRaw = new HashMap<String, Object>(next.size());
            var rows = new ArrayList<Map<String, Object>>(next.size());
            var sortedAggs = next.values().stream()
                    .sorted(Comparator.comparing(a -> AggregateTypes.name(a.getClass()) + ":" + a.id()))
                    .toList();
            for (Aggregate snapshotAggregate : sortedAggs) {
                String typeName = AggregateTypes.name(snapshotAggregate.getClass());
                String key = typeName + ":" + snapshotAggregate.id();
                Aggregate prev = data.get(key);
                Object storedVal;
                if (Objects.equals(prev, snapshotAggregate) && rawValues.containsKey(key)) {
                    storedVal = rawValues.get(key);
                } else if (cipher.isSensitiveType(typeName)) {
                    storedVal = cipher.encryptToMap(typeName, snapshotAggregate.id(), codec.encode(snapshotAggregate));
                } else {
                    storedVal = snapshotAggregate;
                }
                nextRaw.put(key, storedVal);
                var row = new LinkedHashMap<String, Object>(4);
                row.put("type", typeName);
                row.put("id", snapshotAggregate.id());
                row.put("updatedAtMs", nextUpdatedAt.getOrDefault(key, 0L));
                row.put("value", storedVal);
                rows.add(row);
            }
            writeSnapshotAtomically(rows, nextClaims);
            rawValues.clear();
            rawValues.putAll(nextRaw);
            super.commit(next, nextClaims, nextUpdatedAt);
        } catch (Exception e) {
            throw new IllegalStateException("Local transaction commit failed", e);
        }
    }

    @Override
    public String activeEncryptionKeyId() {
        return cipher.activeKeyId();
    }

    @Override
    public synchronized PiiEncryptionStatus piiEncryptionStatus() {
        long unencrypted = 0L;
        long staleKey = 0L;
        for (Aggregate a : data.values()) {
            String typeName = AggregateTypes.name(a.getClass());
            if (!cipher.isSensitiveType(typeName)) {
                continue;
            }
            Object storedVal = rawValues.get(typeName + ":" + a.id());
            String kid = cipher.validEnvelopeKeyId(storedVal);
            if (kid == null) {
                unencrypted++;
            } else if (!cipher.activeKeyId().equals(kid)) {
                staleKey++;
            }
        }
        return new PiiEncryptionStatus(
                AggregateEnvelopeCipher.SENSITIVE_TYPES.size(),
                unencrypted,
                staleKey,
                cipher.activeKeyId(),
                cipher.allowPlaintextRead());
    }

    @Override
    public synchronized int reencryptSensitiveAggregates(int batchLimit) {
        if (batchLimit <= 0)
            throw new IllegalArgumentException("batchLimit must be > 0");
        if (!healthy())
            throw new IllegalStateException("Local database is closed");
        var nextRaw = new HashMap<>(rawValues);
        var rows = new ArrayList<Map<String, Object>>(data.size());
        var sortedAggs = data.values().stream()
                .sorted(Comparator.comparing(a -> AggregateTypes.name(a.getClass()) + ":" + a.id()))
                .toList();
        int updated = 0;
        for (Aggregate rotationCandidate : sortedAggs) {
            String typeName = AggregateTypes.name(rotationCandidate.getClass());
            String key = typeName + ":" + rotationCandidate.id();
            Object storedVal = nextRaw.get(key);
            if (updated < batchLimit && cipher.isSensitiveType(typeName) && cipher.needsReencryptionValue(storedVal)) {
                storedVal = cipher.encryptToMap(typeName, rotationCandidate.id(), codec.encode(rotationCandidate));
                nextRaw.put(key, storedVal);
                updated++;
            } else if (storedVal == null) {
                storedVal = cipher.isSensitiveType(typeName)
                        ? cipher.encryptToMap(typeName, rotationCandidate.id(), codec.encode(rotationCandidate))
                        : rotationCandidate;
                nextRaw.put(key, storedVal);
            }
            var row = new LinkedHashMap<String, Object>(4);
            row.put("type", typeName);
            row.put("id", rotationCandidate.id());
            row.put("updatedAtMs", updatedAt.getOrDefault(key, 0L));
            row.put("value", storedVal);
            rows.add(row);
        }
        if (updated > 0) {
            try {
                writeSnapshotAtomically(rows, claims);
                rawValues.clear();
                rawValues.putAll(nextRaw);
            } catch (Exception e) {
                throw new IllegalStateException("Local re-encryption commit failed", e);
            }
        }
        return updated;
    }

    private void writeSnapshotAtomically(List<Map<String, Object>> rows, Map<String, String> claimsMap)
            throws Exception {
        byte[] bytes = codec.encode(Map.of(
                "schemaVersion", FILE_SCHEMA_VERSION,
                "aggregates", rows,
                "claims", claimsMap)).getBytes(StandardCharsets.UTF_8);
        if (bytes.length > 64_000_000)
            throw new IllegalStateException("Demo database size limit");
        Path tmp = Path.of(file + ".tmp");
        try (var out = FileChannel.open(tmp, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING,
                StandardOpenOption.WRITE)) {
            var buffer = java.nio.ByteBuffer.wrap(bytes);
            while (buffer.hasRemaining())
                out.write(buffer);
            out.force(true);
        }
        Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }

    @Override
    public boolean healthy() {
        try {
            FileLock currentLock = lock;
            FileChannel currentChannel = lockChannel;
            return currentLock != null && currentLock.isValid() && currentChannel != null && currentChannel.isOpen()
                    && Files.isDirectory(file.getParent()) && Files.isWritable(file.getParent());
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public synchronized void close() {
        try {
            if (lock != null && lock.isValid())
                lock.release();
            if (lockChannel != null && lockChannel.isOpen())
                lockChannel.close();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
