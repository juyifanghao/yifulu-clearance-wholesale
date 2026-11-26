package com.yifulu.market.infrastructure.storage;

import com.yifulu.market.domain.shared.BlobPort;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

/** 私有文件目录不挂载到静态资源。文件访问必须先完成 Evidence 权限检查。 */
public final class LocalBlobStore implements BlobPort {
    public static final long DEFAULT_MIN_FREE_BYTES = 16L * 1024 * 1024;

    private final Path root;
    private final long minFreeBytes;

    public LocalBlobStore(Path root) {
        this(root, DEFAULT_MIN_FREE_BYTES);
    }

    public LocalBlobStore(Path root, long minFreeBytes) {
        if (minFreeBytes < 0)
            throw new IllegalArgumentException("minFreeBytes must be >= 0");
        try {
            this.root = root.toAbsolutePath().normalize();
            this.minFreeBytes = minFreeBytes;
            Files.createDirectories(this.root);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private Path path(String key) {
        if (key == null || !key.matches("file_[a-f0-9]{32}\\.bin"))
            throw new IllegalArgumentException("Invalid storage key");
        Path p = root.resolve(key);
        if (Files.isSymbolicLink(p))
            throw new IllegalArgumentException("Symlink rejected");
        return p;
    }

    @Override
    public String store(String id, byte[] bytes) {
        String key = id + ".bin";
        try {
            Files.write(path(key), bytes, StandardOpenOption.CREATE_NEW);
            return key;
        } catch (Exception e) {
            throw new IllegalStateException("Evidence storage failed", e);
        }
    }

    @Override
    public byte[] read(String key) {
        try {
            return Files.readAllBytes(path(key));
        } catch (Exception e) {
            throw new IllegalStateException("Evidence missing", e);
        }
    }

    @Override
    public boolean healthy() {
        try {
            if (Files.isSymbolicLink(root) || !Files.isDirectory(root) || !Files.isWritable(root))
                return false;
            return Files.getFileStore(root).getUsableSpace() >= minFreeBytes;
        } catch (Exception e) {
            return false;
        }
    }
}
