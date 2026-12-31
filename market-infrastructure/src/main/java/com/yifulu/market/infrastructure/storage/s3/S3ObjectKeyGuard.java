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

    /** 对原始对象键执行字符白名单与路径段安全校验（单遍零分配扫描，无正则 split）。 */
    public static void validateRawKey(String key) {
        if (key == null || key.isBlank() || key.length() > MAX_KEY_LENGTH) {
            throw new IllegalArgumentException("对象键不能为空或超出长度限制");
        }
        int len = key.length();
        if (key.charAt(0) == '/' || key.charAt(len - 1) == '/') {
            throw new IllegalArgumentException("对象键禁止前导、尾随或连续斜杠");
        }
        int segmentStart = 0;
        char prev = 0;
        for (int i = 0; i < len; i++) {
            char ch = key.charAt(i);
            if (!isAllowedKeyChar(ch)) {
                throw new IllegalArgumentException("对象键包含非法字符或路径穿越编码");
            }
            if (ch == '/') {
                if (prev == '/') {
                    throw new IllegalArgumentException("对象键禁止前导、尾随或连续斜杠");
                }
                validateSegmentRange(key, segmentStart, i);
                segmentStart = i + 1;
            } else if (ch == '.' && prev == '.') {
                throw new IllegalArgumentException("对象键包含非法路径穿越段");
            }
            prev = ch;
        }
        validateSegmentRange(key, segmentStart, len);
    }

    private static void validateSegmentRange(String key, int start, int end) {
        int segLen = end - start;
        if (segLen <= 0 || (segLen == 1 && key.charAt(start) == '.')) {
            throw new IllegalArgumentException("对象键包含非法路径穿越段");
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
