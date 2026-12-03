package com.yifulu.market.infrastructure.adapter.port.logistics;

import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory.Wire;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 标准化 HTTP JSON 快递轨迹查询适配器。 */
final class HttpJsonTrackingAdapter implements LogisticsTrackingPort {
    private final String endpoint;
    private final String apiKey;
    private final Codec codec;
    private final Clock clock;
    private final Wire wire;

    HttpJsonTrackingAdapter(String endpoint, String apiKey, Codec codec, Clock clock, Wire wire) {
        this.endpoint = endpoint;
        this.apiKey = apiKey;
        this.codec = codec;
        this.clock = clock;
        this.wire = wire;
    }

    @Override
    public String providerName() {
        return "HTTP_JSON";
    }

    @Override
    public boolean configured() {
        return true;
    }

    @Override
    @SuppressWarnings("unchecked")
    public TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail) {
        var payload = Map.of(
                "carrierCode", carrierCode == null ? "" : carrierCode,
                "trackingNo", trackingNo == null ? "" : trackingNo,
                "phoneTail", receiverPhoneTail == null ? "" : receiverPhoneTail);
        var response = wire.send("POST", endpoint,
                Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey),
                codec.encode(payload));
        BusinessException.require(response.status() == 200, GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
        var parsed = (Map<String, Object>) codec.parse(response.body());
        String state = parsed.get("state") instanceof String stateText ? stateText : "IN_TRANSIT";
        var events = new ArrayList<TrackingEvent>();
        if (parsed.get("events") instanceof List<?> rawList) {
            for (Object item : rawList) {
                if (item instanceof Map<?, ?> eventMap) {
                    Instant eventTime = eventMap.get("time") instanceof String timestamp
                            ? Instant.parse(timestamp)
                            : clock.instant();
                    String status = eventMap.get("status") instanceof String statusText ? statusText : "INFO";
                    String description = eventMap.get("description") instanceof String descText ? descText : "";
                    String location = eventMap.get("location") instanceof String locationText ? locationText : "";
                    events.add(new TrackingEvent(eventTime, status, description, location));
                }
            }
        }
        return new TrackingResult("HTTP_JSON", carrierCode, trackingNo, state, events, clock.instant());
    }
}
