package com.yifulu.market.cases;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.ReadRepository;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicReference;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import static com.yifulu.market.types.BusinessException.require;

/** 商家准入、卖家身份类型、店铺资料、自提网点、类目与成员管理。 */
public final class MerchantOnboardingCases {
    /**
     * 存量商家收款户唯一占位回填报告。
     *
     * <p>{@code duplicateMerchantGroups} 的键为规范化收款户的 SHA-256 摘要（严禁记录明文 PII），
     * 值为共享该收款户的在营/暂停存量 {@code merchantId} 升序不可变列表（{@code size >= 2}）。
     */
    public record PayeeBackfillReport(
            int backfilledClaims,
            int quarantinedConflicts,
            Map<String, List<String>> duplicateMerchantGroups) {
        public static final PayeeBackfillReport EMPTY = new PayeeBackfillReport(0, 0, Map.of());

        public PayeeBackfillReport {
            if (backfilledClaims < 0 || quarantinedConflicts < 0) {
                throw new IllegalArgumentException("Backfill counts must be non-negative");
            }
            Objects.requireNonNull(duplicateMerchantGroups, "duplicateMerchantGroups");
            var normalized = new TreeMap<String, List<String>>();
            for (Map.Entry<String, List<String>> entry : duplicateMerchantGroups.entrySet()) {
                String claimKey = Objects.requireNonNull(entry.getKey(), "claimKey");
                List<String> ids = Objects.requireNonNull(entry.getValue(), "merchantIds")
                        .stream()
                        .map(id -> Objects.requireNonNull(id, "merchantId"))
                        .sorted()
                        .distinct()
                        .toList();
                if (ids.size() < 2) {
                    throw new IllegalArgumentException(
                            "Duplicate merchant group must contain at least 2 merchantIds: " + claimKey);
                }
                normalized.put(claimKey, ids);
            }
            duplicateMerchantGroups = Collections.unmodifiableMap(normalized);
        }
    }

    private static final Set<String> PICKUP_POINT_PERMISSIONS = Set.of(PermissionCatalog.MERCHANT_SHOP_EDIT,
            PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_PICKUP_VERIFY);
    private final CommandKernel commandKernel;
    private final ActorAuthorization actorAuthorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final AuthorizationCases authorization;

    public MerchantOnboardingCases(CaseSupport support, AuthorizationCases authorization) {
        this(support, support, support, support, authorization);
    }

    public MerchantOnboardingCases(
            CommandKernel commandKernel,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            AuthorizationCases authorization) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.actorAuthorization = Objects.requireNonNull(actorAuthorization, "actorAuthorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
    }

    /**
     * 为存量/预置在营与暂停商家幂等回填收款账户唯一占位，并返回本次隔离的冲突分组报告。
     * 先在只读快照中筛查差异；无待回填数据时零写事务、零锁表。
     */
    public PayeeBackfillReport backfillLegacyPayeeClaims() {
        return MerchantPayeeBindings.backfillLegacyClaims(runtime.uow(), runtime.security(), runtime.log());
    }

    /**
     * 按需只读巡检存量在营与暂停商家中的重复收款账户分组（即使版本标记已完成回填仍可识别）。
     */
    public Map<String, List<String>> inspectDuplicatePayeeGroups() {
        return MerchantPayeeBindings.findDuplicateHistoricalGroups(runtime.uow(), runtime.security());
    }

