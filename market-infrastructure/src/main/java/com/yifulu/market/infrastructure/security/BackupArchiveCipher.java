package com.yifulu.market.infrastructure.security;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Objects;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * S03 纯 JDK 备份归档流式分块认证加密器（AES-256-GCM + 96-bit 派生 IV + AAD 绑定文件名/块序号/尾块标志）。
 *
 * <p>环境变量：读取 {@code BACKUP_ENCRYPTION_KEY}（64 位十六进制或 Base64/Base64URL 编码的 32 字节密钥），
 * 零第三方 Python 加密依赖，天然防御大文件内存溢出、密文篡改、文件名替换、分块重排与尾块截断攻击。
 */
public final class BackupArchiveCipher {
    public static final String ENV_KEY_NAME = "BACKUP_ENCRYPTION_KEY";
    public static final String FAILURE_CODE = "BACKUP_DECRYPTION_FAILED";
    public static final int DEFAULT_CHUNK_SIZE = 64 * 1024;
    private static final int MIN_CHUNK_SIZE = 1024;
    private static final int MAX_CHUNK_SIZE = 16 * 1024 * 1024;
    private static final int KEY_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_TAG_BYTES = 16;
    private static final Pattern HEX_256_PATTERN = Pattern.compile("[0-9a-fA-F]{64}");
    private static final byte[] MAGIC = "YFLBKUP1".getBytes(StandardCharsets.US_ASCII);
    private static final ThreadLocal<SecureRandom> RANDOM = ThreadLocal.withInitial(SecureRandom::new);

    private BackupArchiveCipher() {
    }

