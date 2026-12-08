package com.yifulu.market.infrastructure.storage.s3;

import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;

/**
 * S3 对象键安全守卫与公私前缀隔离工具。
 *
 * <p>严格拦截路径穿越（{@code ..}、{@code %2e%2e}）、反斜杠、控制字符、空白、前导/尾随斜杠与跨分类前缀越权，
 * 确保公有媒体对象固定落于 {@code public/media/}，私有敏感凭证固定落于 {@code private/sensitive/}。
 */
public final class S3ObjectKeyGuard {

    /** 公有媒体桶强制对象键前缀。 */
    public static final String PUBLIC_PREFIX = "public/media/";

    /** 私有敏感桶强制对象键前缀。 */
    public static final String PRIVATE_PREFIX = "private/sensitive/";

    /** 允许的对象键最大字符长度。 */
    public static final int MAX_KEY_LENGTH = 512;

    private S3ObjectKeyGuard() {
    }

    /** 校验逻辑键并按桶分类附加或确认受控前缀（写入路径）。 */
    public static String resolveWriteKey(StorageVisibility visibility, String logicalKey) {
        Objects.requireNonNull(visibility, "visibility");
        validateRawKey(logicalKey);
        String ownPrefix = prefixFor(visibility);
        String oppositePrefix = oppositePrefixFor(visibility);
        if (logicalKey.startsWith(oppositePrefix)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        String resolved = logicalKey.startsWith(ownPrefix) ? logicalKey : ownPrefix + logicalKey;
        return requireNonEmptySuffix(resolved, ownPrefix);
    }

    /** 校验已存储对象键归属与前缀一致性（读取、删除、预签名、CDN 链接路径）。 */
    public static String resolveAccessKey(StorageVisibility visibility, String objectKey) {
        Objects.requireNonNull(visibility, "visibility");
        validateRawKey(objectKey);
        String ownPrefix = prefixFor(visibility);
        if (!objectKey.startsWith(ownPrefix)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        return requireNonEmptySuffix(objectKey, ownPrefix);
    }

    /** 存量 {@code BlobPort.store(id, bytes)} 写入键规范化（保底强制归属私有敏感桶）。 */
    public static String resolveLegacyBlobWriteKey(String id) {
        if (id == null || id.isBlank() || id.length() > MAX_KEY_LENGTH - PRIVATE_PREFIX.length() - 4) {
            throw new IllegalArgumentException("非法 Blob 标识");
        }
        validateSegment(id);
        return PRIVATE_PREFIX + id + ".bin";
    }

    /** 存量 {@code BlobPort.read/deleteIfExists(key)} 键规范化（强制限制在私有敏感桶内）。 */
    public static String resolveLegacyBlobAccessKey(String key) {
        validateRawKey(key);
        if (key.startsWith(PUBLIC_PREFIX)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        String normalized = key.startsWith(PRIVATE_PREFIX) ? key : PRIVATE_PREFIX + key;
        return requireNonEmptySuffix(normalized, PRIVATE_PREFIX);
    }

    /** 对原始对象键执行字符白名单与路径段安全校验。 */
    public static void validateRawKey(String key) {
        if (key == null || key.isBlank() || key.length() > MAX_KEY_LENGTH) {
            throw new IllegalArgumentException("对象键不能为空或超出长度限制");
        }
        if (key.startsWith("/") || key.endsWith("/") || key.contains("//")) {
            throw new IllegalArgumentException("对象键禁止前导、尾随或连续斜杠");
        }
        for (int i = 0; i < key.length(); i++) {
            char ch = key.charAt(i);
            if (!isAllowedKeyChar(ch)) {
                throw new IllegalArgumentException("对象键包含非法字符或路径穿越编码");
            }
        }
        for (String segment : key.split("/", -1)) {
            validateSegment(segment);
        }
    }

    private static void validateSegment(String segment) {
        if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment) || segment.contains("..")) {
            throw new IllegalArgumentException("对象键包含非法路径穿越段");
        }
        for (int i = 0; i < segment.length(); i++) {
            char ch = segment.charAt(i);
            if (ch == '/' || !isAllowedKeyChar(ch)) {
                throw new IllegalArgumentException("对象键分段包含非法字符");
            }
        }
    }

    private static boolean isAllowedKeyChar(char ch) {
        return (ch >= 'a' && ch <= 'z')
                || (ch >= 'A' && ch <= 'Z')
                || (ch >= '0' && ch <= '9')
                || ch == '.'
                || ch == '_'
                || ch == '-'
                || ch == '/';
    }

    private static String prefixFor(StorageVisibility visibility) {
        return visibility == StorageVisibility.PUBLIC_MEDIA ? PUBLIC_PREFIX : PRIVATE_PREFIX;
    }

    private static String oppositePrefixFor(StorageVisibility visibility) {
        return visibility == StorageVisibility.PUBLIC_MEDIA ? PRIVATE_PREFIX : PUBLIC_PREFIX;
    }

    private static String requireNonEmptySuffix(String fullKey, String prefix) {
        if (fullKey.length() <= prefix.length()) {
            throw new IllegalArgumentException("对象键缺少有效文件名部分");
        }
        if (fullKey.length() > MAX_KEY_LENGTH) {
            throw new IllegalArgumentException("规范化后的对象键超出最大长度限制");
        }
        return fullKey;
    }
}
