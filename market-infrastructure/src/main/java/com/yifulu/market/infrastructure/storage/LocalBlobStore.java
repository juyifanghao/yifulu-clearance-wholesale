package com.yifulu.market.infrastructure.storage;
import com.yifulu.market.domain.shared.BlobPort;
import java.nio.file.*;
/** 私有文件目录不挂载到静态资源。文件访问必须先完成 Evidence 权限检查。 */
public final class LocalBlobStore implements BlobPort {
    private final Path root;
    public LocalBlobStore(Path root) {
        try {
            this.root = root.toAbsolutePath().normalize();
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
    public String store(String id, byte[] bytes) {
        String key = id + ".bin";
        try {
            Files.write(path(key), bytes, StandardOpenOption.CREATE_NEW);
            return key;
        } catch (Exception e) {
            throw new IllegalStateException("Evidence storage failed", e);
        }
    }
    public byte[] read(String key) {
        try {
            return Files.readAllBytes(path(key));
        } catch (Exception e) {
            throw new IllegalStateException("Evidence missing", e);
        }
    }
}
