package com.yifulu.market.app.storage;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.yifulu.market.infrastructure.storage.s3.S3ObjectStorageAdapter;
import com.yifulu.market.infrastructure.storage.s3.S3StorageConfig;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import software.amazon.awssdk.awscore.AwsRequestOverrideConfiguration;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketResponse;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/**
 * 验证 S3 就绪健康探测（{@code headBucket}）严格受限于 {@code healthProbeTimeout}（默认 2 秒，双桶总计 <= 4 秒），
 * 确保即使对象存储挂起也不突破容器 5 秒 {@code HEALTHCHECK} 超时预算。
 */
class S3HealthProbeTimeoutTest {

    private static final String PUBLIC_BUCKET = "yifulu-public-media";
    private static final String PRIVATE_BUCKET = "yifulu-private-sensitive";

    private static S3StorageConfig.Builder baseBuilder() {
        return S3StorageConfig.builder()
                .endpoint("https://oss-cn-hangzhou.aliyuncs.com")
                .region("oss-cn-hangzhou")
                .accessKeyId("LTAI5tTestAccessKeyId")
                .secretAccessKey("SuperSecretKeyValue-DoNotLeak-987654")
                .publicBucket(PUBLIC_BUCKET)
                .privateBucket(PRIVATE_BUCKET)
                .liveMode(true);
    }

    @Test
    void defaultConfigSetsHealthProbeTimeoutToTwoSecondsAndPreservesLegacyConstructor() {
        S3StorageConfig config = baseBuilder().build();
        assertEquals(Duration.ofSeconds(2), config.healthProbeTimeout());
        assertEquals(S3StorageConfig.DEFAULT_HEALTH_PROBE_TIMEOUT, config.healthProbeTimeout());

        S3StorageConfig legacyConfig = new S3StorageConfig(
                URI.create("https://oss-cn-hangzhou.aliyuncs.com"),
                "oss-cn-hangzhou",
                "LTAI5tTestAccessKeyId",
                "SuperSecretKeyValue-DoNotLeak-987654",
                PUBLIC_BUCKET,
                PRIVATE_BUCKET,
                null,
                S3StorageConfig.DEFAULT_WEBP_TRANSFORM_QUERY,
                false,
                true,
                60,
                S3StorageConfig.DEFAULT_CONNECT_TIMEOUT,
                S3StorageConfig.DEFAULT_REQUEST_TIMEOUT,
                S3StorageConfig.DEFAULT_MAX_OBJECT_BYTES);
        assertEquals(Duration.ofSeconds(2), legacyConfig.healthProbeTimeout());

        S3StorageConfig shortRequestConfig = baseBuilder()
                .requestTimeout(Duration.ofMillis(800))
                .build();
        assertEquals(Duration.ofMillis(800), shortRequestConfig.healthProbeTimeout());
    }

    @Test
    void customHealthProbeTimeoutRejectsNonPositiveNullAndExceedingRequestTimeout() {
        assertThrows(NullPointerException.class,
                () -> baseBuilder().healthProbeTimeout(null).build());
        assertThrows(IllegalArgumentException.class,
                () -> baseBuilder().healthProbeTimeout(Duration.ZERO).build());
        assertThrows(IllegalArgumentException.class,
                () -> baseBuilder().healthProbeTimeout(Duration.ofMillis(-100)).build());
        assertThrows(IllegalArgumentException.class,
                () -> baseBuilder().healthProbeTimeout(Duration.ofSeconds(16)).build());
        assertThrows(IllegalArgumentException.class,
                () -> baseBuilder()
                        .requestTimeout(Duration.ofSeconds(2))
                        .healthProbeTimeout(Duration.ofSeconds(3))
                        .build());

        S3StorageConfig boundary = assertDoesNotThrow(() -> baseBuilder()
                .requestTimeout(Duration.ofSeconds(2))
                .healthProbeTimeout(Duration.ofSeconds(2))
                .build());
        assertEquals(Duration.ofSeconds(2), boundary.healthProbeTimeout());
    }

