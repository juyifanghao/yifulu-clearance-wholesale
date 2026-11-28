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
                CommandSpec.of("merchant.apply", Commands.MerchantApply.class, merchant::apply,
                        "authenticated applicant; seller mode guard", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.mapped("merchant.review", CommandRequests.MerchantReviewRequestDTO.class,
                        Commands.MerchantReview.class, CommandRequestMapper::from, merchant::reviewMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.mapped("merchant.sellerType", CommandRequests.MerchantSellerTypeChangeRequestDTO.class,
                        Commands.MerchantSellerTypeChange.class, CommandRequestMapper::from, merchant::changeSellerType,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.resubmit", Commands.MerchantResubmit.class, merchant::resubmitMerchant,
                        "merchant owner; seller mode guard", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.suspend", Commands.MerchantSuspend.class, merchant::suspendMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.restore", Commands.MerchantRestore.class, merchant::restoreMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of("merchant.storefront", Commands.StorefrontSave.class, merchant::saveStorefront,
                        "merchant.shop.edit", CommandResponses.Storefront.class, CommandResponseMapper::from),
                CommandSpec.of("merchant.pickupPointCreate", Commands.PickupPointCreate.class,
                        merchant::createPickupPoint,
                        "merchant.shop.edit or merchant.order.ship or merchant.pickup.verify",
                        CommandResponses.PickupPoint.class, CommandResponseMapper::from),
                CommandSpec.of("merchant.pickupPointUpdate", Commands.PickupPointUpdate.class,
                        merchant::updatePickupPoint,
                        "merchant.shop.edit or merchant.order.ship or merchant.pickup.verify",
                        CommandResponses.PickupPoint.class, CommandResponseMapper::from),
                CommandSpec.of("merchant.member", Commands.MemberChange.class, merchant::member,
                        "merchant.staff.manage", CommandResponses.Merchant.class, CommandResponseMapper::from),
                CommandSpec.mapped("category.save", CommandRequests.CategorySaveRequestDTO.class,
                        Commands.CategorySave.class, CommandRequestMapper::from, merchant::saveCategory,
                        "platform.catalog.manage", CommandResponses.Category.class, CommandResponseMapper::from));
    }
}
