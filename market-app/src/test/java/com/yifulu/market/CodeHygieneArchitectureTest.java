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
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisCommandReceiptRelationalRepository;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Architectural safety and security redline ArchUnit gates (without frozen legacy class-name allowlists):
 * <ul>
 *   <li>Concrete domain {@link Aggregate} types are top-level classes in their own files.</li>
 *   <li>GUARD-05: Only the authoritative {@link DefaultCommandKernel} (and documented two-phase
 *       {@code LogisticsQueryCases.issueWaybill}) may instantiate {@link CommandReceipt}.</li>
 *   <li>Concrete {@link Repository} implementations explicitly declare {@code findForUpdate(Class, String)}
 *       so pessimistic locking is never silently dropped.</li>
 *   <li>GUARD-27: HTTP request DTOs never accept spoofable caller identity or privilege fields.</li>
 * </ul>
 */
@AnalyzeClasses(packages = "com.yifulu.market", importOptions = ImportOption.DoNotIncludeTests.class)
class CodeHygieneArchitectureTest {
    /** Single-transaction authoritative CommandKernel implementation allowed to persist CommandReceipt. */
    private static final String AUTHORITATIVE_RECEIPT_KERNEL_CLASS = "com.yifulu.market.cases.shared.DefaultCommandKernel";

    /**
     * Documented two-phase intent->external-carrier->fact receipt protocol (WaybillPending -> WaybillResult).
     * Scoped strictly to LogisticsQueryCases.issueWaybill (and its synthetic lambdas), never arbitrary methods.
     */
    private static final Map<String, String> TWO_PHASE_RECEIPT_METHOD_ALLOWLIST = Map.of(
            "com.yifulu.market.cases.fulfillment.LogisticsQueryCases", "issueWaybill");

    /**
     * Read-only persistence row rehydration into {@link CommandReceipt}, replacing reflective constructor bypass
     * with an explicit compile-time call while keeping GUARD-05 closed to all command writers.
     */
    private static final Map<String, String> RECEIPT_REHYDRATION_METHOD_ALLOWLIST = Map.of(
            "com.yifulu.market.infrastructure.mybatis.operations.MyBatisCommandReceiptRelationalRepository",
            "toDomain");

    /** Forbidden caller-identity field names on HTTP request DTOs (acting identity comes solely from Bearer Session). */
    private static final Set<String> FORBIDDEN_REQUEST_IDENTITY_FIELDS = Set.of(
            "actorId",
            "tenantId",
            "actingAccountId",
            "callerRole",
            "callerRoles",
            "isAdmin",
            "superAdmin");

    /** Rule 1: Concrete Aggregate implementations must be top-level classes in their own files. */
    @ArchTest
    static final ArchRule new_aggregates_are_top_level_classes = classes()
            .that(concreteAggregate())
            .should(beTopLevelClass());

    /** Rule 2 (GUARD-05): Prevent a second ad-hoc CommandReceipt writer outside DefaultCommandKernel (and issueWaybill's two-phase protocol). */
    @ArchTest
    static final ArchRule only_case_support_creates_command_receipts = commandReceiptCreationRule(
            AUTHORITATIVE_RECEIPT_KERNEL_CLASS,
            TWO_PHASE_RECEIPT_METHOD_ALLOWLIST,
            RECEIPT_REHYDRATION_METHOD_ALLOWLIST);

    /** Rule 3: Concrete Repository implementations must explicitly declare findForUpdate(Class, String). */
    @ArchTest
    static final ArchRule concrete_repositories_explicitly_declare_find_for_update = classes()
            .that(concreteRepository())
            .should(explicitlyDeclareFindForUpdate());

