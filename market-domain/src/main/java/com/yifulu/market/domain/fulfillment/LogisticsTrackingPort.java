package com.yifulu.market.domain.fulfillment;

import java.time.Instant;
import java.util.List;

/** 物流轨迹查询端口；后续对接快递鸟/快递100/菜鸟等服务商时在基础设施层实现。 */
public interface LogisticsTrackingPort {
    record TraceEvent(Instant occurredAt, String status, String description, String location) {}
    record TrackingSnapshot(String carrierCode, String trackingNo, String state, List<TraceEvent> events) {}
    TrackingSnapshot query(String carrierCode, String trackingNo);
}
