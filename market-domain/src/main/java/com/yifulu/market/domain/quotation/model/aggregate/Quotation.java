package com.yifulu.market.domain.quotation.model.aggregate;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.quotation.model.valobj.QuotationValidity;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 一次报价绑定买家、批次/披露版本、销售模式、数量与含义明确的商品总价，不含运费。 */
@AggregateCode("Quotation")
public record Quotation(String id, long version, String ownerId, String merchantId, String lotId, long lotVersion,
        String saleMode, int quantity, long goodsTotalCents, String message, String state, Instant expiresAt,
        String orderId, Instant createdAt) implements Aggregate {
    public Quotation {
        Checks.qty(quantity);
        Checks.text(message, "QUOTE_MESSAGE", 1000);
        Checks.amount(goodsTotalCents);
        state = QuotationState.parse(state).name();
        Checks.notNull(createdAt, "CREATED_AT");
    }

    public Quotation(String id, long version, String ownerId, String merchantId, String lotId, long lotVersion,
            String saleMode, int quantity, long goodsTotalCents, String message, String state, Instant expiresAt,
            String orderId) {
        this(id, version, ownerId, merchantId, lotId, lotVersion, saleMode, quantity, goodsTotalCents, message, state,
                expiresAt, orderId, Instant.EPOCH);
    }
    public QuotationState stateEnum() {
        return QuotationState.parse(state);
    }
    public Quotation issue(long amount, Instant expiry, Instant now) {
        return issue(amount, expiry, now, null);
    }

    public Quotation issue(long amount, Instant expiry, Instant now, Instant lotExpiresAt) {
        require(stateEnum().isIssuable(), QuotationErrorCode.INVALID_QUOTE_STATE);
        Checks.amount(amount);
        require(amount > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        require(amount >= quantity, QuotationErrorCode.QUOTE_BELOW_MIN_UNIT_PRICE);
        require(expiry != null
                && expiry.isAfter(now)
                && !expiry.isAfter(now.plusSeconds(7 * 86400))
                && (lotExpiresAt == null || !expiry.isAfter(lotExpiresAt)),
                QuotationErrorCode.INVALID_QUOTE_EXPIRY);
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity, amount,
                message, QuotationState.ISSUED.name(), expiry, null, createdAt);
    }
    public Quotation accept(Instant now) {
        require(stateEnum().isIssued() && now.isBefore(expiresAt), QuotationErrorCode.QUOTE_EXPIRED_OR_UNAVAILABLE);
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity,
                goodsTotalCents, message, QuotationState.ACCEPTED.name(), expiresAt, null, createdAt);
    }
    public void validate(String buyer, String lot, long contentVersion, String mode, int units, Instant now) {
        require(ownerId.equals(buyer), QuotationErrorCode.QUOTE_NOT_OWNED);
        require(lotId.equals(lot) && lotVersion == contentVersion && saleMode.equals(mode) && quantity == units,
                QuotationErrorCode.QUOTE_SCOPE_MISMATCH);
        require(stateEnum().isAccepted() && now.isBefore(expiresAt), QuotationErrorCode.QUOTE_EXPIRED_OR_UNAVAILABLE);
    }
    public Quotation consume(String order) {
        require(stateEnum().isAccepted(), QuotationErrorCode.QUOTE_ALREADY_USED);
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity,
                goodsTotalCents, message, QuotationState.CONSUMED.name(), expiresAt, order, createdAt);
    }
    public Quotation withdraw() {
        require(stateEnum().isWithdrawable(), QuotationErrorCode.INVALID_QUOTE_STATE);
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity,
                goodsTotalCents, message, QuotationState.WITHDRAWN.name(), expiresAt, null, createdAt);
    }

    public QuotationValidity validity(boolean lotExists, long currentLotVersion, Instant lotExpiresAt,
            boolean listingPublished, Instant now) {
        return validity(lotExists, currentLotVersion, lotExpiresAt, listingPublished, quantity, now);
    }

    public QuotationValidity validity(boolean lotExists, long currentLotVersion, Instant lotExpiresAt,
            boolean listingPublished, int availableStock, Instant now) {
        Checks.notNull(now, "NOW");
        if (stateEnum().isTerminal()) {
            return new QuotationValidity(state, false, null, false);
        }
        if (expiresAt != null && !now.isBefore(expiresAt)) {
            return new QuotationValidity("EXPIRED", true, "EXPIRED", false);
        }
        if (lotExists && lotExpiresAt != null && !now.isBefore(lotExpiresAt)) {
            return new QuotationValidity("EXPIRED", true, "LOT_EXPIRED", false);
        }
        if (!lotExists || !listingPublished) {
            return new QuotationValidity("INVALIDATED", false, "LOT_UNAVAILABLE", false);
        }
        if (currentLotVersion != lotVersion) {
            return new QuotationValidity("INVALIDATED", false, "LOT_REVISED", false);
        }
        if (availableStock < quantity) {
            return new QuotationValidity("INVALIDATED", false, "OUT_OF_STOCK", false);
        }
        return new QuotationValidity(state, false, null, true);
    }
}
