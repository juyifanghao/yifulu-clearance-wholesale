package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.trade.BuyerAddressDeleteRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressDeleteResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressSaveRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerApprovalSheetRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerApprovalSheetResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerCheckoutContextRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerCheckoutContextResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteClearStaleRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteClearStaleResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteListResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteToggleRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteToggleResponseDTO;
import com.yifulu.market.cases.commerce.BuyerApprovalSheetService;
import com.yifulu.market.cases.commerce.BuyerCheckoutContextService;
import com.yifulu.market.cases.commerce.BuyerPreferenceCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Objects;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** 买家云端收货地址簿、商品收藏与只读结算前置上下文控制器（3 条专用路由 + 4 条写命令）。 */
@RestController
public class BuyerPreferenceController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final BuyerPreferenceCases preferences;
    private final BuyerCheckoutContextService checkoutContext;
    private final BuyerApprovalSheetService approvalSheet;

    public BuyerPreferenceController(
            BuyerPreferenceCases preferences,
            BuyerCheckoutContextService checkoutContext,
            BuyerApprovalSheetService approvalSheet) {
        this.preferences = Objects.requireNonNull(preferences, "preferences");
        this.checkoutContext = Objects.requireNonNull(checkoutContext, "checkoutContext");
        this.approvalSheet = Objects.requireNonNull(approvalSheet, "approvalSheet");
    }

    @GetMapping("/api/buyer/addresses")
    public List<BuyerAddressResponseDTO> listAddresses(Actor actor) {
        return preferences.listAddresses(actor);
    }

    @CommandEndpoint("buyer.addressSave")
    @PostMapping("/api/commands/buyer.addressSave")
    public BuyerAddressResponseDTO saveAddress(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BuyerAddressSaveRequestDTO request) {
        return preferences.saveAddress(actor, idempotencyKey, request);
    }

    @CommandEndpoint("buyer.addressDelete")
    @PostMapping("/api/commands/buyer.addressDelete")
    public BuyerAddressDeleteResponseDTO deleteAddress(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BuyerAddressDeleteRequestDTO request) {
        return preferences.deleteAddress(actor, idempotencyKey, request);
    }

    @GetMapping("/api/buyer/favorites")
    public BuyerFavoriteListResponseDTO listFavorites(Actor actor) {
        return preferences.listFavorites(actor);
    }

    @CommandEndpoint("buyer.favoriteToggle")
    @PostMapping("/api/commands/buyer.favoriteToggle")
    public BuyerFavoriteToggleResponseDTO toggleFavorite(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BuyerFavoriteToggleRequestDTO request) {
        return preferences.toggleFavorite(actor, idempotencyKey, request);
    }

    @CommandEndpoint("buyer.favoriteClearStale")
    @PostMapping("/api/commands/buyer.favoriteClearStale")
    public BuyerFavoriteClearStaleResponseDTO clearStaleFavorites(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BuyerFavoriteClearStaleRequestDTO request) {
        return preferences.clearStaleFavorites(actor, idempotencyKey, request);
    }

    @PostMapping("/api/buyer/checkout-context")
    public BuyerCheckoutContextResponseDTO loadCheckoutContext(
            Actor actor,
            @Valid @RequestBody BuyerCheckoutContextRequestDTO request) {
        return checkoutContext.loadContext(actor, request);
    }

    @PostMapping("/api/buyer/approval-sheet")
    public BuyerApprovalSheetResponseDTO generateApprovalSheet(
            Actor actor,
            @Valid @RequestBody BuyerApprovalSheetRequestDTO request) {
        return approvalSheet.generate(actor, request);
    }
}