    @Test
    void healthyPassesBoundedOverrideTimeoutsToBothPublicAndPrivateHeadBucketRequests() {
        Duration probeTimeout = Duration.ofMillis(1500);
        S3StorageConfig config = baseBuilder()
                .requestTimeout(Duration.ofSeconds(15))
                .healthProbeTimeout(probeTimeout)
                .build();

        S3Client s3Client = mock(S3Client.class);
        S3Presigner s3Presigner = mock(S3Presigner.class);
        when(s3Client.headBucket(any(HeadBucketRequest.class)))
                .thenReturn(HeadBucketResponse.builder().build());

        S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(
                config, s3Client, s3Presigner, Clock.systemUTC());
        assertTrue(adapter.healthy());

        ArgumentCaptor<HeadBucketRequest> captor = ArgumentCaptor.forClass(HeadBucketRequest.class);
        verify(s3Client, times(2)).headBucket(captor.capture());

        List<HeadBucketRequest> requests = captor.getAllValues();
        assertEquals(List.of(PUBLIC_BUCKET, PRIVATE_BUCKET),
                requests.stream().map(HeadBucketRequest::bucket).toList());
        for (HeadBucketRequest req : requests) {
            Optional<AwsRequestOverrideConfiguration> override = req.overrideConfiguration();
            assertTrue(override.isPresent(), "HeadBucketRequest 必须显式携带请求级超时覆写");
            assertEquals(Optional.of(probeTimeout), override.get().apiCallTimeout());
            assertEquals(Optional.of(probeTimeout), override.get().apiCallAttemptTimeout());
        }
    }

    @Test
    void healthyReturnsFalseCleanlyWhenEitherBucketThrows() {
        S3StorageConfig config = baseBuilder().build();

        S3Client publicFails = mock(S3Client.class);
        when(publicFails.headBucket(any(HeadBucketRequest.class)))
                .thenThrow(SdkClientException.create("connect timeout"));
        S3ObjectStorageAdapter adapterPublicFail = new S3ObjectStorageAdapter(
                config, publicFails, mock(S3Presigner.class), Clock.systemUTC());
        assertFalse(adapterPublicFail.healthy());
        verify(publicFails, times(1)).headBucket(any(HeadBucketRequest.class));

        S3Client privateFails = mock(S3Client.class);
        when(privateFails.headBucket(any(HeadBucketRequest.class)))
                .thenAnswer(invocation -> {
                    HeadBucketRequest req = invocation.getArgument(0);
                    if (PRIVATE_BUCKET.equals(req.bucket())) {
                        throw S3Exception.builder().statusCode(503).message("Service Unavailable").build();
                    }
                    return HeadBucketResponse.builder().build();
                });
        S3ObjectStorageAdapter adapterPrivateFail = new S3ObjectStorageAdapter(
                config, privateFails, mock(S3Presigner.class), Clock.systemUTC());
        assertFalse(adapterPrivateFail.healthy());
        verify(privateFails, times(2)).headBucket(any(HeadBucketRequest.class));
    }

    @Test
    void stalledTcpEndpointAbortsWithinHealthProbeTimeoutInsteadOfWaitingForRequestTimeout() throws Exception {
        CountDownLatch releaseServer = new CountDownLatch(1);
        try (ServerSocket serverSocket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Thread acceptThread = new Thread(() -> {
                try (Socket client = serverSocket.accept()) {
                    releaseServer.await(5, TimeUnit.SECONDS);
                } catch (IOException | InterruptedException ignored) {
                    // 正常结束测试服务端线程
                }
            }, "s3-stalled-probe-server");
            acceptThread.setDaemon(true);
            acceptThread.start();

            S3StorageConfig config = S3StorageConfig.builder()
                    .endpoint("http://127.0.0.1:" + serverSocket.getLocalPort())
                    .region("oss-cn-hangzhou")
                    .accessKeyId("LTAI5tTestAccessKeyId")
                    .secretAccessKey("SuperSecretKeyValue-DoNotLeak-987654")
                    .publicBucket(PUBLIC_BUCKET)
                    .privateBucket(PRIVATE_BUCKET)
                    .pathStyleAccess(true)
                    .liveMode(false)
                    .connectTimeout(Duration.ofSeconds(5))
                    .requestTimeout(Duration.ofSeconds(15))
                    .healthProbeTimeout(Duration.ofMillis(250))
                    .build();

            try (S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(config)) {
                long startNanos = System.nanoTime();
                boolean healthy = adapter.healthy();
                long elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);

                assertFalse(healthy);
                assertTrue(elapsedMillis < 3000,
                        "健康探测应在 healthProbeTimeout (250ms) 内中止，绝不可等待 15s requestTimeout，实际耗时: "
                                + elapsedMillis + "ms");
            } finally {
                releaseServer.countDown();
            }
        }
    }
}
