package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.ApiCommandResponseDTO;
import com.yifulu.market.api.dto.ApiDataResponseDTO;
import com.yifulu.market.api.dto.CartViewResponseDTO;
import com.yifulu.market.api.dto.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.DashboardResponseDTO;
import com.yifulu.market.api.dto.HealthResponseDTO;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.api.dto.PageResponseDTO;
import com.yifulu.market.types.Codec;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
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
        return codec.encode(prepareForWire(data)).getBytes(StandardCharsets.UTF_8);
    }

    public static byte[] encodeDto(Codec codec, Object dto) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(dto, "dto");
        return codec.encode(prepareForWire(dto)).getBytes(StandardCharsets.UTF_8);
    }

    private static Object prepareForWire(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof ApiDataResponseDTO<?> env) {
            var map = new LinkedHashMap<String, Object>();
            map.put("requestId", env.requestId());
            map.put("data", prepareForWire(env.data()));
            return map;
        }
        if (value instanceof ApiCommandResponseDTO<?> env) {
            var map = new LinkedHashMap<String, Object>();
            map.put("requestId", env.requestId());
            map.put("txOutcome", env.txOutcome());
            map.put("replayed", env.replayed());
            map.put("data", prepareForWire(env.data()));
            return map;
        }
        if (value instanceof PageResponseDTO<?> page) {
            var map = new LinkedHashMap<String, Object>();
            map.put("items", page.items().stream().map(HttpEnvelope::prepareForWire).toList());
            map.put("nextCursor", page.nextCursor());
            return map;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(HttpEnvelope::prepareForWire).toList();
        }
        if (value instanceof HealthResponseDTO
                || value instanceof DashboardResponseDTO
                || value instanceof DashboardResponseDTO.MetricDefinitionsDTO
                || value instanceof CatalogItemResponseDTO
                || value instanceof CartViewResponseDTO.CartLineDTO) {
            return omitNullRecordComponents((Record) value);
        }
        if (value instanceof CartViewResponseDTO cart) {
            var map = new LinkedHashMap<String, Object>();
            map.put("id", cart.id());
            map.put("version", cart.version());
            map.put("ownerId", cart.ownerId());
            map.put("items", cart.items());
            map.put("merchantGroups", cart.merchantGroups().stream()
                    .map(HttpEnvelope::prepareCartMerchantGroup)
                    .toList());
            return map;
        }
        return value;
    }

    private static Map<String, Object> prepareCartMerchantGroup(CartViewResponseDTO.CartMerchantGroupDTO group) {
        var map = new LinkedHashMap<String, Object>();
        map.put("merchantId", group.merchantId());
        map.put("merchantName", group.merchantName());
        map.put("sellerType", group.sellerType());
        map.put("merchantActive", group.merchantActive());
        map.put("lines", group.lines().stream().map(HttpEnvelope::prepareForWire).toList());
        map.put("mixedProgress", group.mixedProgress());
        map.put("selectedCount", group.selectedCount());
        map.put("selectedGoodsCents", group.selectedGoodsCents());
        map.put("canCheckout", group.canCheckout());
        return map;
    }

    private static Map<String, Object> omitNullRecordComponents(Record record) {
        var map = new LinkedHashMap<String, Object>();
        try {
            for (var component : record.getClass().getRecordComponents()) {
                Object fieldValue = component.getAccessor().invoke(record);
                if (fieldValue != null) {
                    map.put(component.getName(), prepareForWire(fieldValue));
                }
            }
        } catch (ReflectiveOperationException ex) {
            throw new IllegalStateException(ex);
        }
        return map;
    }

    byte[] encode(Codec codec) {
        return codec.encode(fields).getBytes(StandardCharsets.UTF_8);
    }
}
