package com.yifulu.market.domain.quotation.model.aggregate;
import com.yifulu.market.domain.quotation.model.valobj.QuotationValidity;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
/** 一次报价绑定买家、批次/披露版本、销售模式、数量与含义明确的商品总价，不含运费。 */
@AggregateCode("Quotation")
public record Quotation(String id, long version, String ownerId, String merchantId, String lotId, long lotVersion,
        String saleMode, int quantity, long goodsTotalCents, String message, String state, Instant expiresAt,
        String orderId) implements Aggregate {
    public Quotation {
        Checks.qty(quantity);
        Checks.text(message, "QUOTE_MESSAGE", 1000);
        Checks.amount(goodsTotalCents);
    }
    public Quotation issue(long amount, Instant expiry, Instant now) {
        require(state.equals("REQUESTED") || state.equals("ISSUED"), "INVALID_QUOTE_STATE");
        Checks.amount(amount);
        require(amount > 0, "PRICE_MUST_BE_POSITIVE");
        require(amount >= quantity, "QUOTE_BELOW_MIN_UNIT_PRICE");
        require(expiry.isAfter(now) && !expiry.isAfter(now.plusSeconds(7 * 86400)), "INVALID_QUOTE_EXPIRY");
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity, amount,
                message, "ISSUED", expiry, null);
    }
    public Quotation accept(Instant now) {
        require(state.equals("ISSUED") && now.isBefore(expiresAt), "QUOTE_EXPIRED_OR_UNAVAILABLE");
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity,
                goodsTotalCents, message, "ACCEPTED", expiresAt, null);
    }
    public void validate(String buyer, String lot, long contentVersion, String mode, int units, Instant now) {
        require(ownerId.equals(buyer), "QUOTE_NOT_OWNED");
        require(lotId.equals(lot) && lotVersion == contentVersion && saleMode.equals(mode) && quantity == units,
                "QUOTE_SCOPE_MISMATCH");
        require(state.equals("ACCEPTED") && now.isBefore(expiresAt), "QUOTE_EXPIRED_OR_UNAVAILABLE");
    }
    public Quotation consume(String order) {
        require(state.equals("ACCEPTED"), "QUOTE_ALREADY_USED");
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity,
                goodsTotalCents, message, "CONSUMED", expiresAt, order);
    }
    public Quotation withdraw() {
        require(Set.of("REQUESTED", "ISSUED", "ACCEPTED").contains(state), "INVALID_QUOTE_STATE");
        return new Quotation(id, version + 1, ownerId, merchantId, lotId, lotVersion, saleMode, quantity,
                goodsTotalCents, message, "WITHDRAWN", expiresAt, null);
    }

    public QuotationValidity validity(boolean lotExists, long currentLotVersion, Instant lotExpiresAt,
            boolean listingPublished, Instant now) {
        Checks.notNull(now, "NOW");
        if (state.equals("CONSUMED") || state.equals("WITHDRAWN")) {
            return new QuotationValidity(state, false, null, false);
        }
        if (expiresAt != null && !now.isBefore(expiresAt)) {
            return new QuotationValidity("EXPIRED", true, "EXPIRED", false);
        }
        if (lotExists && lotExpiresAt != null && !now.isBefore(lotExpiresAt)) {
            return new QuotationValidity("EXPIRED", true, "LOT_EXPIRED", false);
        }
        if (lotExists && currentLotVersion != lotVersion) {
            return new QuotationValidity("INVALIDATED", false, "LOT_REVISED", false);
        }
        if (!lotExists || !listingPublished) {
            return new QuotationValidity("INVALIDATED", false, "LOT_UNAVAILABLE", false);
        }
        return new QuotationValidity(state, false, null, true);
    }
}
