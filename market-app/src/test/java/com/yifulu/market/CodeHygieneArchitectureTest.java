package com.yifulu.market;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaConstructorCall;
import com.tngtech.archunit.core.domain.JavaConstructorReference;
import com.tngtech.archunit.core.domain.JavaField;
import com.tngtech.archunit.core.domain.JavaModifier;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchCondition;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.lang.ConditionEvents;
import com.tngtech.archunit.lang.SimpleConditionEvent;
import com.yifulu.market.cases.DefaultCommandKernel;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Ratcheted DDD readability and code-hygiene ArchUnit gates.
 *
 * <p>All allowlists below freeze the exact historical footprint on origin/main: shrinking or
 * splitting legacy classes out of the allowlists is always allowed, while introducing new
 * violations fails the build.
 */
@AnalyzeClasses(packages = "com.yifulu.market", importOptions = ImportOption.DoNotIncludeTests.class)
class CodeHygieneArchitectureTest {
    private static final int MAX_NON_HEADER_SCALAR_FIELDS = 12;
    private static final Set<String> AGGREGATE_HEADER_FIELD_NAMES = Set.of(
            "id", "version", "ownerId", "merchantId", "state");
    private static final Set<String> BARE_SCALAR_TYPE_NAMES = Set.of(
            "boolean",
            "byte",
            "short",
            "int",
            "long",
            "float",
            "double",
            "char",
            "java.lang.String",
            "java.lang.Boolean",
            "java.lang.Byte",
            "java.lang.Short",
            "java.lang.Integer",
            "java.lang.Long",
            "java.lang.Float",
            "java.lang.Double",
            "java.lang.Character");

    /** Frozen nested-member allowlists for legacy mega-container classes. */
    private static final Map<String, Set<String>> FROZEN_CONTAINER_NESTED_ALLOWLISTS = Map.of(
            "com.yifulu.market.api.dto.CommandRequests",
            Set.of(
                    "AssetLine",
                    "CategorySaveRequestDTO",
                    "ClearanceCreateRequestDTO",
                    "ClearanceReviseRequestDTO",
                    "Delivery",
                    "DeliveryMethod",
                    "Disclosure",
                    "FulfillmentMode",
                    "MarketScene",
                    "MerchantReviewRequestDTO",
                    "MerchantSellerTypeChangeRequestDTO",
                    "PreviewRequestDTO",
                    "RepriceRequestDTO",
                    "Selection",
                    "SellerType",
                    "Tier",
                    "WholesaleCreateRequestDTO",
                    "WholesaleReviseRequestDTO"),
            "com.yifulu.market.api.dto.DedicatedRequests",
            Set.of(
                    "AbnormalRefundResolution",
                    "Credentials",
                    "PaymentReference",
                    "ReencryptPiiRequest",
                    "RefundReference",
                    "SimulatedPayment",
                    "WechatCode"),
            "com.yifulu.market.api.dto.ScalarRequests",
            Set.of(
                    "AccountDelete",
                    "AfterSalesDispute",
                    "AfterSalesId",
                    "AfterSalesOpen",
                    "AfterSalesReview",
                    "AppointmentCreate",
                    "AppointmentId",
                    "AppointmentReply",
                    "AttributeHistoricalRefund",
                    "AttributeRefundSource",
                    "BankClaim",
                    "BankVerify",
                    "CartBatchChange",
                    "CartChange",
                    "CartItemMutation",
                    "CloseUnpaid",
                    "CorrectTracking",
                    "DispatchShip",
                    "EvidenceUpload",
                    "ExtendPickup",
                    "InvoiceIssue",
                    "InvoiceMarkRedFlushed",
                    "InvoiceProfileDelete",
                    "InvoiceProfileSave",
                    "InvoiceReject",
                    "InvoiceRequestCreate",
                    "LatePaymentRefund",
                    "ListingResubmit",
                    "ListingReview",
                    "ListingSuspend",
                    "MemberChange",
                    "MerchantApply",
                    "MerchantResubmit",
                    "MerchantStatusReason",
                    "MixedCreate",
                    "OrderId",
                    "PaymentCreate",
                    "Pickup",
                    "PickupLookup",
                    "PickupPointCreate",
                    "PickupPointUpdate",
                    "PlaceOrder",
                    "QuoteId",
                    "QuoteIssue",
                    "QuoteRequest",
                    "Receive",
                    "Reconcile",
                    "RefundCancel",
                    "RefundConfirm",
                    "ReturnGoods",
                    "ReturnInspect",
                    "RoleBindingChange",
                    "RoleChange",
                    "RoleCreate",
                    "RoleUpdate",
                    "Ship",
                    "StatementRow",
                    "StockAdjust",
                    "StorefrontSave",
                    "SupplierApiShip",
                    "SupplierCreate",
                    "SupplierId",
                    "SupplierMembersSet",
                    "SupplierStateChange",
                    "SupplierUpdate",
                    "TestPayment",
                    "UserStatusChange",
                    "VoucherSubmit",
                    "WaybillIssue",
                    "WechatShippingRetry"),
            "com.yifulu.market.api.dto.CommandResponses",
            Set.of(
                    "AfterSalesCase",
                    "Allocation",
                    "Appointment",
                    "AssetLine",
                    "Cart",
                    "Category",
                    "ClearanceLot",
                    "Disclosure",
                    "Evidence",
                    "InventoryItem",
                    "InvoiceProfile",
                    "InvoiceRequest",
                    "Item",
                    "Listing",
                    "Merchant",
                    "MixedBatchPolicy",
                    "PaymentOrder",
                    "PaymentVoucher",
                    "PickupPoint",
                    "Quotation",
                    "Reconciliation",
                    "RefundOrder",
                    "RoleBinding",
                    "RoleDefinition",
                    "Shipment",
                    "Storefront",
                    "Supplier",
                    "Tier",
                    "TimelineEntry",
                    "UserAccount",
                    "WechatShippingSync",
                    "WholesaleOffer"),
            "com.yifulu.market.api.dto.ReadResponses",
            Set.of(
                    "AfterSalesLinePool",
                    "AfterSalesPools",
                    "AuditEntry",
                    "DispatchLine",
                    "FulfillmentDispatch",
                    "InboxEntry",
                    "Invoice",
                    "InvoiceDocument",
                    "LoginResult",
                    "OutboxEvent",
                    "Prepay",
                    "ReviewRecord",
                    "TrackingEvent",
                    "TrackingResult",
                    "WaybillResult"));

