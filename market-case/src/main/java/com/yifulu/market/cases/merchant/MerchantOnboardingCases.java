package com.yifulu.market.cases.merchant;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.merchant.FreightPolicyRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantResubmitRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicySaveRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointUpdateRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontFreightPolicySaveRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.trade.model.valobj.FreightMode;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.ReadRepository;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 商家准入、卖家身份类型、店铺资料、自提网点、类目与成员管理。 */
@Service
public class MerchantOnboardingCases {
    private static final Set<String> PICKUP_POINT_PERMISSIONS = Set.of(PermissionCatalog.MERCHANT_SHOP_EDIT,
            PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_PICKUP_VERIFY);
    private final CommandKernel commandKernel;
    private final ActorAuthorization actorAuthorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final AuthorizationCases authorization;
    private WechatPayPort wechatPayPort;

    public MerchantOnboardingCases(CaseSupport support, AuthorizationCases authorization) {
        this(support, support, support, support, authorization, null);
    }

    public MerchantOnboardingCases(
            CaseSupport support, AuthorizationCases authorization, WechatPayPort wechatPayPort) {
        this(support, support, support, support, authorization, wechatPayPort);
    }

    @Autowired
    public MerchantOnboardingCases(
            CommandKernel commandKernel,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            AuthorizationCases authorization) {
        this(commandKernel, actorAuthorization, eventJournal, runtime, authorization, null);
    }

    public MerchantOnboardingCases(
            CommandKernel commandKernel,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            AuthorizationCases authorization,
            WechatPayPort wechatPayPort) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.actorAuthorization = Objects.requireNonNull(actorAuthorization, "actorAuthorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.wechatPayPort = wechatPayPort;
    }

    @Autowired(required = false)
    public void setWechatPayPort(WechatPayPort wechatPayPort) {
        this.wechatPayPort = wechatPayPort;
    }

