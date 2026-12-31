package com.yifulu.market.app.storage;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.app.spring.AuthenticatedActorResolver;
import com.yifulu.market.app.spring.BrowserSecurityFilter;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.http.GlobalApiExceptionHandler;
import com.yifulu.market.trigger.http.PublicCatalogController;
import com.yifulu.market.trigger.http.QueryResourceController;
import com.yifulu.market.verification.MarketTestWorld;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpHeaders;
import org.springframework.http.converter.ByteArrayHttpMessageConverter;
import org.springframework.http.converter.ResourceHttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * 公开媒体 ETag / 304 协商与私密凭证 {@code no-store} 隔离回归测试（本地流式存储模式 + {@link BrowserSecurityFilter}）。
 */
class EvidencePublicMediaEtagTest {
    private static final byte[] VALID_PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=");

    @TempDir
    Path blobRoot;

    @Test
    void publicMediaReturns200WithEtagAnd304WithoutBlobReadWhilePrivateEvidenceStaysNoStore() throws Exception {
        try (var world = new MarketTestWorld()) {
            var countingStorage = new CountingLocalStorage(new LocalBlobStore(blobRoot, 0));
            var evidenceCases = new EvidenceCases(world.s, countingStorage);
            var rateLimiters = new ApiRateLimiters(world.clock);

            var publicController = new PublicCatalogController(
                    world.s, world.identity, evidenceCases, world.query,
                    Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
            var queryController = new QueryResourceController(world.s, evidenceCases, world.query, rateLimiters);

            MockMvc mockMvc = MockMvcBuilders.standaloneSetup(publicController, queryController)
                    .addFilters(new BrowserSecurityFilter())
                    .setCustomArgumentResolvers(new AuthenticatedActorResolver(world.identity))
                    .setMessageConverters(new ByteArrayHttpMessageConverter(), new ResourceHttpMessageConverter())
                    .setControllerAdvice(new GlobalApiExceptionHandler(world.s))
                    .build();

            var buyerSession = world.identity.register("etag_buyer", "StrongPass123!");
            var buyer = new Actor(buyerSession.userId());

            var productEvidence = evidenceCases.uploadBinary(
                    MarketTestWorld.SELLER, world.key(), "PRODUCT", "image/png", VALID_PNG);
            var logoEvidence = evidenceCases.uploadBinary(
                    MarketTestWorld.SELLER, world.key(), "PRODUCT", "image/png", VALID_PNG);
            var paymentEvidence = evidenceCases.uploadBinary(
                    buyer, world.key(), "PAYMENT", "image/png", VALID_PNG);

            world.merchantCases.saveStorefront(
                    MarketTestWorld.SELLER,
                    world.key(),
                    new StorefrontSaveRequestDTO(
                            world.merchant.id(), "ETag测试店", logoEvidence.id(), "intro", "13800002222", "杭州"));

            var listing = world.listings.wholesale(
                    MarketTestWorld.SELLER,
                    world.key(),
                    new Commands.WholesaleCreate(
                            world.merchant.id(),
                            "spu-etag-1",
                            "sku-etag-1",
                            "ETag测试商品",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 1000)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0,
                            "规格说明",
                            List.of(productEvidence.id()),
                            10));
            world.listings.reviewListing(
                    MarketTestWorld.REVIEWER,
                    world.key(),
                    new ListingReviewRequestDTO(listing.id(), listing.version(), true, "approved"));

            countingStorage.resetReadCounters();

            // 1. GET /api/media/{listingId}/{evidenceId} -> 200 + ETag + public cache, streams via openObjectStream (0 getObject)
            var media200 = mockMvc
                    .perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id()))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                    .andExpect(header().exists(HttpHeaders.ETAG))
                    .andReturn().getResponse();
            String mediaEtag = media200.getHeader(HttpHeaders.ETAG);
            assertNotNull(mediaEtag);
            assertEquals("\"" + productEvidence.sha256() + "\"", mediaEtag);
            assertArrayEquals(VALID_PNG, media200.getContentAsByteArray());
            assertEquals(0, countingStorage.getObjectCalls.get(), "Local streaming must not call getObject()");
            assertEquals(1, countingStorage.openObjectStreamCalls.get(), "200 response should open stream once");

