package com.yifulu.market.infrastructure.storage;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectKeyGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.FileAttribute;
import java.nio.file.attribute.PosixFileAttributeView;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumSet;
import java.util.Map;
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
public final class LocalBlobStore implements ObjectStorageAccessPort {
    public static final long DEFAULT_MIN_FREE_BYTES = 16L * 1024 * 1024;
    public static final long DEFAULT_MAX_OBJECT_BYTES = 10L * 1024 * 1024;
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
    private final FileOperations files;
    private final DiagnosticLogPort diagnosticLog;

    static class FileOperations {
        void writeAndForce(FileChannel channel, byte[] bytes) throws IOException {
            ByteBuffer buffer = ByteBuffer.wrap(bytes);
            while (buffer.hasRemaining()) {
                channel.write(buffer);
            }
            channel.force(true);
        }

        void deleteIfExists(Path file) throws IOException {
            Files.deleteIfExists(file);
        }
    }

    public LocalBlobStore(Path root) {
        this(root, DEFAULT_MIN_FREE_BYTES, DiagnosticLogPort.NOOP);
    }

    public LocalBlobStore(Path root, long minFreeBytes) {
        this(root, minFreeBytes, DiagnosticLogPort.NOOP);
    }

    public LocalBlobStore(Path root, long minFreeBytes, DiagnosticLogPort diagnosticLog) {
        this(root, minFreeBytes, false, new FileOperations(), diagnosticLog);
    }

    LocalBlobStore(Path root, long minFreeBytes, FileOperations files) {
        this(root, minFreeBytes, false, files, DiagnosticLogPort.NOOP);
    }

    LocalBlobStore(Path root, long minFreeBytes, FileOperations files, DiagnosticLogPort diagnosticLog) {
        this(root, minFreeBytes, false, files, diagnosticLog);
    }

    private LocalBlobStore(
            Path root,
            long minFreeBytes,
            boolean readOnlyVerification,
            FileOperations files,
            DiagnosticLogPort diagnosticLog) {
        this.files = Objects.requireNonNull(files, "files");
        this.diagnosticLog = diagnosticLog == null ? DiagnosticLogPort.NOOP : diagnosticLog;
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
        return new LocalBlobStore(root, 0L, true, new FileOperations(), DiagnosticLogPort.NOOP);
    }

    private static boolean detectPosixSupport(Path target) throws IOException {
        return Files.getFileStore(target).supportsFileAttributeView(PosixFileAttributeView.class);
    }

    private static void setPosixPermissionsNoFollow(Path target, Set<PosixFilePermission> perms) throws IOException {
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

    private Path resolveObjectPath(String objectKey, boolean createParents) throws IOException {
        if (Files.isSymbolicLink(root)) {
            throw new IllegalArgumentException("Symlink root rejected");
        }
        Path current = root;
        String[] segments = objectKey.split("/", -1);
        for (int i = 0; i < segments.length - 1; i++) {
            current = current.resolve(segments[i]);
            if (Files.isSymbolicLink(current)) {
                throw new IllegalArgumentException("Symlink rejected");
            }
            if (createParents && !Files.exists(current, LinkOption.NOFOLLOW_LINKS)) {
                try {
                    Files.createDirectory(current);
                } catch (FileAlreadyExistsException ignored) {
                    if (!Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) {
                        throw ignored;
                    }
                }
                if (Files.isSymbolicLink(current)) {
                    throw new IllegalArgumentException("Symlink rejected");
                }
                if (posixSupported) {
                    setPosixPermissionsNoFollow(current, DIR_POSIX_PERMS);
                }
            }
        }
        Path target = current.resolve(segments[segments.length - 1]);
        if (Files.isSymbolicLink(target)) {
            throw new IllegalArgumentException("Symlink rejected");
        }
        return target;
    }

    private Path resolveReadableObjectPath(StorageVisibility visibility, String objectKey) throws IOException {
        Objects.requireNonNull(visibility, "visibility");
        if (visibility == StorageVisibility.PRIVATE_SENSITIVE
                && objectKey != null
                && objectKey.matches("file_[a-f0-9]{32}\\.bin")) {
            return path(objectKey);
        }
        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        return resolveObjectPath(validatedKey, false);
    }

    @Override
    public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType) {
        if (readOnlyVerification) {
            throw new UnsupportedOperationException("Read-only verification LocalBlobStore forbids putObject()");
        }
        Objects.requireNonNull(visibility, "visibility");
        Objects.requireNonNull(bytes, "bytes");
        String objectKey = S3ObjectKeyGuard.resolveWriteKey(visibility, logicalKey);
        try {
            Path target = resolveObjectPath(objectKey, true);
            publish(target, target.resolveSibling(target.getFileName().toString() + ".part"), bytes);
            return objectKey;
        } catch (IllegalArgumentException | BusinessException e) {
            throw e;
        } catch (Exception failure) {
            throw new IllegalStateException("Evidence storage failed", failure);
        }
    }

