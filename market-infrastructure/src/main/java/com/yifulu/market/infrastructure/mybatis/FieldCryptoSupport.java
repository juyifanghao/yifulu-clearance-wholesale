package com.yifulu.market.infrastructure.mybatis;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import java.util.Objects;

/**
 * 面向 MyBatis Repository / Mapper 的显式主键绑定字段加解密支撑组件。
 *
 * <p>设计缘由：传统 MyBatis {@code TypeHandler} 在处理单个列时无法获取同一行记录的主键值，
 * 因而无法构造绑定 {@code (tableName, primaryKey, columnName)} 的 AES-GCM AAD，存在跨行密文剪切粘贴风险。
 * 本组件要求调用方在读写边界显式传入表名、主键与列名，由 {@link FieldCipher} 强制校验 AAD，
 * 并由独立密钥的 {@link BlindIndexHasher} 同步产出盲索引值。
 */
public final class FieldCryptoSupport {
    private final FieldCipher fieldCipher;
    private final BlindIndexHasher blindIndexHasher;

    public FieldCryptoSupport(FieldCipher fieldCipher, BlindIndexHasher blindIndexHasher) {
        this.fieldCipher = Objects.requireNonNull(fieldCipher, "fieldCipher");
        this.blindIndexHasher = Objects.requireNonNull(blindIndexHasher, "blindIndexHasher");
    }

    /** 加密非空敏感字段并绑定 (tableName, primaryKey, columnName) AAD。 */
    public String encryptField(String tableName, String primaryKey, String columnName, String plaintext) {
        return fieldCipher.encrypt(tableName, primaryKey, columnName, plaintext);
    }

    /** 加密可空敏感字段（null 透传）。 */
    public String encryptNullableField(String tableName, String primaryKey, String columnName, String plaintext) {
        return fieldCipher.encryptNullable(tableName, primaryKey, columnName, plaintext);
    }

    /** 解密非空敏感字段并强制校验 (tableName, primaryKey, columnName) AAD。 */
    public String decryptField(String tableName, String primaryKey, String columnName, String ciphertext) {
        return fieldCipher.decrypt(tableName, primaryKey, columnName, ciphertext);
    }

    /** 解密可空敏感字段（null 透传）。 */
    public String decryptNullableField(String tableName, String primaryKey, String columnName, String ciphertext) {
        return fieldCipher.decryptNullable(tableName, primaryKey, columnName, ciphertext);
    }

    /** 计算非空检索字段的 64 位小写十六进制 HMAC-SHA256 盲索引。 */
    public String blindIndex(BlindIndexScope scope, String rawText) {
        return blindIndexHasher.hash(scope, rawText);
    }

    /** 计算可空检索字段的盲索引（null 或纯空白返回 null）。 */
    public String blindIndexNullable(BlindIndexScope scope, String rawText) {
        return blindIndexHasher.hashNullable(scope, rawText);
    }

    /** 同步产出密文与盲索引对，供写入 *_enc 与 *_bidx 成对列使用。 */
    public EncryptedField encryptWithBlindIndex(
            String tableName,
            String primaryKey,
            String columnName,
            BlindIndexScope scope,
            String plaintext) {
        String ciphertext = fieldCipher.encrypt(tableName, primaryKey, columnName, plaintext);
        String blindIndex = blindIndexHasher.hash(scope, plaintext);
        return new EncryptedField(ciphertext, blindIndex);
    }

    /** 密文与盲索引的不可变配对结果。 */
    public record EncryptedField(String ciphertext, String blindIndex) {}
}
