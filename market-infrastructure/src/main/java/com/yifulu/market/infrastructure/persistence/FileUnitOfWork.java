package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.nio.file.*;
import java.nio.channels.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
/** 本地验收用持久化：进程锁 + 整体事务快照 + fsync + 原子替换。不可用于多实例生产。 */
public final class FileUnitOfWork extends MemoryUnitOfWork {
    private final Path file;
    private final Codec codec;
    private volatile FileChannel lockChannel;
    private volatile FileLock lock;
    @SuppressWarnings("unchecked")
    public FileUnitOfWork(Path file, Codec codec) {
        try {
            this.file = file.toAbsolutePath();
            this.codec = codec;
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
                if (schemaVersion < 1 || schemaVersion > AggregateTypes.PAYLOAD_SCHEMA_VERSION)
                    throw new IllegalStateException("Unsupported local schema");
                for (Object row : (List<?>) root.get("aggregates")) {
                    Map<String, Object> record = (Map<String, Object>) row;
                    Class<? extends Aggregate> type = AggregateTypes.type((String) record.get("type"));
                    Aggregate a = codec.convertSnapshot(record.get("value"), type);
                    data.put(type.getSimpleName() + ":" + a.id(), a);
                }
                ((Map<String, Object>) root.get("claims")).forEach((k, v) -> claims.put(k, (String) v));
            }
        } catch (Exception e) {
            try {
                if (lock != null)
                    lock.release();
                if (lockChannel != null)
                    lockChannel.close();
            } catch (Exception close) {
                e.addSuppressed(close);
            }
            throw new IllegalStateException("Cannot open local database (never auto-reset corrupt data)", e);
        }
    }
    @Override
    protected void commit(Map<String, Aggregate> next, Map<String, String> nextClaims) {
        try {
            var rows = next.values().stream().sorted(Comparator.comparing(a -> a.getClass().getSimpleName() + a.id()))
                    .map(a -> Map.of("type", a.getClass().getSimpleName(), "value", a)).toList();
            byte[] bytes = codec.encode(Map.of("schemaVersion", AggregateTypes.PAYLOAD_SCHEMA_VERSION, "aggregates",
                    rows, "claims", nextClaims)).getBytes(StandardCharsets.UTF_8);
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
            super.commit(next, nextClaims);
        } catch (Exception e) {
            throw new IllegalStateException("Local transaction commit failed", e);
        }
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
