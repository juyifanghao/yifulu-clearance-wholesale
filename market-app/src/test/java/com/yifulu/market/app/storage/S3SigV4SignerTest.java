package com.yifulu.market.app.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.yifulu.market.infrastructure.storage.s3.S3SigV4Signer;
import com.yifulu.market.infrastructure.storage.s3.S3SigV4Signer.PresignedUrlResult;
import com.yifulu.market.infrastructure.storage.s3.S3SigV4Signer.QueryParam;
import com.yifulu.market.infrastructure.storage.s3.S3SigV4Signer.SignedHeaderResult;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * AWS Signature Version 4（{@code AWS4-HMAC-SHA256}）离线密码学与官方标准向量单元测试。
 *
 * <p>逐字节核验 AWS S3 官方文档标准测试向量（GET Header、PUT Header、GET Query 预签名 URL），
 * 以及 RFC 3986 编码、规范查询参数字典序排序与请求头空白折叠。
 */
class S3SigV4SignerTest {

    private static final String AWS_ACCESS_KEY = "AKIAIOSFODNN7EXAMPLE";
    private static final String AWS_SECRET_KEY = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
    private static final String AWS_REGION = "us-east-1";
    private static final Instant AWS_TIMESTAMP = Instant.parse("2013-05-24T00:00:00Z");

    @Test
    void matchesOfficialAwsS3GetObjectHeaderVectorByteForByte() {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Host", "examplebucket.s3.amazonaws.com");
        headers.put("Range", "bytes=0-9");

        SignedHeaderResult result = S3SigV4Signer.signHeaders(
                "GET",
                "/test.txt",
                List.of(),
                headers,
                S3SigV4Signer.EMPTY_SHA256,
                AWS_ACCESS_KEY,
                AWS_SECRET_KEY,
                AWS_REGION,
                AWS_TIMESTAMP);

        String expectedCanonicalRequest = "GET\n"
                + "/test.txt\n"
                + "\n"
                + "host:examplebucket.s3.amazonaws.com\n"
                + "range:bytes=0-9\n"
                + "x-amz-content-sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n"
                + "x-amz-date:20130524T000000Z\n"
                + "\n"
                + "host;range;x-amz-content-sha256;x-amz-date\n"
                + "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

        String expectedStringToSign = "AWS4-HMAC-SHA256\n"
                + "20130524T000000Z\n"
                + "20130524/us-east-1/s3/aws4_request\n"
                + "7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972";

        String expectedSignature = "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41";
        String expectedAuthorization = "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,"
                + " SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,"
                + " Signature=" + expectedSignature;

        assertEquals(expectedCanonicalRequest, result.canonicalRequest());
        assertEquals(expectedStringToSign, result.stringToSign());
        assertEquals(expectedSignature, result.signature());
        assertEquals(expectedAuthorization, result.authorizationHeader());
        assertEquals("20130524T000000Z", result.amzDate());
        assertEquals("host;range;x-amz-content-sha256;x-amz-date", result.signedHeaders());
    }

    @Test
    void matchesOfficialAwsS3PutObjectHeaderVectorWithPayloadAndSpecialPathChar() {
        byte[] payload = "Welcome to Amazon S3.".getBytes(StandardCharsets.UTF_8);
        String payloadSha256 = S3SigV4Signer.sha256Hex(payload);
        assertEquals("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072", payloadSha256);

        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Host", "examplebucket.s3.amazonaws.com");
        headers.put("Date", "Fri, 24 May 2013 00:00:00 GMT");
        headers.put("x-amz-storage-class", "REDUCED_REDUNDANCY");

        SignedHeaderResult result = S3SigV4Signer.signHeaders(
                "PUT",
                "/test$file.text",
                List.of(),
                headers,
                payloadSha256,
                AWS_ACCESS_KEY,
                AWS_SECRET_KEY,
                AWS_REGION,
                AWS_TIMESTAMP);

        String expectedCanonicalRequest = "PUT\n"
                + "/test%24file.text\n"
                + "\n"
                + "date:Fri, 24 May 2013 00:00:00 GMT\n"
                + "host:examplebucket.s3.amazonaws.com\n"
                + "x-amz-content-sha256:44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072\n"
                + "x-amz-date:20130524T000000Z\n"
                + "x-amz-storage-class:REDUCED_REDUNDANCY\n"
                + "\n"
                + "date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class\n"
                + "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072";

        String expectedStringToSign = "AWS4-HMAC-SHA256\n"
                + "20130524T000000Z\n"
                + "20130524/us-east-1/s3/aws4_request\n"
                + "9e0e90d9c76de8fa5b200d8c849cd5b8dc7a3be3951ddb7f6a76b4158342019d";

        String expectedSignature = "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd";

        assertEquals(expectedCanonicalRequest, result.canonicalRequest());
        assertEquals(expectedStringToSign, result.stringToSign());
        assertEquals(expectedSignature, result.signature());
    }

