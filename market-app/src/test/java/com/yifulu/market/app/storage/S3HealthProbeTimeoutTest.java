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

import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectStorageAdapter;
import com.yifulu.market.infrastructure.storage.s3.S3StorageConfig;
import com.yifulu.market.types.BusinessException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.lang.reflect.Field;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import software.amazon.awssdk.awscore.AwsRequestOverrideConfiguration;
import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.core.client.config.SdkClientConfiguration;
import software.amazon.awssdk.core.client.config.SdkClientOption;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.http.AbortableInputStream;
import software.amazon.awssdk.http.SdkHttpClient;
import software.amazon.awssdk.http.SdkHttpConfigurationOption;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketResponse;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.utils.AttributeMap;

/**
 * 验证 S3 就绪健康探测（{@code headBucket}）严格受限于 {@code healthProbeTimeout}（默认 2 秒，双桶并发探测总上限约 2 秒），
 * 确保即使对象存储双桶同时挂起也不突破容器 5 秒 {@code HEALTHCHECK} 超时预算。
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

        try (S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(
                config, s3Client, s3Presigner, Clock.systemUTC())) {
            assertTrue(adapter.healthy());

            ArgumentCaptor<HeadBucketRequest> captor = ArgumentCaptor.forClass(HeadBucketRequest.class);
            verify(s3Client, times(2)).headBucket(captor.capture());

            List<HeadBucketRequest> requests = captor.getAllValues();
            assertEquals(2, requests.size());
            assertEquals(Set.of(PUBLIC_BUCKET, PRIVATE_BUCKET),
                    requests.stream().map(HeadBucketRequest::bucket).collect(Collectors.toSet()));
            for (HeadBucketRequest req : requests) {
                Optional<AwsRequestOverrideConfiguration> override = req.overrideConfiguration();
                assertTrue(override.isPresent(), "HeadBucketRequest 必须显式携带请求级超时覆写");
                assertEquals(Optional.of(probeTimeout), override.get().apiCallTimeout());
                assertEquals(Optional.of(probeTimeout), override.get().apiCallAttemptTimeout());
            }
        }
        verify(s3Client, times(1)).close();
        verify(s3Presigner, times(1)).close();
    }

    @Test
    void healthyReturnsFalseCleanlyWhenEitherBucketThrows() {
        S3StorageConfig config = baseBuilder().build();

        S3Client publicFails = mock(S3Client.class);
        when(publicFails.headBucket(any(HeadBucketRequest.class)))
                .thenAnswer(invocation -> {
                    HeadBucketRequest req = invocation.getArgument(0);
                    if (PUBLIC_BUCKET.equals(req.bucket())) {
                        throw SdkClientException.create("connect timeout");
                    }
                    return HeadBucketResponse.builder().build();
                });
        try (S3ObjectStorageAdapter adapterPublicFail = new S3ObjectStorageAdapter(
                config, publicFails, mock(S3Presigner.class), Clock.systemUTC())) {
            assertFalse(adapterPublicFail.healthy());
            verify(publicFails, times(2)).headBucket(any(HeadBucketRequest.class));
        }

        S3Client privateFails = mock(S3Client.class);
        when(privateFails.headBucket(any(HeadBucketRequest.class)))
                .thenAnswer(invocation -> {
                    HeadBucketRequest req = invocation.getArgument(0);
                    if (PRIVATE_BUCKET.equals(req.bucket())) {
                        throw S3Exception.builder().statusCode(503).message("Service Unavailable").build();
                    }
                    return HeadBucketResponse.builder().build();
                });
        try (S3ObjectStorageAdapter adapterPrivateFail = new S3ObjectStorageAdapter(
                config, privateFails, mock(S3Presigner.class), Clock.systemUTC())) {
            assertFalse(adapterPrivateFail.healthy());
            verify(privateFails, times(2)).headBucket(any(HeadBucketRequest.class));
        }
    }

    @Test
    void defaultHealthProbeClientBoundsConnectionAndSocketTimeoutsToHealthProbeTimeout() throws Exception {
        Duration probeTimeout = Duration.ofMillis(450);
        S3StorageConfig config = baseBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .requestTimeout(Duration.ofSeconds(15))
                .healthProbeTimeout(probeTimeout)
                .build();

        try (S3Client probeClient = S3ObjectStorageAdapter.defaultHealthProbeClient(config)) {
            var override = probeClient.serviceClientConfiguration().overrideConfiguration();
            assertEquals(Optional.of(probeTimeout), override.apiCallTimeout());
            assertEquals(Optional.of(probeTimeout), override.apiCallAttemptTimeout());

            Field clientConfigField = probeClient.getClass().getDeclaredField("clientConfiguration");
            clientConfigField.setAccessible(true);
            SdkClientConfiguration clientConfig = (SdkClientConfiguration) clientConfigField.get(probeClient);
            SdkHttpClient httpClient = clientConfig.option(SdkClientOption.SYNC_HTTP_CLIENT);
            assertTrue(httpClient instanceof UrlConnectionHttpClient,
                    "Health probe client should use UrlConnectionHttpClient");

            Field optionsField = UrlConnectionHttpClient.class.getDeclaredField("options");
            optionsField.setAccessible(true);
            AttributeMap options = (AttributeMap) optionsField.get(httpClient);
            assertEquals(probeTimeout, options.get(SdkHttpConfigurationOption.CONNECTION_TIMEOUT));
            assertEquals(probeTimeout, options.get(SdkHttpConfigurationOption.READ_TIMEOUT));
        }
    }

    @Test
    void stalledTcpEndpointProbesBothBucketsConcurrentlyWithinHealthProbeTimeout() throws Exception {
        CountDownLatch releaseServer = new CountDownLatch(1);
        List<Socket> acceptedSockets = Collections.synchronizedList(new ArrayList<>());
        try (ServerSocket serverSocket = new ServerSocket(0, 8, InetAddress.getLoopbackAddress())) {
            Thread acceptThread = new Thread(() -> {
                while (!serverSocket.isClosed() && releaseServer.getCount() > 0) {
                    try {
                        Socket client = serverSocket.accept();
                        acceptedSockets.add(client);
                    } catch (IOException ignored) {
                        break;
                    }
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
                    .healthProbeTimeout(Duration.ofMillis(600))
                    .build();

            try (S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(config)) {
                long startNanos = System.nanoTime();
                boolean healthy = adapter.healthy();
                long elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);

                assertFalse(healthy);
                assertTrue(elapsedMillis < 1100,
                        "双桶并发健康探测应在 ~1x healthProbeTimeout (600ms) 内共同完成（<1100ms），绝不可串行翻倍或等待 15s，实际耗时: "
                                + elapsedMillis + "ms");
            } finally {
                releaseServer.countDown();
                synchronized (acceptedSockets) {
                    for (Socket socket : acceptedSockets) {
                        try {
                            socket.close();
                        } catch (IOException ignored) {
                            // 忽略测试清理关闭异常
                        }
                    }
                }
            }
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void getObjectAbortsStreamImmediatelyWhenContentLengthOrStreamExceedsMaxObjectBytes() {
        S3StorageConfig config = baseBuilder().maxObjectBytes(1024L).build();
        S3Client s3Client = mock(S3Client.class);
        S3Presigner s3Presigner = mock(S3Presigner.class);

        AtomicBoolean headerAborted = new AtomicBoolean(false);
        ResponseInputStream<GetObjectResponse> oversizeHeaderStream = new ResponseInputStream<>(
                GetObjectResponse.builder().contentLength(2048L).build(),
                AbortableInputStream.create(new ByteArrayInputStream(new byte[2048]), () -> headerAborted.set(true)));
        when(s3Client.getObject(any(GetObjectRequest.class), any(ResponseTransformer.class)))
                .thenReturn(oversizeHeaderStream);

        try (S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(
                config, s3Client, s3Presigner, Clock.systemUTC())) {
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> adapter.getObject(StorageVisibility.PRIVATE_SENSITIVE, "private/sensitive/huge.bin"));
            assertEquals(OperationsErrorCode.FILE_SIZE_LIMIT.code(), ex.code());
            assertTrue(headerAborted.get(), "Content-Length 超限时必须立即 abort 流，绝不落堆");

            AtomicBoolean chunkedAborted = new AtomicBoolean(false);
            ResponseInputStream<GetObjectResponse> oversizeChunkedStream = new ResponseInputStream<>(
                    GetObjectResponse.builder().build(),
                    AbortableInputStream.create(
                            new ByteArrayInputStream(new byte[2048]), () -> chunkedAborted.set(true)));
            when(s3Client.getObject(any(GetObjectRequest.class), any(ResponseTransformer.class)))
                    .thenReturn(oversizeChunkedStream);

            BusinessException ex2 = assertThrows(
                    BusinessException.class,
                    () -> adapter.getObject(StorageVisibility.PRIVATE_SENSITIVE, "private/sensitive/chunked.bin"));
            assertEquals(OperationsErrorCode.FILE_SIZE_LIMIT.code(), ex2.code());
            assertTrue(chunkedAborted.get(), "无 Content-Length 但实际流超限时必须立即 abort 拒读");
        }
    }

    @Test
    void healthyCoalescesConcurrentProbesViaSingleflightAndCachesForTtl() throws Exception {
        S3StorageConfig config = baseBuilder().build();
        S3Client s3Client = mock(S3Client.class);
        S3Presigner s3Presigner = mock(S3Presigner.class);
        var headCalls = new AtomicInteger();
        var probeEntered = new CountDownLatch(1);
        var releaseProbe = new CountDownLatch(1);

        when(s3Client.headBucket(any(HeadBucketRequest.class))).thenAnswer(invocation -> {
            headCalls.incrementAndGet();
            probeEntered.countDown();
            releaseProbe.await(5, TimeUnit.SECONDS);
            return HeadBucketResponse.builder().build();
        });

        var clock = new MutableClock(Instant.parse("2026-12-31T00:00:00Z"));
        try (S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(
                config, s3Client, s3Presigner, clock, S3ObjectStorageAdapter.DEFAULT_HEALTH_CACHE_TTL)) {
            int threads = 12;
            var startGate = new CountDownLatch(1);
            var pool = Executors.newFixedThreadPool(threads);
            try {
                List<Future<Boolean>> futures = new ArrayList<>();
                for (int i = 0; i < threads; i++) {
                    futures.add(pool.submit(() -> {
                        startGate.await();
                        return adapter.healthy();
                    }));
                }
                startGate.countDown();
                assertTrue(probeEntered.await(5, TimeUnit.SECONDS));
                Thread.sleep(50);
                releaseProbe.countDown();
                for (Future<Boolean> f : futures) {
                    assertTrue(f.get(5, TimeUnit.SECONDS));
                }
                assertEquals(2, headCalls.get(), "12 个并发探活必须合并为 1 轮（双桶各 1 次 headBucket）");

                // 3 秒 TTL 内再次调用直接命中缓存，不外呼 S3
                clock.advanceSeconds(2);
                assertTrue(adapter.healthy());
                assertEquals(2, headCalls.get());

                // 超过 3 秒 TTL 后重新探测
                clock.advanceSeconds(2);
                assertTrue(adapter.healthy());
                assertEquals(4, headCalls.get());
            } finally {
                pool.shutdownNow();
            }
        }
    }

    @Test
    void defaultConstructorDisablesAdapterTtlCacheWhileKeepingFreshSequentialProbes() {
        S3StorageConfig config = baseBuilder().build();
        S3Client s3Client = mock(S3Client.class);
        S3Presigner s3Presigner = mock(S3Presigner.class);
        when(s3Client.headBucket(any(HeadBucketRequest.class)))
                .thenReturn(HeadBucketResponse.builder().build());

        var clock = new MutableClock(Instant.parse("2026-12-31T00:00:00Z"));
        try (S3ObjectStorageAdapter adapter = new S3ObjectStorageAdapter(config, s3Client, s3Presigner, clock)) {
            assertTrue(adapter.healthy());
            assertTrue(adapter.healthy());
            verify(s3Client, times(4)).headBucket(any(HeadBucketRequest.class));
        }
    }

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }
}