    public static byte[] parseKey(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) {
            throw new IllegalArgumentException(ENV_KEY_NAME + " must not be blank");
        }
        String trimmed = rawKey.strip();
        byte[] decoded;
        try {
            if (HEX_256_PATTERN.matcher(trimmed).matches()) {
                decoded = HexFormat.of().parseHex(trimmed);
            } else if (trimmed.indexOf('+') >= 0 || trimmed.indexOf('/') >= 0) {
                decoded = Base64.getDecoder().decode(padBase64(trimmed));
            } else {
                decoded = Base64.getUrlDecoder().decode(padBase64(trimmed));
            }
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(ENV_KEY_NAME + " is not valid 64-char hex or base64", ex);
        }
        if (decoded.length != KEY_BYTES) {
            throw new IllegalArgumentException(
                    ENV_KEY_NAME + " must decode to exactly 32 bytes (256 bits), got " + decoded.length);
        }
        return decoded;
    }

    private static String padBase64(String base64Text) {
        int rem = base64Text.length() % 4;
        if (rem == 2) {
            return base64Text + "==";
        }
        if (rem == 3) {
            return base64Text + "=";
        }
        return base64Text;
    }

    public static void encryptFile(Path plainIn, Path encryptedOut, byte[] key32, String aadFilename)
            throws IOException {
        encryptFile(plainIn, encryptedOut, key32, aadFilename, DEFAULT_CHUNK_SIZE);
    }

    public static void encryptFile(Path plainIn, Path encryptedOut, byte[] key32, String aadFilename, int chunkSize)
            throws IOException {
        Objects.requireNonNull(plainIn, "plainIn");
        Objects.requireNonNull(encryptedOut, "encryptedOut");
        validateKeyAndChunk(key32, chunkSize);
        String resolvedAad = resolveAad(aadFilename, encryptedOut);
        if (encryptedOut.getParent() != null) {
            Files.createDirectories(encryptedOut.getParent());
        }
        Path partOut = encryptedOut.resolveSibling(encryptedOut.getFileName() + ".part");
        boolean ok = false;
        try (InputStream fis = new BufferedInputStream(Files.newInputStream(plainIn));
                OutputStream fos = new BufferedOutputStream(Files.newOutputStream(partOut))) {
            encryptStream(fis, fos, key32, resolvedAad, chunkSize);
            fos.flush();
            ok = true;
        } finally {
            if (!ok) {
                Files.deleteIfExists(partOut);
            }
        }
        Files.move(partOut, encryptedOut, StandardCopyOption.REPLACE_EXISTING);
    }

    public static void decryptFile(Path encryptedIn, Path plainOut, byte[] key32, String aadFilename)
            throws IOException {
        Objects.requireNonNull(encryptedIn, "encryptedIn");
        Objects.requireNonNull(plainOut, "plainOut");
        validateKeyAndChunk(key32, DEFAULT_CHUNK_SIZE);
        String resolvedAad = resolveAad(aadFilename, encryptedIn);
        if (plainOut.getParent() != null) {
            Files.createDirectories(plainOut.getParent());
        }
        Path partOut = plainOut.resolveSibling(plainOut.getFileName() + ".part");
        boolean ok = false;
        try (InputStream fis = new BufferedInputStream(Files.newInputStream(encryptedIn));
                OutputStream fos = new BufferedOutputStream(Files.newOutputStream(partOut))) {
            decryptStream(fis, fos, key32, resolvedAad);
            fos.flush();
            ok = true;
        } finally {
            if (!ok) {
                Files.deleteIfExists(partOut);
            }
        }
        Files.move(partOut, plainOut, StandardCopyOption.REPLACE_EXISTING);
    }

    public static void encryptStream(
            InputStream plainIn, OutputStream encryptedOut, byte[] key32, String aadFilename, int chunkSize)
            throws IOException {
        validateKeyAndChunk(key32, chunkSize);
        if (aadFilename == null || aadFilename.isBlank()) {
            throw new IllegalArgumentException("aadFilename must not be blank");
        }
        SecretKeySpec secretKey = new SecretKeySpec(key32.clone(), "AES");
        byte[] baseIv = new byte[IV_BYTES];
        RANDOM.get().nextBytes(baseIv);
        DataOutputStream out = new DataOutputStream(encryptedOut);
        out.write(MAGIC);
        out.write(baseIv);
        out.writeInt(chunkSize);

        Cipher aes = newAesGcmCipher("BACKUP_ENCRYPTION_FAILED");
        byte[] chunkIv = baseIv.clone();
        int baseIvTail = readIntBigEndian(baseIv, 8);
        byte[] buffer = new byte[chunkSize];
        byte[] nextBuffer = new byte[chunkSize];
        byte[] cipherBuffer = new byte[chunkSize + GCM_TAG_BYTES];
        int currentLen = readUpToChunk(plainIn, buffer);
        long chunkIndex = 0L;
        while (true) {
            if (chunkIndex > 0xFFFF_FFFFL) {
                throw new IllegalStateException("Archive exceeds maximum chunk count");
            }
            int nextLen = currentLen < chunkSize ? -1 : readUpToChunk(plainIn, nextBuffer);
            boolean isFinal = (nextLen <= 0);
            int plainLen = Math.max(currentLen, 0);
            writeIntBigEndian(chunkIv, 8, baseIvTail ^ (int) chunkIndex);
            int ctLen = encryptChunk(
                    aes,
                    secretKey,
                    chunkIv,
                    chunkAad(aadFilename, chunkIndex, isFinal),
                    buffer,
                    plainLen,
                    cipherBuffer);
            out.writeInt(ctLen);
            out.write(cipherBuffer, 0, ctLen);
            if (isFinal) {
                break;
            }
            byte[] swap = buffer;
            buffer = nextBuffer;
            nextBuffer = swap;
            currentLen = nextLen;
            chunkIndex++;
        }
        out.flush();
    }

    private record ArchiveHeader(byte[] baseIv, int chunkSize) {}

    public static void decryptStream(
            InputStream encryptedIn, OutputStream plainOut, byte[] key32, String aadFilename) throws IOException {
        validateKeyAndChunk(key32, DEFAULT_CHUNK_SIZE);
        if (aadFilename == null || aadFilename.isBlank()) {
            throw new IllegalStateException(FAILURE_CODE);
        }
        SecretKeySpec secretKey = new SecretKeySpec(key32.clone(), "AES");
        DataInputStream in = new DataInputStream(encryptedIn);
        ArchiveHeader header = readAndValidateHeader(in);

        Cipher aes = newAesGcmCipher(FAILURE_CODE);
        byte[] chunkIv = header.baseIv().clone();
        int baseIvTail = readIntBigEndian(header.baseIv(), 8);
        byte[] cipherBuffer = new byte[header.chunkSize() + GCM_TAG_BYTES];
        byte[] plainBuffer = new byte[header.chunkSize()];
        long chunkIndex = 0L;
        int prefetchedFirstByte = -1;
        while (true) {
            if (chunkIndex > 0xFFFF_FFFFL) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            int ctLen = readNextCiphertextLength(in, prefetchedFirstByte, header.chunkSize());
            try {
                in.readFully(cipherBuffer, 0, ctLen);
            } catch (EOFException e) {
                throw new IllegalStateException(FAILURE_CODE, e);
            }
            prefetchedFirstByte = in.read();
            boolean atEof = (prefetchedFirstByte == -1);
            writeIntBigEndian(chunkIv, 8, baseIvTail ^ (int) chunkIndex);
            int plainLen = decryptChunk(
                    aes,
                    secretKey,
                    chunkIv,
                    chunkAad(aadFilename, chunkIndex, atEof),
                    cipherBuffer,
                    ctLen,
                    plainBuffer);
            if (plainLen > 0) {
                plainOut.write(plainBuffer, 0, plainLen);
            }
            if (atEof) {
                break;
            }
            chunkIndex++;
        }
        plainOut.flush();
    }

    private static ArchiveHeader readAndValidateHeader(DataInputStream in) throws IOException {
        byte[] headerMagic = new byte[MAGIC.length];
        byte[] baseIv = new byte[IV_BYTES];
        try {
            in.readFully(headerMagic);
            if (!Arrays.equals(MAGIC, headerMagic)) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            in.readFully(baseIv);
            int chunkSize = in.readInt();
            if (chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            return new ArchiveHeader(baseIv, chunkSize);
        } catch (EOFException e) {
            throw new IllegalStateException(FAILURE_CODE, e);
        }
    }

    private static int readNextCiphertextLength(DataInputStream in, int prefetchedFirstByte, int chunkSize)
            throws IOException {
        int ctLen;
        if (prefetchedFirstByte < 0) {
            try {
                ctLen = in.readInt();
            } catch (EOFException e) {
                throw new IllegalStateException(FAILURE_CODE, e);
            }
        } else {
            int b2 = in.read();
            int b3 = in.read();
            int b4 = in.read();
            if ((b2 | b3 | b4) < 0) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            ctLen = ((prefetchedFirstByte & 0xFF) << 24)
                    | ((b2 & 0xFF) << 16)
                    | ((b3 & 0xFF) << 8)
                    | (b4 & 0xFF);
        }
        if (ctLen < GCM_TAG_BYTES || ctLen > chunkSize + GCM_TAG_BYTES) {
            throw new IllegalStateException(FAILURE_CODE);
        }
        return ctLen;
    }

    private static int readUpToChunk(InputStream in, byte[] buf) throws IOException {
        int total = 0;
        while (total < buf.length) {
            int n = in.read(buf, total, buf.length - total);
            if (n < 0) {
                break;
            }
            total += n;
        }
        return total;
    }

    private static Cipher newAesGcmCipher(String failureCode) {
        try {
            return Cipher.getInstance("AES/GCM/NoPadding");
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(failureCode, e);
        }
    }

    private static int readIntBigEndian(byte[] bytes, int offset) {
        return ((bytes[offset] & 0xFF) << 24)
                | ((bytes[offset + 1] & 0xFF) << 16)
                | ((bytes[offset + 2] & 0xFF) << 8)
                | (bytes[offset + 3] & 0xFF);
    }

    private static void writeIntBigEndian(byte[] bytes, int offset, int value) {
        bytes[offset] = (byte) (value >>> 24);
        bytes[offset + 1] = (byte) (value >>> 16);
        bytes[offset + 2] = (byte) (value >>> 8);
        bytes[offset + 3] = (byte) value;
    }

    private static byte[] chunkAad(String aadFilename, long chunkIndex, boolean isFinal) {
        return ("YFLBKUP1:" + aadFilename + ":chunk=" + chunkIndex + ":final=" + (isFinal ? 1 : 0))
                .getBytes(StandardCharsets.UTF_8);
    }

    private static int encryptChunk(
            Cipher aes,
            SecretKeySpec key,
            byte[] iv,
            byte[] aad,
            byte[] plain,
            int plainLen,
            byte[] cipherOut) {
        try {
            aes.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            aes.updateAAD(aad);
            return aes.doFinal(plain, 0, plainLen, cipherOut, 0);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("BACKUP_ENCRYPTION_FAILED", e);
        }
    }

    private static int decryptChunk(
            Cipher aes,
            SecretKeySpec key,
            byte[] iv,
            byte[] aad,
            byte[] ct,
            int ctLen,
            byte[] plainOut) {
        try {
            aes.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            aes.updateAAD(aad);
            return aes.doFinal(ct, 0, ctLen, plainOut, 0);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(FAILURE_CODE, e);
        }
    }

    private static void validateKeyAndChunk(byte[] key32, int chunkSize) {
        if (key32 == null || key32.length != 32) {
            throw new IllegalArgumentException(ENV_KEY_NAME + " must be 32 bytes (256 bits)");
        }
        if (chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
            throw new IllegalArgumentException("Invalid chunkSize: " + chunkSize);
        }
    }

    private static String resolveAad(String aadFilename, Path fallbackPath) {
        if (aadFilename != null && !aadFilename.isBlank()) {
            return aadFilename.strip();
        }
        return fallbackPath.getFileName().toString();
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 5 || (!"encrypt".equals(args[0]) && !"decrypt".equals(args[0]))) {
            throw new IllegalArgumentException(
                    "Usage: BackupArchiveCipher <encrypt|decrypt> --in <file> --out <file> [--aad <filename>]");
        }
        String mode = args[0];
        Path inPath = null;
        Path outPath = null;
        String aad = null;
        for (int flagIndex = 1; flagIndex < args.length; flagIndex += 2) {
            if (flagIndex + 1 >= args.length) {
                throw new IllegalArgumentException("Missing value for flag: " + args[flagIndex]);
            }
            switch (args[flagIndex]) {
                case "--in" -> inPath = Path.of(args[flagIndex + 1]);
                case "--out" -> outPath = Path.of(args[flagIndex + 1]);
                case "--aad" -> aad = args[flagIndex + 1];
                default -> throw new IllegalArgumentException("Unknown flag: " + args[flagIndex]);
            }
        }
        if (inPath == null || outPath == null) {
            throw new IllegalArgumentException("Both --in and --out are required");
        }
        String rawKey = System.getenv(ENV_KEY_NAME);
        byte[] key = parseKey(rawKey);
        if ("encrypt".equals(mode)) {
            encryptFile(inPath, outPath, key, aad);
        } else {
            decryptFile(inPath, outPath, key, aad);
        }
    }
}