    /** Frozen legacy top-level classes in com.yifulu.market.api.dto exempt from RequestDTO/ResponseDTO suffix. */
    private static final Set<String> FROZEN_LEGACY_API_DTO_CLASSES = Set.of(
            "com.yifulu.market.api.dto.HttpData",
            "com.yifulu.market.api.dto.CommandRequests",
            "com.yifulu.market.api.dto.DedicatedRequests",
            "com.yifulu.market.api.dto.ScalarRequests",
            "com.yifulu.market.api.dto.CommandResponses",
            "com.yifulu.market.api.dto.ReadResponses",
            "com.yifulu.market.api.dto.RecordLegacyStocktake",
            "com.yifulu.market.api.dto.VerifyLegacyFulfillment",
            "com.yifulu.market.api.dto.VerifyLegacyRestockUnit");

    /** Frozen legacy nested aggregates (all domain aggregates are now top-level classes). */
    private static final Set<String> FROZEN_LEGACY_NESTED_AGGREGATES = Set.of();

    /**
     * Frozen legacy aggregates currently declaring more than 12 non-header bare scalar (primitive/String) fields.
     *
     * <p>Each entry ratchets the exact current bare-scalar ceiling so legacy aggregates cannot silently
     * accumulate new primitive sprawl, while cohesive Value Objects / domain enums / collections are never penalized.
     */
    private static final Map<String, Integer> FROZEN_SCALAR_HEAVY_AGGREGATE_CEILINGS = Map.of(
            "com.yifulu.market.domain.fulfillment.model.aggregate.Shipment", 13,
            "com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync", 15,
            "com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest", 20,
            "com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer", 13);

    /** Legacy case classes still exposing public instance fields. */
    private static final Set<String> FROZEN_PUBLIC_FIELD_CASE_CLASSES = Set.of(
            "com.yifulu.market.cases.CaseSupport");

    /** Single-transaction authoritative CommandKernel implementation allowed to persist CommandReceipt. */
    private static final String AUTHORITATIVE_RECEIPT_KERNEL_CLASS = "com.yifulu.market.cases.DefaultCommandKernel";

    /**
     * Documented two-phase intent->external-carrier->fact receipt protocol (WaybillPending -> WaybillResult).
     * Scoped strictly to LogisticsQueryCases.issueWaybill (and its synthetic lambdas), never arbitrary methods.
     */
    private static final Map<String, String> TWO_PHASE_RECEIPT_METHOD_ALLOWLIST = Map.of(
            "com.yifulu.market.cases.LogisticsQueryCases", "issueWaybill");

