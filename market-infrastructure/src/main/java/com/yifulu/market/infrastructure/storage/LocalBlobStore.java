package com.yifulu.market.infrastructure.storage;

import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFileAttributeView;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Collections;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Set;

/**
 * 私有文件目录不挂载到静态资源。文件访问必须先完成 Evidence 权限检查。
 *
 * <p>落盘安全边界：在创建或修改目录权限前先执行 {@code Files.isSymbolicLink} 拦截符号链接，
 * 在支持 POSIX 文件属性的系统上通过 {@code LinkOption.NOFOLLOW_LINKS} 强制对根目录设定
 * {@code 0700 (rwx------)}、对新建 {@code .bin} 文件设定 {@code 0600 (rw-------)}；
 * 在 Windows NTFS 等非 POSIX 文件系统上静默跳过。生产环境 {@code private-evidence} 依赖云加密块存储 /
 * LUKS 加密磁盘 + UID {@code 10001:10001} 与 {@code 0700}/{@code 0600} 权限隔离 +
 * {@code backup_market.py} AES-256-GCM 离机加密归档（S03），不在应用层重复构建单文件加密系统。
 */
public final class LocalBlobStore implements BlobPort {
    public static final long DEFAULT_MIN_FREE_BYTES = 16L * 1024 * 1024;
    public static final Set<PosixFilePermission> DIR_POSIX_PERMS = Collections.unmodifiableSet(EnumSet.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE,
            PosixFilePermission.OWNER_EXECUTE));
    public static final Set<PosixFilePermission> FILE_POSIX_PERMS = Collections.unmodifiableSet(EnumSet.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE));

    private final Path root;
    private final long minFreeBytes;
    private final boolean posixSupported;
    private final boolean readOnlyVerification;

    public LocalBlobStore(Path root) {
        this(root, DEFAULT_MIN_FREE_BYTES);
    }

    public LocalBlobStore(Path root, long minFreeBytes) {
        this(root, minFreeBytes, false);
    }

    private LocalBlobStore(Path root, long minFreeBytes, boolean readOnlyVerification) {
        Objects.requireNonNull(root, "root");
        if (minFreeBytes < 0)
            throw new IllegalArgumentException("minFreeBytes must be >= 0");
        try {
            Path normalized = root.toAbsolutePath().normalize();
            if (Files.isSymbolicLink(normalized))
                throw new IllegalArgumentException("Symlink root rejected");
            this.root = normalized;
            this.minFreeBytes = minFreeBytes;
            this.readOnlyVerification = readOnlyVerification;
            if (readOnlyVerification) {
                if (Files.exists(this.root, LinkOption.NOFOLLOW_LINKS)
                        && !Files.isDirectory(this.root, LinkOption.NOFOLLOW_LINKS)) {
                    throw new IllegalArgumentException("Invalid evidence verification directory");
                }
                this.posixSupported = false;
            } else {
                Files.createDirectories(this.root);
                if (Files.isSymbolicLink(this.root))
                    throw new IllegalArgumentException("Symlink root rejected");
                this.posixSupported = detectPosixSupport(this.root);
                if (this.posixSupported) {
                    setPosixPermissionsNoFollow(this.root, DIR_POSIX_PERMS);
                }
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * 仅供恢复完整性校验（{@code RestoreIntegrityVerifier}）只读读取归档解压目录使用：
     * 不执行 {@code createDirectories}，不修改目录权限，且禁止调用 {@link #store(String, byte[])}。
     */
    public static LocalBlobStore forReadOnlyVerification(Path root) {
        return new LocalBlobStore(root, 0L, true);
    }

    private static boolean detectPosixSupport(Path target) {
        try {
            return Files.getFileStore(target).supportsFileAttributeView("posix")
                    && Files.getFileAttributeView(target, PosixFileAttributeView.class,
                            LinkOption.NOFOLLOW_LINKS) != null;
        } catch (Exception e) {
            return false;
        }
    }

    private static void setPosixPermissionsNoFollow(Path target, Set<PosixFilePermission> perms) throws Exception {
        if (Files.isSymbolicLink(target))
            throw new IllegalArgumentException("Symlink rejected");
        PosixFileAttributeView view = Files.getFileAttributeView(
                target, PosixFileAttributeView.class, LinkOption.NOFOLLOW_LINKS);
        if (view == null)
            throw new IllegalStateException("PosixFileAttributeView unavailable for " + target);
        view.setPermissions(perms);
    }

    public boolean isPosixSupported() {
        return posixSupported;
    }

    private Path path(String key) {
        if (Files.isSymbolicLink(root))
            throw new IllegalArgumentException("Symlink root rejected");
        if (key == null || !key.matches("file_[a-f0-9]{32}\\.bin"))
            throw new IllegalArgumentException("Invalid storage key");
        Path p = root.resolve(key);
        if (Files.isSymbolicLink(p))
            throw new IllegalArgumentException("Symlink rejected");
        return p;
    }

    @Override
    public String store(String id, byte[] bytes) {
        if (readOnlyVerification)
            throw new UnsupportedOperationException("Read-only verification LocalBlobStore forbids store()");
        String key = id + ".bin";
        try {
            Path target = path(key);
            if (posixSupported) {
                try (SeekableByteChannel ch = Files.newByteChannel(
                        target,
                        EnumSet.of(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE),
                        PosixFilePermissions.asFileAttribute(FILE_POSIX_PERMS))) {
                    ByteBuffer buf = ByteBuffer.wrap(bytes);
                    while (buf.hasRemaining()) {
                        ch.write(buf);
                    }
                }
                setPosixPermissionsNoFollow(target, FILE_POSIX_PERMS);
            } else {
                Files.write(target, bytes, StandardOpenOption.CREATE_NEW);
            }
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
    public void deleteIfExists(String key) {
        if (readOnlyVerification)
            throw new UnsupportedOperationException("Read-only verification LocalBlobStore forbids deleteIfExists()");
        try {
            Files.deleteIfExists(path(key));
        } catch (Exception ignored) {
        }
    }

    @Override
    public boolean healthy() {
        try {
            if (Files.isSymbolicLink(root)
                    || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)
                    || (!readOnlyVerification && !Files.isWritable(root)))
                return false;
            return Files.getFileStore(root).getUsableSpace() >= minFreeBytes;
        } catch (Exception e) {
            return false;
        }
    }
}
