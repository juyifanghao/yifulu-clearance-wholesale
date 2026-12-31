package com.yifulu.market.infrastructure.storage;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class LocalBlobStoreTest {
    private static final String ID = "file_0123456789abcdef0123456789abcdef";
    private static final String BIN = ID + ".bin";
    private static final String PART = ID + ".part";
    private static final byte[] DATA = {9, 7, 5, 3, 1};

    @TempDir
    Path root;

    @Test
    void incompleteBytesArePrivateAndConcurrentWriterCannotReplaceThem() throws Exception {
        var firstByteWritten = new CountDownLatch(1);
        var finishWrite = new CountDownLatch(1);
        var store = new LocalBlobStore(root, 0, new LocalBlobStore.FileOperations() {
            @Override
            void writeAndForce(FileChannel channel, byte[] bytes) throws IOException {
                channel.write(ByteBuffer.wrap(bytes, 0, 1));
                firstByteWritten.countDown();
                try {
                    if (!finishWrite.await(10, TimeUnit.SECONDS))
                        throw new IOException("Timed out waiting to finish the write");
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IOException(ex);
                }
                super.writeAndForce(channel, Arrays.copyOfRange(bytes, 1, bytes.length));
            }
        });
        var executor = Executors.newSingleThreadExecutor();
        try {
            var published = executor.submit(() -> store.store(ID, DATA));
            assertTrue(firstByteWritten.await(10, TimeUnit.SECONDS));
            assertArrayEquals(new byte[]{DATA[0]}, Files.readAllBytes(root.resolve(PART)));
            assertFalse(Files.exists(root.resolve(BIN)));
            assertThrows(IllegalStateException.class, () -> store.read(BIN));
            assertThrows(IllegalStateException.class, () -> store.read(PART));
            var competitor = new LocalBlobStore(root);
            assertThrows(IllegalStateException.class, () -> competitor.store(ID, new byte[]{0}));
            if (store.isPosixSupported()) {
                assertEquals("rwx------", PosixFilePermissions.toString(Files.getPosixFilePermissions(root)));
                assertEquals("rw-------",
                        PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve(PART))));
            }
            finishWrite.countDown();
            assertEquals(BIN, published.get(10, TimeUnit.SECONDS));
            assertArrayEquals(DATA, Files.readAllBytes(root.resolve(BIN)));
            assertFalse(Files.exists(root.resolve(PART)));
            if (store.isPosixSupported())
                assertEquals("rw-------",
                        PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve(BIN))));
        } finally {
            finishWrite.countDown();
            executor.shutdownNow();
            assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
        }
    }

    @Test
    void existingStableFileAndUnownedPartKeepTheirBytesAndPermissions() throws Exception {
        var store = new LocalBlobStore(root);
        var stable = Files.write(root.resolve(BIN), new byte[]{17, 19});
        if (store.isPosixSupported())
            Files.setPosixFilePermissions(stable, PosixFilePermissions.fromString("r--------"));
        assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
        assertArrayEquals(new byte[]{17, 19}, Files.readAllBytes(stable));
        assertFalse(Files.exists(root.resolve(PART)));
        if (store.isPosixSupported())
            assertEquals("r--------", PosixFilePermissions.toString(Files.getPosixFilePermissions(stable)));

        Files.delete(stable);
        var existingPart = Files.write(root.resolve(PART), new byte[]{23});
        assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
        assertArrayEquals(new byte[]{23}, Files.readAllBytes(existingPart));
        assertFalse(Files.exists(stable));
    }

    @Test
    void previouslyLinkedFilesKeepTheirContentsAndNames() throws Exception {
        var store = new LocalBlobStore(root);
        var original = Files.write(root.resolve("original"), new byte[]{41, 42});
        for (String name : new String[]{PART, BIN}) {
            Path alias = root.resolve(name);
            if (store.isPosixSupported())
                Files.createSymbolicLink(alias, original);
            else
                Files.createLink(alias, original);
            assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
            assertTrue(Files.isSameFile(original, alias));
            assertArrayEquals(new byte[]{41, 42}, Files.readAllBytes(original));
            if (name.equals(BIN) && Files.isSymbolicLink(alias)) {
                var restored = LocalBlobStore.forReadOnlyVerification(root);
                assertThrows(IllegalStateException.class, () -> restored.read(BIN));
            }
            Files.delete(alias);
        }
    }

    @Test
    void partialWriteFailureRemovesOnlyOwnedPart() throws Exception {
        var store = new LocalBlobStore(root, 0, new LocalBlobStore.FileOperations() {
            @Override
            void writeAndForce(FileChannel channel, byte[] bytes) throws IOException {
                channel.write(ByteBuffer.wrap(bytes, 0, 1));
                throw new IOException("write failed");
            }
        });
        var failure = assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
        assertEquals("write failed", failure.getCause().getMessage());
        assertFalse(Files.exists(root.resolve(PART)));
        assertFalse(Files.exists(root.resolve(BIN)));
    }

    @Test
    void failedPublicationPreservesOldFileAndReportsFailedPartCleanup() throws Exception {
        var original = Files.write(root.resolve(BIN), new byte[]{43});
        var store = new LocalBlobStore(root, 0, new LocalBlobStore.FileOperations() {
            @Override
            void deleteIfExists(Path file) throws IOException {
                throw new IOException("cleanup failed");
            }
        });
        var failure = assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
        assertInstanceOf(FileAlreadyExistsException.class, failure.getCause());
        var suppressed = failure.getCause().getSuppressed();
        assertEquals(1, suppressed.length);
        assertEquals("cleanup failed", suppressed[0].getMessage());
        assertArrayEquals(new byte[]{43}, Files.readAllBytes(original));
        assertArrayEquals(DATA, Files.readAllBytes(root.resolve(PART)));
        var delete = assertThrows(IllegalStateException.class, () -> store.deleteIfExists(BIN));
        assertEquals("cleanup failed", delete.getCause().getMessage());
    }

    @Test
    void publishedKeySurvivesBothUnlinkFailuresAndDiagnosesThePart() throws Exception {
        var unlinkFailure = new IOException("synthetic unlink failure");
        var deletionAttempts = new ArrayList<Path>();
        record WarnEvent(String event, Map<String, Object> fields, Throwable error) {}
        var warnings = new ArrayList<WarnEvent>();
        DiagnosticLogPort diagnosticLog = new DiagnosticLogPort() {
            @Override
            public void info(String event, Map<String, Object> fields) {
            }

            @Override
            public void warn(String event, Map<String, Object> fields, Throwable error) {
                warnings.add(new WarnEvent(event, fields, error));
            }

            @Override
            public void error(String event, Map<String, Object> fields, Throwable error) {
            }
        };
        var store = new LocalBlobStore(root, 0, new LocalBlobStore.FileOperations() {
            @Override
            void deleteIfExists(Path file) throws IOException {
                deletionAttempts.add(file);
                throw unlinkFailure;
            }
        }, diagnosticLog);
        String key = store.store(ID, DATA);

        assertEquals(BIN, key);
        var part = root.resolve(PART);
        var stable = root.resolve(key);
        assertEquals(List.of(part), deletionAttempts);
        assertEquals(1, warnings.size());
        assertEquals("local_blob_store.part_cleanup_failed", warnings.get(0).event());
        assertEquals(Map.of("file", PART), warnings.get(0).fields());
        assertSame(unlinkFailure, warnings.get(0).error());
        assertTrue(Files.isSameFile(stable, part));
        assertArrayEquals(DATA, LocalBlobStore.forReadOnlyVerification(root).read(key));
        if (store.isPosixSupported()) {
            assertEquals("rwx------", PosixFilePermissions.toString(Files.getPosixFilePermissions(root)));
            assertEquals("rw-------", PosixFilePermissions.toString(Files.getPosixFilePermissions(stable)));
            assertEquals(Files.getPosixFilePermissions(stable), Files.getPosixFilePermissions(part));
        }
        var rollbackFailure = assertThrows(IllegalStateException.class, () -> store.deleteIfExists(key));
        assertSame(unlinkFailure, rollbackFailure.getCause());
        assertEquals(List.of(part, stable), deletionAttempts);
        assertTrue(Files.isSameFile(stable, part));
        assertArrayEquals(DATA, store.read(key));

        new LocalBlobStore(root).deleteIfExists(key);
        assertFalse(Files.exists(stable));
        assertArrayEquals(DATA, Files.readAllBytes(part));
    }

    @Test
    void repeatedWriteAndCleanupExceptionKeepsOriginalCause() throws Exception {
        var diskFailure = new IOException("synthetic filesystem failure");
        var store = new LocalBlobStore(root, 0, new LocalBlobStore.FileOperations() {
            @Override
            void writeAndForce(FileChannel channel, byte[] bytes) throws IOException {
                channel.write(ByteBuffer.wrap(bytes, 0, 1));
                throw diskFailure;
            }

            @Override
            void deleteIfExists(Path file) throws IOException {
                assertEquals(root.resolve(PART), file);
                throw diskFailure;
            }
        });
        var failure = assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
        assertSame(diskFailure, failure.getCause());
        assertEquals(1, diskFailure.getSuppressed().length);
        assertTrue(diskFailure.getSuppressed()[0].getMessage().contains(PART));
        assertFalse(Files.exists(root.resolve(BIN)));
        assertArrayEquals(new byte[]{DATA[0]}, Files.readAllBytes(root.resolve(PART)));
    }

    @Test
    void ambiguousUnlinkDoesNotRetryAgainstAReusedPartName() throws Exception {
        var store = new LocalBlobStore(root, 0, new LocalBlobStore.FileOperations() {
            @Override
            void deleteIfExists(Path file) throws IOException {
                assertEquals(root.resolve(PART), file);
                super.deleteIfExists(file);
                Files.write(file, new byte[]{71}, java.nio.file.StandardOpenOption.CREATE_NEW);
                throw new IOException("unlink acknowledgement lost");
            }
        });
        assertEquals(BIN, store.store(ID, DATA));
        assertArrayEquals(DATA, store.read(BIN));
        assertArrayEquals(new byte[]{71}, Files.readAllBytes(root.resolve(PART)));
        assertFalse(Files.isSameFile(root.resolve(BIN), root.resolve(PART)));
    }

    @Test
    void unsupportedHardLinksLeaveNeitherNameInTheStore() throws Exception {
        try (var zip = FileSystems.newFileSystem(root.resolve("synthetic.zip"), Map.of("create", "true"))) {
            var directory = zip.getPath("/evidence");
            var store = new LocalBlobStore(directory);
            var failure = assertThrows(IllegalStateException.class, () -> store.store(ID, DATA));
            assertInstanceOf(UnsupportedOperationException.class, failure.getCause());
            assertFalse(Files.exists(directory.resolve(BIN)));
            assertFalse(Files.exists(directory.resolve(PART)));
        }
    }

    @Test
    void explicitDeleteIsIdempotentAndLeavesOtherNamesAlone() throws Exception {
        var store = new LocalBlobStore(root);
        assertEquals(BIN, store.store(ID, DATA));
        Files.write(root.resolve(PART), new byte[]{11});
        store.deleteIfExists(BIN);
        store.deleteIfExists(BIN);
        assertThrows(IllegalStateException.class, () -> store.deleteIfExists(PART));
        assertArrayEquals(new byte[]{11}, Files.readAllBytes(root.resolve(PART)));
        assertFalse(Files.exists(root.resolve(BIN)));
    }

    @Test
    void readOnlyRecoveryLeavesLegacyBinPartAndDirectoryMetadataIntact() throws Exception {
        var missing = root.resolve("absent");
        var absent = LocalBlobStore.forReadOnlyVerification(missing);
        assertThrows(IllegalStateException.class, () -> absent.read(BIN));
        assertFalse(Files.exists(missing));
        Files.write(root.resolve(BIN), DATA);
        Files.write(root.resolve(PART), new byte[]{37});
        boolean posix = Files.getFileStore(root).supportsFileAttributeView("posix");
        if (posix)
            Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("rwxr-x---"));
        var restored = LocalBlobStore.forReadOnlyVerification(root);
        assertArrayEquals(DATA, restored.read(BIN));
        assertThrows(IllegalStateException.class, () -> restored.read(PART));
        assertThrows(UnsupportedOperationException.class, () -> restored.store(ID, new byte[]{0}));
        assertThrows(UnsupportedOperationException.class, () -> restored.deleteIfExists(BIN));
        assertArrayEquals(DATA, Files.readAllBytes(root.resolve(BIN)));
        assertArrayEquals(new byte[]{37}, Files.readAllBytes(root.resolve(PART)));
        if (posix)
            assertEquals("rwxr-x---", PosixFilePermissions.toString(Files.getPosixFilePermissions(root)));
    }

    @Test
    void getObjectReadsExactBytesAndOpenObjectStreamEnforcesLimitAndRejectsSymlinks() throws Exception {
        var store = new LocalBlobStore(root, 0);
        byte[] payload = new byte[4096];
        for (int i = 0; i < payload.length; i++) {
            payload[i] = (byte) ((i * 31 + 7) & 0xFF);
        }
        String key = store.putObject(StorageVisibility.PUBLIC_MEDIA, "media_exact_read.png", payload, "image/png");

        // 1. Exact byte read via getObject + NOT_FOUND for missing key
        assertArrayEquals(payload, store.getObject(StorageVisibility.PUBLIC_MEDIA, key));
        String missingKey = key.replace("media_exact_read", "nonexistent_object");
        var missing = assertThrows(
                BusinessException.class,
                () -> store.getObject(StorageVisibility.PUBLIC_MEDIA, missingKey));
        assertEquals(CommonErrorCode.NOT_FOUND, missing.errorCode().orElseThrow());

        // 2. openObjectStream streams exact bytes within maxBytes limit
        var streamed = new ByteArrayOutputStream();
        try (var stream = store.openObjectStream(StorageVisibility.PUBLIC_MEDIA, key, payload.length)) {
            byte[] chunk = new byte[512];
            int n;
            while ((n = stream.read(chunk, 0, chunk.length)) >= 0) {
                streamed.write(chunk, 0, n);
            }
        }
        assertArrayEquals(payload, streamed.toByteArray());

        // 3. openObjectStream rejects objects exceeding maxBytes and negative maxBytes
        var overLimit = assertThrows(
                IllegalStateException.class,
                () -> store.openObjectStream(StorageVisibility.PUBLIC_MEDIA, key, payload.length - 1));
        assertTrue(overLimit.getMessage().contains("exceeds maxBytes limit"));
        assertThrows(
                IllegalArgumentException.class,
                () -> store.openObjectStream(StorageVisibility.PUBLIC_MEDIA, key, -1L));

        // 4. Symlink rejection for target file and root directory (when OS permits creating symlinks)
        Path outside = Files.write(root.resolveSibling("outside-secret.bin"), new byte[]{99, 100});
        String symKey = key.replace("media_exact_read", "symlink_target");
        Path symKeyPath = root.resolve(symKey);
        Files.createDirectories(symKeyPath.getParent());
        Path symRoot = root.resolveSibling("symlink-root-dir");
        boolean symlinksSupported = false;
        try {
            Files.createSymbolicLink(symKeyPath, outside);
            Files.createSymbolicLink(symRoot, root);
            symlinksSupported = true;
        } catch (UnsupportedOperationException | IOException ignored) {
            // Unprivileged Windows NTFS without Developer Mode cannot create symlinks; skip only symlink assertion.
        }
        if (symlinksSupported) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> store.getObject(StorageVisibility.PUBLIC_MEDIA, symKey));
            assertThrows(
                    IllegalArgumentException.class,
                    () -> store.openObjectStream(StorageVisibility.PUBLIC_MEDIA, symKey, payload.length));
            assertThrows(IllegalArgumentException.class, () -> new LocalBlobStore(symRoot, 0));
            Files.deleteIfExists(symKeyPath);
            Files.deleteIfExists(symRoot);
        }
        Files.deleteIfExists(outside);
    }
}