    public Merchant apply(Actor actor, String key, ScalarRequests.MerchantApply command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_APPLY,
                key,
                command,
                Merchant.class,
                tx -> {
                },
                tx -> {
                    actorAuthorization.lockActiveUser(tx, actor);
                    if (runtime.settings().allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                            && !actorAuthorization.platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN)) {
                        throw new BusinessException(CommonErrorCode.SELLER_TYPE_NOT_ENABLED);
                    }
                    require(command.categories() != null && !command.categories().isEmpty(),
                            MerchantErrorCode.CATEGORY_NOT_ALLOWED);
                    CommandValidation validation = runtime.validation();
                    for (String category : command.categories()) {
                        validation.requireCategory(tx, category, null);
                    }
                    var proof = tx.get(Evidence.class, command.qualificationRef());
                    actorAuthorization.owner(actor, proof);
                    require(proof.purposeEnum().isQualification(), OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
                    String id = runtime.id("mer");
                    tx.claim("merchantOwner", actor.userId(), id);
                    var merchant = new Merchant(
                            id,
                            0,
                            actor.userId(),
                            command.legalName(),
                            command.qualificationRef(),
                            command.categories(),
                            Map.of(),
                            MerchantState.APPLIED.name(),
                            "",
                            "",
                            false);
                    tx.save(merchant, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_APPLICATION_SUBMITTED, merchant);
                    return merchant;
                },
                (tx, committed) -> actorAuthorization.owner(actor, committed));
    }

    public Merchant reviewMerchant(Actor actor, String key, Commands.MerchantReview command) {
        var backfillReport = new AtomicReference<>(PayeeBackfillReport.EMPTY);
        Merchant reviewed = commandKernel.write(actor, CommandId.MERCHANT_REVIEW, key, command, Merchant.class, tx -> {
            actorAuthorization.platform(tx, actor, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!actorAuthorization.isMerchantMember(tx, actor, merchant.id()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
        }, tx -> {
            // 1. 锁定商家聚合；审核通过时校验收款账户引用与核定卖家类型
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            String normalizedPayee = "";
            if (command.approve()) {
                normalizedPayee = Checks.text(command.payeeRef(), "PAYEE_REF", 120);
                SellerType resolvedType = command.sellerType() == null ? SellerType.MERCHANT : command.sellerType();
                runtime.validation().requireSellerTypeAllowed(resolvedType);
            }
            // 2. 推进商家准入状态；审核通过时回填存量收款户占位并独占当前收款主体引用
            var next = merchant.review(
                    command.approve(),
                    command.reason(),
                    normalizedPayee,
                    command.sellerType());
            if (command.approve()) {
                backfillReport.set(
                        MerchantPayeeBindings.claim(tx, runtime.security(), normalizedPayee, merchant.id()));
            }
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
                        runtime.now()), -1);
            }
            eventJournal.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    command.approve() ? "APPROVED" : "REJECTED",
                    command.reason(),
                    merchant);
            eventJournal.emit(tx, actor,
                    command.approve() ? OutboxEventType.MERCHANT_APPROVED : OutboxEventType.MERCHANT_REJECTED, next);
            return next;
        }, (tx, committed) -> {
            actorAuthorization.platform(tx, actor, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
            require(!actorAuthorization.isMerchantMember(tx, actor, committed.id()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
        });
        MerchantPayeeBindings.emitDuplicateWarnings(runtime.log(), backfillReport.get());
        return reviewed;
    }

    public Merchant changeSellerType(Actor actor, String key, Commands.MerchantSellerTypeChange command) {
        return commandKernel.write(actor, CommandId.MERCHANT_SELLER_TYPE, key, command, Merchant.class, tx -> {
            actorAuthorization.platform(tx, actor, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!actorAuthorization.isMerchantMember(tx, actor, merchant.id()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
        }, tx -> {
            runtime.validation().requireSellerTypeAllowed(command.sellerType());
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            var next = merchant.changeSellerType(command.sellerType(), command.reason());
            tx.save(next, merchant.version());
            eventJournal.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "SELLER_TYPE_" + next.sellerType(),
                    command.reason(),
                    merchant);
            eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_SELLER_TYPE_CHANGED, next);
            return next;
        });
    }

    public Merchant resubmitMerchant(Actor actor, String key, ScalarRequests.MerchantResubmit command) {
        return commandKernel.write(actor, CommandId.MERCHANT_RESUBMIT, key, command, Merchant.class, tx -> {
            actorAuthorization.owner(actor, tx.get(Merchant.class, command.merchantId()));
            if (runtime.settings().allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                    && !actorAuthorization.platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN)) {
                throw new BusinessException(CommonErrorCode.SELLER_TYPE_NOT_ENABLED);
            }
        }, tx -> {
            actorAuthorization.lockActiveUser(tx, actor);
            if (runtime.settings().allowedSellerTypes().equals(Set.of(SellerType.SELF_OPERATED))
                    && !actorAuthorization.platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN)) {
                throw new BusinessException(CommonErrorCode.SELLER_TYPE_NOT_ENABLED);
            }
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            runtime.validation().evidence(
                    tx,
                    actor,
                    command.qualificationRef() == null ? List.of() : List.of(command.qualificationRef()));
            require(
                    tx.get(Evidence.class, command.qualificationRef()).purposeEnum().isQualification(),
                    OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
            require(command.categories() != null && !command.categories().isEmpty(),
                    MerchantErrorCode.CATEGORY_NOT_ALLOWED);
            for (String category : command.categories()) {
                runtime.validation().requireCategory(tx, category, null);
            }
            var next = merchant.resubmit(command.qualificationRef(), command.categories());
            tx.save(next, merchant.version());
            eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_APPLICATION_RESUBMITTED, next);
            return next;
        });
    }

    public Merchant suspendMerchant(Actor actor, String key, ScalarRequests.MerchantStatusReason command) {
        return commandKernel.write(actor, CommandId.MERCHANT_SUSPEND, key, command, Merchant.class, tx -> {
            actorAuthorization.platform(tx, actor, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!actorAuthorization.isMerchantMember(tx, actor, merchant.id()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
        }, tx -> {
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            var next = merchant.suspend(command.reason());
            tx.save(next, merchant.version());
            eventJournal.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "SUSPENDED",
                    command.reason(),
                    merchant);
            eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_SUSPENDED, next);
            return next;
        });
    }

    public Merchant restoreMerchant(Actor actor, String key, ScalarRequests.MerchantStatusReason command) {
        return commandKernel.write(actor, CommandId.MERCHANT_RESTORE, key, command, Merchant.class, tx -> {
            actorAuthorization.platform(tx, actor, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
            var merchant = tx.get(Merchant.class, command.merchantId());
            require(!actorAuthorization.isMerchantMember(tx, actor, merchant.id()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
        }, tx -> {
            var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
            runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            var next = merchant.restore(command.reason());
            tx.save(next, merchant.version());
            eventJournal.recordReview(
                    tx,
                    actor,
                    merchant.id(),
                    "MERCHANT",
                    merchant.id(),
                    merchant.version(),
                    "RESTORED",
                    command.reason(),
                    merchant);
            eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_RESTORED, next);
            return next;
        });
    }

    public Storefront saveStorefront(Actor actor, String key, ScalarRequests.StorefrontSave command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_STOREFRONT,
                key,
                command,
                Storefront.class,
                tx -> actorAuthorization.merchant(tx, actor, command.merchantId(),
                        PermissionCatalog.MERCHANT_SHOP_EDIT),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.stateEnum().allowsStorefrontEdit(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    var existing = tx.find(Storefront.class, merchant.id());
                    if (command.logoRef() != null
                            && !command.logoRef().isBlank()
                            && (existing.isEmpty() || !command.logoRef().equals(existing.get().logoRef()))) {
                        runtime.validation().productImages(tx, actor, List.of(command.logoRef()));
                    }
                    Storefront next = existing.isPresent()
                            ? existing.get().update(
                                    command.shopName(),
                                    command.logoRef(),
                                    command.intro(),
                                    command.servicePhone(),
                                    command.pickupAddress(),
                                    runtime.now())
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
                                    runtime.now());
                    tx.save(next, existing.map(Storefront::version).orElse(-1L));
                    eventJournal.emit(tx, actor, OutboxEventType.STOREFRONT_UPDATED, next);
                    return next;
                });
    }

    public PickupPoint createPickupPoint(Actor actor, String key, ScalarRequests.PickupPointCreate command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_PICKUP_POINT_CREATE,
                key,
                command,
                PickupPoint.class,
                tx -> actorAuthorization.merchantAny(
                        tx,
                        actor,
                        Checks.text(command.merchantId(), "MERCHANT_ID", 80),
                        PICKUP_POINT_PERMISSIONS),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    var point = new PickupPoint(
                            runtime.id("pp"),
                            0,
                            merchant.id(),
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            true,
                            runtime.now());
                    tx.save(point, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.PICKUP_POINT_CREATED, point);
                    return point;
                });
    }

    public PickupPoint updatePickupPoint(Actor actor, String key, ScalarRequests.PickupPointUpdate command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_PICKUP_POINT_UPDATE,
                key,
                command,
                PickupPoint.class,
                tx -> {
                    var existing = tx.get(
                            PickupPoint.class,
                            Checks.text(command.pickupPointId(), "PICKUP_POINT_ID", 80));
                    actorAuthorization.merchantAny(tx, actor, existing.merchantId(), PICKUP_POINT_PERMISSIONS);
                },
                tx -> {
                    var existing = tx.get(PickupPoint.class, command.pickupPointId());
                    var merchant = tx.get(Merchant.class, existing.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    boolean nextEnabled = command.enabled() == null ? existing.enabled() : command.enabled();
                    var next = existing.update(
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            nextEnabled,
                            runtime.now());
                    tx.save(next, existing.version());
                    eventJournal.emit(tx, actor,
                            nextEnabled ? OutboxEventType.PICKUP_POINT_UPDATED : OutboxEventType.PICKUP_POINT_DISABLED,
                            next);
                    return next;
                });
    }

    public Category saveCategory(Actor actor, String key, Commands.CategorySave command) {
        return commandKernel.write(
                actor,
                CommandId.CATEGORY_SAVE,
                key,
                command,
                Category.class,
                tx -> actorAuthorization.platform(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE),
                tx -> {
                    // 1. 沿父级链做环路检测并校验上级类目启用状态
                    String normalizedParent = command.parentCode() == null ? "" : command.parentCode().strip();
                    if (!normalizedParent.isEmpty()) {
                        var visitedCodes = new HashSet<String>();
                        visitedCodes.add(command.code());
                        String cursorCode = normalizedParent;
                        while (!cursorCode.isEmpty()) {
                            require(visitedCodes.add(cursorCode), CatalogErrorCode.CATEGORY_CYCLE_DETECTED);
                            var persistedParent = tx.find(Category.class, cursorCode);
                            if (persistedParent.isPresent()) {
                                var parentCat = persistedParent.get();
                                if (command.enabled()) {
                                    require(parentCat.enabled(), CatalogErrorCode.PARENT_CATEGORY_NOT_FOUND);
                                }
                                cursorCode = parentCat.parentCode();
                            } else {
                                require(runtime.settings().categories().contains(cursorCode),
                                        CatalogErrorCode.PARENT_CATEGORY_NOT_FOUND);
                                cursorCode = "";
                            }
                        }
                    }
                    // 2. 新增或更新受控商品类目字典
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
                    eventJournal.emit(tx, actor, OutboxEventType.CATEGORY_SAVED, next);
                    return next;
                });
    }

    public Merchant member(Actor actor, String key, ScalarRequests.MemberChange command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_MEMBER,
                key,
                command,
                Merchant.class,
                tx -> {
                    var merchant = actorAuthorization.merchant(tx, actor, command.merchantId(),
                            PermissionCatalog.MERCHANT_STAFF_MANAGE);
                    Set<String> desiredRoles = command.roles() == null ? Set.of() : Set.copyOf(command.roles());
                    if (!desiredRoles.isEmpty()) {
                        require(merchant.stateEnum().allowsMemberGrant(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    }
                    validateMemberSubsetGrant(tx, actor, merchant, command.userId(), desiredRoles);
                },
                tx -> {
                    // 1. 先锁目标用户防并发停用，再校验商家可授权状态与店主保护
                    Set<String> desiredRoles = command.roles() == null ? Set.of() : Set.copyOf(command.roles());
                    var targetUser = tx.getForUpdate(
                            com.yifulu.market.domain.identity.model.aggregate.UserAccount.class, command.userId());
                    if (!desiredRoles.isEmpty()) {
                        require(targetUser.enabled(), CommonErrorCode.ACCOUNT_DISABLED);
                    }
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    if (!desiredRoles.isEmpty()) {
                        require(merchant.stateEnum().allowsMemberGrant(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    }
                    require(!merchant.ownerId().equals(command.userId()),
                            MerchantErrorCode.CANNOT_CHANGE_MERCHANT_OWNER);
                    // 2. 校验子集授权无越权后替换商家预设岗位绑定
                    validateMemberSubsetGrant(tx, actor, merchant, command.userId(), desiredRoles);
                    authorization.replacePresetRoles(
                            tx,
                            command.userId(),
                            RoleScopeType.MERCHANT,
                            command.merchantId(),
                            command.roles());
                    eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_MEMBER_CHANGED, merchant);
                    return merchant;
                });
    }

    private void validateMemberSubsetGrant(
            ReadRepository tx, Actor actor, Merchant merchant, String targetUserId, Set<String> desiredRoles) {
        if (merchant.ownerId().equals(actor.userId())) {
            return;
        }
        require(!targetUserId.equals(actor.userId()), CommonErrorCode.SELF_ROLE_BINDING_FORBIDDEN);
        var held = actorAuthorization.merchantPermissions(tx, actor, merchant.id());
        for (String code : desiredRoles) {
            require(PermissionCatalog.isPreset(RoleScopeType.MERCHANT, code), IdentityErrorCode.INVALID_ROLE_CODE);
            require(held.containsAll(PermissionCatalog.preset(RoleScopeType.MERCHANT, code)),
                    CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN);
        }
        if (tx.find(com.yifulu.market.domain.identity.model.aggregate.UserAccount.class, targetUserId).isPresent()) {
            for (String existingCode : actorAuthorization.merchantRolesForUser(tx, targetUserId, merchant.id())) {
                if (PermissionCatalog.isPreset(RoleScopeType.MERCHANT, existingCode)
                        && !desiredRoles.contains(existingCode)) {
                    require(held.containsAll(PermissionCatalog.preset(RoleScopeType.MERCHANT, existingCode)),
                            CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN);
                }
            }
        }
    }
}
