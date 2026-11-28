package com.yifulu.market.domain.catalog.model.aggregate;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.*;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 审核状态与库存可售状态分离。审核绑定内容版本，禁止 TOCTOU 放行旧版。 */
@AggregateCode("Listing")
public record Listing(String id, long version, String merchantId, String scene, String targetId, long contentVersion,
        String state, String reviewReason, Instant publishedAt, String stockId) implements Aggregate {
    public Listing {
        stockId = stockId == null || stockId.isBlank() ? targetId : stockId;
        MarketScene.parse(scene);
        require(java.util.Set.of("PENDING_REVIEW", "REJECTED", "PUBLISHED", "SUSPENDED").contains(state),
                "INVALID_LISTING_STATE");
    }
    public MarketScene sceneEnum() {
        return MarketScene.parse(scene);
    }
    public Listing(String id, long version, String merchantId, String scene, String targetId, long contentVersion,
            String state, String reviewReason, Instant publishedAt) {
        this(id, version, merchantId, scene, targetId, contentVersion, state, reviewReason, publishedAt, targetId);
    }
    public Listing review(boolean approved, String reason, long expectedContent, Instant now) {
        require(state.equals("PENDING_REVIEW"), "INVALID_LISTING_STATE");
        require(contentVersion == expectedContent, "CONTENT_VERSION_CONFLICT");
        Checks.text(reason, "REVIEW_REASON", 500);
        return new Listing(id, version + 1, merchantId, scene, targetId, contentVersion,
                approved ? "PUBLISHED" : "REJECTED", reason, approved ? now : null, stockId);
    }
    public Listing suspend(String reason) {
        require(state.equals("PUBLISHED"), "INVALID_LISTING_STATE");
        Checks.text(reason, "REASON", 500);
        return new Listing(id, version + 1, merchantId, scene, targetId, contentVersion, "SUSPENDED", reason,
                publishedAt, stockId);
    }
    public Listing resubmit(long contentVersion) {
        require(state.equals("REJECTED") || state.equals("SUSPENDED"), "INVALID_LISTING_STATE");
        return new Listing(id, version + 1, merchantId, scene, targetId, contentVersion, "PENDING_REVIEW", "", null,
                stockId);
    }
    public void purchasable() {
        require(state.equals("PUBLISHED"), "LISTING_NOT_PUBLISHED");
    }
}
