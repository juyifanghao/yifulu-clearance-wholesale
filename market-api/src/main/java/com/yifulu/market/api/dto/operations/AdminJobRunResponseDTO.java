package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;

/** 平台运维任务手动触发结果响应（对应 {@code POST /api/admin/run-jobs}）。 */
public record AdminJobRunResponseDTO(
        int expiredOrders,
        int deliveredEvents,
        WechatSweepDTO wechatSweep,
        WechatShippingSweepDTO wechatShippingSweep) implements HttpData {
    public record WechatSweepDTO(int checked, int failures, int abnormalRefunds) implements HttpData {}

    public record WechatShippingSweepDTO(int synced, int failed, int skipped) implements HttpData {}
}
