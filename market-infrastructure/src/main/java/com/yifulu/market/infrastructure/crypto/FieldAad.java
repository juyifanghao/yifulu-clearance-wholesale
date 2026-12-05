package com.yifulu.market.infrastructure.crypto;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/**
 * 关系型字段级 AES-GCM 认证附加数据（AAD）构造器。
 *
 * <p>严格绑定 {@code (tableName, primaryKey, columnName)} 三元组，并在 UTF-8 字节编码时为每段写入
 * 4 字节无符号大端长度前缀，从数学上杜绝拼接歧义碰撞（例如 {@code ("a_b","c","d")} 与 {@code ("a","b_c","d")}
 * 或含冒号/下划线的任意值均不可能产生相同 AAD）。
 */
public record FieldAad(String tableName, String primaryKey, String columnName) {
    private static final byte[] DOMAIN_PREFIX = "yfl-aad-v1".getBytes(StandardCharsets.US_ASCII);

    public FieldAad {
        tableName = requireNonBlank(tableName, "tableName");
        primaryKey = requireNonBlank(primaryKey, "primaryKey");
        columnName = requireNonBlank(columnName, "columnName");
    }

    /** 构造指定表名、主键、列名的规范化 AAD 字节序列。 */
    public static byte[] encode(String tableName, String primaryKey, String columnName) {
        return new FieldAad(tableName, primaryKey, columnName).toBytes();
    }

    /** 编码为带域前缀与长度前缀的确定性 UTF-8 字节数组。 */
    public byte[] toBytes() {
        byte[] tableBytes = tableName.getBytes(StandardCharsets.UTF_8);
        byte[] keyBytes = primaryKey.getBytes(StandardCharsets.UTF_8);
        byte[] columnBytes = columnName.getBytes(StandardCharsets.UTF_8);
        int totalLength = DOMAIN_PREFIX.length + 12 + tableBytes.length + keyBytes.length + columnBytes.length;
        ByteBuffer buffer = ByteBuffer.allocate(totalLength);
        buffer.put(DOMAIN_PREFIX);
        putLengthPrefixed(buffer, tableBytes);
        putLengthPrefixed(buffer, keyBytes);
        putLengthPrefixed(buffer, columnBytes);
        return buffer.array();
    }

    private static void putLengthPrefixed(ByteBuffer buffer, byte[] segment) {
        buffer.putInt(segment.length);
        buffer.put(segment);
    }

    private static String requireNonBlank(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_AAD,
                    "AAD 绑定参数不能为空白: " + label);
        }
        return value;
    }
}
