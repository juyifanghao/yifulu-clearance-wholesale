package com.yifulu.market.domain.quotation.model.valobj;

/** 清仓议价单在给定时刻与关联批次快照下的派生有效性结论（只读值对象，不改写持久化状态）。 */
public record QuotationValidity(String effectiveState, boolean expired, String invalidReason, boolean actionable) {}
