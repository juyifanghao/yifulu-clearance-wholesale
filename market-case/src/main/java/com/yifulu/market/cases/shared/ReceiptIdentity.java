package com.yifulu.market.cases.shared;

/** 写命令幂等回执标识与载荷指纹。 */
public record ReceiptIdentity(String id, String fingerprint) {}
