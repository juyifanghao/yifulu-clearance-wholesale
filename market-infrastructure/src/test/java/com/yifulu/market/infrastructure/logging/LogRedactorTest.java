package com.yifulu.market.infrastructure.logging;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** {@link LogRedactor} 纯脱敏、异常链递归脱敏、CRLF 注入防护与 SQL 异常提取单元测试。 */
class LogRedactorTest {
    @ParameterizedTest
    @ValueSource(strings = {
            "password",
            "db_password",
            "apiKey",
            "access_token",
            "private-key",
            "Authorization",
            "phone",
            "contact_phone",
            "openId",
            "cookie",
            "set-cookie",
            "tax_id",
            "bank_account",
            "pickup_code",
            "jdbcUrl",
            "v3_key",
            "pii_keys",
            "backup_encryption_key"
    })
    void detectsSensitiveKeys(String key) {
        assertTrue(LogRedactor.isSensitiveKey(key), key);
    }

    @ParameterizedTest
    @ValueSource(strings = {"orderId", "merchantId", "status", "event", "latencyMs", "code"})
    void leavesSafeKeysUnredacted(String key) {
        assertFalse(LogRedactor.isSensitiveKey(key), key);
    }

    @Test
    void redactsBearerBasicWechatPayPemJdbcAndSecretKvInText() {
        String bearer = LogRedactor.redactSensitiveText("Authorization: Bearer eyJhbGciOi.secret.sig");
        assertFalse(bearer.contains("eyJhbGciOi.secret.sig"));
        assertTrue(bearer.contains("[REDACTED]"));

        String basic = LogRedactor.redactSensitiveText("header Basic dXNlcjpwYXNz");
        assertFalse(basic.contains("dXNlcjpwYXNz"));
        assertTrue(basic.contains("Basic [REDACTED]"));

        String wx = LogRedactor.redactSensitiveText(
                "WECHATPAY2-SHA256-RSA2048 mchid=\"123\",nonce_str=\"abc\",timestamp=\"1700000000\",serial_no=\"SER\",signature=\"SIG==\"");
        assertEquals("WECHATPAY2-SHA256-RSA2048 [REDACTED]", wx);
        assertEquals("WECHATPAY2-SHA256-RSA2048 [REDACTED]", LogRedactor.redactSensitiveText(wx));
        for (String secret : List.of("123", "nonce_str", "abc", "1700000000", "serial_no", "SER", "signature",
                "SIG==")) {
            assertFalse(wx.contains(secret), secret);
        }

        String wxSpaced = LogRedactor.redactSensitiveText(
                "WECHATPAY2-SHA256-RSA2048 mchid=\"123\", sig=xyz; next=ok");
        assertEquals("WECHATPAY2-SHA256-RSA2048 [REDACTED]; next=ok", wxSpaced);
        assertFalse(wxSpaced.contains("123"));
        assertFalse(wxSpaced.contains("sig"));
        assertFalse(wxSpaced.contains("xyz"));
        assertEquals("WECHATPAY2-SHA256-RSA2048 [REDACTED]", LogRedactor.redactSensitiveText(
                "WECHATPAY2-SHA256-RSA2048 [REDACTED],mchid=\"123\",signature=\"SIG==\""));
        assertEquals("WECHATPAY2-SHA256-RSA2048 [REDACTED]", LogRedactor.redactSensitiveText(
                "WECHATPAY2-SHA256-RSA2048 [REDACTED]real_sig"));
        assertEquals("{header=WECHATPAY2-SHA256-RSA2048 [REDACTED]}", LogRedactor.redactSensitiveText(
                "{header=WECHATPAY2-SHA256-RSA2048 mchid=\"123\",signature=\"SIG==\"}"));

        var wxLogFields = new LinkedHashMap<String, Object>();
        wxLogFields.put("header", "WECHATPAY2-SHA256-RSA2048 mchid=\"123\",signature=\"SIG==\"");
        wxLogFields.put("orderId", "ORD-999");
        wxLogFields.put("status", "PAID");
        assertEquals(
                "{header=WECHATPAY2-SHA256-RSA2048 [REDACTED], orderId=ORD-999, status=PAID}",
                LogRedactor.sanitizeSingleLine(wxLogFields));
        assertEquals(
                "wx failed: WECHATPAY2-SHA256-RSA2048 [REDACTED], status=502, orderId=ORD-999",
                LogRedactor.redactSensitiveText(
                        "wx failed: WECHATPAY2-SHA256-RSA2048 mchid=\"123\",signature=\"SIG==\", status=502, orderId=ORD-999"));
        assertEquals(
                "WECHATPAY2-SHA256-RSA2048 [REDACTED], orderId=ORD-999",
                LogRedactor.redactSensitiveText("WECHATPAY2-SHA256-RSA2048 [REDACTED], orderId=ORD-999"));

        String pem = LogRedactor.redactSensitiveText(
                "key=-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAK\n-----END RSA PRIVATE KEY----- end");
        assertFalse(pem.contains("MIIEowIBAAK"));
        assertTrue(pem.contains("[REDACTED_PRIVATE_KEY]"));

        String uri = LogRedactor
                .redactSensitiveText("jdbc:mysql://appuser:superSecret@127.0.0.1:3306/market?password=abc");
        assertFalse(uri.contains("superSecret"));
        assertFalse(uri.contains("password=abc"));
        assertTrue(uri.contains("[REDACTED]@"));
        assertTrue(uri.contains("[REDACTED_JDBC_PARAMS]"));

        String jsonKv = LogRedactor.redactSensitiveText("{\"access_token\":\"tok_999\",\"ok\":true}");
        assertFalse(jsonKv.contains("tok_999"));
        assertTrue(jsonKv.contains("\"access_token\":\"[REDACTED]\""));
        assertTrue(jsonKv.contains("\"ok\":true"));

        String textKv = LogRedactor.redactSensitiveText("x-supplier-key: sup_live_secret, ok=1");
        assertFalse(textKv.contains("sup_live_secret"));
        assertTrue(textKv.contains("x-supplier-key:[REDACTED]"));
        assertTrue(textKv.contains("ok=1"));
    }

