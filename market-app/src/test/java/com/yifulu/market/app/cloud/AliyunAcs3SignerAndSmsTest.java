package com.yifulu.market.app.cloud;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.shared.adapter.port.SmsNotificationPort.SendSmsResult;
import com.yifulu.market.domain.shared.adapter.port.SmsNotificationPort.SmsSendCommand;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer.QueryParam;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer.SignRequest;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer.SignedResult;
import com.yifulu.market.infrastructure.cloud.AliyunSmsAdapter;
import com.yifulu.market.infrastructure.cloud.AliyunSmsConfig;
import com.yifulu.market.infrastructure.cloud.AliyunSmsException;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

/**
 * 阿里云 ACS3-HMAC-SHA256 签名向量与端口 {@code 18119} 本地 OpenAPI 仿真端到端测试。
 */
class AliyunAcs3SignerAndSmsTest {

    private static final int SIMULATOR_PORT = 18119;
    private static final String TEST_AK = "TEST_SMS_AK_P5_001";
    private static final String TEST_SK = "TEST_SMS_SECRET_KEY_P5_DO_NOT_LEAK_9988";
    private static final String TEST_PHONE = "13812345678";
    private static final String MASKED_PHONE = "138****5678";

    @Test
    void acs3SignatureVectorMatchesExpectedCanonicalRequestAndHmacByteForByte() throws Exception {
        Instant fixedTime = Instant.parse("2026-12-07T08:30:45Z");
        String nonce = "nonce-fixed-20261207-001";
        List<QueryParam> params = List.of(
                new QueryParam("TemplateCode", "SMS_20260001"),
                new QueryParam("SignName", "易富路批发"),
                new QueryParam("PhoneNumbers", TEST_PHONE),
                new QueryParam("TemplateParam", "{\"code\":\"654321\",\"note\":\"测试/报价+100% ~\"}"),
                new QueryParam("OutId", "out-2026-001"));

        SignedResult signed = AliyunAcs3Signer.sign(new SignRequest(
                "POST",
                "/",
                params,
                Map.of("User-Agent", "ignored-non-acs-header"),
                "dysmsapi.aliyuncs.com",
                "SendSms",
                "2017-05-25",
                new byte[0],
                TEST_AK,
                TEST_SK,
                fixedTime,
                nonce));

        String expectedCanonicalQuery = "OutId=out-2026-001"
                + "&PhoneNumbers=13812345678"
                + "&SignName=%E6%98%93%E5%AF%8C%E8%B7%AF%E6%89%B9%E5%8F%91"
                + "&TemplateCode=SMS_20260001"
                + "&TemplateParam=%7B%22code%22%3A%22654321%22%2C%22note%22%3A%22%E6%B5%8B%E8%AF%95%2F%E6%8A%A5%E4%BB%B7%2B100%25%20~%22%7D";
        String expectedSignedHeaders = "host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version";
        String expectedCanonicalRequest = "POST\n"
                + "/\n"
                + expectedCanonicalQuery + "\n"
                + "host:dysmsapi.aliyuncs.com\n"
                + "x-acs-action:SendSms\n"
                + "x-acs-content-sha256:" + AliyunAcs3Signer.EMPTY_SHA256 + "\n"
                + "x-acs-date:2026-12-07T08:30:45Z\n"
                + "x-acs-signature-nonce:" + nonce + "\n"
                + "x-acs-version:2017-05-25\n"
                + "\n"
                + expectedSignedHeaders + "\n"
                + AliyunAcs3Signer.EMPTY_SHA256;

        String expectedStringToSign = "ACS3-HMAC-SHA256\n" + referenceSha256Hex(expectedCanonicalRequest);
        String expectedSignature = referenceHmacSha256Hex(TEST_SK, expectedStringToSign);
        String expectedAuth = "ACS3-HMAC-SHA256 Credential=" + TEST_AK
                + ",SignedHeaders=" + expectedSignedHeaders
                + ",Signature=" + expectedSignature;

        assertEquals(expectedCanonicalQuery, signed.canonicalQueryString());
        assertEquals(expectedSignedHeaders, signed.signedHeaders());
        assertEquals(expectedCanonicalRequest, signed.canonicalRequest());
        assertEquals(expectedStringToSign, signed.stringToSign());
        assertEquals(expectedSignature, signed.signature());
        assertEquals(expectedAuth, signed.authorizationHeader());
    }

