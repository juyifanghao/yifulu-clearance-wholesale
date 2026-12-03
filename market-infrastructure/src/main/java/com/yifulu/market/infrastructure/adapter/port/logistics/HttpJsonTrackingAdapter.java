package com.yifulu.market.infrastructure.adapter.port.logistics;

import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayJsonMaps;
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
    public TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail) {
        var payload = Map.of(
                "carrierCode", carrierCode == null ? "" : carrierCode,
                "trackingNo", trackingNo == null ? "" : trackingNo,
                "phoneTail", receiverPhoneTail == null ? "" : receiverPhoneTail);
        var response = wire.send("POST", endpoint,
                Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey),
                codec.encode(payload));
        BusinessException.require(response.status() == 200, GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
        var parsed = GatewayJsonMaps.parseObject(codec, response.body(),
                GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
        String rawState = GatewayJsonMaps.optionalString(parsed, "state", "IN_TRANSIT",
                GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
        String state = rawState.isBlank() ? "IN_TRANSIT" : rawState;
        var events = new ArrayList<TrackingEvent>();
        Object rawEvents = parsed.get("events");
        if (rawEvents != null) {
            if (!(rawEvents instanceof List<?> rawList)) {
                throw new BusinessException(GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
            }
            for (Object item : rawList) {
                var eventMap = GatewayJsonMaps.asObject(item, GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
                Instant eventTime = GatewayJsonMaps.parseInstant(eventMap.get("time"), clock.instant(),
                        GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
                String status = GatewayJsonMaps.optionalString(eventMap, "status", "INFO",
                        GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
                String description = GatewayJsonMaps.optionalString(eventMap, "description", "",
                        GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
                String location = GatewayJsonMaps.optionalString(eventMap, "location", "",
                        GatewayErrorCode.LOGISTICS_TRACKING_UNAVAILABLE);
                events.add(new TrackingEvent(eventTime, status, description, location));
            }
        }
        return new TrackingResult("HTTP_JSON", carrierCode, trackingNo, state, events, clock.instant());
    }
}
