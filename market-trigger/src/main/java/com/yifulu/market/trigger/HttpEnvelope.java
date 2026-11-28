package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.HttpData;
import java.util.Map;
import com.yifulu.market.types.Codec;
import java.nio.charset.StandardCharsets;

/** The JSON encoder only accepts success data with an explicit wire type or structural projection. */
final class HttpEnvelope {
    private final Map<String, ?> fields;

    private HttpEnvelope(Map<String, ?> fields) {
        this.fields = fields;
    }

    static HttpEnvelope success(String requestId, HttpData data) {
        return new HttpEnvelope(Map.of("requestId", requestId, "data", data));
    }

    static HttpEnvelope project(String requestId, ResponseShape shape, Object source) {
        return new HttpEnvelope(Map.of("requestId", requestId, "data", shape.apply(source)));
    }

    static HttpEnvelope error(String requestId, String code) {
        return new HttpEnvelope(Map.of("requestId", requestId, "code", code, "message", code));
    }

    static String disclosureSnapshot(Codec codec, String scene, String raw) {
        return codec.encode(HistoricalSnapshot.disclosure(codec, scene, raw));
    }

    static String reviewSnapshot(Codec codec, String targetType, String raw) {
        return codec.encode(HistoricalSnapshot.review(codec, targetType, raw));
    }

    byte[] encode(Codec codec) {
        return codec.encode(fields).getBytes(StandardCharsets.UTF_8);
    }
}
