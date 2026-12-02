package com.yifulu.market;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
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
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.shared.Aggregate;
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
    private static final int MAX_COHESIVE_AGGREGATE_FIELDS = 12;

    /** Frozen nested-member allowlists for legacy mega-container classes. */
    private static final Map<String, Set<String>> FROZEN_CONTAINER_NESTED_ALLOWLISTS = Map.of(
            "com.yifulu.market.domain.operations.model.aggregate.Records",
            Set.of(
                    "Appointment",
                    "AuditEntry",
                    "CommandReceipt",
                    "Evidence",
                    "InboxEntry",
                    "OutboxEvent",
                    "Reconciliation",
                    "ReviewRecord"),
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

    /** Frozen legacy nested aggregates declared inside Records. */
    private static final Set<String> FROZEN_LEGACY_NESTED_AGGREGATES = Set.of(
            "com.yifulu.market.domain.operations.model.aggregate.Records$Appointment",
            "com.yifulu.market.domain.operations.model.aggregate.Records$AuditEntry",
            "com.yifulu.market.domain.operations.model.aggregate.Records$CommandReceipt",
            "com.yifulu.market.domain.operations.model.aggregate.Records$Evidence",
            "com.yifulu.market.domain.operations.model.aggregate.Records$InboxEntry",
            "com.yifulu.market.domain.operations.model.aggregate.Records$OutboxEvent",
            "com.yifulu.market.domain.operations.model.aggregate.Records$Reconciliation",
            "com.yifulu.market.domain.operations.model.aggregate.Records$ReviewRecord");

    /** Frozen legacy aggregates currently declaring more than 12 non-static instance fields. */
    private static final Set<String> FROZEN_WIDE_AGGREGATES = Set.of(
            "com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase",
            "com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot",
            "com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch",
            "com.yifulu.market.domain.fulfillment.model.aggregate.Shipment",
            "com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync",
            "com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile",
            "com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest",
            "com.yifulu.market.domain.operations.model.aggregate.Records$OutboxEvent",
            "com.yifulu.market.domain.operations.model.aggregate.Records$Reconciliation",
            "com.yifulu.market.domain.payment.model.aggregate.PaymentOrder",
            "com.yifulu.market.domain.payment.model.aggregate.RefundOrder",
            "com.yifulu.market.domain.quotation.model.aggregate.Quotation",
            "com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote",
            "com.yifulu.market.domain.trade.model.aggregate.TradeOrder",
            "com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer");

    /** Legacy case classes still exposing public instance fields. */
    private static final Set<String> FROZEN_PUBLIC_FIELD_CASE_CLASSES = Set.of(
            "com.yifulu.market.cases.CaseSupport");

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

    /** Rule 4: New concrete Aggregate implementations must stay within the 12-field cohesion budget. */
    @ArchTest
    static final ArchRule new_aggregates_stay_within_cohesive_field_budget = classes()
            .that(concreteAggregate())
            .should(declareAtMostInstanceFieldsUnlessAllowlisted(MAX_COHESIVE_AGGREGATE_FIELDS,
                    FROZEN_WIDE_AGGREGATES));

    /** Rule 5: Case classes other than legacy CaseSupport must not declare public non-static fields. */
    @ArchTest
    static final ArchRule case_classes_other_than_legacy_case_support_do_not_expose_public_instance_fields = classes()
            .that()
            .resideInAPackage("com.yifulu.market.cases..")
            .should(notDeclarePublicInstanceFieldsUnlessAllowlisted(FROZEN_PUBLIC_FIELD_CASE_CLASSES));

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

    private static ArchCondition<JavaClass> declareAtMostInstanceFieldsUnlessAllowlisted(
            int maxFields, Set<String> wideAggregateAllowlist) {
        return new ArchCondition<>(
                "declare at most " + maxFields + " non-static fields unless in frozen wide-aggregate allowlist") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                if (wideAggregateAllowlist.contains(item.getName())) {
                    return;
                }
                long instanceFieldCount = item.getFields().stream()
                        .filter(field -> !field.getModifiers().contains(JavaModifier.STATIC)
                                && !field.getModifiers().contains(JavaModifier.SYNTHETIC))
                        .count();
                if (instanceFieldCount > maxFields) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Aggregate " + item.getName() + " declares " + instanceFieldCount
                                    + " non-static instance fields (budget <= " + maxFields
                                    + "); group related attributes into cohesive Value Objects"));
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

    // ---- Negative falsification tests (test-only fixtures, excluded from production bytecode) ----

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
    void aggregateFieldBudgetRuleRejectsMoreThanTwelveInstanceFieldsAndIgnoresStaticFields() {
        JavaClasses bloatedFixture = new ClassFileImporter().importClasses(BloatedAggregate.class);

        AssertionError violation = assertThrows(AssertionError.class,
                () -> new_aggregates_stay_within_cohesive_field_budget.check(bloatedFixture));
        assertTrue(violation.getMessage().contains("BloatedAggregate"));
        assertTrue(violation.getMessage().contains("13"));

        JavaClasses cohesiveFixture = new ClassFileImporter().importClasses(CohesiveAggregate.class);
        new_aggregates_stay_within_cohesive_field_budget.check(cohesiveFixture);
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

    private record BloatedAggregate(
            String id,
            long version,
            String field03,
            String field04,
            String field05,
            String field06,
            String field07,
            String field08,
            String field09,
            String field10,
            String field11,
            String field12,
            String field13) implements Aggregate {}

    private record CohesiveAggregate(
            String id,
            long version,
            String field03,
            String field04,
            String field05,
            String field06,
            String field07,
            String field08,
            String field09,
            String field10,
            String field11,
            String field12) implements Aggregate {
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
}
