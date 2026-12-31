package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 平台自营开票与红冲待办队列计数投影行（MyBatis 映射用单构造 record）。 */
public record PlatformInvoiceQueueRow(long pendingInvoices, long pendingRedFlushVerifications) {}