            // 2. If-None-Match (strong & weak W/) -> 304 Not Modified with ZERO getObject/openObjectStream calls
            countingStorage.resetReadCounters();
            var media304 = mockMvc
                    .perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                            .header(HttpHeaders.IF_NONE_MATCH, mediaEtag))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                    .andExpect(header().string(HttpHeaders.ETAG, mediaEtag))
                    .andReturn().getResponse();
            assertEquals(0, media304.getContentAsByteArray().length);
            assertEquals(0, countingStorage.getObjectCalls.get(), "304 hit must not call getObject()");
            assertEquals(0, countingStorage.openObjectStreamCalls.get(), "304 hit must not call openObjectStream()");

            var mediaWeak304 = mockMvc
                    .perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                            .header(HttpHeaders.IF_NONE_MATCH, "W/" + mediaEtag))
                    .andExpect(status().isNotModified())
                    .andReturn().getResponse();
            assertEquals(0, mediaWeak304.getContentAsByteArray().length);
            assertEquals(0, countingStorage.getObjectCalls.get());
            assertEquals(0, countingStorage.openObjectStreamCalls.get());

            // 3. GET /api/shops/{merchantId}/logo -> 200 + ETag, then 304 with ZERO storage read
            countingStorage.resetReadCounters();
            var logo200 = mockMvc.perform(get("/api/shops/{merchantId}/logo", world.merchant.id()))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                    .andExpect(header().exists(HttpHeaders.ETAG))
                    .andReturn().getResponse();
            String logoEtag = logo200.getHeader(HttpHeaders.ETAG);
            assertArrayEquals(VALID_PNG, logo200.getContentAsByteArray());
            assertEquals(1, countingStorage.openObjectStreamCalls.get());

            countingStorage.resetReadCounters();
            mockMvc.perform(get("/api/shops/{merchantId}/logo", world.merchant.id())
                    .header(HttpHeaders.IF_NONE_MATCH, logoEtag))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.ETAG, logoEtag));
            assertEquals(0, countingStorage.getObjectCalls.get());
            assertEquals(0, countingStorage.openObjectStreamCalls.get());

            // 4. Private /api/evidence/{id} MUST stay Cache-Control: no-store and NEVER emit ETag or 304
            countingStorage.resetReadCounters();
            var privateResp = mockMvc.perform(get("/api/evidence/{id}", paymentEvidence.id())
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerSession.token())
                    .header(HttpHeaders.IF_NONE_MATCH, "*"))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                    .andReturn().getResponse();
            assertNull(privateResp.getHeader(HttpHeaders.ETAG), "Private /api/evidence/* must never emit ETag");
            assertArrayEquals(VALID_PNG, privateResp.getContentAsByteArray());
            assertEquals(1, countingStorage.openObjectStreamCalls.get());
            assertEquals(0, countingStorage.getObjectCalls.get());

            // 5. Non-GET/HEAD (e.g. OPTIONS) on public media path MUST still receive Cache-Control: no-store
            mockMvc.perform(options("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id()))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        }
    }

    @Test
    void externalOssPublicMediaNegotiatesWebpWithVaryAcceptAndDistinctEtags() throws Exception {
        try (var world = new MarketTestWorld()) {
            var externalStorage = new ExternalUrlStubStorage(new LocalBlobStore(blobRoot, 0));
            var evidenceCases = new EvidenceCases(world.s, externalStorage);
            var publicController = new PublicCatalogController(
                    world.s, world.identity, evidenceCases, world.query,
                    Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());

            MockMvc mockMvc = MockMvcBuilders.standaloneSetup(publicController)
                    .addFilters(new BrowserSecurityFilter())
                    .setMessageConverters(new ByteArrayHttpMessageConverter(), new ResourceHttpMessageConverter())
                    .setControllerAdvice(new GlobalApiExceptionHandler(world.s))
                    .build();

            var productEvidence = evidenceCases.uploadBinary(
                    MarketTestWorld.SELLER, world.key(), "PRODUCT", "image/png", VALID_PNG);
            var logoEvidence = evidenceCases.uploadBinary(
                    MarketTestWorld.SELLER, world.key(), "PRODUCT", "image/png", VALID_PNG);

            world.merchantCases.saveStorefront(
                    MarketTestWorld.SELLER,
                    world.key(),
                    new StorefrontSaveRequestDTO(
                            world.merchant.id(), "OSS协商测试店", logoEvidence.id(), "intro", "13800003333", "杭州"));

            var listing = world.listings.wholesale(
                    MarketTestWorld.SELLER,
                    world.key(),
                    new Commands.WholesaleCreate(
                            world.merchant.id(),
                            "spu-oss-webp-1",
                            "sku-oss-webp-1",
                            "OSS WebP协商商品",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 1000)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0,
                            "规格说明",
                            List.of(productEvidence.id()),
                            10));
            world.listings.reviewListing(
                    MarketTestWorld.REVIEWER,
                    world.key(),
                    new ListingReviewRequestDTO(listing.id(), listing.version(), true, "approved"));

            String expectedPngEtag = "\"" + productEvidence.sha256() + "\"";
            String expectedWebpEtag = "\"" + productEvidence.sha256() + "-webp\"";
            assertNotEquals(expectedPngEtag, expectedWebpEtag);

            // 1. Non-WebP client -> 302 original CDN URL + Vary: Accept + base ETag
            var png302 = mockMvc.perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                    .header(HttpHeaders.ACCEPT, "image/png"))
                    .andExpect(status().isFound())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, expectedPngEtag))
                    .andReturn().getResponse();
            String pngLocation = png302.getHeader(HttpHeaders.LOCATION);
            assertNotNull(pngLocation);
            assertTrue(!pngLocation.contains("x-oss-process="), "Non-WebP request must redirect to original URL");

            // 2. WebP client -> 302 WebP CDN URL + Vary: Accept + -webp ETag
            var webp302 = mockMvc.perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                    .header(HttpHeaders.ACCEPT, "image/avif,image/webp,image/png,*/*;q=0.8"))
                    .andExpect(status().isFound())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, expectedWebpEtag))
                    .andReturn().getResponse();
            String webpLocation = webp302.getHeader(HttpHeaders.LOCATION);
            assertNotNull(webpLocation);
            assertTrue(webpLocation.contains("x-oss-process=image/format,webp"),
                    "WebP request must redirect to WebP transform URL");

            // 3. Cross-variant If-None-Match MUST NOT falsely return 304
            mockMvc.perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                    .header(HttpHeaders.ACCEPT, "image/webp")
                    .header(HttpHeaders.IF_NONE_MATCH, expectedPngEtag))
                    .andExpect(status().isFound())
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, expectedWebpEtag));

            mockMvc.perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                    .header(HttpHeaders.ACCEPT, "image/png")
                    .header(HttpHeaders.IF_NONE_MATCH, expectedWebpEtag))
                    .andExpect(status().isFound())
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, expectedPngEtag));

            // 4. Same-variant If-None-Match returns 304 with Vary: Accept and matching variant ETag
            mockMvc.perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                    .header(HttpHeaders.ACCEPT, "image/webp")
                    .header(HttpHeaders.IF_NONE_MATCH, expectedWebpEtag))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, expectedWebpEtag));

            mockMvc.perform(get("/api/media/{listingId}/{evidenceId}", listing.id(), productEvidence.id())
                    .header(HttpHeaders.ACCEPT, "image/png")
                    .header(HttpHeaders.IF_NONE_MATCH, expectedPngEtag))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, expectedPngEtag));

            // 5. Shop logo route mirrors identical Vary: Accept + variant ETag negotiation
            String logoWebpEtag = "\"" + logoEvidence.sha256() + "-webp\"";
            mockMvc.perform(get("/api/shops/{merchantId}/logo", world.merchant.id())
                    .header(HttpHeaders.ACCEPT, "image/webp"))
                    .andExpect(status().isFound())
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, logoWebpEtag));
            mockMvc.perform(get("/api/shops/{merchantId}/logo", world.merchant.id())
                    .header(HttpHeaders.ACCEPT, "image/webp")
                    .header(HttpHeaders.IF_NONE_MATCH, logoWebpEtag))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT))
                    .andExpect(header().string(HttpHeaders.ETAG, logoWebpEtag));
        }
    }

    private static final class ExternalUrlStubStorage implements ObjectStorageAccessPort {
        private final LocalBlobStore delegate;

        ExternalUrlStubStorage(LocalBlobStore delegate) {
            this.delegate = delegate;
        }

        @Override
        public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType) {
            return delegate.putObject(visibility, logicalKey, bytes, contentType);
        }

        @Override
        public byte[] getObject(StorageVisibility visibility, String objectKey) {
            return delegate.getObject(visibility, objectKey);
        }

        @Override
        public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
            delegate.deleteObjectIfExists(visibility, objectKey);
        }

        @Override
        public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl) {
            throw new UnsupportedOperationException("not used in public media test");
        }

        @Override
        public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
            String base = "https://cdn.example.com/" + objectKey;
            String url = webp ? base + "?x-oss-process=image/format,webp" : base;
            return new PublicMediaUrl(url, null, visibility, objectKey, webp);
        }

        @Override
        public boolean supportsExternalUrlDelivery() {
            return true;
        }

        @Override
        public boolean healthy() {
            return true;
        }
    }

    private static final class CountingLocalStorage implements ObjectStorageAccessPort {
        private final LocalBlobStore delegate;
        final AtomicInteger getObjectCalls = new AtomicInteger();
        final AtomicInteger openObjectStreamCalls = new AtomicInteger();

        CountingLocalStorage(LocalBlobStore delegate) {
            this.delegate = delegate;
        }

        void resetReadCounters() {
            getObjectCalls.set(0);
            openObjectStreamCalls.set(0);
        }

        @Override
        public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType) {
            return delegate.putObject(visibility, logicalKey, bytes, contentType);
        }

        @Override
        public byte[] getObject(StorageVisibility visibility, String objectKey) {
            getObjectCalls.incrementAndGet();
            return delegate.getObject(visibility, objectKey);
        }

        @Override
        public ObjectByteStream openObjectStream(StorageVisibility visibility, String objectKey, long maxBytes) {
            openObjectStreamCalls.incrementAndGet();
            return delegate.openObjectStream(visibility, objectKey, maxBytes);
        }

        @Override
        public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
            delegate.deleteObjectIfExists(visibility, objectKey);
        }

        @Override
        public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl) {
            return delegate.presignDownload(visibility, objectKey, ttl);
        }

        @Override
        public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
            return delegate.buildPublicMediaUrl(visibility, objectKey, webp);
        }

        @Override
        public boolean supportsExternalUrlDelivery() {
            return false;
        }

        @Override
        public boolean healthy() {
            return delegate.healthy();
        }
    }
}
