package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.types.Checks;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 商家准入、卖家身份类型、店铺资料、自提网点、类目与成员管理。 */
public final class MerchantOnboardingCases {
    private static final Set<String> PICKUP_POINT_PERMISSIONS = Set.of("merchant.shop.edit", "merchant.order.ship",
            "merchant.pickup.verify");
    private final CaseSupport caseSupport;
    private final AuthorizationCases authorization;

    public MerchantOnboardingCases(CaseSupport support, AuthorizationCases authorization) {
        this.caseSupport = support;
        this.authorization = authorization;
    }

    public Merchant apply(Actor actor, String key, ScalarRequests.MerchantApply command) {
        return caseSupport.write(
                actor,
                "ApplyMerchant",
                key,
                command,
                Merchant.class,
                tx -> {
                },
                tx -> {
                    caseSupport.lockActiveUser(tx, actor);
                    if (caseSupport.settings.allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                            && !caseSupport.platformRoles(tx, actor).contains("ADMIN")) {
                        throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
                    }
                    require(command.categories() != null && !command.categories().isEmpty(), "CATEGORY_NOT_ALLOWED");
                    for (String category : command.categories()) {
                        caseSupport.requireCategory(tx, category, null);
                    }
                    var proof = tx.get(Evidence.class, command.qualificationRef());
                    caseSupport.owner(actor, proof);
                    require(proof.purpose().equals("QUALIFICATION"), "WRONG_EVIDENCE_PURPOSE");
                    String id = caseSupport.id("mer");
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
                    caseSupport.emit(tx, actor, "MerchantApplicationSubmitted", merchant);
                    return merchant;
                },
                (tx, committed) -> {
                    caseSupport.owner(actor, committed);
                    if (caseSupport.settings.allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                            && !caseSupport.platformRoles(tx, actor).contains("ADMIN")) {
                        throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
                    }
                });
    }

