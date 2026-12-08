package com.yifulu.market.cases.kernel.port;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 纯 JDK 确定性 JSON 解析器（零第三方依赖、零 {@code java.io}、零 {@code Map<String, Object>}）。
 */
final class CanonicalJsonParser {
    sealed interface JsonNode permits JsonNull, JsonBoolean, JsonNumber, JsonString, JsonArray, JsonObject {
    }

    record JsonNull() implements JsonNode {
        static final JsonNull INSTANCE = new JsonNull();
    }

    record JsonBoolean(boolean value) implements JsonNode {}

    record JsonNumber(String rawText) implements JsonNode {}

    record JsonString(String value) implements JsonNode {}

    record JsonArray(List<JsonNode> elements) implements JsonNode {}

    record JsonObject(Map<String, JsonNode> fields) implements JsonNode {}

    private final String source;
    private int cursor;

    private CanonicalJsonParser(String source) {
        this.source = source;
    }

    static JsonNode parse(String json) {
        if (json == null || json.isBlank()) {
            throw new IllegalArgumentException("JSON 载荷不能为空");
        }
        CanonicalJsonParser parser = new CanonicalJsonParser(json);
        JsonNode root = parser.readValue();
        parser.skipWhitespace();
        if (parser.cursor != parser.source.length()) {
            throw new IllegalArgumentException("JSON 末尾存在多余字符，位置: " + parser.cursor);
        }
        return root;
    }

    private JsonNode readValue() {
        skipWhitespace();
        if (cursor >= source.length()) {
            throw new IllegalArgumentException("JSON 意外结束");
        }
        char current = source.charAt(cursor);
        return switch (current) {
            case '{' -> readObject();
            case '[' -> readArray();
            case '"' -> new JsonString(readString());
            case 't' -> readLiteral("true", new JsonBoolean(true));
            case 'f' -> readLiteral("false", new JsonBoolean(false));
            case 'n' -> readLiteral("null", JsonNull.INSTANCE);
            default -> readNumber();
        };
    }

    private JsonObject readObject() {
        expectChar('{');
        Map<String, JsonNode> fields = new LinkedHashMap<>();
        skipWhitespace();
        if (peekChar('}')) {
            cursor++;
            return new JsonObject(fields);
        }
        while (true) {
            skipWhitespace();
            String fieldName = readString();
            skipWhitespace();
            expectChar(':');
            JsonNode fieldValue = readValue();
            fields.put(fieldName, fieldValue);
            skipWhitespace();
            if (peekChar('}')) {
                cursor++;
                return new JsonObject(fields);
            }
            expectChar(',');
        }
    }

    private JsonArray readArray() {
        expectChar('[');
        List<JsonNode> elements = new ArrayList<>();
        skipWhitespace();
        if (peekChar(']')) {
            cursor++;
            return new JsonArray(elements);
        }
        while (true) {
            elements.add(readValue());
            skipWhitespace();
            if (peekChar(']')) {
                cursor++;
                return new JsonArray(elements);
            }
            expectChar(',');
        }
    }

    private String readString() {
        expectChar('"');
        StringBuilder builder = new StringBuilder();
        while (cursor < source.length()) {
            char current = source.charAt(cursor++);
            if (current == '"') {
                return builder.toString();
            }
            if (current == '\\') {
                builder.append(readEscapedChar());
            } else {
                builder.append(current);
            }
        }
        throw new IllegalArgumentException("JSON 字符串未闭合");
    }

    private char readEscapedChar() {
        if (cursor >= source.length()) {
            throw new IllegalArgumentException("JSON 转义字符未完成");
        }
        char escaped = source.charAt(cursor++);
        return switch (escaped) {
            case '"' -> '"';
            case '\\' -> '\\';
            case '/' -> '/';
            case 'b' -> '\b';
            case 'f' -> '\f';
            case 'n' -> '\n';
            case 'r' -> '\r';
            case 't' -> '\t';
            case 'u' -> readUnicodeEscape();
            default -> throw new IllegalArgumentException("非法 JSON 转义符: \\" + escaped);
        };
    }

    private char readUnicodeEscape() {
        if (cursor + 4 > source.length()) {
            throw new IllegalArgumentException("Unicode 转义长度不足");
        }
        String hex = source.substring(cursor, cursor + 4);
        cursor += 4;
        return (char) Integer.parseInt(hex, 16);
    }

    private JsonNode readLiteral(String literal, JsonNode node) {
        if (!source.startsWith(literal, cursor)) {
            throw new IllegalArgumentException("JSON 词法错误，期望: " + literal);
        }
        cursor += literal.length();
        return node;
    }

    private JsonNumber readNumber() {
        int start = cursor;
        while (cursor < source.length() && isNumberChar(source.charAt(cursor))) {
            cursor++;
        }
        if (cursor == start) {
            throw new IllegalArgumentException("JSON 非法数值起始字符，位置: " + cursor);
        }
        return new JsonNumber(source.substring(start, cursor));
    }

    private static boolean isNumberChar(char candidate) {
        return (candidate >= '0' && candidate <= '9')
                || candidate == '-'
                || candidate == '+'
                || candidate == '.'
                || candidate == 'e'
                || candidate == 'E';
    }

    private void skipWhitespace() {
        while (cursor < source.length() && Character.isWhitespace(source.charAt(cursor))) {
            cursor++;
        }
    }

    private boolean peekChar(char expected) {
        return cursor < source.length() && source.charAt(cursor) == expected;
    }

    private void expectChar(char expected) {
        if (cursor >= source.length() || source.charAt(cursor) != expected) {
            throw new IllegalArgumentException("JSON 语法错误，期望 '" + expected + "'，位置: " + cursor);
        }
        cursor++;
    }
}
