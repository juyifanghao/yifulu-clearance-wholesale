package com.yifulu.market.trigger;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.MerchantOnboardingCases;
import java.util.List;

public final class MerchantCommandRegistry {
    private MerchantCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(MerchantOnboardingCases merchant) {
        return List.of(
                new CommandSpec<>("merchant.apply", Commands.MerchantApply.class, merchant::apply),
                new CommandSpec<>("merchant.review", Commands.MerchantReview.class, merchant::reviewMerchant),
                new CommandSpec<>("merchant.sellerType", Commands.MerchantSellerTypeChange.class,
                        merchant::changeSellerType),
                new CommandSpec<>("merchant.resubmit", Commands.MerchantResubmit.class, merchant::resubmitMerchant),
                new CommandSpec<>("merchant.suspend", Commands.MerchantSuspend.class, merchant::suspendMerchant),
                new CommandSpec<>("merchant.restore", Commands.MerchantRestore.class, merchant::restoreMerchant),
                new CommandSpec<>("merchant.storefront", Commands.StorefrontSave.class, merchant::saveStorefront),
                new CommandSpec<>("merchant.pickupPointCreate", Commands.PickupPointCreate.class,
                        merchant::createPickupPoint),
                new CommandSpec<>("merchant.pickupPointUpdate", Commands.PickupPointUpdate.class,
                        merchant::updatePickupPoint),
                new CommandSpec<>("merchant.member", Commands.MemberChange.class, merchant::member),
                new CommandSpec<>("category.save", Commands.CategorySave.class, merchant::saveCategory));
    }
}
