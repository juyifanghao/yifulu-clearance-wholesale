package com.yifulu.market.infrastructure.adapter.port.logistics;

import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory.Wire;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.Codec;
import java.util.HashMap;
import java.util.Map;

/** 标准化 HTTP JSON 电子面单取号与取消适配器。 */
final class HttpJsonWaybillAdapter implements WaybillPort {
    private final String endpoint;
    private final String apiKey;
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
        var headers = new HashMap<>(
                Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey));
        if (requestReference != null)
            headers.put("Idempotency-Key", requestReference);
        var response = wire.send("POST", endpoint + "/create", headers, codec.encode(request));
        BusinessException.require(response.status() == 200, GatewayErrorCode.WAYBILL_PROVIDER_UNAVAILABLE);
        var parsed = (Map<String, Object>) codec.parse(response.body());
        String waybillId = Checks.text((String) parsed.get("waybillId"), "WAYBILL_ID", 100);
        String trackingNo = Checks.text((String) parsed.get("trackingNo"), "TRACKING_NO", 100);
        String carrier = parsed.get("carrierCode") instanceof String carrierText && !carrierText.isBlank()
                ? carrierText
                : request.carrierCode();
        String printPayload = parsed.get("printPayload") instanceof String payloadText ? payloadText : "";
        return new WaybillResult("HTTP_JSON", waybillId, carrier, trackingNo, printPayload);
    }

    @Override
    public void cancel(String waybillId, String reason) {
        var response = wire.send("POST", endpoint + "/cancel",
                Map.of("Content-Type", "application/json", "Authorization", "Bearer " + apiKey),
                codec.encode(Map.of("waybillId", waybillId, "reason", reason == null ? "" : reason)));
        BusinessException.require(response.status() == 200 || response.status() == 204,
                GatewayErrorCode.WAYBILL_PROVIDER_UNAVAILABLE);
    }
}
