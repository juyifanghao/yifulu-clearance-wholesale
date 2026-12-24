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
        verifySchemaValue(API, schema, JSON.valueToTree(data), path);
    }

    static void verifySchemaValue(JsonNode rootApi, JsonNode schema, JsonNode value, String path) {
        if (value.isNull()) {
            assertTrue(allowsNull(rootApi, schema), path + " unexpectedly null");
            return;
        }
        if (schema.has("$ref")) {
            verifySchemaValue(rootApi, rootApi.at(schema.get("$ref").asText().substring(1)), value, path);
            return;
        }
        if (schema.has("allOf")) {
            for (var part : schema.required("allOf")) {
                verifySchemaValue(rootApi, part, value, path);
            }
            return;
        }
        if (schema.has("anyOf")) {
            int matches = 0;
            var failures = new ArrayList<String>();
            for (var variant : schema.required("anyOf")) {
                try {
                    verifySchemaValue(rootApi, variant, value, path);
                    matches++;
                } catch (org.opentest4j.AssertionFailedError mismatch) {
                    failures.add(mismatch.getMessage());
                }
            }
            assertTrue(matches >= 1, () -> path + " must match at least one anyOf schema. " + failures);
            return;
        }
        if (schema.has("oneOf")) {
            int matches = 0;
            var failures = new ArrayList<String>();
            for (var variant : schema.required("oneOf")) {
                try {
                    verifySchemaValue(rootApi, variant, value, path);
                    matches++;
                } catch (org.opentest4j.AssertionFailedError mismatch) {
                    failures.add(mismatch.getMessage());
                }
            }
            assertEquals(1, matches, () -> path + " must match exactly one response model. " + failures);
            return;
        }
        if (schema.has("enum")) {
            assertTrue(value.isTextual(), path + " expected enum string");
            boolean found = false;
            for (var item : schema.required("enum")) {
                if (item.isTextual() && item.asText().equals(value.asText())) {
                    found = true;
                    break;
                }
            }
            assertTrue(found, path + " enum mismatch: " + value.asText());
            return;
        }
        switch (schema.required("type").asText()) {
            case "object" -> {
                assertTrue(value.isObject(), path);
                var fields = schema.get("properties");
                if (fields != null) {
                    var actual = new TreeSet<String>();
                    var expected = new TreeSet<String>();
                    var required = new TreeSet<String>();
                    value.fieldNames().forEachRemaining(actual::add);
                    fields.fieldNames().forEachRemaining(expected::add);
                    if (schema.has("required")) {
                        schema.get("required").forEach(node -> required.add(node.asText()));
                    } else {
                        required.addAll(expected);
                    }
                    assertTrue(expected.containsAll(actual),
                            () -> path + " contains undeclared fields: " + actual + " not in " + expected);
                    assertTrue(actual.containsAll(required),
                            () -> path + " missing required fields: " + required + " vs actual " + actual);
                    actual.forEach(key -> verifySchemaValue(rootApi, fields.get(key), value.get(key),
                            path + "." + key));
                } else {
                    var type = schema.required("additionalProperties");
                    value.elements().forEachRemaining(entry -> verifySchemaValue(rootApi, type, entry, path + "{}"));
                }
            }
            case "array" -> {
                assertTrue(value.isArray(), path);
                for (var entry : value)
                    verifySchemaValue(rootApi, schema.required("items"), entry, path + "[]");
            }
            case "string" -> assertTrue(value.isTextual(), path);
            case "boolean" -> assertTrue(value.isBoolean(), path);
            case "integer" ->
                assertTrue(value.isNumber() && value.decimalValue().stripTrailingZeros().scale() <= 0, path);
            default -> fail("Unknown command field type at " + path);
        }
    }

    private static boolean allowsNull(JsonNode rootApi, JsonNode schema) {
        if (schema.has("$ref")) {
            assertEquals(1, schema.size(), "$ref must not carry sibling keywords in OAS 3.0.3");
            return allowsNull(rootApi, rootApi.at(schema.get("$ref").asText().substring(1)));
        }
        boolean hasType = schema.has("type");
        boolean localTypeAllowsNull = false;
        if (hasType) {
            if (!schema.path("nullable").asBoolean()) {
                return false;
            }
            if (schema.has("enum")) {
                boolean enumHasNull = false;
                for (var item : schema.required("enum")) {
                    if (item.isNull()) {
                        enumHasNull = true;
                        break;
                    }
                }
                if (!enumHasNull) {
                    return false;
                }
            }
            localTypeAllowsNull = true;
        }
        boolean hasCombinator = schema.has("allOf") || schema.has("anyOf") || schema.has("oneOf");
        if (!hasCombinator) {
            return localTypeAllowsNull;
        }
        if (schema.has("allOf")) {
            for (var part : schema.required("allOf")) {
                if (!allowsNull(rootApi, part)) {
                    return false;
                }
            }
        }
        if (schema.has("anyOf")) {
            boolean any = false;
            for (var variant : schema.required("anyOf")) {
                if (allowsNull(rootApi, variant)) {
                    any = true;
                    break;
                }
            }
            if (!any) {
                return false;
            }
        }
        if (schema.has("oneOf")) {
            int count = 0;
            for (var variant : schema.required("oneOf")) {
                if (allowsNull(rootApi, variant)) {
                    count++;
                }
            }
            if (count != 1) {
                return false;
            }
        }
        return true;
    }
}