    public MerchantReadinessEvaluator.Result evaluateReadiness(Merchant merchant) {
        return MerchantReadinessEvaluator.evaluate(merchant, runtime.settings(), wechatPayPort);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ApplyMerchant")
    public Merchant apply(Actor actor, String key, MerchantApplyRequestDTO command) {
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
                    var proof = runtime.evidenceStore().getById(command.qualificationRef());
                    actorAuthorization.owner(actor, proof.ownerId());
                    require(proof.purposeEnum().isQualification(), OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
                    String id = runtime.id("mer");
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReviewMerchant")
    public Merchant reviewMerchant(Actor actor, String key, Commands.MerchantReview command) {
        return commandKernel.write(actor, CommandId.MERCHANT_REVIEW, key, command, Merchant.class, tx -> {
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
            // 2. 推进商家准入状态；审核通过时由 merchant.uk_merchant_payee_ref 原生唯一索引防重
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
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ChangeMerchantSellerType")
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "ResubmitMerchant")
    public Merchant resubmitMerchant(Actor actor, String key, MerchantResubmitRequestDTO command) {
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
                    runtime.evidenceStore().getById(command.qualificationRef()).purposeEnum().isQualification(),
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "SuspendMerchant")
    public Merchant suspendMerchant(Actor actor, String key, MerchantStatusReasonRequestDTO command) {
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "RestoreMerchant")
    public Merchant restoreMerchant(Actor actor, String key, MerchantStatusReasonRequestDTO command) {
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "SaveStorefront")
    public Storefront saveStorefront(Actor actor, String key, StorefrontSaveRequestDTO command) {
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
                        Set<String> existingLogos = existing
                                .map(sf -> sf.logoRef().isBlank() ? Set.<String>of() : Set.of(sf.logoRef()))
                                .orElse(Set.of());
                        runtime.validation().productImages(
                                tx, actor, merchant.id(), List.of(command.logoRef()), existingLogos);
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "SaveStorefrontFreightPolicy")
    public Storefront saveFreightPolicy(Actor actor, String key, StorefrontFreightPolicySaveRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_FREIGHT_POLICY,
                key,
                command,
                Storefront.class,
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    actorAuthorization.merchant(
                            tx,
                            actor,
                            Checks.text(command.merchantId(), "MERCHANT_ID", 80),
                            PermissionCatalog.MERCHANT_SHOP_EDIT);
                },
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    String merchantId = Checks.text(command.merchantId(), "MERCHANT_ID", 80);
                    var merchant = tx.get(Merchant.class, merchantId);
                    require(merchant.stateEnum().allowsStorefrontEdit(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    var existing = tx.find(Storefront.class, merchant.id());
                    StorefrontFreightConfig currentConfig = existing
                            .map(Storefront::freightConfig)
                            .orElse(StorefrontFreightConfig.empty());
                    StorefrontFreightConfig nextConfig = resolveNextFreightConfig(
                            tx, merchant.id(), currentConfig, command);
                    Storefront next = existing.isPresent()
                            ? existing.get().updateFreightConfig(nextConfig, runtime.now())
                            : new Storefront(
                                    merchant.id(),
                                    0,
                                    merchant.ownerId(),
                                    merchant.id(),
                                    merchant.legalName(),
                                    "",
                                    "",
                                    "",
                                    "",
                                    runtime.now(),
                                    nextConfig);
                    tx.save(next, existing.map(Storefront::version).orElse(-1L));
                    eventJournal.emit(tx, actor, OutboxEventType.STOREFRONT_FREIGHT_POLICY_UPDATED, next);
                    return next;
                });
    }

    private static StorefrontFreightConfig resolveNextFreightConfig(
            ReadRepository tx,
            String merchantId,
            StorefrontFreightConfig currentConfig,
            StorefrontFreightPolicySaveRequestDTO command) {
        if (command.listingId() != null && !command.listingId().isBlank()) {
            String normalizedListingId = Checks.text(command.listingId(), "LISTING_ID", 80);
            boolean removing = Boolean.TRUE.equals(command.removeListingPolicy()) || command.policy() == null;
            if (removing) {
                verifyListingBelongsToMerchantIfPresent(tx, merchantId, normalizedListingId);
            } else {
                requireListingExistsAndBelongsToMerchant(tx, merchantId, normalizedListingId);
            }
            var nextPolicies = new TreeMap<>(currentConfig.listingPolicies());
            if (removing) {
                nextPolicies.remove(normalizedListingId);
            } else {
                nextPolicies.put(normalizedListingId, toFreightPolicy(command.policy()));
            }
            FreightPolicy nextDefault = command.defaultPolicy() != null
                    ? toFreightPolicy(command.defaultPolicy())
                    : currentConfig.defaultPolicy();
            return new StorefrontFreightConfig(nextDefault, nextPolicies);
        }
        FreightPolicy nextDefault = command.defaultPolicy() != null
                ? toFreightPolicy(command.defaultPolicy())
                : currentConfig.defaultPolicy();
        Map<String, FreightPolicy> nextPolicies;
        if (command.listingPolicies() != null) {
            var converted = new TreeMap<String, FreightPolicy>();
            for (var entry : command.listingPolicies().entrySet()) {
                String normalizedListingId = Checks.text(entry.getKey(), "LISTING_ID", 80);
                requireListingExistsAndBelongsToMerchant(tx, merchantId, normalizedListingId);
                converted.put(normalizedListingId, toFreightPolicy(entry.getValue()));
            }
            nextPolicies = converted;
        } else {
            nextPolicies = currentConfig.listingPolicies();
        }
        return new StorefrontFreightConfig(nextDefault, nextPolicies);
    }

    private static void requireListingExistsAndBelongsToMerchant(
            ReadRepository tx, String merchantId, String listingId) {
        var lot = tx.find(ClearanceLot.class, listingId);
        if (lot.isPresent()) {
            require(lot.get().merchantId().equals(merchantId), CommonErrorCode.FORBIDDEN);
            return;
        }
        var offer = tx.find(WholesaleOffer.class, listingId);
        if (offer.isPresent()) {
            require(offer.get().merchantId().equals(merchantId), CommonErrorCode.FORBIDDEN);
            return;
        }
        throw new BusinessException(CommonErrorCode.NOT_FOUND);
    }

    private static void verifyListingBelongsToMerchantIfPresent(
            ReadRepository tx, String merchantId, String listingId) {
        tx.find(ClearanceLot.class, listingId)
                .ifPresent(lot -> require(lot.merchantId().equals(merchantId), CommonErrorCode.FORBIDDEN));
        tx.find(WholesaleOffer.class, listingId)
                .ifPresent(offer -> require(offer.merchantId().equals(merchantId), CommonErrorCode.FORBIDDEN));
    }

    private static FreightPolicy toFreightPolicy(FreightPolicyRequestDTO dto) {
        if (dto == null) {
            return null;
        }
        return new FreightPolicy(
                FreightMode.parse(dto.mode()),
                dto.fixedFeeCents(),
                dto.firstUnits(),
                dto.firstFeeCents(),
                dto.nextUnits(),
                dto.nextFeeCents(),
                dto.unitGrossWeightGrams(),
                dto.firstWeightGrams(),
                dto.stepWeightGrams(),
                dto.stepFeeCents(),
                dto.estimatedMinCents(),
                dto.estimatedMaxCents(),
                dto.logisticsNote(),
                dto.handlingTerms());
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "CreatePickupPoint")
    public PickupPoint createPickupPoint(Actor actor, String key, PickupPointCreateRequestDTO command) {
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
                    boolean supportsHeavy = command.supportsHeavyClearance() == null
                            ? true
                            : command.supportsHeavyClearance();
                    var point = new PickupPoint(
                            runtime.id("pp"),
                            0,
                            merchant.id(),
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            true,
                            runtime.now(),
                            supportsHeavy);
                    tx.save(point, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.PICKUP_POINT_CREATED, point);
                    return point;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "UpdatePickupPoint")
    public PickupPoint updatePickupPoint(Actor actor, String key, PickupPointUpdateRequestDTO command) {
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
                    boolean nextSupportsHeavy = command.supportsHeavyClearance() == null
                            ? existing.supportsHeavyClearance()
                            : command.supportsHeavyClearance();
                    var next = existing.update(
                            command.name(),
                            command.address(),
                            command.contactPhone(),
                            command.businessHours(),
                            nextEnabled,
                            nextSupportsHeavy,
                            runtime.now());
                    tx.save(next, existing.version());
                    eventJournal.emit(tx, actor,
                            nextEnabled ? OutboxEventType.PICKUP_POINT_UPDATED : OutboxEventType.PICKUP_POINT_DISABLED,
                            next);
                    return next;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "SaveCategory")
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "ChangeMerchantMember")
    public Merchant member(Actor actor, String key, MemberChangeRequestDTO command) {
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
                        require(targetUser.enabled(), IdentityErrorCode.TARGET_ACCOUNT_DISABLED);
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "SaveMerchantTaxPolicy")
    public Merchant saveTaxPolicy(Actor actor, String key, MerchantTaxPolicySaveRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.MERCHANT_TAX_POLICY,
                key,
                command,
                Merchant.class,
                tx -> actorAuthorization.merchant(
                        tx,
                        actor,
                        Checks.text(command.merchantId(), "MERCHANT", 80),
                        PermissionCatalog.MERCHANT_SHOP_EDIT),
                tx -> {
                    var merchant = tx.getForUpdate(Merchant.class, Checks.text(command.merchantId(), "MERCHANT", 80));
                    var policy = new MerchantTaxPolicy(
                            command.supportedInvoiceTypes(),
                            command.priceTaxInclusive(),
                            command.freightInvoicable(),
                            command.issueLeadDays());
                    var updated = merchant.updateTaxPolicy(policy);
                    tx.save(updated, merchant.version());
                    eventJournal.emit(tx, actor, OutboxEventType.MERCHANT_TAX_POLICY_UPDATED, updated);
                    return updated;
                },
                (tx, committed) -> actorAuthorization.merchant(
                        tx, actor, committed.id(), PermissionCatalog.MERCHANT_SHOP_EDIT));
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