    @Override
    public byte[] getObject(StorageVisibility visibility, String objectKey) {
        try {
            Path target = resolveReadableObjectPath(visibility, objectKey);
            return readExactBytes(target, DEFAULT_MAX_OBJECT_BYTES);
        } catch (IllegalArgumentException | IllegalStateException | BusinessException e) {
            throw e;
        } catch (NoSuchFileException e) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        } catch (Exception e) {
            throw new IllegalStateException("Evidence missing", e);
        }
    }

    @Override
    public ObjectByteStream openObjectStream(StorageVisibility visibility, String objectKey, long maxBytes) {
        if (maxBytes < 0L) {
            throw new IllegalArgumentException("maxBytes must be >= 0");
        }
        try {
            Path target = resolveReadableObjectPath(visibility, objectKey);
            FileChannel channel = FileChannel.open(target, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS);
            try {
                long size = channel.size();
                if (size < 0L || size > maxBytes) {
                    channel.close();
                    throw new IllegalStateException("Object size exceeds maxBytes limit: " + size);
                }
                return new BoundedChannelStream(channel, maxBytes);
            } catch (RuntimeException | IOException failure) {
                try {
                    channel.close();
                } catch (IOException suppressed) {
                    failure.addSuppressed(suppressed);
                }
                throw failure;
            }
        } catch (IllegalArgumentException | IllegalStateException | BusinessException e) {
            throw e;
        } catch (NoSuchFileException e) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        } catch (Exception e) {
            throw new IllegalStateException("Evidence missing", e);
        }
    }

    private static byte[] readExactBytes(Path target, long maxBytes) throws IOException {
        try (FileChannel channel = FileChannel.open(target, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            long size = channel.size();
            if (size < 0L || size > maxBytes || size > Integer.MAX_VALUE) {
                throw new IllegalStateException("Object size exceeds maxBytes limit: " + size);
            }
            byte[] buffer = new byte[(int) size];
            ByteBuffer bb = ByteBuffer.wrap(buffer);
            while (bb.hasRemaining()) {
                int read = channel.read(bb);
                if (read < 0) {
                    break;
                }
            }
            if (bb.hasRemaining()) {
                return Arrays.copyOf(buffer, bb.position());
            }
            ByteBuffer extra = ByteBuffer.allocate(1);
            if (channel.read(extra) > 0) {
                throw new IllegalStateException("Object grew during read: " + target.getFileName());
            }
            return buffer;
        }
    }

    private static final class BoundedChannelStream implements ObjectByteStream {
        private final FileChannel channel;
        private final long maxBytes;
        private long totalRead;

        private BoundedChannelStream(FileChannel channel, long maxBytes) {
            this.channel = channel;
            this.maxBytes = maxBytes;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) {
            Objects.checkFromIndexSize(offset, length, buffer.length);
            if (length == 0) {
                return 0;
            }
            try {
                int n = channel.read(ByteBuffer.wrap(buffer, offset, length));
                if (n > 0) {
                    totalRead += n;
                    if (totalRead > maxBytes) {
                        close();
                        throw new IllegalStateException("Object stream exceeded maxBytes limit: " + maxBytes);
                    }
                }
                return n;
            } catch (IOException ex) {
                throw new IllegalStateException("Failed to read object stream", ex);
            }
        }

        @Override
        public void close() {
            try {
                channel.close();
            } catch (IOException ex) {
                throw new IllegalStateException("Failed to close object stream", ex);
            }
        }
    }

    @Override
    public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
        if (readOnlyVerification) {
            throw new UnsupportedOperationException(
                    "Read-only verification LocalBlobStore forbids deleteObjectIfExists()");
        }
        try {
            Path target = resolveReadableObjectPath(visibility, objectKey);
            files.deleteIfExists(target);
        } catch (IllegalArgumentException | BusinessException e) {
            throw e;
        } catch (Exception failure) {
            throw new IllegalStateException("Evidence deletion failed", failure);
        }
    }

    @Override
    public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl) {
        Objects.requireNonNull(visibility, "visibility");
        ObjectStorageAccessPort.validatePresignTtl(ttl);
        S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        throw new UnsupportedOperationException("LocalBlobStore does not support external presigned download URLs");
    }

    @Override
    public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
        Objects.requireNonNull(visibility, "visibility");
        BusinessException.require(visibility == StorageVisibility.PUBLIC_MEDIA, CommonErrorCode.FORBIDDEN);
        S3ObjectKeyGuard.resolveAccessKey(StorageVisibility.PUBLIC_MEDIA, objectKey);
        throw new UnsupportedOperationException("LocalBlobStore does not expose external public CDN URLs");
    }

    @Override
    public boolean supportsExternalUrlDelivery() {
        return false;
    }

    public String store(String id, byte[] bytes) {
        if (readOnlyVerification)
            throw new UnsupportedOperationException("Read-only verification LocalBlobStore forbids store()");
        String key = id + ".bin";
        try {
            Path target = path(key);
            publish(target, target.resolveSibling(id + ".part"), bytes);
            return key;
        } catch (Exception failure) {
            throw new IllegalStateException("Evidence storage failed", failure);
        }
    }

    private void publish(Path target, Path part, byte[] bytes) throws IOException {
        boolean ownsPart = false;
        try {
            FileAttribute<?>[] attributes = posixSupported
                    ? new FileAttribute<?>[]{PosixFilePermissions.asFileAttribute(FILE_POSIX_PERMS)}
                    : new FileAttribute<?>[0];
            try (FileChannel channel = FileChannel.open(part,
                    EnumSet.of(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE), attributes)) {
                ownsPart = true;
                if (posixSupported)
                    setPosixPermissionsNoFollow(part, FILE_POSIX_PERMS);
                files.writeAndForce(channel, bytes);
            }
            // 硬链接一次发布完整文件，并在目标已存在时失败。
            Files.createLink(target, part);
        } catch (IOException | RuntimeException failure) {
            if (ownsPart)
                cleanupUnpublishedPart(part, failure);
            throw failure;
        }

        // 链接已发布。由调用方决定是否回滚稳定文件，遗留临时名交给离线盘点。
        try {
            files.deleteIfExists(part);
        } catch (IOException | RuntimeException failure) {
            diagnosticLog.warn("local_blob_store.part_cleanup_failed",
                    Map.of("file", String.valueOf(part.getFileName())), failure);
        }
    }

    private void cleanupUnpublishedPart(Path part, Exception failure) {
        try {
            files.deleteIfExists(part);
        } catch (IOException | RuntimeException cleanupFailure) {
            failure.addSuppressed(cleanupFailure == failure
                    ? new IOException("Temporary file cleanup also failed: " + part.getFileName())
                    : cleanupFailure);
        }
    }

    public byte[] read(String key) {
        try {
            return readExactBytes(path(key), DEFAULT_MAX_OBJECT_BYTES);
        } catch (Exception e) {
            throw new IllegalStateException("Evidence missing", e);
        }
    }

    public void deleteIfExists(String key) {
        if (readOnlyVerification)
            throw new UnsupportedOperationException("Read-only verification LocalBlobStore forbids deleteIfExists()");
        try {
            files.deleteIfExists(path(key));
        } catch (Exception failure) {
            throw new IllegalStateException("Evidence deletion failed", failure);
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