    /** Rule 1: Legacy mega-containers must never gain new nested/member types. */
    @ArchTest
    static final ArchRule legacy_container_classes_do_not_gain_new_nested_types = legacyContainerNestedTypesRule(
            FROZEN_CONTAINER_NESTED_ALLOWLISTS);

    /** Rule 2: New top-level classes in com.yifulu.market.api.dto must end with RequestDTO or ResponseDTO. */
    @ArchTest
    static final ArchRule new_api_dto_top_level_classes_use_request_or_response_dto_suffix = classes()
            .that()
            .resideInAPackage("com.yifulu.market.api.dto..")
            .and()
            .areTopLevelClasses()
            .should(endWithRequestOrResponseDtoUnlessAllowlisted(FROZEN_LEGACY_API_DTO_CLASSES));

    /** Rule 3: New concrete Aggregate implementations must be top-level classes in their own files. */
    @ArchTest
    static final ArchRule new_aggregates_are_top_level_classes = classes()
            .that(concreteAggregate())
            .should(beTopLevelClassUnlessAllowlisted(FROZEN_LEGACY_NESTED_AGGREGATES));

    /** Rule 4: Concrete Aggregates stay within the non-header bare-scalar budget (encouraging VO cohesion). */
    @ArchTest
    static final ArchRule new_aggregates_stay_within_cohesive_field_budget = classes()
            .that(concreteAggregate())
            .should(declareAtMostNonHeaderScalarFields(MAX_NON_HEADER_SCALAR_FIELDS,
                    FROZEN_SCALAR_HEAVY_AGGREGATE_CEILINGS));

    /** Rule 5: Case classes other than legacy CaseSupport must not declare public non-static fields. */
    @ArchTest
    static final ArchRule case_classes_other_than_legacy_case_support_do_not_expose_public_instance_fields = classes()
            .that()
            .resideInAPackage("com.yifulu.market.cases..")
            .should(notDeclarePublicInstanceFieldsUnlessAllowlisted(FROZEN_PUBLIC_FIELD_CASE_CLASSES));

    /** Rule 6 (GUARD-05): Prevent a second ad-hoc CommandReceipt writer outside CaseSupport (and issueWaybill's two-phase protocol). */
    @ArchTest
    static final ArchRule only_case_support_creates_command_receipts = commandReceiptCreationRule(
            AUTHORITATIVE_RECEIPT_KERNEL_CLASS, TWO_PHASE_RECEIPT_METHOD_ALLOWLIST);

    /** Rule 7: Concrete Repository implementations must explicitly declare findForUpdate(Class, String). */
    @ArchTest
    static final ArchRule concrete_repositories_explicitly_declare_find_for_update = classes()
            .that(concreteRepository())
            .should(explicitlyDeclareFindForUpdate());

    /** Forbidden caller-identity field names on HTTP request DTOs (acting identity comes solely from Bearer Session). */
    private static final Set<String> FORBIDDEN_REQUEST_IDENTITY_FIELDS = Set.of(
            "actorId",
            "tenantId",
            "actingAccountId",
            "callerRole",
            "callerRoles",
            "isAdmin",
            "superAdmin");

    /** Rule 8 (GUARD-27): HTTP request DTOs must never accept caller identity or spoofable authority fields. */
    @ArchTest
    static final ArchRule request_dtos_do_not_accept_caller_identity_fields = requestDtoIdentityRule(
            FORBIDDEN_REQUEST_IDENTITY_FIELDS);

    static ArchRule requestDtoIdentityRule(Set<String> forbiddenFieldNames) {
        return classes()
                .that(httpRequestDto())
                .should(notDeclareCallerIdentityFields(forbiddenFieldNames));
    }

    static ArchRule commandReceiptCreationRule(
            String kernelClassName, Map<String, String> twoPhaseMethodAllowlist) {
        return classes().should(notConstructCommandReceiptOutsideKernel(kernelClassName, twoPhaseMethodAllowlist));
    }

    static ArchRule legacyContainerNestedTypesRule(Map<String, Set<String>> frozenContainers) {
        return classes()
                .that(enclosedByAny(frozenContainers.keySet()))
                .should(beAllowlistedNestedType(frozenContainers));
    }

    private static DescribedPredicate<JavaClass> enclosedByAny(Set<String> frozenContainerNames) {
        return new DescribedPredicate<>("be a non-synthetic class nested inside a frozen legacy container") {
            @Override
            public boolean test(JavaClass javaClass) {
                return !javaClass.getModifiers().contains(JavaModifier.SYNTHETIC)
                        && findFrozenContainer(javaClass, frozenContainerNames).isPresent();
            }
        };
    }

