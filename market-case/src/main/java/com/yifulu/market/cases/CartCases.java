package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 批发进货车；清仓只允许直接购买。 */
public final class CartCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public CartCases(CaseSupport support) {
        this(support, support, support, support);
    }

    public CartCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public Cart cart(Actor buyer, String key, ScalarRequests.CartChange command) {
        return commandKernel.write(buyer, CommandId.CART_CHANGE, key, command, Cart.class, tx -> {
        }, tx -> {
            authorization.lockActiveUser(tx, buyer);
            var old = tx.findForUpdate(Cart.class, buyer.userId()).orElse(null);
            long version = old == null ? -1 : old.version();
            require(version == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
            String listingId = Checks.text(command.listingId(), "LISTING", 80);
            if (command.quantity() == 0) {
                var listingOpt = tx.find(Listing.class, listingId);
                if (listingOpt.isPresent() && listingOpt.get().sceneEnum() == MarketScene.CLEARANCE) {
                    throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
                }
                Cart next = old == null
                        ? new Cart(buyer.userId(), 0, buyer.userId(), List.of())
                        : old.change(listingId, "", 0, 0L, null);
                tx.save(next, version);
                eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
                return next;
            }
            Checks.qty(command.quantity());
            Cart.Item existingItem = old == null
                    ? null
                    : old.items().stream().filter(it -> it.listingId().equals(listingId)).findFirst().orElse(null);
            Boolean resolvedSelected = command.selected() != null
                    ? command.selected()
                    : (existingItem != null ? existingItem.selected() : Boolean.TRUE);
            if (existingItem != null
                    && command.quantity() == existingItem.quantity()
                    && Boolean.FALSE.equals(resolvedSelected)) {
                var listingOpt = tx.find(Listing.class, listingId);
                if (listingOpt.isPresent() && listingOpt.get().sceneEnum() == MarketScene.CLEARANCE) {
                    throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
                }
                long seenVer = listingOpt.map(Listing::contentVersion).orElse(existingItem.seenVersion());
                Cart next = old.change(
                        listingId, existingItem.merchantId(), existingItem.quantity(), seenVer, Boolean.FALSE);
                tx.save(next, version);
                eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
                return next;
            }
            var listing = tx.get(Listing.class, listingId);
            if (listing.sceneEnum() == MarketScene.CLEARANCE) {
                runtime.validation().requireSceneEnabled("CLEARANCE");
                throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
            }
            var offer = tx.get(WholesaleOffer.class, listing.targetId());
            runtime.validation().requireSceneEnabled(listing.scene());
            listing.purchasable();
            var merchant = tx.get(Merchant.class, offer.merchantId());
            merchant.sell(offer.category());
            runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            runtime.validation().requireCategory(tx, offer.category(), "WHOLESALE");
            requireActiveDropshipSupplier(tx, offer);
            validateOfferQuantity(tx, offer, command.quantity());
            Cart next;
            if (old == null) {
                next = new Cart(
                        buyer.userId(),
                        0,
                        buyer.userId(),
                        List.of(new Cart.Item(
                                listing.id(),
                                offer.merchantId(),
                                command.quantity(),
                                listing.contentVersion(),
                                resolvedSelected)));
            } else {
                next = old.change(
                        listing.id(),
                        offer.merchantId(),
                        command.quantity(),
                        listing.contentVersion(),
                        command.selected());
            }
            tx.save(next, version);
            eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
            return next;
        }, (tx, committed) -> authorization.owner(buyer, committed));
    }

    public Cart batchCart(Actor buyer, String key, ScalarRequests.CartBatchChange command) {
        return commandKernel.write(buyer, CommandId.CART_BATCH_CHANGE, key, command, Cart.class, tx -> {
        }, tx -> {
            authorization.lockActiveUser(tx, buyer);
            require(command.items() != null && !command.items().isEmpty() && command.items().size() <= 100,
                    CartErrorCode.INVALID_CART_BATCH);
            var old = tx.findForUpdate(Cart.class, buyer.userId()).orElse(null);
            long oldVersion = old == null ? -1L : old.version();
            if (command.expectedVersion() != null) {
                require(oldVersion == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
            }
            var working = new LinkedHashMap<String, Cart.Item>();
            if (old != null) {
                for (var existing : old.items()) {
                    working.put(existing.listingId(), existing);
                }
            }
            for (var mutation : command.items()) {
                Checks.notNull(mutation, "CART_ITEM");
                String listingId = Checks.text(mutation.listingId(), "LISTING", 80);
                require((mutation.quantity() != null) ^ (mutation.delta() != null),
                        CartErrorCode.INVALID_CART_MUTATION);
                var currentItem = working.get(listingId);
                if (mutation.quantity() != null && mutation.quantity() == 0) {
                    var listingOpt = tx.find(Listing.class, listingId);
                    if (listingOpt.isPresent() && listingOpt.get().sceneEnum() == MarketScene.CLEARANCE) {
                        throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
                    }
                    working.remove(listingId);
                    continue;
                }
                int nextQty;
                if (mutation.delta() != null) {
                    Checks.qty(mutation.delta());
                    int base = currentItem == null ? 0 : currentItem.quantity();
                    nextQty = Math.addExact(base, mutation.delta());
                    Checks.qty(nextQty);
                } else {
                    require(mutation.quantity() > 0, CommonErrorCode.INVALID_QUANTITY);
                    Checks.qty(mutation.quantity());
                    nextQty = mutation.quantity();
                }
                Boolean selected = mutation.selected() != null
                        ? mutation.selected()
                        : (currentItem != null ? currentItem.selected() : Boolean.TRUE);
                if (currentItem != null
                        && nextQty == currentItem.quantity()
                        && Boolean.FALSE.equals(selected)) {
                    var listingOpt = tx.find(Listing.class, listingId);
                    if (listingOpt.isPresent() && listingOpt.get().sceneEnum() == MarketScene.CLEARANCE) {
                        throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
                    }
                    long seenVer = listingOpt.map(Listing::contentVersion).orElse(currentItem.seenVersion());
                    working.put(listingId,
                            new Cart.Item(listingId, currentItem.merchantId(), nextQty, seenVer, Boolean.FALSE));
                    continue;
                }
                var listing = tx.get(Listing.class, listingId);
                if (listing.sceneEnum() == MarketScene.CLEARANCE) {
                    runtime.validation().requireSceneEnabled("CLEARANCE");
                    throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
                }
                runtime.validation().requireSceneEnabled(listing.scene());
                var offer = tx.get(WholesaleOffer.class, listing.targetId());
                listing.purchasable();
                var merchant = tx.get(Merchant.class, offer.merchantId());
                merchant.sell(offer.category());
                runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                runtime.validation().requireCategory(tx, offer.category(), "WHOLESALE");
                requireActiveDropshipSupplier(tx, offer);
                validateOfferQuantity(tx, offer, nextQty);
                working.put(listing.id(),
                        new Cart.Item(listing.id(), offer.merchantId(), nextQty, listing.contentVersion(), selected));
            }
            var next = new Cart(
                    buyer.userId(),
                    old == null ? 0L : oldVersion + 1L,
                    buyer.userId(),
                    List.copyOf(working.values()));
            tx.save(next, oldVersion);
            eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
            return next;
        }, (tx, committed) -> authorization.owner(buyer, committed));
    }

    private void validateOfferQuantity(Repository tx, WholesaleOffer offer, int quantity) {
        boolean waiveMinimum = !offer.mixedGroupId().isBlank()
                && tx.find(MixedBatchPolicy.class, offer.mixedGroupId())
                        .map(batchPolicy -> batchPolicy.enabled()
                                && batchPolicy.merchantId().equals(offer.merchantId())
                                && batchPolicy.waiveSkuMinimum()
                                && (!batchPolicy.thresholdTypeEnum().isQuantity()
                                        || batchPolicy.quantityUnit().equals(offer.unit())))
                        .orElse(false);
        if (waiveMinimum && quantity >= offer.minOrderQty()
                && (quantity - offer.minOrderQty()) % offer.purchaseStep() == 0) {
            offer.unitPrice(quantity, false);
            return;
        }
        offer.unitPrice(quantity, waiveMinimum);
    }

    private static void requireActiveDropshipSupplier(ReadRepository tx, WholesaleOffer offer) {
        if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
            var supplier = tx.find(Supplier.class, offer.supplierId())
                    .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
            require(supplier.merchantId().equals(offer.merchantId()) && supplier.active(),
                    MerchantErrorCode.SUPPLIER_DISABLED);
        }
    }
}
