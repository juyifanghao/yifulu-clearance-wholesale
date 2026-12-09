package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.types.Codec;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Objects;

/** The JSON encoder only accepts success data with an explicit wire type or structural projection. */
public final class HttpEnvelope {
    private final Map<String, ?> fields;

    private HttpEnvelope(Map<String, ?> fields) {
        this.fields = fields;
    }

    static HttpEnvelope success(String requestId, HttpData data) {
        return new HttpEnvelope(Map.of("requestId", requestId, "data", data));
    }

    static HttpEnvelope commandSuccess(String requestId, HttpData data, String txOutcome, boolean replayed) {
        return new HttpEnvelope(Map.of(
                "requestId", requestId,
                "txOutcome", txOutcome,
                "replayed", replayed,
                "data", data));
    }

    static HttpEnvelope project(String requestId, ResponseShape shape, Object source) {
        return new HttpEnvelope(Map.of("requestId", requestId, "data", shape.apply(source)));
    }

    static HttpEnvelope commandProject(String requestId, ResponseShape shape, Object source, String txOutcome,
            boolean replayed) {
        return new HttpEnvelope(Map.of(
                "requestId", requestId,
                "txOutcome", txOutcome,
                "replayed", replayed,
                "data", shape.apply(source)));
    }

    static HttpEnvelope error(String requestId, String code) {
        return new HttpEnvelope(Map.of("requestId", requestId, "code", code, "message", code));
    }

    static HttpEnvelope commandError(String requestId, String code, String txOutcome) {
        return new HttpEnvelope(Map.of(
                "requestId", requestId,
                "code", code,
                "message", code,
                "txOutcome", txOutcome));
    }

    static String disclosureSnapshot(Codec codec, String scene, String raw) {
        return codec.encode(HistoricalSnapshot.disclosure(codec, scene, raw));
    }

    static String reviewSnapshot(Codec codec, String targetType, String raw) {
        return codec.encode(HistoricalSnapshot.review(codec, targetType, raw));
    }

    public static byte[] encodeHttpData(Codec codec, HttpData data) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(data, "data");
        return codec.encode(data).getBytes(StandardCharsets.UTF_8);
    }

    public static byte[] encodeDto(Codec codec, Object dto) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(dto, "dto");
        return codec.encode(dto).getBytes(StandardCharsets.UTF_8);
    }

    byte[] encode(Codec codec) {
        return codec.encode(fields).getBytes(StandardCharsets.UTF_8);
    }
}
