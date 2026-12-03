package com.yifulu.market.domain.catalog.model.aggregate;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 审核状态与库存可售状态分离。审核绑定内容版本，禁止 TOCTOU 放行旧版。 */
@AggregateCode("Listing")
public record Listing(String id, long version, String merchantId, String scene, String targetId, long contentVersion,
        String state, String reviewReason, Instant publishedAt, String stockId) implements Aggregate {
    public Listing {
        stockId = stockId == null || stockId.isBlank() ? targetId : stockId;
        MarketScene.parse(scene);
        state = ListingState.parse(state).name();
    }
    public MarketScene sceneEnum() {
        return MarketScene.parse(scene);
    }
    public ListingState stateEnum() {
        return ListingState.parse(state);
    }
    public boolean isPublished() {
        return stateEnum().isPublished();
    }
    public boolean isSuspended() {
        return stateEnum().isSuspended();
    }
    public Listing(String id, long version, String merchantId, String scene, String targetId, long contentVersion,
            String state, String reviewReason, Instant publishedAt) {
        this(id, version, merchantId, scene, targetId, contentVersion, state, reviewReason, publishedAt, targetId);
    }
    public Listing review(boolean approved, String reason, long expectedContent, Instant now) {
        require(stateEnum().isReviewable(), CatalogErrorCode.INVALID_LISTING_STATE);
        require(contentVersion == expectedContent, CatalogErrorCode.CONTENT_VERSION_CONFLICT);
        Checks.text(reason, "REVIEW_REASON", 500);
        return new Listing(id, version + 1, merchantId, scene, targetId, contentVersion,
                (approved ? ListingState.PUBLISHED : ListingState.REJECTED).name(), reason, approved ? now : null,
                stockId);
    }
    public Listing suspend(String reason) {
        require(stateEnum().isPublished(), CatalogErrorCode.INVALID_LISTING_STATE);
        Checks.text(reason, "REASON", 500);
        return new Listing(id, version + 1, merchantId, scene, targetId, contentVersion,
                ListingState.SUSPENDED.name(), reason, publishedAt, stockId);
    }
    public Listing resubmit(long contentVersion) {
        require(stateEnum().isResubmittable(), CatalogErrorCode.INVALID_LISTING_STATE);
        return new Listing(id, version + 1, merchantId, scene, targetId, contentVersion,
                ListingState.PENDING_REVIEW.name(), "", null, stockId);
    }
    public void purchasable() {
        require(stateEnum().isPublished(), CatalogErrorCode.LISTING_NOT_PUBLISHED);
    }
}
