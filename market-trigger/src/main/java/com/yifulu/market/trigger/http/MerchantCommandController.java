package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CommandRequests;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.MerchantOnboardingCases;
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
    public CommandResponses.Merchant apply(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.MerchantApply request) {
        return CommandResponseMapper.from(merchant.apply(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.review")
    @PostMapping("/merchant.review")
    public CommandResponses.Merchant review(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.MerchantReviewRequestDTO request) {
        return CommandResponseMapper.from(
                merchant.reviewMerchant(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("merchant.sellerType")
    @PostMapping("/merchant.sellerType")
    public CommandResponses.Merchant sellerType(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.MerchantSellerTypeChangeRequestDTO request) {
        return CommandResponseMapper.from(
                merchant.changeSellerType(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("merchant.resubmit")
    @PostMapping("/merchant.resubmit")
    public CommandResponses.Merchant resubmit(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.MerchantResubmit request) {
        return CommandResponseMapper.from(merchant.resubmitMerchant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.suspend")
    @PostMapping("/merchant.suspend")
    public CommandResponses.Merchant suspend(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.MerchantStatusReason request) {
        return CommandResponseMapper.from(merchant.suspendMerchant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.restore")
    @PostMapping("/merchant.restore")
    public CommandResponses.Merchant restore(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.MerchantStatusReason request) {
        return CommandResponseMapper.from(merchant.restoreMerchant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.storefront")
    @PostMapping("/merchant.storefront")
    public CommandResponses.Storefront storefront(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.StorefrontSave request) {
        return CommandResponseMapper.from(merchant.saveStorefront(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.pickupPointCreate")
    @PostMapping("/merchant.pickupPointCreate")
    public CommandResponses.PickupPoint pickupPointCreate(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.PickupPointCreate request) {
        return CommandResponseMapper.from(merchant.createPickupPoint(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.pickupPointUpdate")
    @PostMapping("/merchant.pickupPointUpdate")
    public CommandResponses.PickupPoint pickupPointUpdate(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.PickupPointUpdate request) {
        return CommandResponseMapper.from(merchant.updatePickupPoint(actor, idempotencyKey, request));
    }

    @CommandEndpoint("merchant.member")
    @PostMapping("/merchant.member")
    public CommandResponses.Merchant member(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.MemberChange request) {
        return CommandResponseMapper.from(merchant.member(actor, idempotencyKey, request));
    }

    @CommandEndpoint("category.save")
    @PostMapping("/category.save")
    public CommandResponses.Category saveCategory(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.CategorySaveRequestDTO request) {
        return CommandResponseMapper.from(
                merchant.saveCategory(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }
}