    @Test
    void smsConfigEnforcesHttpsLoopbackBoundaryTimeoutsAndMasksCredentials() {
        assertThrows(
                IllegalArgumentException.class,
                () -> AliyunSmsConfig.builder()
                        .endpoint("http://127.0.0.1:18119")
                        .accessKeyId(TEST_AK)
                        .accessKeySecret(TEST_SK)
                        .signName("易富路批发")
                        .build());

        assertThrows(
                IllegalArgumentException.class,
                () -> AliyunSmsConfig.builder()
                        .endpoint("http://dysmsapi.aliyuncs.com")
                        .allowInsecureLocalHttp(true)
                        .accessKeyId(TEST_AK)
                        .accessKeySecret(TEST_SK)
                        .signName("易富路批发")
                        .build());

        assertThrows(
                IllegalArgumentException.class,
                () -> AliyunSmsConfig.builder()
                        .endpoint("https://dysmsapi.aliyuncs.com")
                        .accessKeyId(TEST_AK)
                        .accessKeySecret(TEST_SK)
                        .signName("易富路批发")
                        .requestTimeout(Duration.ofSeconds(60))
                        .build());

        assertThrows(
                IllegalArgumentException.class,
                () -> AliyunSmsConfig.builder()
                        .endpoint("https://gw.example.com/proxy")
                        .accessKeyId(TEST_AK)
                        .accessKeySecret(TEST_SK)
                        .signName("易富路批发")
                        .build());

        assertThrows(
                IllegalArgumentException.class,
                () -> AliyunSmsConfig.builder()
                        .endpoint("http://127.0.0.1:18119/proxy")
                        .allowInsecureLocalHttp(true)
                        .accessKeyId(TEST_AK)
                        .accessKeySecret(TEST_SK)
                        .signName("易富路批发")
                        .build());

        AliyunSmsConfig valid = AliyunSmsConfig.builder()
                .endpoint("https://dysmsapi.aliyuncs.com/")
                .accessKeyId(TEST_AK)
                .accessKeySecret(TEST_SK)
                .signName("易富路批发")
                .build();
        assertFalse(valid.toString().contains(TEST_AK));
        assertFalse(valid.toString().contains(TEST_SK));
    }

