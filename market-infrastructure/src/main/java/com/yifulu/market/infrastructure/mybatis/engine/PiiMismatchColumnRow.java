package com.yifulu.market.infrastructure.mybatis.engine;

/** 对账差异明细表（reconciliation_mismatch）密文重加密扫描结果行对象。 */
public record PiiMismatchColumnRow(long rowId, String reconciliationId, int seqNo, String encryptedValue) {}
