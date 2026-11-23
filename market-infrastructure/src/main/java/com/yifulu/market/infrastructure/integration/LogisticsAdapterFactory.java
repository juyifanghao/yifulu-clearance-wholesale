package com.yifulu.market.infrastructure.integration;

import com.yifulu.market.domain.fulfillment.*;
import com.yifulu.market.types.*;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.*;

/**
 * 快递轨迹查询与电子面单适配工厂。
 * - 默认模式（NONE）：严格 fail-closed，返回 503 NOT_CONFIGURED；
 * - HTTP_JSON 模式：对接标准化物流网关/聚合商（生产模式强制 HTTPS + API Key）。
 */
public final class LogisticsAdapterFactory {
    public interface Wire {
        HttpResponseData send(String method, String url, Map<String, String> headers, String body);
    }

    public record HttpResponseData(int status, String body) {}

    private LogisticsAdapterFactory() {
    }

    public static LogisticsTrackingPort trackingFromEnvironment(Map<String, String> env, boolean liveMode, Codec codec,
            Clock clock, Wire wire) {
        String provider = env.getOrDefault("LOGISTICS_TRACKING_PROVIDER", "NONE").strip().toUpperCase(Locale.ROOT);
        if (provider.isEmpty() || provider.equals("NONE")) {
            return unconfiguredTracking();
        }
        if (provider.equals("HTTP_JSON")) {
            String endpoint = env.getOrDefault("LOGISTICS_TRACKING_ENDPOINT", "").strip();
            String apiKey = env.getOrDefault("LOGISTICS_TRACKING_API_KEY", "").strip();
            if (endpoint.isEmpty() || apiKey.isEmpty())
                return unconfiguredTracking();
            if (liveMode && !endpoint.startsWith("https://")) {
                throw new IllegalArgumentException("LOGISTICS_TRACKING_ENDPOINT must use HTTPS in LIVE_MODE");
            }
            return new HttpJsonTrackingAdapter(endpoint, apiKey, codec, clock, wire != null ? wire : defaultWire());
        }
        throw new IllegalArgumentException("Unsupported LOGISTICS_TRACKING_PROVIDER: " + provider);
    }

    public static WaybillPort waybillFromEnvironment(Map<String, String> env, boolean liveMode, Codec codec,
            Wire wire) {
        String provider = env.getOrDefault("WAYBILL_PROVIDER", "NONE").strip().toUpperCase(Locale.ROOT);
        if (provider.isEmpty() || provider.equals("NONE")) {
            return unconfiguredWaybill();
        }
        if (provider.equals("HTTP_JSON")) {
            String endpoint = env.getOrDefault("WAYBILL_ENDPOINT", "").strip();
            String apiKey = env.getOrDefault("WAYBILL_API_KEY", "").strip();
            if (endpoint.isEmpty() || apiKey.isEmpty())
                return unconfiguredWaybill();
            if (liveMode && !endpoint.startsWith("https://")) {
                throw new IllegalArgumentException("WAYBILL_ENDPOINT must use HTTPS in LIVE_MODE");
            }
            return new HttpJsonWaybillAdapter(endpoint, apiKey, codec, wire != null ? wire : defaultWire());
        }
        throw new IllegalArgumentException("Unsupported WAYBILL_PROVIDER: " + provider);
    }

    public static LogisticsTrackingPort unconfiguredTracking() {
        return new LogisticsTrackingPort() {
            @Override
            public String providerName() {
                return "NONE";
            }
            @Override
            public boolean configured() {
                return false;
            }
            @Override
            public TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail) {
                throw new BusinessException("LOGISTICS_TRACKING_NOT_CONFIGURED");
            }
        };
    }

    public static WaybillPort unconfiguredWaybill() {
        return new WaybillPort() {
            @Override
            public String providerName() {
                return "NONE";
            }
            @Override
            public boolean configured() {
                return false;
            }
            @Override
            public WaybillResult create(WaybillRequest request) {
                throw new BusinessException("WAYBILL_NOT_CONFIGURED");
            }
            @Override
            public void cancel(String waybillId, String reason) {
                throw new BusinessException("WAYBILL_NOT_CONFIGURED");
            }
        };
    }

    private static final class HttpJsonTrackingAdapter implements LogisticsTrackingPort {
        private final String endpoint, apiKey;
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
            var resp = wire.send("POST", endpoint,
                    Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey),
                    codec.encode(payload));
            BusinessException.require(resp.status() == 200, "LOGISTICS_TRACKING_UNAVAILABLE");
            var parsed = (Map<String, Object>) codec.parse(resp.body());
            String state = parsed.get("state") instanceof String s ? s : "IN_TRANSIT";
            var events = new ArrayList<TrackingEvent>();
            if (parsed.get("events") instanceof List<?> rawList) {
                for (Object item : rawList) {
                    if (item instanceof Map<?, ?> m) {
                        Instant time = m.get("time") instanceof String ts ? Instant.parse(ts) : clock.instant();
                        String st = m.get("status") instanceof String s ? s : "INFO";
                        String desc = m.get("description") instanceof String s ? s : "";
                        String loc = m.get("location") instanceof String s ? s : "";
                        events.add(new TrackingEvent(time, st, desc, loc));
                    }
                }
            }
            return new TrackingResult("HTTP_JSON", carrierCode, trackingNo, state, events, clock.instant());
        }
    }

    private static final class HttpJsonWaybillAdapter implements WaybillPort {
        private final String endpoint, apiKey;
        private final Codec codec;
        private final Wire wire;

        HttpJsonWaybillAdapter(String endpoint, String apiKey, Codec codec, Wire wire) {
            this.endpoint = endpoint;
            this.apiKey = apiKey;
            this.codec = codec;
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
        public WaybillResult create(WaybillRequest request) {
            var resp = wire.send("POST", endpoint + "/create",
                    Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey),
                    codec.encode(request));
            BusinessException.require(resp.status() == 200, "WAYBILL_PROVIDER_UNAVAILABLE");
            var parsed = (Map<String, Object>) codec.parse(resp.body());
            String waybillId = Checks.text((String) parsed.get("waybillId"), "WAYBILL_ID", 100);
            String trackingNo = Checks.text((String) parsed.get("trackingNo"), "TRACKING_NO", 100);
            String carrier = parsed.get("carrierCode") instanceof String s && !s.isBlank() ? s : request.carrierCode();
            String printPayload = parsed.get("printPayload") instanceof String s ? s : "";
            return new WaybillResult("HTTP_JSON", waybillId, carrier, trackingNo, printPayload);
        }

        @Override
        public void cancel(String waybillId, String reason) {
            var resp = wire.send("POST", endpoint + "/cancel",
                    Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey),
                    codec.encode(Map.of("waybillId", waybillId, "reason", reason == null ? "" : reason)));
            BusinessException.require(resp.status() == 200 || resp.status() == 204, "WAYBILL_PROVIDER_UNAVAILABLE");
        }
    }

    private static Wire defaultWire() {
        var client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        return (method, url, headers, body) -> {
            try {
                var builder = HttpRequest.newBuilder(URI.create(url))
                        .timeout(Duration.ofSeconds(10))
                        .method(method, HttpRequest.BodyPublishers.ofString(body == null ? "" : body));
                headers.forEach(builder::header);
                var r = client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
                return new HttpResponseData(r.statusCode(), r.body());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BusinessException("LOGISTICS_PROVIDER_UNAVAILABLE");
            } catch (IOException e) {
                throw new BusinessException("LOGISTICS_PROVIDER_UNAVAILABLE");
            }
        };
    }
}