    private static ArchCondition<JavaClass> beAllowlistedNestedType(Map<String, Set<String>> frozenContainers) {
        return new ArchCondition<>("be present in its frozen legacy container nested-type allowlist") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                String containerName = findFrozenContainer(item, frozenContainers.keySet()).orElseThrow();
                String relativeNestedName = relativeNestedName(containerName, item);
                Set<String> allowed = frozenContainers.getOrDefault(containerName, Set.of());
                if (!allowed.contains(relativeNestedName)) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Frozen legacy container " + containerName
                                    + " must not gain new nested type '" + relativeNestedName
                                    + "' (" + item.getName() + "); create a dedicated top-level class instead"));
                }
            }
        };
    }

    private static Optional<String> findFrozenContainer(JavaClass javaClass, Set<String> frozenContainerNames) {
        Optional<JavaClass> enclosing = javaClass.getEnclosingClass();
        while (enclosing.isPresent()) {
            JavaClass current = enclosing.get();
            if (frozenContainerNames.contains(current.getName())) {
                return Optional.of(current.getName());
            }
            enclosing = current.getEnclosingClass();
        }
        return Optional.empty();
    }

    private static String relativeNestedName(String containerName, JavaClass nestedClass) {
        String prefix = containerName + "$";
        String binaryName = nestedClass.getName();
        return binaryName.startsWith(prefix) ? binaryName.substring(prefix.length()) : nestedClass.getSimpleName();
    }

    private static ArchCondition<JavaClass> endWithRequestOrResponseDtoUnlessAllowlisted(Set<String> legacyAllowlist) {
        return new ArchCondition<>(
                "have simple name ending with 'RequestDTO' or 'ResponseDTO' unless in frozen legacy allowlist") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                if (legacyAllowlist.contains(item.getName())) {
                    return;
                }
                String simpleName = item.getSimpleName();
                if (!simpleName.endsWith("RequestDTO") && !simpleName.endsWith("ResponseDTO")) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Top-level API DTO " + item.getName()
                                    + " must end with 'RequestDTO' or 'ResponseDTO'"));
                }
            }
        };
    }

    private static DescribedPredicate<JavaClass> concreteAggregate() {
        return new DescribedPredicate<>("be a concrete Aggregate implementation") {
            @Override
            public boolean test(JavaClass javaClass) {
                return javaClass.isAssignableTo(Aggregate.class)
                        && !javaClass.isInterface()
                        && !javaClass.getModifiers().contains(JavaModifier.ABSTRACT);
            }
        };
    }

    private static ArchCondition<JavaClass> beTopLevelClassUnlessAllowlisted(Set<String> legacyNestedAllowlist) {
        return new ArchCondition<>("be a top-level class unless in frozen legacy nested-aggregate allowlist") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                if (legacyNestedAllowlist.contains(item.getName())) {
                    return;
                }
                if (!item.isTopLevelClass()) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Aggregate " + item.getName()
                                    + " must be declared as a top-level class in its own file"));
                }
            }
        };
    }

    private static ArchCondition<JavaClass> declareAtMostNonHeaderScalarFields(
            int defaultMaxScalars, Map<String, Integer> frozenLegacyCeilings) {
        return new ArchCondition<>(
                "declare at most " + defaultMaxScalars
                        + " non-header bare scalar fields (or stay within ratcheted legacy ceiling)") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                int budget = frozenLegacyCeilings.getOrDefault(item.getName(), defaultMaxScalars);
                long bareScalarCount = item.getFields().stream()
                        .filter(field -> !field.getModifiers().contains(JavaModifier.STATIC)
                                && !field.getModifiers().contains(JavaModifier.SYNTHETIC))
                        .filter(field -> !AGGREGATE_HEADER_FIELD_NAMES.contains(field.getName()))
                        .filter(field -> BARE_SCALAR_TYPE_NAMES.contains(field.getRawType().getName()))
                        .count();
                if (bareScalarCount > budget) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Aggregate " + item.getName() + " declares " + bareScalarCount
                                    + " non-header bare scalar fields (budget <= " + budget
                                    + "); group related primitive/String attributes into cohesive Value Objects"));
                }
            }
        };
    }

    private static ArchCondition<JavaClass> notDeclarePublicInstanceFieldsUnlessAllowlisted(
            Set<String> legacyAllowlist) {
        return new ArchCondition<>(
                "not declare public non-static fields unless in frozen legacy allowlist") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                if (legacyAllowlist.contains(item.getName())) {
                    return;
                }
                for (JavaField field : item.getFields()) {
                    Set<JavaModifier> modifiers = field.getModifiers();
                    if (modifiers.contains(JavaModifier.PUBLIC)
                            && !modifiers.contains(JavaModifier.STATIC)
                            && !modifiers.contains(JavaModifier.SYNTHETIC)) {
                        events.add(SimpleConditionEvent.violated(item,
                                "Case class " + item.getName() + " must not expose public instance field '"
                                        + field.getName() + "'"));
                    }
                }
            }
        };
    }

    private static ArchCondition<JavaClass> notConstructCommandReceiptOutsideKernel(
            String kernelClassName, Map<String, String> twoPhaseMethodAllowlist) {
        return new ArchCondition<>(
                "not construct CommandReceipt outside authoritative CaseSupport CommandKernel") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                for (JavaConstructorCall call : item.getConstructorCallsFromSelf()) {
                    if (call.getTargetOwner().isEquivalentTo(CommandReceipt.class)
                            && !isAllowedCommandReceiptOrigin(
                                    item, call.getOrigin().getName(), kernelClassName, twoPhaseMethodAllowlist)) {
                        events.add(SimpleConditionEvent.violated(item,
                                "Class " + item.getName() + " directly instantiates CommandReceipt in "
                                        + call.getOrigin().getFullName()
                                        + "; route command idempotency through CaseSupport / CommandKernel"));
                    }
                }
                for (JavaConstructorReference ref : item.getConstructorReferencesFromSelf()) {
                    if (ref.getTargetOwner().isEquivalentTo(CommandReceipt.class)
                            && !isAllowedCommandReceiptOrigin(
                                    item, ref.getOrigin().getName(), kernelClassName, twoPhaseMethodAllowlist)) {
                        events.add(SimpleConditionEvent.violated(item,
                                "Class " + item.getName() + " references CommandReceipt::new in "
                                        + ref.getOrigin().getFullName()
                                        + "; route command idempotency through CaseSupport / CommandKernel"));
                    }
                }
            }
        };
    }

    private static boolean isAllowedCommandReceiptOrigin(
            JavaClass originOwner,
            String originMethodName,
            String kernelClassName,
            Map<String, String> twoPhaseMethodAllowlist) {
        if (originOwner.getName().equals(kernelClassName)) {
            return true;
        }
        String allowedMethod = twoPhaseMethodAllowlist.get(originOwner.getName());
        return allowedMethod != null
                && (originMethodName.equals(allowedMethod)
                        || originMethodName.startsWith("lambda$" + allowedMethod + "$"));
    }

    private static DescribedPredicate<JavaClass> concreteRepository() {
        return new DescribedPredicate<>("be a non-abstract Repository implementation") {
            @Override
            public boolean test(JavaClass javaClass) {
                return javaClass.isAssignableTo(Repository.class)
                        && !javaClass.isInterface()
                        && !javaClass.getModifiers().contains(JavaModifier.ABSTRACT);
            }
        };
    }

    private static ArchCondition<JavaClass> explicitlyDeclareFindForUpdate() {
        return new ArchCondition<>("explicitly declare non-abstract findForUpdate(Class, String)") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                boolean declared = item.getMethods().stream()
                        .filter(method -> "findForUpdate".equals(method.getName()))
                        .filter(method -> !method.getModifiers().contains(JavaModifier.ABSTRACT)
                                && !method.getModifiers().contains(JavaModifier.BRIDGE)
                                && !method.getModifiers().contains(JavaModifier.SYNTHETIC))
                        .anyMatch(method -> {
                            List<JavaClass> params = method.getRawParameterTypes();
                            return params.size() == 2
                                    && params.get(0).isEquivalentTo(Class.class)
                                    && params.get(1).isEquivalentTo(String.class)
                                    && method.getRawReturnType().isEquivalentTo(Optional.class);
                        });
                if (!declared) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Concrete Repository " + item.getName()
                                    + " must explicitly declare findForUpdate(Class, String) instead of inheriting a base/default fallback that could silently drop pessimistic locking"));
                }
            }
        };
    }

    // ---- Negative falsification tests (test-only fixtures, excluded from production bytecode) ----

    private static DescribedPredicate<JavaClass> httpRequestDto() {
        return new DescribedPredicate<>("be an HTTP request DTO under com.yifulu.market.api.dto") {
            @Override
            public boolean test(JavaClass javaClass) {
                if (javaClass.getModifiers().contains(JavaModifier.SYNTHETIC) || javaClass.isInterface()) {
                    return false;
                }
                if (!javaClass.getPackageName().startsWith("com.yifulu.market.api.dto")) {
                    return false;
                }
                String name = javaClass.getName();
                if (name.equals("com.yifulu.market.api.dto.HttpData")
                        || name.startsWith("com.yifulu.market.api.dto.CommandResponses")
                        || name.startsWith("com.yifulu.market.api.dto.ReadResponses")
                        || javaClass.getSimpleName().endsWith("ResponseDTO")) {
                    return false;
                }
                return true;
            }
        };
    }

    private static ArchCondition<JavaClass> notDeclareCallerIdentityFields(Set<String> forbiddenFieldNames) {
        return new ArchCondition<>("not declare spoofable caller identity fields " + forbiddenFieldNames) {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                for (JavaField field : item.getFields()) {
                    if (field.getModifiers().contains(JavaModifier.STATIC)
                            || field.getModifiers().contains(JavaModifier.SYNTHETIC)) {
                        continue;
                    }
                    if (forbiddenFieldNames.contains(field.getName())) {
                        events.add(SimpleConditionEvent.violated(
                                field,
                                item.getName()
                                        + " declares forbidden request identity field '"
                                        + field.getName()
                                        + "' (acting identity must come from Bearer Session, never request body)"));
                    }
                }
            }
        };
    }

    @Test
    void legacyContainerRuleRejectsNewNestedTypesAndAllowsShrinking() {
        JavaClasses expandedFixture = new ClassFileImporter().importClasses(
                FakeLegacyContainer.class,
                FakeLegacyContainer.AllowedNested.class,
                FakeLegacyContainer.UnexpectedNewNested.class);
        Map<String, Set<String>> allowlist = Map.of(
                FakeLegacyContainer.class.getName(),
                Set.of("AllowedNested", "PreviouslyRemovedLegacyNested"));

        AssertionError directViolation = assertThrows(AssertionError.class,
                () -> legacyContainerNestedTypesRule(allowlist).check(expandedFixture));
        assertTrue(directViolation.getMessage().contains("UnexpectedNewNested"));

        JavaClasses deeperNestedFixture = new ClassFileImporter().importClasses(
                FakeLegacyContainer.class,
                FakeLegacyContainer.AllowedNested.class,
                FakeLegacyContainer.AllowedNested.SneakyDeeperNested.class);
        AssertionError deeperViolation = assertThrows(AssertionError.class,
                () -> legacyContainerNestedTypesRule(allowlist).check(deeperNestedFixture));
        assertTrue(deeperViolation.getMessage().contains("AllowedNested$SneakyDeeperNested"));

        JavaClasses shrunkFixture = new ClassFileImporter().importClasses(
                FakeLegacyContainer.class,
                FakeLegacyContainer.AllowedNested.class);
        legacyContainerNestedTypesRule(allowlist).check(shrunkFixture);
    }

    @Test
    void apiDtoSuffixRuleRejectsNonStandardNameAndAllowsStandardOrLegacyNames() {
        JavaClasses mixedFixture = new ClassFileImporter().importClasses(
                SampleRequestDTO.class,
                SampleResponseDTO.class,
                InvalidApiPayload.class);
        ArchRule strictConditionRule = classes()
                .should(endWithRequestOrResponseDtoUnlessAllowlisted(Set.of()));

        AssertionError violation = assertThrows(AssertionError.class,
                () -> strictConditionRule.check(mixedFixture));
        assertTrue(violation.getMessage().contains("InvalidApiPayload"));

        classes()
                .should(endWithRequestOrResponseDtoUnlessAllowlisted(Set.of(InvalidApiPayload.class.getName())))
                .check(mixedFixture);
    }

    @Test
    void aggregateTopLevelRuleRejectsNewNestedAggregateAndAllowsTopLevelOrAllowlisted() {
        JavaClasses nestedFixture = new ClassFileImporter().importClasses(NestedBadAggregate.class);

        AssertionError violation = assertThrows(AssertionError.class,
                () -> new_aggregates_are_top_level_classes.check(nestedFixture));
        assertTrue(violation.getMessage().contains("NestedBadAggregate"));

        JavaClasses topLevelFixture = new ClassFileImporter().importClasses(Cart.class);
        new_aggregates_are_top_level_classes.check(topLevelFixture);

        classes()
                .that(concreteAggregate())
                .should(beTopLevelClassUnlessAllowlisted(Set.of(NestedBadAggregate.class.getName())))
                .check(nestedFixture);
    }

    @Test
    void aggregateFieldBudgetRuleRejectsBareScalarSprawlAllowsCohesiveVosAndRatchetsLegacyCeiling() {
        JavaClasses bloatedFixture = new ClassFileImporter().importClasses(BloatedAggregate.class);

        AssertionError violation = assertThrows(AssertionError.class,
                () -> new_aggregates_stay_within_cohesive_field_budget.check(bloatedFixture));
        assertTrue(violation.getMessage().contains("BloatedAggregate"));
        assertTrue(violation.getMessage().contains("13"));

        // CohesiveAggregate has 16 total instance fields (5 Aggregate headers + 7 bare scalars + 4 VOs) -> allowed.
        JavaClasses cohesiveFixture = new ClassFileImporter().importClasses(CohesiveAggregate.class);
        new_aggregates_stay_within_cohesive_field_budget.check(cohesiveFixture);

        // Frozen legacy ceiling allows exact match (13) and rejects growth beyond frozen ceiling (12).
        classes().that(concreteAggregate())
                .should(declareAtMostNonHeaderScalarFields(
                        MAX_NON_HEADER_SCALAR_FIELDS, Map.of(BloatedAggregate.class.getName(), 13)))
                .check(bloatedFixture);
        assertThrows(AssertionError.class, () -> classes().that(concreteAggregate())
                .should(declareAtMostNonHeaderScalarFields(
                        MAX_NON_HEADER_SCALAR_FIELDS, Map.of(BloatedAggregate.class.getName(), 12)))
                .check(bloatedFixture));
    }

    @Test
    void casePublicInstanceFieldRuleRejectsPublicNonStaticFieldAndAllowsStaticConstants() {
        JavaClasses violatingCase = new ClassFileImporter().importClasses(CaseWithPublicInstanceField.class);
        ArchRule strictCaseRule = classes()
                .should(notDeclarePublicInstanceFieldsUnlessAllowlisted(Set.of()));

        AssertionError violation = assertThrows(AssertionError.class,
                () -> strictCaseRule.check(violatingCase));
        assertTrue(violation.getMessage().contains("leakedDependency"));

        JavaClasses cleanCase = new ClassFileImporter().importClasses(CleanCaseWithPrivateFieldAndStaticConstant.class);
        strictCaseRule.check(cleanCase);

        classes()
                .should(notDeclarePublicInstanceFieldsUnlessAllowlisted(
                        Set.of(CaseWithPublicInstanceField.class.getName())))
                .check(violatingCase);
    }

    @Test
    void commandReceiptRuleRejectsUnauthorizedConstructorCallAndMethodRefWhileAllowingKernel() {
        JavaClasses unauthorizedCallFixture = new ClassFileImporter().importClasses(
                UnauthorizedCommandReceiptWriter.class);
        AssertionError directViolation = assertThrows(AssertionError.class,
                () -> only_case_support_creates_command_receipts.check(unauthorizedCallFixture));
        assertTrue(directViolation.getMessage().contains("UnauthorizedCommandReceiptWriter"));

        JavaClasses unauthorizedMethodRefFixture = new ClassFileImporter().importClasses(
                UnauthorizedCommandReceiptMethodRefWriter.class);
        AssertionError refViolation = assertThrows(AssertionError.class,
                () -> only_case_support_creates_command_receipts.check(unauthorizedMethodRefFixture));
        assertTrue(refViolation.getMessage().contains("UnauthorizedCommandReceiptMethodRefWriter"));

        JavaClasses wrongMethodInTwoPhaseClass = new ClassFileImporter().importClasses(
                TwoPhaseClassCallingReceiptInWrongMethod.class);
        ArchRule scopedTwoPhaseRule = commandReceiptCreationRule(
                AUTHORITATIVE_RECEIPT_KERNEL_CLASS,
                Map.of(TwoPhaseClassCallingReceiptInWrongMethod.class.getName(), "issueWaybill"));
        AssertionError wrongMethodViolation = assertThrows(AssertionError.class,
                () -> scopedTwoPhaseRule.check(wrongMethodInTwoPhaseClass));
        assertTrue(wrongMethodViolation.getMessage().contains("unapprovedHelper"));

        JavaClasses authoritativeFixture = new ClassFileImporter().importClasses(
                DefaultCommandKernel.class,
                LogisticsQueryCases.class);
        only_case_support_creates_command_receipts.check(authoritativeFixture);
    }

    @Test
    void concreteRepositoryRuleRejectsInheritedFallbackAndAllowsExplicitLockDeclaration() {
        JavaClasses violatingFixture = new ClassFileImporter().importClasses(
                BaseRepositoryWithFallbackFindForUpdate.class,
                ConcreteRepoInheritingFallbackLock.class);
        AssertionError violation = assertThrows(AssertionError.class,
                () -> concrete_repositories_explicitly_declare_find_for_update.check(violatingFixture));
        assertTrue(violation.getMessage().contains("ConcreteRepoInheritingFallbackLock"));

        JavaClasses compliantFixture = new ClassFileImporter().importClasses(
                BaseRepositoryWithFallbackFindForUpdate.class,
                ConcreteRepoWithExplicitFindForUpdate.class);
        concrete_repositories_explicitly_declare_find_for_update.check(compliantFixture);
    }

    @Test
    void requestDtoIdentityRuleRejectsCallerIdentityFieldsAndAllowsCleanRequestDto() {
        ArchRule scopedIdentityRule = classes()
                .should(notDeclareCallerIdentityFields(FORBIDDEN_REQUEST_IDENTITY_FIELDS));

        JavaClasses spoofedFixture = new ClassFileImporter().importClasses(SpoofedIdentityRequestDTO.class);
        AssertionError violation = assertThrows(AssertionError.class, () -> scopedIdentityRule.check(spoofedFixture));
        assertTrue(violation.getMessage().contains("actorId"));
        assertTrue(violation.getMessage().contains("tenantId"));

        JavaClasses cleanFixture = new ClassFileImporter().importClasses(SampleRequestDTO.class);
        scopedIdentityRule.check(cleanFixture);
    }

    private record SpoofedIdentityRequestDTO(String orderId, String actorId, String tenantId) {}

    private static final class FakeLegacyContainer {
        private FakeLegacyContainer() {
        }

        private record AllowedNested(String id) {
            private record SneakyDeeperNested(String note) {}
        }

        private record UnexpectedNewNested(String id) {}
    }

    private record SampleRequestDTO(String id) {}

    private record SampleResponseDTO(String id) {}

    private record InvalidApiPayload(String id) {}

    private record NestedBadAggregate(String id, long version) implements Aggregate {}

    private record SampleValueObject(String code, long amountCents) {}

    private record BloatedAggregate(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String state,
            String scalar01,
            String scalar02,
            String scalar03,
            String scalar04,
            String scalar05,
            String scalar06,
            String scalar07,
            String scalar08,
            String scalar09,
            String scalar10,
            String scalar11,
            String scalar12,
            long scalar13) implements Aggregate {}

    private record CohesiveAggregate(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String state,
            String scalar01,
            String scalar02,
            String scalar03,
            String scalar04,
            String scalar05,
            String scalar06,
            long scalar07,
            SampleValueObject vo01,
            SampleValueObject vo02,
            SampleValueObject vo03,
            java.time.Instant createdAt) implements Aggregate {
        public static final String IGNORED_STATIC_CONSTANT = "STATIC_DOES_NOT_COUNT";
    }

    private static final class CaseWithPublicInstanceField {
        public final String leakedDependency = "forbidden";
    }

    private static final class CleanCaseWithPrivateFieldAndStaticConstant {
        public static final String ALLOWED_CONSTANT = "constant";
        private final String encapsulatedDependency = "ok";

        @SuppressWarnings("unused")
        String dependency() {
            return encapsulatedDependency;
        }
    }

    private static final class UnauthorizedCommandReceiptWriter {
        CommandReceipt bypassKernel() {
            return new CommandReceipt(
                    "rcp_rogue", 0L, "u_1", "OrderPlace", "fp_1", "TradeOrder", "{}", Instant.EPOCH);
        }
    }

    @FunctionalInterface
    private interface ReceiptFactory {
        CommandReceipt create(
                String id,
                long version,
                String ownerId,
                String command,
                String fingerprint,
                String resultType,
                String resultJson,
                Instant createdAt);
    }

    private static final class UnauthorizedCommandReceiptMethodRefWriter {
        ReceiptFactory bypassViaMethodReference() {
            return CommandReceipt::new;
        }
    }

    private static final class TwoPhaseClassCallingReceiptInWrongMethod {
        CommandReceipt unapprovedHelper() {
            return new CommandReceipt(
                    "rcp_wrong_method", 0L, "u_1", "IssueWaybill", "fp_1", "WaybillPending", "{}", Instant.EPOCH);
        }
    }

    private abstract static class BaseRepositoryWithFallbackFindForUpdate implements Repository {
        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            return Optional.empty();
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Query query) {
            return List.of();
        }

        @Override
        public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
            return find(type, id);
        }

        @Override
        public void save(Aggregate aggregate, long expectedVersion) {
        }

        @Override
        public void claim(String namespace, String key, String ownerId) {
        }
    }

    private static final class ConcreteRepoInheritingFallbackLock extends BaseRepositoryWithFallbackFindForUpdate {
    }

    private static final class ConcreteRepoWithExplicitFindForUpdate extends BaseRepositoryWithFallbackFindForUpdate {
        @Override
        public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
            return Optional.empty();
        }
    }
}
