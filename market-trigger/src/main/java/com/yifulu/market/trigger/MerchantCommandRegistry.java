package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandRequests;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.MerchantOnboardingCases;
import java.util.List;

public final class MerchantCommandRegistry {
    private MerchantCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(MerchantOnboardingCases merchant) {
        return List.of(
                CommandSpec.of(CommandId.MERCHANT_APPLY, ScalarRequests.MerchantApply.class, "MerchantApply",
                        merchant::apply,
                        "authenticated applicant; seller mode guard", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_REVIEW, CommandRequests.MerchantReviewRequestDTO.class,
                        Commands.MerchantReview.class, "MerchantReview", CommandRequestMapper::from,
                        merchant::reviewMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_SELLER_TYPE, CommandRequests.MerchantSellerTypeChangeRequestDTO.class,
                        Commands.MerchantSellerTypeChange.class, "MerchantSellerTypeChange", CommandRequestMapper::from,
                        merchant::changeSellerType,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_RESUBMIT, ScalarRequests.MerchantResubmit.class, "MerchantResubmit",
                        merchant::resubmitMerchant,
                        "merchant owner; seller mode guard", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_SUSPEND, ScalarRequests.MerchantStatusReason.class, "MerchantSuspend",
                        merchant::suspendMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_RESTORE, ScalarRequests.MerchantStatusReason.class, "MerchantRestore",
                        merchant::restoreMerchant,
                        "platform.merchant.review; merchant conflict checks", CommandResponses.Merchant.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_STOREFRONT, ScalarRequests.StorefrontSave.class, "StorefrontSave",
                        merchant::saveStorefront,
                        "merchant.shop.edit", CommandResponses.Storefront.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_PICKUP_POINT_CREATE, ScalarRequests.PickupPointCreate.class,
                        "PickupPointCreate",
                        merchant::createPickupPoint,
                        "merchant.shop.edit or merchant.order.ship or merchant.pickup.verify",
                        CommandResponses.PickupPoint.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_PICKUP_POINT_UPDATE, ScalarRequests.PickupPointUpdate.class,
                        "PickupPointUpdate",
                        merchant::updatePickupPoint,
                        "merchant.shop.edit or merchant.order.ship or merchant.pickup.verify",
                        CommandResponses.PickupPoint.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.MERCHANT_MEMBER, ScalarRequests.MemberChange.class, "MemberChange",
                        merchant::member,
                        "merchant.staff.manage", CommandResponses.Merchant.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.CATEGORY_SAVE, CommandRequests.CategorySaveRequestDTO.class,
                        Commands.CategorySave.class, "CategorySave", CommandRequestMapper::from, merchant::saveCategory,
                        "platform.catalog.manage", CommandResponses.Category.class, CommandResponseMapper::from));
    }
}
