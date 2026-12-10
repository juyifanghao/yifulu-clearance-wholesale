package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;

/** A structural projection for case-produced read maps. Dynamic keys require a declared value shape. */
public final class ResponseShape {
    private final Function<Object, Object> project;
    private final Function<Function<Class<?>, Object>, Object> describe;

    private ResponseShape(Function<Object, Object> project, Function<Function<Class<?>, Object>, Object> describe) {
        this.project = project;
        this.describe = describe;
    }

    public Object schema(Function<Class<?>, Object> schemas) {
        return describe.apply(schemas);
    }

    Object apply(Object value) {
        return value == null ? null : project.apply(value);
    }

    static <S, D extends HttpData> ResponseShape model(Class<S> source, Class<D> dto, Function<S, D> mapper) {
        return new ResponseShape(v -> mapper.apply(source.cast(v)), schemas -> schemas.apply(dto));
    }

    static <D extends HttpData> ResponseShape dto(Class<D> dto) {
        return model(dto, dto, Function.identity());
    }

    private static ResponseShape scalar(Class<?> type, String jsonType) {
        return new ResponseShape(type::cast, s -> Map.of("type", jsonType));
    }

    static final ResponseShape TEXT = scalar(String.class, "string");
    static final ResponseShape FLAG = scalar(Boolean.class, "boolean");
    static final ResponseShape INTEGER = new ResponseShape(value -> {
        if (value instanceof Integer || value instanceof Long)
            return value;
        throw new IllegalStateException("Expected an integer response field");
    }, s -> Map.of("type", "integer", "format", "int64"));
    static final ResponseShape TIME = new ResponseShape(Instant.class::cast, s -> s.apply(Instant.class));
    static final ResponseShape ENUM = new ResponseShape(v -> ((Enum<?>) v).name(), s -> Map.of("type", "string"));

    static ResponseShape list(ResponseShape element) {
        return new ResponseShape(v -> {
            if (v instanceof Set<?> set) {
                var result = new LinkedHashSet<>();
                for (var item : set)
                    result.add(element.apply(item));
                return result;
            }
            return ((List<?>) v).stream().map(element::apply).toList();
        }, schemas -> Map.of("type", "array", "items", element.schema(schemas)));
    }

    static ResponseShape dictionary(ResponseShape element) {
        return new ResponseShape(v -> {
            var result = new LinkedHashMap<String, Object>();
            ((Map<?, ?>) v).forEach((key, item) -> result.put(String.class.cast(key), element.apply(item)));
            return result;
        }, schemas -> Map.of("type", "object", "additionalProperties", element.schema(schemas)));
    }

    ResponseShape nullable() {
        return new ResponseShape(project, schemas -> {
            var base = (Map<?, ?>) schema(schemas);
            if (base.containsKey("type")) {
                var result = new LinkedHashMap<Object, Object>(base);
                result.put("nullable", true);
                return result;
            }
            // OAS 3.0 Reference Objects ignore sibling keywords.
            return Map.of("anyOf", List.of(base, Map.of("type", "object", "nullable", true,
                    "enum", Collections.singletonList(null))));
        });
    }

    static Fields fields() {
        return new Fields();
    }

    static final class Fields {
        private final Map<String, ResponseShape> properties = new LinkedHashMap<>();

        private final Set<String> required = new TreeSet<>();

        Fields require(String names) {
            for (var name : names.split(" ")) {
                if (!properties.containsKey(name))
                    throw new IllegalArgumentException("Unknown response field " + name);
                required.add(name);
            }
            return this;
        }

        Fields add(ResponseShape shape, String names) {
            for (var name : names.split(" ")) {
                if (properties.putIfAbsent(name, shape) != null)
                    throw new IllegalArgumentException("Duplicate response field " + name);
            }
            return this;
        }

        ResponseShape build() {
            var fields = Map.copyOf(properties);
            var requiredFields = List.copyOf(required);
            return new ResponseShape(v -> {
                var source = toFieldMap(v);
                if (!source.keySet().containsAll(requiredFields))
                    throw new IllegalStateException("Missing required response field");
                var result = new LinkedHashMap<String, Object>();
                fields.forEach((name, shape) -> {
                    if (source.containsKey(name))
                        result.put(name, shape.apply(source.get(name)));
                });
                return result;
            }, schemas -> {
                var props = new TreeMap<String, Object>();
                fields.forEach((name, shape) -> props.put(name, shape.schema(schemas)));
                var schema = new LinkedHashMap<String, Object>();
                schema.put("type", "object");
                schema.put("properties", props);
                schema.put("additionalProperties", false);
                if (!requiredFields.isEmpty())
                    schema.put("required", requiredFields);
                return schema;
            });
        }

        private static Map<?, ?> toFieldMap(Object value) {
            if (value instanceof Map<?, ?> map) {
                return map;
            }
            if (value instanceof Record record) {
                var map = new LinkedHashMap<String, Object>();
                try {
                    for (var component : record.getClass().getRecordComponents()) {
                        map.put(component.getName(), component.getAccessor().invoke(record));
                    }
                } catch (ReflectiveOperationException ex) {
                    throw new IllegalStateException(ex);
                }
                return map;
            }
            throw new ClassCastException(value.getClass().getName() + " cannot be projected as object fields");
        }
    }

    static ResponseShape alternatives(Function<Object, ResponseShape> select, ResponseShape... variants) {
        var allowed = List.of(variants);
        return new ResponseShape(v -> {
            var shape = select.apply(v);
            if (!allowed.contains(shape))
                throw new IllegalStateException("Unpublished response variant");
            return shape.apply(v);
        }, schemas -> Map.of("anyOf", allowed.stream().map(shape -> shape.schema(schemas)).toList()));
    }
}