    @Test
    void endToEndSmsSendVerificationTampered403AndRedactionOnPort18119() throws Exception {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-07T09:00:00Z"), ZoneOffset.UTC);
        try (LocalAliyunSmsSimulatorServer simulator = new LocalAliyunSmsSimulatorServer(SIMULATOR_PORT, TEST_AK,
                TEST_SK)) {

            AliyunSmsConfig config = AliyunSmsConfig.builder()
                    .endpoint("http://127.0.0.1:" + SIMULATOR_PORT)
                    .allowInsecureLocalHttp(true)
                    .accessKeyId(TEST_AK)
                    .accessKeySecret(TEST_SK)
                    .signName("易富路批发")
                    .build();
            AliyunSmsAdapter adapter = new AliyunSmsAdapter(
                    config,
                    HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build(),
                    fixedClock,
                    () -> "nonce-e2e-18119");

            assertTrue(adapter.healthy());

            // 1. 合法签名 + 中文模板参数发送成功，返回值与 toString 不泄露明文手机号
            SmsSendCommand command = new SmsSendCommand(
                    TEST_PHONE,
                    "易富路批发",
                    "SMS_LOGIN_001",
                    Map.of("code", "884422", "scene", "批发登录/验签+100%"),
                    "sms-out-001");
            assertFalse(command.toString().contains(TEST_PHONE));
            assertFalse(command.toString().contains("884422"));

            SendSmsResult result = adapter.sendTemplateSms(command);
            assertTrue(result.accepted());
            assertEquals("OK", result.providerCode());
            assertEquals(MASKED_PHONE, result.maskedPhoneNumber());
            assertTrue(result.bizId().startsWith("BIZ-"));
            assertTrue(result.requestId().startsWith("REQ-"));
            assertFalse(result.toString().contains(TEST_PHONE));
            assertEquals("易富路批发", simulator.lastVerifiedParams().get("SignName"));
            assertEquals(
                    "{\"code\":\"884422\",\"scene\":\"批发登录/验签+100%\"}",
                    simulator.lastVerifiedParams().get("TemplateParam"));

            // 2. 篡改密钥导致服务端返回 403，受控异常严禁泄露手机号明文或 AccessKeySecret
            String wrongSecret = "WRONG_SECRET_KEY_FOR_403_CHECK";
            AliyunSmsConfig tamperedConfig = AliyunSmsConfig.builder()
                    .endpoint("http://127.0.0.1:" + SIMULATOR_PORT)
                    .allowInsecureLocalHttp(true)
                    .accessKeyId(TEST_AK)
                    .accessKeySecret(wrongSecret)
                    .signName("易富路批发")
                    .build();
            AliyunSmsAdapter tamperedAdapter = new AliyunSmsAdapter(
                    tamperedConfig,
                    HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build(),
                    fixedClock,
                    () -> "nonce-e2e-403");

            AliyunSmsException authEx = assertThrows(AliyunSmsException.class,
                    () -> tamperedAdapter.sendTemplateSms(command));
            assertEquals(403, authEx.httpStatus());
            assertEquals("SignatureDoesNotMatch", authEx.providerCode());
            assertFalse(authEx.getMessage().contains(TEST_PHONE));
            assertFalse(authEx.getMessage().contains(wrongSecret));
            assertFalse(authEx.getMessage().contains(TEST_SK));
            assertTrue(authEx.getMessage().contains(MASKED_PHONE));

            // 3. 通道返回业务拒绝且恶意回显手机号与密钥时，适配器彻底脱敏
            simulator.forceNextResponse(
                    200,
                    "{\"Code\":\"isv.BUSINESS_LIMIT_CONTROL\","
                            + "\"Message\":\"触发频控 phone=" + TEST_PHONE + " sk=" + TEST_SK + "\","
                            + "\"RequestId\":\"REQ-LIMIT-001\"}");
            AliyunSmsException bizEx = assertThrows(AliyunSmsException.class, () -> adapter.sendTemplateSms(command));
            assertEquals(200, bizEx.httpStatus());
            assertEquals("isv.BUSINESS_LIMIT_CONTROL", bizEx.providerCode());
            assertFalse(bizEx.getMessage().contains(TEST_PHONE));
            assertFalse(bizEx.getMessage().contains(TEST_SK));
            assertFalse(bizEx.getMessage().contains(TEST_AK));
            assertTrue(bizEx.getMessage().contains(MASKED_PHONE));
            // 3b. JSON 字段名/值混淆与嵌套对象中的 "Code":"OK" 严禁被误判为发送成功
            simulator.forceNextResponse(
                    200,
                    "{\"InvalidParam\":\"Code\",\"Status\":\"OK\","
                            + "\"Nested\":{\"Code\":\"OK\"},"
                            + "\"Code\":\"isv.MOBILE_NUMBER_ILLEGAL\","
                            + "\"Message\":\"非法号码\",\"RequestId\":\"REQ-CONFUSE-001\"}");
            AliyunSmsException confuseEx = assertThrows(
                    AliyunSmsException.class, () -> adapter.sendTemplateSms(command));
            assertEquals("isv.MOBILE_NUMBER_ILLEGAL", confuseEx.providerCode());

            // 3c. requestId 与 bizId 回显 AccessKeySecret/AccessKeyId/手机号时（失败与成功路径）均须彻底脱敏
            simulator.forceNextResponse(
                    403,
                    "{\"Code\":\"SignatureDoesNotMatch\","
                            + "\"RequestId\":\"REQ-" + TEST_SK + "-" + TEST_AK + "-" + TEST_PHONE + "\"}");
            AliyunSmsException reqIdLeakEx = assertThrows(
                    AliyunSmsException.class, () -> adapter.sendTemplateSms(command));
            assertFalse(reqIdLeakEx.getMessage().contains(TEST_SK));
            assertFalse(reqIdLeakEx.getMessage().contains(TEST_AK));
            assertFalse(reqIdLeakEx.getMessage().contains(TEST_PHONE));
            assertFalse(reqIdLeakEx.requestId().contains(TEST_SK));

            simulator.forceNextResponse(
                    200,
                    "{\"Code\":\"OK\","
                            + "\"RequestId\":\"REQ-" + TEST_SK + "\","
                            + "\"BizId\":\"BIZ-" + TEST_AK + "\"}");
            SendSmsResult sanitizedOk = adapter.sendTemplateSms(command);
            assertTrue(sanitizedOk.accepted());
            assertFalse(sanitizedOk.requestId().contains(TEST_SK));
            assertFalse(sanitizedOk.bizId().contains(TEST_AK));
            simulator.clearForcedResponse();

            // 4. 非法手机号直接本地拦截且异常不回显原始值
            String badPhone = "12345678901";
            IllegalArgumentException phoneEx = assertThrows(
                    IllegalArgumentException.class,
                    () -> new SmsSendCommand(badPhone, "易富路批发", "SMS_001", Map.of(), "out-bad"));
            assertFalse(phoneEx.getMessage().contains(badPhone));

            // 5. 健康探活异常感知
            simulator.setHealthStatus(503);
            assertFalse(adapter.healthy());
        }
    }

    private static String referenceSha256Hex(String text) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
        return toHex(digest);
    }

    private static String referenceHmacSha256Hex(String secret, String message) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return toHex(mac.doFinal(message.getBytes(StandardCharsets.UTF_8)));
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b & 0xFF));
        }
        return sb.toString();
    }
}
