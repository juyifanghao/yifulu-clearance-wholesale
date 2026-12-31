package com.yifulu.market.cases.cart;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 批发进货车；清仓只允许直接购买。 */
@Service
public class CartCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public CartCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "ChangeCart")
    public Cart cart(Actor buyer, String key, CartChangeRequestDTO command) {
        return commandKernel.write(buyer, CommandId.CART_CHANGE, key, command, Cart.class, tx -> {
        }, tx -> {
            authorization.lockActiveUser(tx, buyer);
            Cart currentCart = tx.findForUpdate(Cart.class, buyer.userId()).orElse(null);
            long version = currentCart == null ? -1 : currentCart.version();
            require(version == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
            String listingId = Checks.text(command.listingId(), "LISTING", 80);
            if (command.quantity() == 0) {
                return removeCartItem(tx, buyer, currentCart, version, listingId);
            }
            Checks.qty(command.quantity());
            Cart.Item existingItem = findCartItem(currentCart, listingId);
            Boolean resolvedSelected = command.selected() != null
                    ? command.selected()
                    : (existingItem != null ? existingItem.selected() : Boolean.TRUE);
            if (existingItem != null
                    && command.quantity() == existingItem.quantity()
                    && Boolean.FALSE.equals(resolvedSelected)) {
                return deselectCartItem(tx, buyer, currentCart, version, listingId, existingItem);
            }
            return upsertWholesaleCartItem(tx, buyer, currentCart, version, listingId, command, resolvedSelected);
        }, (tx, committed) -> authorization.owner(buyer, committed));
    }

    private static Cart.Item findCartItem(Cart currentCart, String listingId) {
        if (currentCart == null) {
            return null;
        }
        return currentCart.items().stream()
                .filter(item -> item.listingId().equals(listingId))
                .findFirst()
                .orElse(null);
    }

    private Cart removeCartItem(Repository tx, Actor buyer, Cart currentCart, long version, String listingId) {
        rejectClearanceListingIfPresent(tx, listingId);
        Cart next = currentCart == null
                ? new Cart(buyer.userId(), 0, buyer.userId(), List.of())
                : currentCart.change(listingId, "", 0, 0L, null);
        tx.save(next, version);
        eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
        return next;
    }

    private Cart deselectCartItem(
            Repository tx, Actor buyer, Cart currentCart, long version, String listingId, Cart.Item existingItem) {
        long seenVersion = resolveDeselectedSeenVersion(tx, listingId, existingItem.seenVersion());
        Cart next = currentCart.change(
                listingId, existingItem.merchantId(), existingItem.quantity(), seenVersion, Boolean.FALSE);
        tx.save(next, version);
        eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
        return next;
    }

    private Cart upsertWholesaleCartItem(
            Repository tx,
            Actor buyer,
            Cart currentCart,
            long version,
            String listingId,
            CartChangeRequestDTO command,
            Boolean resolvedSelected) {
        CommandValidation validation = runtime.validation();
        if (tx.find(ClearanceLot.class, listingId).isPresent()) {
            validation.requireSceneEnabled(MarketScene.CLEARANCE.name());
            throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
        }
        WholesaleOffer offer = tx.get(WholesaleOffer.class, listingId);
        validation.requireSceneEnabled(MarketScene.WHOLESALE.name());
        validateWholesaleOfferForCart(tx, validation, offer, command.quantity());
        Cart next = currentCart == null
                ? new Cart(
                        buyer.userId(),
                        0,
                        buyer.userId(),
                        List.of(new Cart.Item(
                                offer.id(),
                                offer.merchantId(),
                                command.quantity(),
                                offer.version(),
                                resolvedSelected)))
                : currentCart.change(
                        offer.id(),
                        offer.merchantId(),
                        command.quantity(),
                        offer.version(),
                        command.selected());
        tx.save(next, version);
        eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
        return next;
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "BatchChangeCart")
    public Cart batchCart(Actor buyer, String key, CartBatchChangeRequestDTO command) {
        return commandKernel.write(buyer, CommandId.CART_BATCH_CHANGE, key, command, Cart.class, tx -> {
        }, tx -> {
            authorization.lockActiveUser(tx, buyer);
            require(command.items() != null && !command.items().isEmpty() && command.items().size() <= 100,
                    CartErrorCode.INVALID_CART_BATCH);
            Cart currentCart = tx.findForUpdate(Cart.class, buyer.userId()).orElse(null);
            long oldVersion = currentCart == null ? -1L : currentCart.version();
            if (command.expectedVersion() != null) {
                require(oldVersion == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
            }
            var working = new LinkedHashMap<String, Cart.Item>();
            if (currentCart != null) {
                for (Cart.Item existing : currentCart.items()) {
                    working.put(existing.listingId(), existing);
                }
            }
            BatchCartFacts facts = prefetchBatchCartFacts(tx, command.items());
            for (CartItemMutationRequestDTO mutation : command.items()) {
                applyBatchItemMutation(working, mutation, facts);
            }
            Cart next = new Cart(
                    buyer.userId(),
                    currentCart == null ? 0L : oldVersion + 1L,
                    buyer.userId(),
                    List.copyOf(working.values()));
            tx.save(next, oldVersion);
            eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, next);
            return next;
        }, (tx, committed) -> authorization.owner(buyer, committed));
    }

    private record BatchCartFacts(
            Map<String, ClearanceLot> clearanceLots,
            Map<String, WholesaleOffer> offers,
            Map<String, Merchant> merchants,
            Map<String, Category> categories,
            Map<String, Supplier> suppliers,
            Map<String, MixedBatchPolicy> mixedPolicies,
            Map<String, InventoryItem> stocks) {}

    private static BatchCartFacts prefetchBatchCartFacts(
            ReadRepository tx, List<CartItemMutationRequestDTO> items) {
        var candidateListingIds = new LinkedHashSet<String>(items.size());
        for (CartItemMutationRequestDTO mutation : items) {
            if (mutation != null && mutation.listingId() != null && !mutation.listingId().isBlank()) {
                candidateListingIds.add(mutation.listingId().strip());
            }
        }
        if (candidateListingIds.isEmpty()) {
            return new BatchCartFacts(Map.of(), Map.of(), Map.of(), Map.of(), Map.of(), Map.of(), Map.of());
        }
        Map<String, ClearanceLot> clearanceLots = tx.findAll(ClearanceLot.class, candidateListingIds);
        var wholesaleIds = new LinkedHashSet<String>();
        for (String id : candidateListingIds) {
            if (!clearanceLots.containsKey(id)) {
                wholesaleIds.add(id);
            }
        }
        Map<String, WholesaleOffer> offers = wholesaleIds.isEmpty()
                ? Map.of()
                : tx.findAll(WholesaleOffer.class, wholesaleIds);
        if (offers.isEmpty()) {
            return new BatchCartFacts(clearanceLots, offers, Map.of(), Map.of(), Map.of(), Map.of(), Map.of());
        }
        var merchantIds = new LinkedHashSet<String>();
        var categoryCodes = new LinkedHashSet<String>();
        var supplierIds = new LinkedHashSet<String>();
        var mixedGroupIds = new LinkedHashSet<String>();
        var stockIds = new LinkedHashSet<String>();
        for (WholesaleOffer offer : offers.values()) {
            merchantIds.add(offer.merchantId());
            if (offer.category() != null && !offer.category().isBlank()) {
                categoryCodes.add(offer.category().strip());
            }
            if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !offer.supplierId().isBlank()) {
                supplierIds.add(offer.supplierId());
            }
            if (!offer.mixedGroupId().isBlank()) {
                mixedGroupIds.add(offer.mixedGroupId());
            }
            stockIds.add(offer.stockId());
        }
        Map<String, Merchant> merchants = tx.findAll(Merchant.class, merchantIds);
        Map<String, Category> categories = CommandValidation.prefetchCategoryHierarchy(tx, categoryCodes);
        Map<String, Supplier> suppliers = supplierIds.isEmpty() ? Map.of() : tx.findAll(Supplier.class, supplierIds);
        Map<String, MixedBatchPolicy> mixedPolicies = mixedGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, mixedGroupIds);
        Map<String, InventoryItem> stocks = tx.findAll(InventoryItem.class, stockIds);
        return new BatchCartFacts(clearanceLots, offers, merchants, categories, suppliers, mixedPolicies, stocks);
    }

    private void applyBatchItemMutation(
            LinkedHashMap<String, Cart.Item> working,
            CartItemMutationRequestDTO mutation,
            BatchCartFacts facts) {
        Checks.notNull(mutation, "CART_ITEM");
        String listingId = Checks.text(mutation.listingId(), "LISTING", 80);
        require((mutation.quantity() != null) ^ (mutation.delta() != null),
                CartErrorCode.INVALID_CART_MUTATION);
        Cart.Item currentItem = working.get(listingId);
        if (mutation.quantity() != null && mutation.quantity() == 0) {
            if (facts.clearanceLots().containsKey(listingId)) {
                throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
            }
            working.remove(listingId);
            return;
        }
        int nextQty = resolveBatchNextQuantity(mutation, currentItem);
        Boolean selected = mutation.selected() != null
                ? mutation.selected()
                : (currentItem != null ? currentItem.selected() : Boolean.TRUE);
        if (currentItem != null
                && nextQty == currentItem.quantity()
                && Boolean.FALSE.equals(selected)) {
            if (facts.clearanceLots().containsKey(listingId)) {
                throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
            }
            WholesaleOffer existingOffer = facts.offers().get(listingId);
            long seenVersion = existingOffer != null ? existingOffer.version() : currentItem.seenVersion();
            working.put(listingId,
                    new Cart.Item(listingId, currentItem.merchantId(), nextQty, seenVersion, Boolean.FALSE));
            return;
        }
        CommandValidation validation = runtime.validation();
        if (facts.clearanceLots().containsKey(listingId)) {
            validation.requireSceneEnabled(MarketScene.CLEARANCE.name());
            throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
        }
        validation.requireSceneEnabled(MarketScene.WHOLESALE.name());
        WholesaleOffer offer = facts.offers().get(listingId);
        if (offer == null) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        validateWholesaleOfferForCartBatch(validation, offer, nextQty, facts);
        working.put(offer.id(),
                new Cart.Item(offer.id(), offer.merchantId(), nextQty, offer.version(), selected));
    }

    private static int resolveBatchNextQuantity(
            CartItemMutationRequestDTO mutation, Cart.Item currentItem) {
        if (mutation.delta() != null) {
            Checks.qty(mutation.delta());
            int base = currentItem == null ? 0 : currentItem.quantity();
            int nextQty = Math.addExact(base, mutation.delta());
            Checks.qty(nextQty);
            return nextQty;
        }
        require(mutation.quantity() > 0, CommonErrorCode.INVALID_QUANTITY);
        Checks.qty(mutation.quantity());
        return mutation.quantity();
    }

    private static void rejectClearanceListingIfPresent(ReadRepository tx, String listingId) {
        if (tx.find(ClearanceLot.class, listingId).isPresent()) {
            throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
        }
    }

    private static long resolveDeselectedSeenVersion(
            ReadRepository tx, String listingId, long fallbackSeenVersion) {
        if (tx.find(ClearanceLot.class, listingId).isPresent()) {
            throw new BusinessException(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
        }
        return tx.find(WholesaleOffer.class, listingId).map(WholesaleOffer::version).orElse(fallbackSeenVersion);
    }

    private void validateWholesaleOfferForCart(
            Repository tx, CommandValidation validation, WholesaleOffer offer, int quantity) {
        offer.purchasable();
        Merchant merchant = tx.get(Merchant.class, offer.merchantId());
        merchant.sell(offer.category());
        validation.requireSellerTypeAllowed(merchant.sellerType());
        validation.requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
        validation.requireActiveDropshipSupplier(tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
        validateOfferQuantity(tx, offer, quantity);
        InventoryItem stock = tx.get(InventoryItem.class, offer.stockId());
        require(stock.available() >= quantity, InventoryErrorCode.OUT_OF_STOCK);
    }

    private void validateWholesaleOfferForCartBatch(
            CommandValidation validation, WholesaleOffer offer, int quantity, BatchCartFacts facts) {
        offer.purchasable();
        Merchant merchant = facts.merchants().get(offer.merchantId());
        if (merchant == null) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        merchant.sell(offer.category());
        validation.requireSellerTypeAllowed(merchant.sellerType());
        validation.requireCategory(facts.categories(), offer.category(), MarketScene.WHOLESALE.name());
        validation.requireActiveDropshipSupplier(
                facts.suppliers(), offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
        MixedBatchPolicy batchPolicy = offer.mixedGroupId().isBlank()
                ? null
                : facts.mixedPolicies().get(offer.mixedGroupId());
        boolean waiveMinimum = batchPolicy != null
                && batchPolicy.enabled()
                && batchPolicy.merchantId().equals(offer.merchantId())
                && batchPolicy.waiveSkuMinimum()
                && (!batchPolicy.thresholdTypeEnum().isQuantity()
                        || batchPolicy.quantityUnit().equals(offer.unit()));
        offer.unitPrice(quantity, waiveMinimum);
        InventoryItem stock = facts.stocks().get(offer.stockId());
        if (stock == null) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        require(stock.available() >= quantity, InventoryErrorCode.OUT_OF_STOCK);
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
        offer.unitPrice(quantity, waiveMinimum);
    }
}
