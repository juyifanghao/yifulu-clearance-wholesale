package com.yifulu.market.infrastructure.mybatis;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 纯 JDK 轻量级 JSON 解析器，专门用于解析 MySQL 8.0 {@code EXPLAIN FORMAT=JSON} 执行计划树。
 *
 * <p>不引入外部 JSON 依赖，保持 {@code market-infrastructure} 模块边界纯净。
 */
final class ExplainJsonParser {
    private final String jsonText;
    private int cursor;

    private ExplainJsonParser(String jsonText) {
        this.jsonText = jsonText;
        this.cursor = 0;
    }

    /** 将合法 JSON 文本解析为 Map / List / String / Number / Boolean / null 对象树。 */
    static Object parse(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            throw new MyBatisGuardException("EXPLAIN FORMAT=JSON 返回内容为空");
        }
        var parser = new ExplainJsonParser(rawJson);
        Object value = parser.readValue();
        parser.skipWhitespace();
        if (parser.cursor != parser.jsonText.length()) {
            throw new MyBatisGuardException("EXPLAIN JSON 尾部存在未解析字符，位置=" + parser.cursor);
        }
        return value;
    }

    private Object readValue() {
        skipWhitespace();
        if (cursor >= jsonText.length()) {
            throw new MyBatisGuardException("EXPLAIN JSON 意外结束");
        }
        char current = jsonText.charAt(cursor);
        if (current == '{') {
            return readObject();
        }
        if (current == '[') {
            return readArray();
        }
        if (current == '"') {
            return readString();
        }
        if (current == 't' || current == 'f') {
            return readBoolean();
        }
        if (current == 'n') {
            return readNull();
        }
        return readNumber();
    }

    private Map<String, Object> readObject() {
        cursor++;
        var result = new LinkedHashMap<String, Object>();
        skipWhitespace();
        if (peekChar('}')) {
            cursor++;
            return result;
        }
        while (true) {
            skipWhitespace();
            String key = readString();
            skipWhitespace();
            expectChar(':');
            Object value = readValue();
            result.put(key, value);
            skipWhitespace();
            if (peekChar('}')) {
                cursor++;
                return result;
            }
            expectChar(',');
        }
    }

    private List<Object> readArray() {
        cursor++;
        var result = new ArrayList<Object>();
        skipWhitespace();
        if (peekChar(']')) {
            cursor++;
            return result;
        }
        while (true) {
            result.add(readValue());
            skipWhitespace();
            if (peekChar(']')) {
                cursor++;
                return result;
            }
            expectChar(',');
        }
    }

    private String readString() {
        expectChar('"');
        var builder = new StringBuilder();
        while (cursor < jsonText.length()) {
            char current = jsonText.charAt(cursor++);
            if (current == '"') {
                return builder.toString();
            }
            if (current == '\\') {
                builder.append(readEscapedChar());
            } else {
                builder.append(current);
            }
        }
        throw new MyBatisGuardException("EXPLAIN JSON 字符串未闭合");
    }

    private char readEscapedChar() {
        if (cursor >= jsonText.length()) {
            throw new MyBatisGuardException("EXPLAIN JSON 转义序列不完整");
        }
        char escaped = jsonText.charAt(cursor++);
        return switch (escaped) {
            case '"', '\\', '/' -> escaped;
            case 'b' -> '\b';
            case 'f' -> '\f';
            case 'n' -> '\n';
            case 'r' -> '\r';
            case 't' -> '\t';
            case 'u' -> readUnicodeEscape();
            default -> throw new MyBatisGuardException("EXPLAIN JSON 包含非法转义字符: \\" + escaped);
        };
    }

    private char readUnicodeEscape() {
        if (cursor + 4 > jsonText.length()) {
            throw new MyBatisGuardException("EXPLAIN JSON Unicode 转义不完整");
        }
        String hex = jsonText.substring(cursor, cursor + 4);
        cursor += 4;
        return (char) Integer.parseInt(hex, 16);
    }

    private Boolean readBoolean() {
        if (jsonText.startsWith("true", cursor)) {
            cursor += 4;
            return Boolean.TRUE;
        }
        if (jsonText.startsWith("false", cursor)) {
            cursor += 5;
            return Boolean.FALSE;
        }
        throw new MyBatisGuardException("EXPLAIN JSON 布尔字面量非法，位置=" + cursor);
    }

    private Object readNull() {
        if (jsonText.startsWith("null", cursor)) {
            cursor += 4;
            return null;
        }
        throw new MyBatisGuardException("EXPLAIN JSON null 字面量非法，位置=" + cursor);
    }

    private Number readNumber() {
        int start = cursor;
        if (peekChar('-')) {
            cursor++;
        }
        while (cursor < jsonText.length() && isNumberChar(jsonText.charAt(cursor))) {
            cursor++;
        }
        String token = jsonText.substring(start, cursor);
        if (token.isEmpty()) {
            throw new MyBatisGuardException("EXPLAIN JSON 数字字面量为空，位置=" + start);
        }
        if (token.indexOf('.') >= 0 || token.indexOf('e') >= 0 || token.indexOf('E') >= 0) {
            return Double.valueOf(token);
        }
        return Long.valueOf(token);
    }

    private static boolean isNumberChar(char candidate) {
        return (candidate >= '0' && candidate <= '9')
                || candidate == '.'
                || candidate == 'e'
                || candidate == 'E'
                || candidate == '+'
                || candidate == '-';
    }

    private void skipWhitespace() {
        while (cursor < jsonText.length() && Character.isWhitespace(jsonText.charAt(cursor))) {
            cursor++;
        }
    }

    private boolean peekChar(char expected) {
        return cursor < jsonText.length() && jsonText.charAt(cursor) == expected;
    }

    private void expectChar(char expected) {
        if (cursor >= jsonText.length() || jsonText.charAt(cursor) != expected) {
            throw new MyBatisGuardException("EXPLAIN JSON 期望字符 '" + expected + "'，位置=" + cursor);
        }
        cursor++;
    }
}
