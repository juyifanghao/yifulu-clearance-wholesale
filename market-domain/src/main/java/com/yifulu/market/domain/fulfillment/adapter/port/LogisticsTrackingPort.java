package com.yifulu.market.domain.fulfillment.adapter.port;

import java.time.Instant;
import java.util.List;

/** 快递轨迹查询适配端口（默认未配置 fail-closed；配置后由统一契约返回标准轨迹事件）。 */
public interface LogisticsTrackingPort {
    String providerName();

    boolean configured();

    TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail);

    default TrackingResult queryShipment(
            String carrierCode,
            String trackingNo,
            String receiverPhoneTail,
            String receiverAddress,
            Instant shippedAt,
            boolean received) {
        return query(carrierCode, trackingNo, receiverPhoneTail);
    }

    record TrackingEvent(Instant time, String status, String description, String location) {}

    record TrackingResult(
            String provider,
            String carrierCode,
            String trackingNo,
            String state,
            List<TrackingEvent> events,
            Instant fetchedAt) {
        public TrackingResult {
            events = events == null ? List.of() : List.copyOf(events);
        }
    }
}
