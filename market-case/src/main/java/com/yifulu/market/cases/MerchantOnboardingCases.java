package com.yifulu.market.cases;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;

import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.types.Checks;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 商家准入、卖家身份类型、店铺资料、自提网点、类目与成员管理。 */
public final class MerchantOnboardingCases {
    private static final Set<String> PICKUP_POINT_PERMISSIONS = Set.of("merchant.shop.edit", "merchant.order.ship",
            "merchant.pickup.verify");
    private final CaseSupport s;
    private final AuthorizationCases authorization;

    public MerchantOnboardingCases(CaseSupport support, AuthorizationCases authorization) {
        this.s = support;
        this.authorization = authorization;
    }

    public Merchant apply(Actor actor, String key, Commands.MerchantApply command) {
        return s.write(actor, "ApplyMerchant", key, command, Merchant.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, actor);
            if (s.settings.allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                    && !s.platformRoles(tx, actor).contains("ADMIN")) {
                throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
            }
            require(command.categories() != null && !command.categories().isEmpty(), "CATEGORY_NOT_ALLOWED");
            for (String category : command.categories()) {
                s.requireCategory(tx, category, null);
            }
            var proof = tx.get(Evidence.class, command.qualificationRef());
            s.owner(actor, proof);
            require(proof.purpose().equals("QUALIFICATION"), "WRONG_EVIDENCE_PURPOSE");
            String id = s.id("mer");
            tx.claim("merchantOwner", actor.userId(), id);
            var merchant = new Merchant(
                    id,
                    0,
                    actor.userId(),
                    command.legalName(),
                    command.qualificationRef(),
                    command.categories(),
                    Map.of(),
                    "APPLIED",
                    "",
                    "",
                    false);
            tx.save(merchant, -1);
            s.emit(tx, actor, "MerchantApplicationSubmitted", merchant);
            return merchant;
        });
    }

    public Merchant reviewMerchant(Actor actor, String key, Commands.MerchantReview command) {
        return s.write(actor, "ReviewMerchant", key, command, Merchant.class, tx -> {
            s.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!s.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            var merchant = tx.get(Merchant.class, command.merchantId());
            if (command.approve()) {
                Checks.text(command.payeeRef(), "PAYEE_REF", 120);
                SellerType resolvedType = command.sellerType() == null ? SellerType.MERCHANT : command.sellerType();
                s.requireSellerTypeAllowed(resolvedType);
            }
            var next = merchant.review(
                    command.approve(),
                    command.reason(),
                    command.payeeRef() == null ? "" : command.payeeRef(),
                    command.sellerType());
            tx.save(next, merchant.version());
            if (command.approve() && tx.find(Storefront.class, merchant.id()).isEmpty()) {
                tx.save(new Storefront(
                        merchant.id(),
                        0,
                        merchant.ownerId(),
                        merchant.id(),
                        merchant.legalName(),
                        "",
                        "",
                        "",
                        "",
                        s.now()), -1);
            }
            s.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    command.approve() ? "APPROVED" : "REJECTED",
                    command.reason(),
                    merchant);
            s.emit(tx, actor, command.approve() ? "MerchantApproved" : "MerchantRejected", next);
            return next;
        });
    }

    public Merchant changeSellerType(Actor actor, String key, Commands.MerchantSellerTypeChange command) {
        return s.write(actor, "ChangeMerchantSellerType", key, command, Merchant.class, tx -> {
            s.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!s.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            s.requireSellerTypeAllowed(command.sellerType());
            var merchant = tx.get(Merchant.class, command.merchantId());
            var next = merchant.changeSellerType(command.sellerType(), command.reason());
            tx.save(next, merchant.version());
            s.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "SELLER_TYPE_" + next.sellerType(),
                    command.reason(),
                    merchant);
            s.emit(tx, actor, "MerchantSellerTypeChanged", next);
            return next;
        });
    }

    public Merchant resubmitMerchant(Actor actor, String key, Commands.MerchantResubmit command) {
        return s.write(actor, "ResubmitMerchant", key, command, Merchant.class, tx -> {
            s.owner(actor, tx.get(Merchant.class, command.merchantId()));
        }, tx -> {
            s.lockActiveUser(tx, actor);
            if (s.settings.allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                    && !s.platformRoles(tx, actor).contains("ADMIN")) {
                throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
            }
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            s.evidence(tx, actor, List.of(command.qualificationRef()));
            require(
                    tx.get(Evidence.class, command.qualificationRef()).purpose().equals("QUALIFICATION"),
                    "WRONG_EVIDENCE_PURPOSE");
            require(command.categories() != null && !command.categories().isEmpty(), "CATEGORY_NOT_ALLOWED");
            for (String category : command.categories()) {
                s.requireCategory(tx, category, null);
            }
            var next = merchant.resubmit(command.qualificationRef(), command.categories());
            tx.save(next, merchant.version());
            s.emit(tx, actor, "MerchantApplicationResubmitted", next);
            return next;
        });
    }

    public Merchant suspendMerchant(Actor actor, String key, Commands.MerchantSuspend command) {
        return s.write(actor, "SuspendMerchant", key, command, Merchant.class, tx -> {
            s.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!s.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            var merchant = tx.get(Merchant.class, command.merchantId());
            var next = merchant.suspend(command.reason());
            tx.save(next, merchant.version());
            s.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "SUSPENDED",
                    command.reason(),
                    merchant);
            s.emit(tx, actor, "MerchantSuspended", next);
            return next;
        });
    }

    public Merchant restoreMerchant(Actor actor, String key, Commands.MerchantRestore command) {
        return s.write(actor, "RestoreMerchant", key, command, Merchant.class, tx -> {
            s.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!s.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            var merchant = tx.get(Merchant.class, command.merchantId());
            s.requireSellerTypeAllowed(merchant.sellerType());
            var next = merchant.restore(command.reason());
            tx.save(next, merchant.version());
            s.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "RESTORED",
                    command.reason(),
                    merchant);
            s.emit(tx, actor, "MerchantRestored", next);
            return next;
        });
    }

    public Storefront saveStorefront(Actor actor, String key, Commands.StorefrontSave command) {
        return s.write(
                actor,
                "SaveStorefront",
                key,
                command,
                Storefront.class,
                tx -> s.merchant(tx, actor, command.merchantId(), "merchant.shop.edit"),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(Set.of("ACTIVE", "SUSPENDED").contains(merchant.state()), "MERCHANT_NOT_ACTIVE");
                    var existing = tx.find(Storefront.class, merchant.id());
                    if (command.logoRef() != null
                            && !command.logoRef().isBlank()
                            && (existing.isEmpty() || !command.logoRef().equals(existing.get().logoRef()))) {
                        s.validation.productImages(tx, actor, List.of(command.logoRef()));
                    }
                    Storefront next = existing.isPresent()
                            ? existing.get().update(
                                    command.shopName(),
                                    command.logoRef(),
                                    command.intro(),
                                    command.servicePhone(),
                                    command.pickupAddress(),
                                    s.now())
                            : new Storefront(
                                    merchant.id(),
                                    0,
                                    merchant.ownerId(),
                                    merchant.id(),
                                    command.shopName(),
                                    command.logoRef(),
                                    command.intro(),
                                    command.servicePhone(),
                                    command.pickupAddress(),
                                    s.now());
                    tx.save(next, existing.map(Storefront::version).orElse(-1L));
                    s.emit(tx, actor, "StorefrontUpdated", next);
                    return next;
                });
    }

    public PickupPoint createPickupPoint(Actor actor, String key, Commands.PickupPointCreate command) {
        return s.write(
                actor,
                "CreatePickupPoint",
                key,
                command,
                PickupPoint.class,
                tx -> s.merchantAny(
                        tx,
                        actor,
                        Checks.text(command.merchantId(), "MERCHANT_ID", 80),
                        PICKUP_POINT_PERMISSIONS),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var point = new PickupPoint(
                            s.id("pp"),
                            0,
                            merchant.id(),
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            true,
                            s.now());
                    tx.save(point, -1);
                    s.emit(tx, actor, "PickupPointCreated", point);
                    return point;
                });
    }

    public PickupPoint updatePickupPoint(Actor actor, String key, Commands.PickupPointUpdate command) {
        return s.write(
                actor,
                "UpdatePickupPoint",
                key,
                command,
                PickupPoint.class,
                tx -> {
                    var existing = tx.get(
                            PickupPoint.class,
                            Checks.text(command.pickupPointId(), "PICKUP_POINT_ID", 80));
                    s.merchantAny(tx, actor, existing.merchantId(), PICKUP_POINT_PERMISSIONS);
                },
                tx -> {
                    var existing = tx.get(PickupPoint.class, command.pickupPointId());
                    var merchant = tx.get(Merchant.class, existing.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    boolean nextEnabled = command.enabled() == null ? existing.enabled() : command.enabled();
                    var next = existing.update(
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            nextEnabled,
                            s.now());
                    tx.save(next, existing.version());
                    s.emit(tx, actor, nextEnabled ? "PickupPointUpdated" : "PickupPointDisabled", next);
                    return next;
                });
    }

    public Category saveCategory(Actor actor, String key, Commands.CategorySave command) {
        return s.write(
                actor,
                "SaveCategory",
                key,
                command,
                Category.class,
                tx -> s.platform(tx, actor, "platform.catalog.manage"),
                tx -> {
                    if (command.parentCode() != null && !command.parentCode().isBlank()) {
                        require(s.categoryAllowed(tx, command.parentCode(), null), "PARENT_CATEGORY_NOT_FOUND");
                    }
                    var existing = tx.find(Category.class, command.code());
                    Category next = existing.isPresent()
                            ? existing.get().update(
                                    command.name(),
                                    command.parentCode(),
                                    command.scenes(),
                                    command.sortOrder(),
                                    command.enabled())
                            : new Category(
                                    command.code(),
                                    0,
                                    command.code(),
                                    command.name(),
                                    command.parentCode(),
                                    command.scenes(),
                                    command.sortOrder(),
                                    command.enabled());
                    tx.save(next, existing.map(Category::version).orElse(-1L));
                    s.emit(tx, actor, "CategorySaved", next);
                    return next;
                });
    }

    public Merchant member(Actor actor, String key, Commands.MemberChange command) {
        return s.write(
                actor,
                "ChangeMerchantMember",
                key,
                command,
                Merchant.class,
                tx -> s.merchant(tx, actor, command.merchantId(), "merchant.staff.manage"),
                tx -> {
                    Set<String> desiredRoles = command.roles() == null ? Set.of() : Set.copyOf(command.roles());
                    var targetUser = tx.getForUpdate(
                            com.yifulu.market.domain.identity.model.aggregate.UserAccount.class, command.userId());
                    if (!desiredRoles.isEmpty()) {
                        require(targetUser.enabled(), "ACCOUNT_DISABLED");
                    }
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(!Set.of("REJECTED", "SUSPENDED").contains(merchant.state()), "MERCHANT_NOT_ACTIVE");
                    require(!merchant.ownerId().equals(command.userId()), "CANNOT_CHANGE_MERCHANT_OWNER");
                    if (!merchant.ownerId().equals(actor.userId())) {
                        require(!command.userId().equals(actor.userId()), "SELF_ROLE_BINDING_FORBIDDEN");
                        var held = s.merchantPermissions(tx, actor, merchant.id());
                        Set<String> desired = command.roles() == null ? Set.of() : Set.copyOf(command.roles());
                        for (String code : desired) {
                            require(PermissionCatalog.isPreset("MERCHANT", code), "INVALID_ROLE_CODE");
                            require(held.containsAll(PermissionCatalog.preset("MERCHANT", code)),
                                    "PRIVILEGE_ESCALATION_FORBIDDEN");
                        }
                        for (String existingCode : s.merchantRolesForUser(tx, command.userId(), merchant.id())) {
                            if (PermissionCatalog.isPreset("MERCHANT", existingCode)
                                    && !desired.contains(existingCode)) {
                                require(held.containsAll(PermissionCatalog.preset("MERCHANT", existingCode)),
                                        "PRIVILEGE_ESCALATION_FORBIDDEN");
                            }
                        }
                    }
                    authorization.replacePresetRoles(
                            tx,
                            command.userId(),
                            "MERCHANT",
                            command.merchantId(),
                            command.roles());
                    s.emit(tx, actor, "MerchantMemberChanged", merchant);
                    return merchant;
                });
    }
}
