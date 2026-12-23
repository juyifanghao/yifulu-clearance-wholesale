package com.yifulu.market.infrastructure.adapter.port.wechat;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayHttpClients;
import com.yifulu.market.infrastructure.gateway.GatewayJsonMaps;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;

import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;

/**
 * 微信小程序发货信息录入 HTTP 适配器（支持 Wire 注入用于离线契约测试）。
 * 默认关闭；未配置 AppID/AppSecret 或未显式开启 WECHAT_SHIPPING_UPLOAD_ENABLED=true 时严格 fail-closed。
 */
public final class WechatShippingAdapter implements WechatShippingPort {
    public interface Wire {
        GatewayHttpResponse send(String method, String url, Map<String, String> headers, String body);
    }

    private static final String UPLOAD_URL = "https://api.weixin.qq.com/wxa/sec/order/upload_shipping_info?access_token=";

    private final boolean enabled;
    private final String appId;
    private final String appSecret;
    private final Codec codec;
    private final WechatAccessTokenManager tokenManager;
    private final Wire wire;

    public WechatShippingAdapter(boolean enabled, String appId, String appSecret, Codec codec, Clock clock, Wire wire) {
        this(enabled, appId, appSecret, codec, clock, new WechatAccessTokenManager(clock), wire);
    }

    public WechatShippingAdapter(
            boolean enabled,
            String appId,
            String appSecret,
            Codec codec,
            Clock clock,
            WechatAccessTokenManager tokenManager,
            Wire wire) {
        this.enabled = enabled;
        this.appId = appId == null ? "" : appId.strip();
        this.appSecret = appSecret == null ? "" : appSecret.strip();
        this.codec = codec;
        this.tokenManager = Objects.requireNonNull(tokenManager, "tokenManager");
        this.wire = wire != null ? wire : defaultWire();
    }

    public static WechatShippingPort fromEnvironment(Map<String, String> env, Codec codec, Clock clock) {
        return fromEnvironment(env, Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false")), codec, clock);
    }

    public static WechatShippingPort fromEnvironment(Map<String, String> env, boolean liveMode, Codec codec,
            Clock clock) {
        return fromEnvironment(env, liveMode, codec, clock, new WechatAccessTokenManager(clock));
    }

    public static WechatShippingPort fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Codec codec,
            Clock clock,
            WechatAccessTokenManager tokenManager) {
        boolean simEnabled = Boolean.parseBoolean(env.getOrDefault("WECHAT_SHIPPING_SIMULATOR_ENABLED", "false"));
        boolean realEnabled = Boolean.parseBoolean(env.getOrDefault("WECHAT_SHIPPING_UPLOAD_ENABLED", "false"));
        if (simEnabled) {
            if (liveMode) {
                throw new IllegalArgumentException(
                        "WECHAT_SHIPPING_SIMULATOR_ENABLED is a sandbox-only tool and cannot start with LIVE_MODE=true");
            }
            if (realEnabled || !env.getOrDefault("WECHAT_APP_SECRET", "").isBlank()) {
                throw new IllegalArgumentException(
                        "WECHAT_SHIPPING_SIMULATOR_ENABLED cannot be combined with real WeChat shipping credentials");
            }
            return new SimulatedWechatShippingAdapter(clock);
        }
        return new WechatShippingAdapter(realEnabled, env.get("WECHAT_APP_ID"), env.get("WECHAT_APP_SECRET"), codec,
                clock, tokenManager, null);
    }

    @Override
    public boolean configured() {
        return enabled && !appId.isBlank() && !appSecret.isBlank();
    }

    @Override
    public UploadResult upload(UploadCommand uploadCommand) {
        BusinessException.require(configured(), PaymentErrorCode.WECHAT_SHIPPING_NOT_CONFIGURED);
        Checks.text(uploadCommand.transactionId(), "TRANSACTION_ID", 120);
        Checks.text(uploadCommand.payerOpenId(), "PAYER_OPENID", 120);

        String accessToken = accessToken();
        var item = new LinkedHashMap<String, Object>();
        if (uploadCommand.logisticsType() == 1) {
            item.put("tracking_no", uploadCommand.trackingNo());
            item.put("express_company", uploadCommand.expressCompany());
            if (uploadCommand.receiverContact() != null && !uploadCommand.receiverContact().isBlank()) {
                item.put("contact", Map.of("receiver_contact", uploadCommand.receiverContact()));
            }
        }
        item.put("item_desc", uploadCommand.itemDesc());

        var payload = new LinkedHashMap<String, Object>();
        payload.put("order_key", Map.of("order_number_type", 2, "transaction_id", uploadCommand.transactionId()));
        payload.put("logistics_type", uploadCommand.logisticsType());
        payload.put("delivery_mode", uploadCommand.splitDelivery() ? 2 : 1);
        payload.put("is_all_delivered", uploadCommand.allDelivered());
        payload.put("shipping_list", List.of(item));
        payload.put("upload_time", DateTimeFormatter.ISO_OFFSET_DATE_TIME
                .format(uploadCommand.uploadTime().truncatedTo(ChronoUnit.SECONDS).atOffset(ZoneOffset.ofHours(8))));
        payload.put("payer", Map.of("openid", uploadCommand.payerOpenId()));

        String encodedPayload = codec.encode(payload);
        UploadResult first = sendUpload(accessToken, encodedPayload);
        if (first.errCode() == 40001 || first.errCode() == 42001) {
            String refreshedToken = forceRefreshAccessToken(accessToken);
            return sendUpload(refreshedToken, encodedPayload);
        }
        return first;
    }

