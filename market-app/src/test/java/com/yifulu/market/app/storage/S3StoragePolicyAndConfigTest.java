package com.yifulu.market.app.storage;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.PublicMediaUrl;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageObjectPurpose;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectKeyGuard;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectStorageAdapter;
import com.yifulu.market.infrastructure.storage.s3.S3StorageConfig;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 公私分桶配置防错守卫、{@link EvidencePurpose} 全量枚举隔离映射、对象键安全与 60 秒预签名上限单元测试。
 */
class S3StoragePolicyAndConfigTest {

    private static S3StorageConfig.Builder validLiveBuilder() {
        return S3StorageConfig.builder()
                .endpoint("https://oss-cn-hangzhou.aliyuncs.com")
                .region("oss-cn-hangzhou")
                .accessKeyId("LTAI5tTestAccessKeyId")
                .secretAccessKey("SuperSecretKeyValue-DoNotLeak-987654")
                .publicBucket("yifulu-public-media")
                .privateBucket("yifulu-private-sensitive")
                .publicCdnBaseUrl("https://cdn.yifulu.example.com")
                .webpTransformQuery("x-oss-process=image/format,webp")
                .pathStyleAccess(false)
                .liveMode(true)
                .maxPresignTtlSeconds(60);
    }

    @Test
    void configRejectsSamePublicAndPrivateBucket() {
        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class, () -> validLiveBuilder()
                .publicBucket("yifulu-shared-bucket")
                .privateBucket("yifulu-shared-bucket")
                .build());
        assertTrue(ex.getMessage().contains("公有桶与私有桶"));
    }

    @Test
    void configRejectsPlaintextHttpInLiveModeAndAllowsLocalHttpInNonLiveMode() {
        assertThrows(IllegalArgumentException.class, () -> validLiveBuilder()
                .endpoint("http://oss-cn-hangzhou.aliyuncs.com")
                .liveMode(true)
                .build());

        assertThrows(IllegalArgumentException.class, () -> validLiveBuilder()
                .publicCdnBaseUrl("http://cdn.yifulu.example.com")
                .liveMode(true)
                .build());

        S3StorageConfig localConfig = assertDoesNotThrow(() -> validLiveBuilder()
                .endpoint("http://127.0.0.1:18105")
                .publicCdnBaseUrl("http://127.0.0.1:18105/cdn")
                .pathStyleAccess(true)
                .liveMode(false)
                .build());
        assertFalse(localConfig.liveMode());
    }

    @Test
    void configRejectsPresignTtlAboveSixtySecondsAndRedactsSecretsInToString() {
        assertThrows(IllegalArgumentException.class, () -> validLiveBuilder()
                .maxPresignTtlSeconds(61)
                .build());
        assertThrows(IllegalArgumentException.class, () -> validLiveBuilder()
                .maxPresignTtlSeconds(0)
                .build());

        S3StorageConfig config = validLiveBuilder().build();
        String dumped = config.toString();
        assertFalse(dumped.contains("SuperSecretKeyValue-DoNotLeak-987654"),
                "toString() 严禁泄漏 secretAccessKey 明文");
        assertFalse(dumped.contains("LTAI5tTestAccessKeyId"),
                "toString() 严禁泄漏 accessKeyId 明文");
        assertTrue(dumped.contains("secretAccessKey='***'"));
        assertTrue(dumped.contains("publicBucket='yifulu-public-media'"));
        assertTrue(dumped.contains("privateBucket='yifulu-private-sensitive'"));
    }

    @Test
    void evidencePurposeMappingIsolatesEverySensitivePurposeToPrivateBucket() {
        EvidencePurpose[] allPurposes = EvidencePurpose.values();
        assertEquals(6, allPurposes.length, "若新增 EvidencePurpose，必须显式评审其公私分桶归属");
        assertEquals(allPurposes.length, StorageObjectPurpose.values().length,
                "领域端口 StorageObjectPurpose 必须与 EvidencePurpose 保持 1:1 枚举对齐");

        for (EvidencePurpose purpose : allPurposes) {
            StorageVisibility portVisibility = StorageVisibility.forPurposeCode(purpose.name());
            StorageVisibility adapterVisibility = S3ObjectStorageAdapter.visibilityForEvidencePurpose(purpose);
            assertEquals(portVisibility, adapterVisibility,
                    "端口与适配器对用途 " + purpose + " 的分桶策略必须完全一致");
            if (purpose == EvidencePurpose.PRODUCT) {
                assertEquals(StorageVisibility.PUBLIC_MEDIA, portVisibility);
                assertDoesNotThrow(() -> StorageVisibility.PUBLIC_MEDIA.requireAllowsPurposeCode(purpose.name()));
            } else {
                assertEquals(StorageVisibility.PRIVATE_SENSITIVE, portVisibility,
                        "敏感用途 " + purpose + " 必须强制归属私有桶");
                BusinessException ex = assertThrows(BusinessException.class,
                        () -> StorageVisibility.PUBLIC_MEDIA.requireAllowsPurposeCode(purpose.name()),
                        "严禁以 PUBLIC_MEDIA 承接敏感用途 " + purpose);
                assertEquals(CommonErrorCode.FORBIDDEN.code(), ex.code());
            }
        }

        BusinessException nullAdapterEx = assertThrows(BusinessException.class,
                () -> S3ObjectStorageAdapter.visibilityForEvidencePurpose(null));
        assertEquals(OperationsErrorCode.INVALID_EVIDENCE_PURPOSE.code(), nullAdapterEx.code());

        assertThrows(IllegalArgumentException.class, () -> StorageVisibility.forPurpose(null));
        assertThrows(IllegalArgumentException.class, () -> StorageVisibility.forPurposeCode("UNKNOWN_PURPOSE"));

        BusinessException privateCdnEx = assertThrows(BusinessException.class,
                () -> new PublicMediaUrl("https://cdn.example.com/x", null,
                        StorageVisibility.PRIVATE_SENSITIVE, "private/sensitive/x.png", false));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), privateCdnEx.code());
    }

    @Test
    void objectKeyGuardBlocksTraversalControlCharsEncodingAndCrossPrefixAccess() {
        List<String> maliciousKeys = List.of(
                "",
                "   ",
                "../secret.png",
                "a/../b.png",
                "foo\\bar.png",
                "foo\0bar.png",
                "foo\nbar.png",
                "foo bar.png",
                "%2e%2e/secret.png",
                "%2E%2E%2Fsecret.png",
                "/leading-slash.png",
                "trailing-slash/",
                "double//slash.png",
                "single/./dot.png");

        for (String badKey : maliciousKeys) {
            assertThrows(IllegalArgumentException.class,
                    () -> S3ObjectKeyGuard.resolveWriteKey(StorageVisibility.PRIVATE_SENSITIVE, badKey),
                    "应当拦截非法键: " + badKey);
        }

        assertEquals("public/media/goods/sku-1.jpg",
                S3ObjectKeyGuard.resolveWriteKey(StorageVisibility.PUBLIC_MEDIA, "goods/sku-1.jpg"));
        assertEquals("private/sensitive/vouchers/pay-1.png",
                S3ObjectKeyGuard.resolveWriteKey(StorageVisibility.PRIVATE_SENSITIVE, "vouchers/pay-1.png"));

        // 严禁跨分类前缀越权读写
        BusinessException pubToPriv = assertThrows(BusinessException.class,
                () -> S3ObjectKeyGuard.resolveAccessKey(StorageVisibility.PUBLIC_MEDIA, "private/sensitive/pay-1.png"));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), pubToPriv.code());

        BusinessException privToPub = assertThrows(BusinessException.class,
                () -> S3ObjectKeyGuard.resolveAccessKey(StorageVisibility.PRIVATE_SENSITIVE, "public/media/sku-1.jpg"));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), privToPub.code());

        BusinessException crossWrite = assertThrows(BusinessException.class,
                () -> S3ObjectKeyGuard.resolveWriteKey(StorageVisibility.PUBLIC_MEDIA,
                        "private/sensitive/invoice.pdf"));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), crossWrite.code());
    }

    @Test
    void presignTtlValidationEnforcesStrictSixtySecondUpperBound() {
        assertDoesNotThrow(() -> ObjectStorageAccessPort.validatePresignTtl(Duration.ofSeconds(1)));
        assertDoesNotThrow(() -> ObjectStorageAccessPort.validatePresignTtl(Duration.ofSeconds(60)));

        List<Duration> invalidTtls = List.of(
                Duration.ZERO,
                Duration.ofSeconds(-1),
                Duration.ofMillis(500),
                Duration.ofSeconds(60, 1),
                Duration.ofSeconds(61),
                Duration.ofMinutes(5));

        for (Duration invalid : invalidTtls) {
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> ObjectStorageAccessPort.validatePresignTtl(invalid),
                    "应当拒绝非法预签名 TTL: " + invalid);
            assertEquals(CommonErrorCode.INVALID_TIME_RANGE.code(), ex.code());
        }
        BusinessException nullEx = assertThrows(BusinessException.class,
                () -> ObjectStorageAccessPort.validatePresignTtl(null));
        assertEquals(CommonErrorCode.INVALID_TIME_RANGE.code(), nullEx.code());
    }
}
