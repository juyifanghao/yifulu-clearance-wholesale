package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantResubmitRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantSellerTypeChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointResponseDTO;
import com.yifulu.market.api.dto.merchant.PickupPointUpdateRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontFreightPolicySaveRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontResponseDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.merchant.MerchantOnboardingCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandRequestMapper;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 商家入驻、审核、主体类型、店铺、自提点、成员与类目管理命令控制器（11 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class MerchantCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final MerchantOnboardingCases merchant;

    public MerchantCommandController(MerchantOnboardingCases merchant) {
        this.merchant = Objects.requireNonNull(merchant, "merchant");
    }

    @CommandEndpoint("merchant.apply")
    @PostMapping("/merchant.apply")
    public MerchantResponseDTO apply(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MerchantApplyRequestDTO request) {
        return CommandResponseMapper.from(merchant.apply(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.review")
    @PostMapping("/merchant.review")
    public MerchantResponseDTO review(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MerchantReviewRequestDTO request) {
        return CommandResponseMapper.from(
                merchant.reviewMerchant(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("merchant.sellerType")
    @PostMapping("/merchant.sellerType")
    public MerchantResponseDTO sellerType(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MerchantSellerTypeChangeRequestDTO request) {
        return CommandResponseMapper.from(
                merchant.changeSellerType(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("merchant.resubmit")
    @PostMapping("/merchant.resubmit")
    public MerchantResponseDTO resubmit(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MerchantResubmitRequestDTO request) {
        return CommandResponseMapper.from(merchant.resubmitMerchant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.suspend")
    @PostMapping("/merchant.suspend")
    public MerchantResponseDTO suspend(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MerchantStatusReasonRequestDTO request) {
        return CommandResponseMapper.from(merchant.suspendMerchant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.restore")
    @PostMapping("/merchant.restore")
    public MerchantResponseDTO restore(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MerchantStatusReasonRequestDTO request) {
        return CommandResponseMapper.from(merchant.restoreMerchant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.storefront")
    @PostMapping("/merchant.storefront")
    public StorefrontResponseDTO storefront(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody StorefrontSaveRequestDTO request) {
        return CommandResponseMapper.from(merchant.saveStorefront(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.freightPolicy")
    @PostMapping("/merchant.freightPolicy")
    public StorefrontResponseDTO freightPolicy(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody StorefrontFreightPolicySaveRequestDTO request) {
        return CommandResponseMapper.from(merchant.saveFreightPolicy(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.pickupPointCreate")
    @PostMapping("/merchant.pickupPointCreate")
    public PickupPointResponseDTO pickupPointCreate(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody PickupPointCreateRequestDTO request) {
        return CommandResponseMapper.from(merchant.createPickupPoint(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.pickupPointUpdate")
    @PostMapping("/merchant.pickupPointUpdate")
    public PickupPointResponseDTO pickupPointUpdate(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody PickupPointUpdateRequestDTO request) {
        return CommandResponseMapper.from(merchant.updatePickupPoint(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.member")
    @PostMapping("/merchant.member")
    public MerchantResponseDTO member(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MemberChangeRequestDTO request) {
        return CommandResponseMapper.from(merchant.member(actor, idempotencyKey, request));
    }

    @CommandEndpoint("category.save")
    @PostMapping("/category.save")
    public CategoryResponseDTO saveCategory(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody CategorySaveRequestDTO request) {
        return CommandResponseMapper.from(
                merchant.saveCategory(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }
}
