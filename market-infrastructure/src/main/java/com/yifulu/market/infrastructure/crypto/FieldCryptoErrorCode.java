package com.yifulu.market.infrastructure.crypto;

/** 字段级加解密与盲索引内核的受控错误码。 */
public enum FieldCryptoErrorCode {
    /** AAD 绑定三元组（表名、主键、列名）缺失或为空白。 */
    INVALID_AAD,
    /** 密钥环配置非法、密钥长度非 32 字节或 activeKeyId 缺失。 */
    INVALID_KEYRING,
    /** 盲索引 HMAC 密钥与 AES 数据加密密钥发生复用，违反密钥隔离原则。 */
    KEY_SEPARATION_VIOLATION,
    /** 盲索引密钥为空或长度不符合 256-bit 要求。 */
    INVALID_BLIND_INDEX_KEY,
    /** 盲索引业务域缺失或待索引文本归一化后为空。 */
    INVALID_BLIND_INDEX_INPUT,
    /** 密文格式不符合 v1:<keyId>:<base64(iv||ct||tag)> 规范。 */
    MALFORMED_CIPHERTEXT,
    /** 密文携带的 keyId 未在当前密钥环中注册。 */
    UNKNOWN_KEY_ID,
    /** 字段加密过程发生底层密码学异常。 */
    ENCRYPTION_FAILED,
    /** 字段解密或 GCM AAD/认证标签校验失败（疑似密文篡改或跨表/跨行/跨列搬运）。 */
    DECRYPTION_FAILED
}