    private UploadResult sendUpload(String accessToken, String encodedPayload) {
        String encodedToken = URLEncoder.encode(accessToken, StandardCharsets.UTF_8);
        var resp = wire.send("POST", UPLOAD_URL + encodedToken, Map.of("Content-Type", "application/json"),
                encodedPayload);
        BusinessException.require(resp.status() == 200, "WECHAT_SHIPPING_HTTP_" + resp.status());
        var parsed = GatewayJsonMaps.parseObject(codec, resp.body(), GatewayErrorCode.WECHAT_SHIPPING_UNAVAILABLE);
        Object rawErrCode = parsed.get("errcode");
        if (rawErrCode != null && !(rawErrCode instanceof Number)) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SHIPPING_UNAVAILABLE);
        }
        int errCode = rawErrCode instanceof Number codeNumber ? codeNumber.intValue() : -1;
        String errMsg = GatewayJsonMaps.optionalString(parsed, "errmsg", "unknown",
                GatewayErrorCode.WECHAT_SHIPPING_UNAVAILABLE);
        String traceId = GatewayJsonMaps.optionalString(parsed, "rid", "",
                GatewayErrorCode.WECHAT_SHIPPING_UNAVAILABLE);
        return new UploadResult(errCode == 0, errCode, errMsg, traceId);
    }

    private String forceRefreshAccessToken(String failedToken) {
        try {
            return tokenManager.forceRefreshAccessToken(
                    appId,
                    appSecret,
                    failedToken,
                    codec,
                    (url, body) -> wire.send("POST", url, Map.of("Content-Type", "application/json"), body));
        } catch (WechatAccessTokenManager.TokenFetchException ex) {
            throw mapTokenException(ex);
        }
    }

    private String accessToken() {
        try {
            return tokenManager.getAccessToken(
                    appId,
                    appSecret,
                    codec,
                    (url, body) -> wire.send("POST", url, Map.of("Content-Type", "application/json"), body));
        } catch (WechatAccessTokenManager.TokenFetchException ex) {
            throw mapTokenException(ex);
        }
    }

    private static BusinessException mapTokenException(WechatAccessTokenManager.TokenFetchException ex) {
        if (ex.reason() == WechatAccessTokenManager.FailureReason.HTTP_ERROR) {
            return new BusinessException("WECHAT_TOKEN_HTTP_" + ex.httpStatus());
        }
        return new BusinessException(GatewayErrorCode.WECHAT_TOKEN_UNAVAILABLE);
    }

    private static Wire defaultWire() {
        return (method, url, headers, body) -> {
            try {
                var r = GatewayHttpClients.sendMethodUtf8(
                        method, url, headers, body, GatewayHttpClients.DEFAULT_REQUEST_TIMEOUT);
                return new GatewayHttpResponse(r.statusCode(), r.body());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BusinessException(GatewayErrorCode.WECHAT_SHIPPING_UNAVAILABLE);
            } catch (IOException e) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SHIPPING_UNAVAILABLE);
            }
        };
    }

    /** 演示与沙箱联调专用微信发货同步模拟器（LIVE_MODE=true 严格禁止启动）。 */
    private static final class SimulatedWechatShippingAdapter implements WechatShippingPort {
        private final Clock clock;
        private final java.util.concurrent.ConcurrentHashMap<String, Integer> attemptsByShipment = new java.util.concurrent.ConcurrentHashMap<>();

        SimulatedWechatShippingAdapter(Clock clock) {
            this.clock = clock;
        }

        @Override
        public boolean configured() {
            return true;
        }

        @Override
        public boolean simulator() {
            return true;
        }

        @Override
        public UploadResult upload(UploadCommand uploadCommand) {
            Checks.text(uploadCommand.transactionId(), "TRANSACTION_ID", 120);
            Checks.text(uploadCommand.payerOpenId(), "PAYER_OPENID", 120);
            int attempt = attemptsByShipment.merge(uploadCommand.shipmentId(), 1, Integer::sum);
            String tracking = uploadCommand.trackingNo() == null ? "" : uploadCommand.trackingNo();
            if (tracking.startsWith("SIM-FAIL-")) {
                return new UploadResult(false, 10060001, "模拟沙箱固定失败回执（仅供异常排障演练）",
                        "SIM_WXS_FAIL_" + uploadCommand.shipmentId());
            }
            if (tracking.startsWith("SIM-RETRY-") && attempt == 1) {
                return new UploadResult(false, -1, "模拟沙箱首次网络抖动超时（可点击重新同步恢复）",
                        "SIM_WXS_RETRY_" + uploadCommand.shipmentId());
            }
            String suffix = Integer.toHexString(
                    Objects.hash(uploadCommand.shipmentId(), uploadCommand.trackingNo(),
                            clock.instant().getEpochSecond()) & 0x7fffffff);
            return new UploadResult(true, 0, "ok (sandbox simulator)", "SIM_WXS_" + suffix);
        }
    }
}
