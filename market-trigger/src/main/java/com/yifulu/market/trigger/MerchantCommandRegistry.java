package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.MerchantOnboardingCases;
import java.util.List;

public final class MerchantCommandRegistry {
    private MerchantCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(MerchantOnboardingCases merchant) {
        return List.of(
                CommandSpec.of("merchant.apply", ScalarRequests.MerchantApply.class, "MerchantApply", merchant::apply,
                        "authenticated applicant; seller mode guard", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.review", CommandRequests.MerchantReviewRequestDTO.class,
                        Commands.MerchantReview.class, "MerchantReview", CommandRequestMapper::from,
                        merchant::reviewMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.sellerType", CommandRequests.MerchantSellerTypeChangeRequestDTO.class,
                        Commands.MerchantSellerTypeChange.class, "MerchantSellerTypeChange", CommandRequestMapper::from,
                        merchant::changeSellerType,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.resubmit", ScalarRequests.MerchantResubmit.class, "MerchantResubmit",
                        merchant::resubmitMerchant,
                        "merchant owner; seller mode guard", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.suspend", ScalarRequests.MerchantStatusReason.class, "MerchantSuspend",
                        merchant::suspendMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.restore", ScalarRequests.MerchantStatusReason.class, "MerchantRestore",
                        merchant::restoreMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.storefront", ScalarRequests.StorefrontSave.class, "StorefrontSave",
                        merchant::saveStorefront,
                        "merchant.shop.edit", CommandResponses.Storefront.class, CommandResponseMapper::from),
                CommandSpec.of("merchant.pickupPointCreate", ScalarRequests.PickupPointCreate.class,
                        "PickupPointCreate",
                        merchant::createPickupPoint,
                        "merchant.shop.edit or merchant.order.ship or merchant.pickup.verify",
                        CommandResponses.PickupPoint.class, CommandResponseMapper::from),
                CommandSpec.of("merchant.pickupPointUpdate", ScalarRequests.PickupPointUpdate.class,
                        "PickupPointUpdate",
                        merchant::updatePickupPoint,
                        "merchant.shop.edit or merchant.order.ship or merchant.pickup.verify",
                        CommandResponses.PickupPoint.class, CommandResponseMapper::from),
                CommandSpec.of("merchant.member", ScalarRequests.MemberChange.class, "MemberChange", merchant::member,
                        "merchant.staff.manage", CommandResponses.Merchant.class, CommandResponseMapper::from),
                CommandSpec.of("category.save", CommandRequests.CategorySaveRequestDTO.class,
                        Commands.CategorySave.class, "CategorySave", CommandRequestMapper::from, merchant::saveCategory,
                        "platform.catalog.manage", CommandResponses.Category.class, CommandResponseMapper::from));
    }
}