    /** Rule 4 (GUARD-27): HTTP request DTOs must never accept caller identity or spoofable authority fields. */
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
        return commandReceiptCreationRule(kernelClassName, twoPhaseMethodAllowlist, Map.of());
    }

    static ArchRule commandReceiptCreationRule(
            String kernelClassName,
            Map<String, String> twoPhaseMethodAllowlist,
            Map<String, String> rehydrationMethodAllowlist) {
        return classes().should(notConstructCommandReceiptOutsideKernel(
                kernelClassName, twoPhaseMethodAllowlist, rehydrationMethodAllowlist));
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

    private static ArchCondition<JavaClass> beTopLevelClass() {
        return new ArchCondition<>("be a top-level class") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                if (!item.isTopLevelClass()) {
                    events.add(SimpleConditionEvent.violated(item,
                            "Aggregate " + item.getName()
                                    + " must be declared as a top-level class in its own file"));
                }
            }
        };
    }

    private static ArchCondition<JavaClass> notConstructCommandReceiptOutsideKernel(
            String kernelClassName,
            Map<String, String> twoPhaseMethodAllowlist,
            Map<String, String> rehydrationMethodAllowlist) {
        return new ArchCondition<>(
                "not construct CommandReceipt outside authoritative DefaultCommandKernel") {
            @Override
            public void check(JavaClass item, ConditionEvents events) {
                for (JavaConstructorCall call : item.getConstructorCallsFromSelf()) {
                    if (call.getTargetOwner().isEquivalentTo(CommandReceipt.class)
                            && !isAllowedCommandReceiptOrigin(
                                    item, call.getOrigin().getName(), kernelClassName, twoPhaseMethodAllowlist,
                                    rehydrationMethodAllowlist)) {
                        events.add(SimpleConditionEvent.violated(item,
                                "Class " + item.getName() + " directly instantiates CommandReceipt in "
                                        + call.getOrigin().getFullName()
                                        + "; route command idempotency through CommandKernel"));
                    }
                }
                for (JavaConstructorReference ref : item.getConstructorReferencesFromSelf()) {
                    if (ref.getTargetOwner().isEquivalentTo(CommandReceipt.class)
                            && !isAllowedCommandReceiptOrigin(
                                    item, ref.getOrigin().getName(), kernelClassName, twoPhaseMethodAllowlist,
                                    rehydrationMethodAllowlist)) {
                        events.add(SimpleConditionEvent.violated(item,
                                "Class " + item.getName() + " references CommandReceipt::new in "
                                        + ref.getOrigin().getFullName()
                                        + "; route command idempotency through CommandKernel"));
                    }
                }
            }
        };
    }

    private static boolean isAllowedCommandReceiptOrigin(
            JavaClass originOwner,
            String originMethodName,
            String kernelClassName,
            Map<String, String> twoPhaseMethodAllowlist,
            Map<String, String> rehydrationMethodAllowlist) {
        if (originOwner.getName().equals(kernelClassName)) {
            return true;
        }
        String allowedRehydration = rehydrationMethodAllowlist.get(originOwner.getName());
        if (allowedRehydration != null && originMethodName.equals(allowedRehydration)) {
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

    private static DescribedPredicate<JavaClass> httpRequestDto() {
        return new DescribedPredicate<>("be an HTTP request DTO under com.yifulu.market.api.dto") {
            @Override
            public boolean test(JavaClass javaClass) {
                if (javaClass.getModifiers().contains(JavaModifier.SYNTHETIC)
                        || javaClass.isInterface()
                        || javaClass.isEnum()) {
                    return false;
                }
                if (!javaClass.getPackageName().startsWith("com.yifulu.market.api.dto")) {
                    return false;
                }
                String simpleName = javaClass.getSimpleName();
                if (simpleName.equals("HttpData") || simpleName.endsWith("ResponseDTO")) {
                    return false;
                }
                if (javaClass.getEnclosingClass()
                        .map(enclosing -> enclosing.getSimpleName().endsWith("ResponseDTO"))
                        .orElse(false)) {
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

    // ---- Negative falsification tests (test-only fixtures, excluded from production bytecode) ----

    @Test
    void aggregateTopLevelRuleRejectsNewNestedAggregateAndAllowsTopLevel() {
        JavaClasses nestedFixture = new ClassFileImporter().importClasses(NestedBadAggregate.class);

        AssertionError violation = assertThrows(AssertionError.class,
                () -> new_aggregates_are_top_level_classes.check(nestedFixture));
        assertTrue(violation.getMessage().contains("NestedBadAggregate"));

        JavaClasses topLevelFixture = new ClassFileImporter().importClasses(Cart.class);
        new_aggregates_are_top_level_classes.check(topLevelFixture);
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
                LogisticsQueryCases.class,
                MyBatisCommandReceiptRelationalRepository.class);
        only_case_support_creates_command_receipts.check(authoritativeFixture);

        JavaClasses wrongMethodInRehydrationClass = new ClassFileImporter().importClasses(
                RehydrationClassCallingReceiptInWrongMethod.class);
        ArchRule scopedRehydrationRule = commandReceiptCreationRule(
                AUTHORITATIVE_RECEIPT_KERNEL_CLASS,
                Map.of(),
                Map.of(RehydrationClassCallingReceiptInWrongMethod.class.getName(), "toDomain"));
        AssertionError wrongRehydrationViolation = assertThrows(AssertionError.class,
                () -> scopedRehydrationRule.check(wrongMethodInRehydrationClass));
        assertTrue(wrongRehydrationViolation.getMessage().contains("unapprovedWrite"));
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

    private record SampleRequestDTO(String id) {}

    private record NestedBadAggregate(String id, long version) implements Aggregate {}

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

    private static final class RehydrationClassCallingReceiptInWrongMethod {
        CommandReceipt unapprovedWrite() {
            return new CommandReceipt(
                    "rcp_wrong_rehydrate", 0L, "u_1", "OrderPlace", "fp_1", "TradeOrder", "{}", Instant.EPOCH);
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
