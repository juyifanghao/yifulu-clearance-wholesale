package com.yifulu.market.verification;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** Compare decoded HTTP data with the published command's object fields, including each populated list and map. */
final class PublishedCommandFields {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final JsonNode API = loadContract();

    private static JsonNode loadContract() {
        var root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        for (var directory = root; directory != null; directory = directory.getParent()) {
            var contract = directory.resolve("docs/api/openapi.json");
            if (Files.isRegularFile(contract)) {
                try {
                    return JSON.readTree(contract.toFile());
                } catch (IOException failure) {
                    throw new IllegalStateException("Cannot read " + contract, failure);
                }
            }
        }
        throw new IllegalStateException("Cannot locate published command contract from " + root);
    }

    static void check(String path, Map<?, ?> data) {
        var schema = API.path("paths").required(path)
                .at("/post/responses/200/content/application~1json/schema/properties/data");
        check(schema, JSON.valueToTree(data), path);
    }

    private static void check(JsonNode schema, JsonNode value, String path) {
        if (schema.has("$ref"))
            schema = API.at(schema.get("$ref").asText().substring(1));
        if (schema.has("oneOf")) {
            int matches = 0;
            var failures = new ArrayList<String>();
            for (var variant : schema.required("oneOf")) {
                try {
                    check(variant, value, path);
                    matches++;
                } catch (org.opentest4j.AssertionFailedError mismatch) {
                    failures.add(mismatch.getMessage());
                }
            }
            assertEquals(1, matches, () -> path + " must match exactly one response model. " + failures);
            return;
        }
        if (value.isNull()) {
            assertTrue(schema.path("nullable").asBoolean(), path + " unexpectedly null");
            return;
        }
        switch (schema.required("type").asText()) {
            case "object" -> {
                assertTrue(value.isObject(), path);
                var fields = schema.get("properties");
                if (fields != null) {
                    var actual = new TreeSet<String>();
                    var expected = new TreeSet<String>();
                    value.fieldNames().forEachRemaining(actual::add);
                    fields.fieldNames().forEachRemaining(expected::add);
                    assertEquals(expected, actual, path);
                    fields.fields()
                            .forEachRemaining(e -> check(e.getValue(), value.get(e.getKey()), path + "." + e.getKey()));
                } else {
                    var type = schema.required("additionalProperties");
                    value.elements().forEachRemaining(entry -> check(type, entry, path + "{}"));
                }
            }
            case "array" -> {
                assertTrue(value.isArray(), path);
                for (var entry : value)
                    check(schema.required("items"), entry, path + "[]");
            }
            case "string" -> assertTrue(value.isTextual(), path);
            case "boolean" -> assertTrue(value.isBoolean(), path);
            case "integer" ->
                assertTrue(value.isNumber() && value.decimalValue().stripTrailingZeros().scale() <= 0, path);
            default -> fail("Unknown command field type at " + path);
        }
    }
}
