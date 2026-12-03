package com.yifulu.market.infrastructure.adapter.port.logistics;

import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;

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
                throw new BusinessException(FulfillmentErrorCode.LOGISTICS_TRACKING_NOT_CONFIGURED);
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
                throw new BusinessException(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
            }

            @Override
            public void cancel(String waybillId, String reason) {
                throw new BusinessException(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
            }
        };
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
                var response = client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
                return new GatewayHttpResponse(response.statusCode(), response.body());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new BusinessException(GatewayErrorCode.LOGISTICS_PROVIDER_UNAVAILABLE);
            } catch (IOException ioException) {
                throw new BusinessException(GatewayErrorCode.LOGISTICS_PROVIDER_UNAVAILABLE);
            }
        };
    }
}
