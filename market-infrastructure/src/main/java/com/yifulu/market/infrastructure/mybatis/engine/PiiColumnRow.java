package com.yifulu.market.infrastructure.mybatis.engine;

/** PII 字段密钥轮换按主键扫描单列密文的结果行对象。 */
public record PiiColumnRow(String primaryKey, String encryptedValue) {}