    @Test
    void matchesOfficialAwsS3PresignedUrlQueryVectorByteForByte() {
        PresignedUrlResult result = S3SigV4Signer.presignUrl(
                "GET",
                "https://examplebucket.s3.amazonaws.com",
                "examplebucket.s3.amazonaws.com",
                "/test.txt",
                List.of(),
                AWS_ACCESS_KEY,
                AWS_SECRET_KEY,
                AWS_REGION,
                AWS_TIMESTAMP,
                86400L);

        String expectedCanonicalRequest = "GET\n"
                + "/test.txt\n"
                + "X-Amz-Algorithm=AWS4-HMAC-SHA256"
                + "&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request"
                + "&X-Amz-Date=20130524T000000Z"
                + "&X-Amz-Expires=86400"
                + "&X-Amz-SignedHeaders=host\n"
                + "host:examplebucket.s3.amazonaws.com\n"
                + "\n"
                + "host\n"
                + "UNSIGNED-PAYLOAD";

        String expectedStringToSign = "AWS4-HMAC-SHA256\n"
                + "20130524T000000Z\n"
                + "20130524/us-east-1/s3/aws4_request\n"
                + "3bfa292879f6447bbcda7001decf97f4a54dc650c8942174ae0a9121cf58ad04";

        String expectedSignature = "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404";
        String expectedUrl = "https://examplebucket.s3.amazonaws.com/test.txt"
                + "?X-Amz-Algorithm=AWS4-HMAC-SHA256"
                + "&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request"
                + "&X-Amz-Date=20130524T000000Z"
                + "&X-Amz-Expires=86400"
                + "&X-Amz-SignedHeaders=host"
                + "&X-Amz-Signature=" + expectedSignature;

        assertEquals(expectedCanonicalRequest, result.canonicalRequest());
        assertEquals(expectedStringToSign, result.stringToSign());
        assertEquals(expectedSignature, result.signature());
        assertEquals(expectedUrl, result.url());
        assertEquals(64, result.signature().length());
    }

    @Test
    void enforcesRfc3986EncodingQuerySortingAndHeaderNormalization() {
        assertEquals("/a/b%20c/d~e-f_g.h/%E4%B8%AD%E6%96%87", S3SigV4Signer.encodeUriPath("/a/b c/d~e-f_g.h/中文"));
        assertEquals("a%2Fb%20c", S3SigV4Signer.encodeUriComponent("a/b c"));

        String canonicalQuery = S3SigV4Signer.buildCanonicalQueryString(List.of(
                new QueryParam("b", "2"),
                new QueryParam("a", "z"),
                new QueryParam("a", "1"),
                new QueryParam("k/1", "v 1")));
        assertEquals("a=1&a=z&b=2&k%2F1=v%201", canonicalQuery);

        assertEquals("foo bar baz", S3SigV4Signer.normalizeHeaderValue("  foo   bar\t\tbaz  "));

        assertThrows(IllegalArgumentException.class, () -> S3SigV4Signer.signHeaders(
                "GET", "/test.txt", List.of(), Map.of(), S3SigV4Signer.EMPTY_SHA256,
                AWS_ACCESS_KEY, AWS_SECRET_KEY, AWS_REGION, AWS_TIMESTAMP));
        assertThrows(IllegalArgumentException.class, () -> S3SigV4Signer.presignUrl(
                "GET", "https://examplebucket.s3.amazonaws.com", "examplebucket.s3.amazonaws.com",
                "/test.txt", List.of(), AWS_ACCESS_KEY, AWS_SECRET_KEY, AWS_REGION, AWS_TIMESTAMP, 0L));
    }
}
