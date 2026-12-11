package com.yifulu.market.domain.operations.model.valobj;

/** 清仓看货预约单在给定时刻与关联批次快照下的派生有效性结论（只读值对象，不改写持久化状态）。 */
public record AppointmentValidity(String effectiveState, boolean expired, String invalidReason, boolean actionable) {}
