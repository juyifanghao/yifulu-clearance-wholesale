package com.yifulu.market.cases.commerce;

import com.yifulu.market.api.dto.trade.BuyerAddressDeleteRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressDeleteResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressSaveRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteClearStaleRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteClearStaleResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteItemResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteListResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteToggleRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteToggleResponseDTO;
import com.yifulu.market.cases.catalog.CatalogDetailHydrator;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.adapter.repository.BuyerFavoriteStore;
import com.yifulu.market.domain.trade.model.valobj.BuyerAddress;
import com.yifulu.market.domain.trade.model.valobj.BuyerFavorite;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import static com.yifulu.market.types.BusinessException.require;

/** 买家云端收货地址簿与商品收藏应用用例（收货手机号强加密、单买家上限校验、批量目录水合）。 */
@Service
public class BuyerPreferenceCases {
    private static final String STATUS_AVAILABLE = "available";
    private static final String STATUS_STALE = "stale";

    @AggregateCode("BuyerAddress")
    public record BuyerAddressReceipt(
            String id,
            long version,
            String receiver,
            String phone,
            String address,
            boolean isDefault,
            Instant createdAt,
            Instant updatedAt) {
        static BuyerAddressReceipt from(BuyerAddressResponseDTO dto) {
            return new BuyerAddressReceipt(
                    dto.id(),
                    dto.version(),
                    dto.receiver(),
                    dto.phone(),
                    dto.address(),
                    dto.isDefault(),
                    dto.createdAt(),
                    dto.updatedAt());
        }

        BuyerAddressResponseDTO toDto() {
            return new BuyerAddressResponseDTO(
                    id, version, receiver, phone, address, isDefault, createdAt, updatedAt);
        }
    }

    @AggregateCode("BuyerAddressDelete")
    public record BuyerAddressDeleteReceipt(String id, boolean deleted, String promotedDefaultId) {
        BuyerAddressDeleteResponseDTO toDto() {
            return new BuyerAddressDeleteResponseDTO(id, deleted, promotedDefaultId);
        }
    }

    @AggregateCode("BuyerFavoriteToggle")
    public record BuyerFavoriteToggleReceipt(String listingId, boolean favorited, int totalCount) {
        BuyerFavoriteToggleResponseDTO toDto() {
            return new BuyerFavoriteToggleResponseDTO(listingId, favorited, totalCount);
        }
    }

    @AggregateCode("BuyerFavoriteClearStale")
    public record BuyerFavoriteClearStaleReceipt(
            int removedCount, int totalCount, List<String> removedListingIds) {
        BuyerFavoriteClearStaleResponseDTO toDto() {
            return new BuyerFavoriteClearStaleResponseDTO(removedCount, totalCount, removedListingIds);
        }
    }

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final CaseRuntime runtime;
    private final BuyerAddressStore addressStore;
    private final BuyerFavoriteStore favoriteStore;
    private final CatalogDetailHydrator hydrator;

    public BuyerPreferenceCases(CaseSupport support) {
        this(
                support,
                support,
                support,
                support.buyerAddressStore(),
                support.buyerFavoriteStore());
    }