    public Merchant reviewMerchant(Actor actor, String key, Commands.MerchantReview command) {
        return caseSupport.write(actor, "ReviewMerchant", key, command, Merchant.class, tx -> {
            caseSupport.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!caseSupport.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
            if (command.approve()) {
                SellerType resolvedType = command.sellerType() == null ? SellerType.MERCHANT : command.sellerType();
                caseSupport.requireSellerTypeAllowed(resolvedType);
            }
        }, tx -> {
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            String normalizedPayee = "";
            if (command.approve()) {
                normalizedPayee = Checks.text(command.payeeRef(), "PAYEE_REF", 120);
                SellerType resolvedType = command.sellerType() == null ? SellerType.MERCHANT : command.sellerType();
                caseSupport.requireSellerTypeAllowed(resolvedType);
                tx.claim("merchantPayee",
                        caseSupport.security.hash(normalizedPayee.toUpperCase(java.util.Locale.ROOT)),
                        merchant.id());
            }
            var next = merchant.review(
                    command.approve(),
                    command.reason(),
                    normalizedPayee,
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
                        caseSupport.now()), -1);
            }
            caseSupport.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    command.approve() ? "APPROVED" : "REJECTED",
                    command.reason(),
                    merchant);
            caseSupport.emit(tx, actor, command.approve() ? "MerchantApproved" : "MerchantRejected", next);
            return next;
        });
    }

    public Merchant changeSellerType(Actor actor, String key, Commands.MerchantSellerTypeChange command) {
        return caseSupport.write(actor, "ChangeMerchantSellerType", key, command, Merchant.class, tx -> {
            caseSupport.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!caseSupport.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
            caseSupport.requireSellerTypeAllowed(command.sellerType());
        }, tx -> {
            caseSupport.requireSellerTypeAllowed(command.sellerType());
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            var next = merchant.changeSellerType(command.sellerType(), command.reason());
            tx.save(next, merchant.version());
            caseSupport.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "SELLER_TYPE_" + next.sellerType(),
                    command.reason(),
                    merchant);
            caseSupport.emit(tx, actor, "MerchantSellerTypeChanged", next);
            return next;
        });
    }

    public Merchant resubmitMerchant(Actor actor, String key, ScalarRequests.MerchantResubmit command) {
        return caseSupport.write(actor, "ResubmitMerchant", key, command, Merchant.class, tx -> {
            caseSupport.owner(actor, tx.get(Merchant.class, command.merchantId()));
            if (caseSupport.settings.allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                    && !caseSupport.platformRoles(tx, actor).contains("ADMIN")) {
                throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
            }
        }, tx -> {
            caseSupport.lockActiveUser(tx, actor);
            if (caseSupport.settings.allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                    && !caseSupport.platformRoles(tx, actor).contains("ADMIN")) {
                throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
            }
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            caseSupport.evidence(tx, actor, List.of(command.qualificationRef()));
            require(
                    tx.get(Evidence.class, command.qualificationRef()).purpose().equals("QUALIFICATION"),
                    "WRONG_EVIDENCE_PURPOSE");
            require(command.categories() != null && !command.categories().isEmpty(), "CATEGORY_NOT_ALLOWED");
            for (String category : command.categories()) {
                caseSupport.requireCategory(tx, category, null);
            }
            var next = merchant.resubmit(command.qualificationRef(), command.categories());
            tx.save(next, merchant.version());
            caseSupport.emit(tx, actor, "MerchantApplicationResubmitted", next);
            return next;
        });
    }

    public Merchant suspendMerchant(Actor actor, String key, ScalarRequests.MerchantStatusReason command) {
        return caseSupport.write(actor, "SuspendMerchant", key, command, Merchant.class, tx -> {
            caseSupport.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!caseSupport.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            var next = merchant.suspend(command.reason());
            tx.save(next, merchant.version());
            caseSupport.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "SUSPENDED",
                    command.reason(),
                    merchant);
            caseSupport.emit(tx, actor, "MerchantSuspended", next);
            return next;
        });
    }

    public Merchant restoreMerchant(Actor actor, String key, ScalarRequests.MerchantStatusReason command) {
        return caseSupport.write(actor, "RestoreMerchant", key, command, Merchant.class, tx -> {
            caseSupport.platform(tx, actor, "platform.merchant.review");
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!caseSupport.isMerchantMember(tx, actor, merchant.id()), "SELF_APPROVAL_FORBIDDEN");
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
        }, tx -> {
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            var next = merchant.restore(command.reason());
            tx.save(next, merchant.version());
            caseSupport.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "RESTORED",
                    command.reason(),
                    merchant);
            caseSupport.emit(tx, actor, "MerchantRestored", next);
            return next;
        });
    }

    public Storefront saveStorefront(Actor actor, String key, ScalarRequests.StorefrontSave command) {
        return caseSupport.write(
                actor,
                "SaveStorefront",
                key,
                command,
                Storefront.class,
                tx -> caseSupport.merchant(tx, actor, command.merchantId(), "merchant.shop.edit"),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(Set.of("ACTIVE", "SUSPENDED").contains(merchant.state()), "MERCHANT_NOT_ACTIVE");
                    var existing = tx.find(Storefront.class, merchant.id());
                    if (command.logoRef() != null
                            && !command.logoRef().isBlank()
                            && (existing.isEmpty() || !command.logoRef().equals(existing.get().logoRef()))) {
                        caseSupport.validation.productImages(tx, actor, List.of(command.logoRef()));
                    }
                    Storefront next = existing.isPresent()
                            ? existing.get().update(
                                    command.shopName(),
                                    command.logoRef(),
                                    command.intro(),
                                    command.servicePhone(),
                                    command.pickupAddress(),
                                    caseSupport.now())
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
                                    caseSupport.now());
                    tx.save(next, existing.map(Storefront::version).orElse(-1L));
                    caseSupport.emit(tx, actor, "StorefrontUpdated", next);
                    return next;
                });
    }

    public PickupPoint createPickupPoint(Actor actor, String key, ScalarRequests.PickupPointCreate command) {
        return caseSupport.write(
                actor,
                "CreatePickupPoint",
                key,
                command,
                PickupPoint.class,
                tx -> caseSupport.merchantAny(
                        tx,
                        actor,
                        Checks.text(command.merchantId(), "MERCHANT_ID", 80),
                        PICKUP_POINT_PERMISSIONS),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var point = new PickupPoint(
                            caseSupport.id("pp"),
                            0,
                            merchant.id(),
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            true,
                            caseSupport.now());
                    tx.save(point, -1);
                    caseSupport.emit(tx, actor, "PickupPointCreated", point);
                    return point;
                });
    }

    public PickupPoint updatePickupPoint(Actor actor, String key, ScalarRequests.PickupPointUpdate command) {
        return caseSupport.write(
                actor,
                "UpdatePickupPoint",
                key,
                command,
                PickupPoint.class,
                tx -> {
                    var existing = tx.get(
                            PickupPoint.class,
                            Checks.text(command.pickupPointId(), "PICKUP_POINT_ID", 80));
                    caseSupport.merchantAny(tx, actor, existing.merchantId(), PICKUP_POINT_PERMISSIONS);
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
                            caseSupport.now());
                    tx.save(next, existing.version());
                    caseSupport.emit(tx, actor, nextEnabled ? "PickupPointUpdated" : "PickupPointDisabled", next);
                    return next;
                });
    }

    public Category saveCategory(Actor actor, String key, Commands.CategorySave command) {
        return caseSupport.write(
                actor,
                "SaveCategory",
                key,
                command,
                Category.class,
                tx -> caseSupport.platform(tx, actor, "platform.catalog.manage"),
                tx -> {
                    String normalizedParent = command.parentCode() == null ? "" : command.parentCode().strip();
                    if (!normalizedParent.isEmpty()) {
                        var visitedCodes = new HashSet<String>();
                        visitedCodes.add(command.code());
                        String cursorCode = normalizedParent;
                        while (!cursorCode.isEmpty()) {
                            require(visitedCodes.add(cursorCode), "CATEGORY_CYCLE_DETECTED");
                            var persistedParent = tx.find(Category.class, cursorCode);
                            if (persistedParent.isPresent()) {
                                var parentCat = persistedParent.get();
                                if (command.enabled()) {
                                    require(parentCat.enabled(), "PARENT_CATEGORY_NOT_FOUND");
                                }
                                cursorCode = parentCat.parentCode();
                            } else {
                                require(caseSupport.settings.categories().contains(cursorCode),
                                        "PARENT_CATEGORY_NOT_FOUND");
                                cursorCode = "";
                            }
                        }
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
                    caseSupport.emit(tx, actor, "CategorySaved", next);
                    return next;
                });
    }

    public Merchant member(Actor actor, String key, ScalarRequests.MemberChange command) {
        return caseSupport.write(
                actor,
                "ChangeMerchantMember",
                key,
                command,
                Merchant.class,
                tx -> {
                    var merchant = caseSupport.merchant(tx, actor, command.merchantId(), "merchant.staff.manage");
                    Set<String> desiredRoles = command.roles() == null ? Set.of() : Set.copyOf(command.roles());
                    if (!desiredRoles.isEmpty()) {
                        require(!Set.of("REJECTED", "SUSPENDED").contains(merchant.state()), "MERCHANT_NOT_ACTIVE");
                    }
                    validateMemberSubsetGrant(tx, actor, merchant, command.userId(), desiredRoles);
                },
                tx -> {
                    Set<String> desiredRoles = command.roles() == null ? Set.of() : Set.copyOf(command.roles());
                    var targetUser = tx.getForUpdate(
                            com.yifulu.market.domain.identity.model.aggregate.UserAccount.class, command.userId());
                    if (!desiredRoles.isEmpty()) {
                        require(targetUser.enabled(), "ACCOUNT_DISABLED");
                    }
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    if (!desiredRoles.isEmpty()) {
                        require(!Set.of("REJECTED", "SUSPENDED").contains(merchant.state()), "MERCHANT_NOT_ACTIVE");
                    }
                    require(!merchant.ownerId().equals(command.userId()), "CANNOT_CHANGE_MERCHANT_OWNER");
                    validateMemberSubsetGrant(tx, actor, merchant, command.userId(), desiredRoles);
                    authorization.replacePresetRoles(
                            tx,
                            command.userId(),
                            "MERCHANT",
                            command.merchantId(),
                            command.roles());
                    caseSupport.emit(tx, actor, "MerchantMemberChanged", merchant);
                    return merchant;
                });
    }

    private void validateMemberSubsetGrant(
            ReadRepository tx, Actor actor, Merchant merchant, String targetUserId, Set<String> desiredRoles) {
        if (merchant.ownerId().equals(actor.userId())) {
            return;
        }
        require(!targetUserId.equals(actor.userId()), "SELF_ROLE_BINDING_FORBIDDEN");
        var held = caseSupport.merchantPermissions(tx, actor, merchant.id());
        for (String code : desiredRoles) {
            require(PermissionCatalog.isPreset("MERCHANT", code), "INVALID_ROLE_CODE");
            require(held.containsAll(PermissionCatalog.preset("MERCHANT", code)),
                    "PRIVILEGE_ESCALATION_FORBIDDEN");
        }
        if (tx.find(com.yifulu.market.domain.identity.model.aggregate.UserAccount.class, targetUserId).isPresent()) {
            for (String existingCode : caseSupport.merchantRolesForUser(tx, targetUserId, merchant.id())) {
                if (PermissionCatalog.isPreset("MERCHANT", existingCode) && !desiredRoles.contains(existingCode)) {
                    require(held.containsAll(PermissionCatalog.preset("MERCHANT", existingCode)),
                            "PRIVILEGE_ESCALATION_FORBIDDEN");
                }
            }
        }
    }
}
