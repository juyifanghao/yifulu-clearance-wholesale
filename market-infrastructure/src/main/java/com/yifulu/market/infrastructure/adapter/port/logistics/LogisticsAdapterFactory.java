package com.yifulu.market.infrastructure.adapter.port.logistics;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;

import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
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
        GatewayHttpResponse send(String method, String url, Map<String, String> headers, String body);
    }

    private LogisticsAdapterFactory() {
    }

    public static LogisticsTrackingPort trackingFromEnvironment(Map<String, String> env, boolean liveMode, Codec codec,
            Clock clock, Wire wire) {
        String provider = env.getOrDefault("LOGISTICS_TRACKING_PROVIDER", "NONE").strip().toUpperCase(Locale.ROOT);
        if (provider.isEmpty() || provider.equals("NONE")) {
            return unconfiguredTracking();
        }
        if (provider.equals("SIMULATOR")) {
            if (liveMode) {
                throw new IllegalArgumentException(
                        "LOGISTICS_TRACKING_PROVIDER=SIMULATOR is a sandbox-only tool and cannot start with LIVE_MODE=true");
            }
            if (!env.getOrDefault("LOGISTICS_TRACKING_API_KEY", "").isBlank()) {
                throw new IllegalArgumentException(
                        "LOGISTICS_TRACKING_PROVIDER=SIMULATOR cannot be combined with LOGISTICS_TRACKING_API_KEY");
            }
            return new SimulatedTrackingAdapter(clock);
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
        if (provider.equals("SIMULATOR")) {
            if (liveMode) {
                throw new IllegalArgumentException(
                        "WAYBILL_PROVIDER=SIMULATOR is a sandbox-only tool and cannot start with LIVE_MODE=true");
            }
            if (!env.getOrDefault("WAYBILL_API_KEY", "").isBlank()) {
                throw new IllegalArgumentException(
                        "WAYBILL_PROVIDER=SIMULATOR cannot be combined with WAYBILL_API_KEY");
            }
            return new SimulatedWaybillAdapter(codec);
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
        public WaybillResult create(WaybillRequest request) {
            return create(request, null);
        }

        @Override
        @SuppressWarnings("unchecked")
        public WaybillResult create(WaybillRequest request, String requestReference) {
            var headers = new java.util.HashMap<>(
                    Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey));
            if (requestReference != null)
                headers.put("Idempotency-Key", requestReference);
            var resp = wire.send("POST", endpoint + "/create", headers, codec.encode(request));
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
                return new GatewayHttpResponse(r.statusCode(), r.body());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BusinessException("LOGISTICS_PROVIDER_UNAVAILABLE");
            } catch (IOException e) {
                throw new BusinessException("LOGISTICS_PROVIDER_UNAVAILABLE");
            }
        };
    }

    private static String carrierDisplayName(String code) {
        if (code == null || code.isBlank())
            return "标准快运";
        return switch (code.strip().toUpperCase(Locale.ROOT)) {
            case "SF" -> "顺丰速运";
            case "ZTO" -> "中通快递";
            case "YTO" -> "圆通速递";
            case "STO" -> "申通快递";
            case "YD" -> "韵达快递";
            case "JTSD" -> "极兔速递";
            case "JD" -> "京东物流";
            case "DBL" -> "德邦快递";
            case "EMS" -> "中国邮政EMS";
            case "KYE" -> "跨越速运";
            case "ANE" -> "安能物流";
            default -> code.strip();
        };
    }

    private static String extractCityOrRegion(String address) {
        if (address == null || address.isBlank())
            return "目的城市";
        String clean = address.strip();
        int idx = clean.indexOf('市');
        if (idx > 0 && idx <= 12)
            return clean.substring(0, idx + 1);
        return clean.length() > 8 ? clean.substring(0, 8) : clean;
    }

    /** 沙箱模拟物流轨迹适配器（明确返回 provider=SIMULATOR，LIVE_MODE=true 严格禁止启动）。 */
    private static final class SimulatedTrackingAdapter implements LogisticsTrackingPort {
        private final Clock clock;

        SimulatedTrackingAdapter(Clock clock) {
            this.clock = clock != null ? clock : Clock.systemUTC();
        }

        @Override
        public String providerName() {
            return "SIMULATOR";
        }

        @Override
        public boolean configured() {
            return true;
        }

        @Override
        public TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail) {
            return queryShipment(carrierCode, trackingNo, receiverPhoneTail, "收货城市", null, false);
        }

        @Override
        public TrackingResult queryShipment(
                String carrierCode,
                String trackingNo,
                String receiverPhoneTail,
                String receiverAddress,
                Instant shippedAt,
                boolean received) {
            Instant now = clock.instant();
            Instant t0 = shippedAt != null && shippedAt.isBefore(now)
                    ? shippedAt
                    : now.minus(Duration.ofHours(6));
            Instant t1 = t0.plus(Duration.ofMinutes(25)).isBefore(now)
                    ? t0.plus(Duration.ofMinutes(25))
                    : now.minus(Duration.ofMinutes(15));
            Instant t2 = t0.plus(Duration.ofMinutes(95)).isBefore(now)
                    ? t0.plus(Duration.ofMinutes(95))
                    : now.minus(Duration.ofMinutes(8));
            Instant t3 = now.minus(Duration.ofMinutes(3));

            String carrierName = carrierDisplayName(carrierCode);
            String dest = extractCityOrRegion(receiverAddress);
            String tail = (receiverPhoneTail == null || receiverPhoneTail.isBlank()) ? "****" : receiverPhoneTail;

            var events = new ArrayList<TrackingEvent>();
            if (received) {
                events.add(new TrackingEvent(
                        now,
                        "DELIVERED",
                        "[模拟沙箱] 快件已由收货人签收完成（感谢使用" + carrierName + "沙箱联调通道，非真实快递网点记录）",
                        dest + "签收台"));
            }
            events.add(new TrackingEvent(
                    t3,
                    "OUT_FOR_DELIVERY",
                    "[模拟沙箱] 【" + dest + "营业部】模拟派件员正在派送中（收件手机尾号 " + tail + "，沙箱联调轨迹）",
                    dest + "营业部"));
            events.add(new TrackingEvent(
                    t2,
                    "IN_TRANSIT",
                    "[模拟沙箱] 快件已到达【" + dest + "智能分拨中心】，完成自动化矩阵分拣扫描",
                    dest + "分拨中心"));
            events.add(new TrackingEvent(
                    t1,
                    "IN_TRANSIT",
                    "[模拟沙箱] 快件已从产业带集散枢纽装车发出，正发往【" + dest + "】方向",
                    "华东产业带集散中心"));
            events.add(new TrackingEvent(
                    t0,
                    "COLLECTED",
                    "[模拟沙箱] " + carrierName + "已揽收快件（单号 " + (trackingNo == null ? "" : trackingNo) + "）",
                    "源头仓揽收点"));

            String normalizedCode = carrierCode == null || carrierCode.isBlank() ? "SIM" : carrierCode.strip();
            return new TrackingResult(
                    "SIMULATOR",
                    normalizedCode,
                    trackingNo == null ? "" : trackingNo,
                    received ? "DELIVERED" : "OUT_FOR_DELIVERY",
                    events,
                    now);
        }
    }

    /** 沙箱模拟电子面单取号与热敏面单预览适配器（LIVE_MODE=true 严格禁止启动）。 */
    private static final class SimulatedWaybillAdapter implements WaybillPort {
        private final Codec codec;
        private final java.util.concurrent.atomic.AtomicLong seq = new java.util.concurrent.atomic.AtomicLong(1000L);

        SimulatedWaybillAdapter(Codec codec) {
            this.codec = codec;
        }

        @Override
        public String providerName() {
            return "SIMULATOR";
        }

        @Override
        public boolean configured() {
            return true;
        }

        @Override
        public WaybillResult create(WaybillRequest req) {
            String rawCode = req.carrierCode() == null || req.carrierCode().isBlank()
                    ? "ZTO"
                    : req.carrierCode().strip().toUpperCase(Locale.ROOT);
            String prefix = switch (rawCode) {
                case "SF" -> "SF1688";
                case "ZTO" -> "ZTO753";
                case "YTO" -> "YT882";
                case "STO" -> "STO773";
                case "YD" -> "YD431";
                case "JD" -> "JDVA9";
                case "JTSD" -> "JT520";
                case "DBL" -> "DPK36";
                case "EMS" -> "EMS11";
                default -> "SIM88";
            };
            long n = seq.incrementAndGet();
            int hash = Math.abs(Objects.hash(req.orderId(), rawCode, n)) % 900000 + 100000;
            String trackingNo = prefix + hash + (n % 100);
            String waybillId = "wb_sim_" + rawCode.toLowerCase(Locale.ROOT) + "_" + hash + "_" + n;
            String dest = extractCityOrRegion(req.receiverAddress());
            String routingCode = Math.abs(dest.hashCode() % 899 + 100) + "-" + rawCode + "-0" + ((n % 8) + 1);

            var label = new LinkedHashMap<String, Object>();
            label.put("sandbox", true);
            label.put("watermark", "模拟电子面单 · 仅供沙箱联调（非真实快递凭证）");
            label.put("carrierCode", rawCode);
            label.put("carrierName", carrierDisplayName(rawCode));
            label.put("trackingNo", trackingNo);
            label.put("routingCode", routingCode);
            label.put("senderName", req.senderName() == null ? "" : req.senderName());
            label.put("senderPhone", req.senderPhone() == null ? "" : req.senderPhone());
            label.put("senderAddress", req.senderAddress() == null ? "" : req.senderAddress());
            label.put("receiverName", req.receiverName() == null ? "" : req.receiverName());
            label.put("receiverPhone", req.receiverPhone() == null ? "" : req.receiverPhone());
            label.put("receiverAddress", req.receiverAddress() == null ? "" : req.receiverAddress());
            label.put("itemSummary", req.itemSummary() == null ? "" : req.itemSummary());
            return new WaybillResult("SIMULATOR", waybillId, rawCode, trackingNo, codec.encode(label));
        }

        @Override
        public void cancel(String waybillId, String reason) {
            Checks.text(waybillId, "WAYBILL_ID", 100);
        }
    }
}