    @Autowired
    public BuyerPreferenceCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            BuyerAddressStore addressStore,
            BuyerFavoriteStore favoriteStore) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.addressStore = Objects.requireNonNull(addressStore, "addressStore");
        this.favoriteStore = Objects.requireNonNull(favoriteStore, "favoriteStore");
        this.hydrator = new CatalogDetailHydrator(runtime);
    }

    public List<BuyerAddressResponseDTO> listAddresses(Actor actor) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            return addressStore.listByOwner(actor.userId()).stream()
                    .map(BuyerPreferenceCases::toAddressDto)
                    .toList();
        });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "SaveBuyerAddress")
    public BuyerAddressResponseDTO saveAddress(
            Actor actor, String idempotencyKey, BuyerAddressSaveRequestDTO request) {
        return commandKernel.write(
                actor,
                CommandId.BUYER_ADDRESS_SAVE,
                idempotencyKey,
                request,
                BuyerAddressReceipt.class,
                BuyerAddressReceipt::id,
                receipt -> "",
                tx -> {
                    authorization.user(tx, actor);
                    Checks.notNull(request, "COMMAND");
                },
                tx -> {
                    authorization.lockActiveUser(tx, actor);
                    Checks.notNull(request, "COMMAND");
                    Instant now = runtime.now();
                    String existingId = request.id() == null ? "" : request.id().strip();
                    BuyerAddressResponseDTO dto = existingId.isEmpty()
                            ? createAddress(actor.userId(), request, now)
                            : updateAddress(actor.userId(), existingId, request, now);
                    return BuyerAddressReceipt.from(dto);
                },
                (tx, receipt) -> authorization.user(tx, actor)).toDto();
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "DeleteBuyerAddress")
    public BuyerAddressDeleteResponseDTO deleteAddress(
            Actor actor, String idempotencyKey, BuyerAddressDeleteRequestDTO request) {
        return commandKernel.write(
                actor,
                CommandId.BUYER_ADDRESS_DELETE,
                idempotencyKey,
                request,
                BuyerAddressDeleteReceipt.class,
                BuyerAddressDeleteReceipt::id,
                receipt -> "",
                tx -> {
                    authorization.user(tx, actor);
                    Checks.notNull(request, "COMMAND");
                    Checks.text(request.id(), "ADDRESS_ID", 80);
                },
                tx -> {
                    authorization.lockActiveUser(tx, actor);
                    String addressId = Checks.text(request.id(), "ADDRESS_ID", 80);
                    BuyerAddress existing = addressStore.findByIdAndOwner(addressId, actor.userId())
                            .orElseThrow(() -> new BusinessException(TradeErrorCode.BUYER_ADDRESS_NOT_FOUND));
                    boolean deleted = addressStore.deleteByIdAndOwner(existing.id(), actor.userId());
                    require(deleted, TradeErrorCode.BUYER_ADDRESS_NOT_FOUND);
                    String promotedId = null;
                    if (existing.isDefault()) {
                        List<BuyerAddress> remaining = addressStore.listByOwner(actor.userId());
                        if (!remaining.isEmpty()) {
                            BuyerAddress latest = remaining.get(0);
                            addressStore.markDefaultByIdAndOwner(latest.id(), actor.userId(), runtime.now());
                            promotedId = latest.id();
                        }
                    }
                    return new BuyerAddressDeleteReceipt(existing.id(), true, promotedId);
                },
                (tx, receipt) -> authorization.user(tx, actor)).toDto();
    }

    public BuyerFavoriteListResponseDTO listFavorites(Actor actor) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            return hydrateFavorites(tx, actor.userId());
        });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ToggleBuyerFavorite")
    public BuyerFavoriteToggleResponseDTO toggleFavorite(
            Actor actor, String idempotencyKey, BuyerFavoriteToggleRequestDTO request) {
        return commandKernel.write(
                actor,
                CommandId.BUYER_FAVORITE_TOGGLE,
                idempotencyKey,
                request,
                BuyerFavoriteToggleReceipt.class,
                BuyerFavoriteToggleReceipt::listingId,
                receipt -> "",
                tx -> {
                    authorization.user(tx, actor);
                    Checks.notNull(request, "COMMAND");
                    Checks.text(request.listingId(), "LISTING_ID", 80);
                },
                tx -> {
                    authorization.lockActiveUser(tx, actor);
                    String listingId = Checks.text(request.listingId(), "LISTING_ID", 80);
                    if (favoriteStore.exists(actor.userId(), listingId)) {
                        favoriteStore.delete(actor.userId(), listingId);
                        return new BuyerFavoriteToggleReceipt(
                                listingId, false, favoriteStore.countByOwner(actor.userId()));
                    }
                    require(safePublicView(tx, listingId) != null, CommonErrorCode.NOT_FOUND);
                    int currentCount = favoriteStore.countByOwner(actor.userId());
                    require(currentCount < BuyerFavorite.MAX_FAVORITES_PER_BUYER,
                            TradeErrorCode.BUYER_FAVORITE_LIMIT_EXCEEDED);
                    favoriteStore.insertIgnore(new BuyerFavorite(actor.userId(), listingId, runtime.now()));
                    return new BuyerFavoriteToggleReceipt(
                            listingId, true, favoriteStore.countByOwner(actor.userId()));
                },
                (tx, receipt) -> authorization.user(tx, actor)).toDto();
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ClearStaleBuyerFavorites")
    public BuyerFavoriteClearStaleResponseDTO clearStaleFavorites(
            Actor actor, String idempotencyKey, BuyerFavoriteClearStaleRequestDTO request) {
        return commandKernel.write(
                actor,
                CommandId.BUYER_FAVORITE_CLEAR_STALE,
                idempotencyKey,
                request == null ? new BuyerFavoriteClearStaleRequestDTO(false) : request,
                BuyerFavoriteClearStaleReceipt.class,
                receipt -> actor.userId(),
                receipt -> "",
                tx -> authorization.user(tx, actor),
                tx -> {
                    authorization.lockActiveUser(tx, actor);
                    BuyerFavoriteListResponseDTO current = hydrateFavorites(tx, actor.userId());
                    List<String> staleIds = current.staleListingIds();
                    boolean dryRun = request != null && Boolean.TRUE.equals(request.dryRun());
                    int removed = 0;
                    if (!dryRun && !staleIds.isEmpty()) {
                        removed = favoriteStore.deleteByListingIds(actor.userId(), staleIds);
                    }
                    int remaining = favoriteStore.countByOwner(actor.userId());
                    return new BuyerFavoriteClearStaleReceipt(removed, remaining, staleIds);
                },
                (tx, receipt) -> authorization.user(tx, actor)).toDto();
    }

    private BuyerAddressResponseDTO createAddress(
            String ownerId, BuyerAddressSaveRequestDTO request, Instant now) {
        int currentCount = addressStore.countByOwner(ownerId);
        require(currentCount < BuyerAddress.MAX_ADDRESSES_PER_BUYER,
                TradeErrorCode.BUYER_ADDRESS_LIMIT_EXCEEDED);
        boolean makeDefault = currentCount == 0 || Boolean.TRUE.equals(request.isDefault());
        String id = runtime.id("addr");
        BuyerAddress next = new BuyerAddress(
                id, 0L, ownerId, request.receiver(), request.phone(), request.address(), makeDefault, now, now);
        if (makeDefault) {
            addressStore.clearDefaultByOwner(ownerId, id);
        }
        addressStore.insert(next);
        return toAddressDto(next);
    }

    private BuyerAddressResponseDTO updateAddress(
            String ownerId, String existingId, BuyerAddressSaveRequestDTO request, Instant now) {
        BuyerAddress existing = addressStore.findByIdAndOwner(existingId, ownerId)
                .orElseThrow(() -> new BusinessException(TradeErrorCode.BUYER_ADDRESS_NOT_FOUND));
        boolean makeDefault = request.isDefault() != null ? request.isDefault() : existing.isDefault();
        if (makeDefault) {
            addressStore.clearDefaultByOwner(ownerId, existing.id());
        }
        BuyerAddress next = new BuyerAddress(
                existing.id(),
                existing.version() + 1L,
                ownerId,
                request.receiver(),
                request.phone(),
                request.address(),
                makeDefault,
                existing.createdAt(),
                now);
        boolean updated = addressStore.updateOptimistic(next, existing.version());
        require(updated, TradeErrorCode.BUYER_ADDRESS_NOT_FOUND);
        return toAddressDto(next);
    }

    private BuyerFavoriteListResponseDTO hydrateFavorites(ReadRepository tx, String ownerId) {
        List<BuyerFavorite> favorites = favoriteStore.listByOwner(ownerId);
        if (favorites.isEmpty()) {
            return new BuyerFavoriteListResponseDTO(List.of(), List.of());
        }
        List<String> listingIds = favorites.stream().map(BuyerFavorite::listingId).toList();
        CatalogDetailHydrator.PageFacts facts = hydrator.prefetchCatalogPage(tx, listingIds);
        var items = new ArrayList<BuyerFavoriteItemResponseDTO>(favorites.size());
        var staleIds = new ArrayList<String>();
        for (BuyerFavorite fav : favorites) {
            CatalogItemView view = safePublicView(facts, fav.listingId());
            if (view == null) {
                staleIds.add(fav.listingId());
                items.add(new BuyerFavoriteItemResponseDTO(
                        fav.listingId(), "", "", "", null, "", "", "", "", "UNAVAILABLE",
                        false, STATUS_STALE, fav.createdAt()));
                continue;
            }
            boolean available = view.available() > 0 && !"SOLD_OUT".equals(view.availability());
            items.add(new BuyerFavoriteItemResponseDTO(
                    view.id(),
                    view.scene(),
                    view.title(),
                    extractFirstImage(view),
                    view.priceCents(),
                    view.unit(),
                    view.merchantId(),
                    view.merchantName(),
                    view.sellerType(),
                    view.availability(),
                    available,
                    STATUS_AVAILABLE,
                    fav.createdAt()));
        }
        return new BuyerFavoriteListResponseDTO(List.copyOf(items), List.copyOf(staleIds));
    }

    private CatalogItemView safePublicView(CatalogDetailHydrator.PageFacts facts, String listingId) {
        try {
            return hydrator.publicView(facts, listingId);
        } catch (BusinessException ex) {
            return null;
        }
    }

    private CatalogItemView safePublicView(ReadRepository tx, String listingId) {
        try {
            return hydrator.publicView(tx, listingId);
        } catch (BusinessException ex) {
            return null;
        }
    }

    public static String extractFirstImage(CatalogItemView view) {
        if (view instanceof CatalogItemView.WholesaleView wholesale) {
            List<String> imgs = wholesale.images();
            return (imgs != null && !imgs.isEmpty() && imgs.get(0) != null) ? imgs.get(0) : "";
        }
        if (view instanceof CatalogItemView.ClearanceView clearance && clearance.disclosure() != null) {
            List<String> imgs = clearance.disclosure().images();
            return (imgs != null && !imgs.isEmpty() && imgs.get(0) != null) ? imgs.get(0) : "";
        }
        return "";
    }

    public static BuyerAddressResponseDTO toAddressDto(BuyerAddress address) {
        return new BuyerAddressResponseDTO(
                address.id(),
                address.version(),
                address.receiver(),
                address.phone(),
                address.address(),
                address.isDefault(),
                address.createdAt(),
                address.updatedAt());
    }
}