    @Test
    void sanitizeFieldsRedactsNestedMapsListsAndCapsDepth() {
        var input = new LinkedHashMap<String, Object>();
        input.put("event", "order.paid");
        input.put("phone", "13800138000");
        input.put(null, "ignored");
        input.put("nested", Map.of(
                "token", "secret_tok",
                "items", List.of("Bearer raw_jwt", Map.of("password", "pw123"))));

        Map<String, Object> sanitized = LogRedactor.sanitizeFields(input);
        assertEquals("order.paid", sanitized.get("event"));
        assertEquals("[REDACTED]", sanitized.get("phone"));
        assertFalse(sanitized.containsKey(null));

        @SuppressWarnings("unchecked")
        var nested = (Map<String, Object>) sanitized.get("nested");
        assertEquals("[REDACTED]", nested.get("token"));
        @SuppressWarnings("unchecked")
        var items = (List<Object>) nested.get("items");
        assertEquals("Bearer [REDACTED]", items.get(0));
        assertEquals(Map.of("password", "[REDACTED]"), items.get(1));

        Object deep = "leaf";
        for (int i = 0; i < 12; i++) {
            deep = List.of(deep);
        }
        String deepText = String.valueOf(LogRedactor.sanitizeValue(deep, 0));
        assertTrue(deepText.contains("[MAX_DEPTH]"), deepText);
    }

    @Test
    void sanitizeThrowableRedactsRecursivelyPreservesStackAndHandlesCycles() {
        var root = new SQLException("connect failed jdbc:mysql://u:rootpw@db:3306/app?useSSL=false", "08001", 2003);
        var suppressed = new IllegalStateException("cleanup Bearer sup_secret_tok");
        var top = new RuntimeException("auth password=top_secret", root);
        top.addSuppressed(suppressed);

        Throwable clean = LogRedactor.sanitizeThrowable(top);
        assertNotNull(clean);
        assertTrue(clean.toString().startsWith(RuntimeException.class.getName()));
        assertFalse(clean.getMessage().contains("top_secret"));
        assertTrue(clean.getStackTrace().length > 0);

        Throwable cleanCause = clean.getCause();
        assertNotNull(cleanCause);
        assertTrue(cleanCause.toString().startsWith(SQLException.class.getName()));
        assertFalse(cleanCause.getMessage().contains("rootpw"));
        assertFalse(cleanCause.getMessage().contains("useSSL=false"));

        assertEquals(1, clean.getSuppressed().length);
        assertFalse(clean.getSuppressed()[0].getMessage().contains("sup_secret_tok"));

        var cyclicA = new RuntimeException("a token=111");
        var cyclicB = new RuntimeException("b token=222", cyclicA);
        cyclicA.initCause(cyclicB);
        Throwable cleanCycle = LogRedactor.sanitizeThrowable(cyclicA);
        assertNotNull(cleanCycle);
        assertFalse(cleanCycle.getMessage().contains("111"));
        assertNotNull(cleanCycle.getCause());
        assertFalse(cleanCycle.getCause().getMessage().contains("222"));
    }

    @Test
    void sanitizeSingleLinePreventsCrlfInjectionAndRedactsMapsWithoutHandRolledJson() {
        String singleLine = LogRedactor.sanitizeSingleLine("line1\r\nBearer secret_abc\nline3");
        assertFalse(singleLine.contains("\r"));
        assertFalse(singleLine.contains("\n"));
        assertFalse(singleLine.contains("secret_abc"));
        assertEquals("line1\\r\\nBearer [REDACTED]\\nline3", singleLine);

        String mapLine = LogRedactor.sanitizeSingleLine(Map.of(
                "note", "hello\nworld",
                "authorization", "Bearer top_secret"));
        assertFalse(mapLine.contains("\n"));
        assertFalse(mapLine.contains("top_secret"));
        assertTrue(mapLine.contains("authorization=[REDACTED]"));
        assertFalse(mapLine.contains("[REDACTED]]"));
        assertEquals("{note=Bearer [REDACTED]}", LogRedactor.sanitizeSingleLine(Map.of("note", "Bearer top_secret")));
        assertEquals("{header=Bearer [REDACTED]}", LogRedactor.redactSensitiveText("{header=Bearer secret}"));
        assertEquals("{header=Bearer [REDACTED]}", LogRedactor.redactSensitiveText("{header=Bearer [REDACTED]}"));
        assertEquals("Bearer [REDACTED]", LogRedactor.redactSensitiveText("Bearer [REDACTED]"));
        assertEquals("Bearer [REDACTED]", LogRedactor.redactSensitiveText("Bearer [REDACTED]real_secret"));
        assertEquals("", LogRedactor.sanitizeSingleLine(null));
    }

    @Test
    void findSqlExceptionWalksCauseChainSafely() {
        var sql = new SQLException("deadlock", "40001", 1213);
        var wrapped = new RuntimeException("outer", new IllegalStateException("mid", sql));
        assertSame(sql, LogRedactor.findSqlException(sql));
        assertSame(sql, LogRedactor.findSqlException(wrapped));
        assertNull(LogRedactor.findSqlException(new IllegalArgumentException("no sql")));

        var cycleA = new RuntimeException("a");
        var cycleB = new RuntimeException("b", cycleA);
        cycleA.initCause(cycleB);
        assertNull(LogRedactor.findSqlException(cycleA));
    }
}
