package com.yifulu.market;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.equivalentTo;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAnyPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import static com.tngtech.archunit.lang.conditions.ArchConditions.callMethod;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noFields;

@AnalyzeClasses(packages = "com.yifulu.market", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {
    @ArchTest
    static final ArchRule domain_aggregates_have_a_stable_code_and_explicit_location = classes()
            .that().implement(Aggregate.class)
            .should().beAnnotatedWith(AggregateCode.class)
            .andShould().resideInAPackage("..domain.*.model.aggregate..");

    @ArchTest
    static final ArchRule domain_ports_reside_with_their_subdomain = classes()
            .that().resideInAPackage("..domain..").and().haveSimpleNameEndingWith("Port")
            .should().beInterfaces()
            .andShould().resideInAPackage("..domain.*.adapter.port");

    @ArchTest
    static final ArchRule value_objects_do_not_access_repositories_or_ports = noClasses()
            .that().resideInAPackage("..domain.*.model.valobj..")
            .should().dependOnClassesThat(resideInAnyPackage("..adapter.repository..", "..adapter.port..")
                    .or(equivalentTo(ReadRepository.class))
                    .or(equivalentTo(Repository.class))
                    .or(equivalentTo(UnitOfWork.class)));

    @ArchTest
    static final ArchRule only_projected_envelopes_encode_trigger_json = noClasses()
            .that().resideInAPackage("com.yifulu.market.trigger..")
            .and().doNotHaveFullyQualifiedName("com.yifulu.market.trigger.HttpEnvelope")
            .should().callMethod(com.yifulu.market.types.Codec.class, "encode", Object.class);

    @ArchTest
    static final ArchRule http_dtos_do_not_embed_internal_models = noClasses()
            .that().resideInAPackage("com.yifulu.market.api.dto..")
            .should().dependOnClassesThat().resideInAnyPackage(
                    "com.yifulu.market.domain..", "com.yifulu.market.cases..", "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.trigger..", "com.yifulu.market.app..");

    @ArchTest
    static final ArchRule triggers_cannot_open_transactions_or_use_repositories = noClasses()
            .that().resideInAPackage("com.yifulu.market.trigger..")
            .should().dependOnClassesThat().haveFullyQualifiedName("com.yifulu.market.domain.shared.UnitOfWork")
            .orShould().dependOnClassesThat().haveFullyQualifiedName("com.yifulu.market.domain.shared.Repository")
            .orShould().dependOnClassesThat().haveFullyQualifiedName("com.yifulu.market.domain.shared.ReadRepository");

    @ArchTest
    static final ArchRule domain_is_framework_free = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.domain..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.springframework..",
                    "org.slf4j..",
                    "ch.qos.logback..",
                    "org.flywaydb..",
                    "com.yifulu.market.cases..",
                    "com.yifulu.market.trigger..",
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app..");

    @ArchTest
    static final ArchRule case_layer_does_not_depend_outward = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.cases..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.springframework..",
                    "org.slf4j..",
                    "ch.qos.logback..",
                    "org.flywaydb..",
                    "com.yifulu.market.trigger..",
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app..");

    @ArchTest
    static final ArchRule checkout_reserves_stock_through_its_repository = noClasses()
            .that().haveFullyQualifiedName("com.yifulu.market.cases.CheckoutCases")
            .should()
            .callMethod(com.yifulu.market.domain.inventory.model.aggregate.InventoryItem.class, "reserve", int.class);

    @ArchTest
    static final ArchRule trigger_does_not_own_persistence = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.trigger..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.slf4j..",
                    "ch.qos.logback..",
                    "org.flywaydb..",
                    "com.zaxxer..",
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app..");

    @ArchTest
    static final ArchRule trigger_core_remains_framework_free = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.trigger..")
            .and()
            .resideOutsideOfPackage("com.yifulu.market.trigger.http..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage("org.springframework..", "jakarta.servlet..");

    @ArchTest
    static final ArchRule trigger_http_adapters_only_use_web_spring_packages = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.trigger.http..")
            .should()
            .dependOnClassesThat(
                    resideInAnyPackage("org.springframework..")
                            .and(com.tngtech.archunit.base.DescribedPredicate.not(resideInAnyPackage(
                                    "org.springframework.web..",
                                    "org.springframework.http..",
                                    "org.springframework.stereotype.."))));

    @ArchTest
    static final ArchRule infrastructure_does_not_depend_inward_on_application = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.infrastructure..")
            .should()
            .dependOnClassesThat(
                    resideInAnyPackage(
                            "org.slf4j..",
                            "ch.qos.logback..",
                            "org.flywaydb..",
                            "com.yifulu.market.cases..",
                            "com.yifulu.market.trigger..",
                            "com.yifulu.market.app..")
                            .or(resideInAnyPackage("org.springframework..")
                                    .and(com.tngtech.archunit.base.DescribedPredicate.not(resideInAnyPackage(
                                            "org.springframework.stereotype..",
                                            "org.springframework.jdbc..",
                                            "org.springframework.transaction..")))));

    @ArchTest
    static final ArchRule non_spring_packages_remain_pure_jdk = noClasses()
            .that()
            .resideInAnyPackage("com.yifulu.market.types..", "com.yifulu.market.api..", "com.yifulu.market.app..")
            .and()
            .resideOutsideOfPackage("com.yifulu.market.app.spring..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.springframework..",
                    "org.slf4j..",
                    "ch.qos.logback..",
                    "org.flywaydb..",
                    "com.zaxxer..",
                    "jakarta..",
                    "com.yifulu.market.app.spring..");

    /**
     * Domain must be deterministic: time and identity enter through injected ports, never wall-clock/random.
     * This keeps aggregates reproducible in replay, tests and historical migration.
     */
    @ArchTest
    static final ArchRule domain_is_deterministic = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.domain..")
            .should(callMethod(System.class, "currentTimeMillis")
                    .or(callMethod(System.class, "nanoTime"))
                    .or(callMethod(java.time.Instant.class, "now"))
                    .or(callMethod(java.time.LocalDate.class, "now"))
                    .or(callMethod(java.time.LocalDateTime.class, "now"))
                    .or(callMethod(java.time.OffsetDateTime.class, "now"))
                    .or(callMethod(java.time.ZonedDateTime.class, "now"))
                    .or(callMethod(java.util.UUID.class, "randomUUID"))
                    .or(callMethod(Math.class, "random")));

    /** Domain has no SQL/network/file I/O dependencies; ports express all external effects. */
    @ArchTest
    static final ArchRule domain_has_no_io_dependencies = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.domain..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage("java.sql..", "javax.sql..", "java.net..", "java.io..", "java.nio.file..");

    /** Case orchestration must not hold framework, SQL or file I/O; those belong to infrastructure. */
    @ArchTest
    static final ArchRule case_has_no_io_dependencies = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.cases..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage("java.sql..", "javax.sql..", "java.net..", "java.io..", "java.nio.file..");

    /** API DTOs stay transport-only; VO belongs in domain.*.model.valobj and PO in infrastructure.dao.po. */
    @ArchTest
    static final ArchRule api_dtos_do_not_use_domain_or_persistence_object_suffixes = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.api.dto..")
            .should()
            .haveSimpleNameEndingWith("VO")
            .orShould()
            .haveSimpleNameEndingWith("PO")
            .orShould()
            .haveSimpleNameEndingWith("BO")
            .orShould()
            .haveSimpleNameEndingWith("Entity");

    /** Persistence row objects (*PO) live exclusively under infrastructure.dao.po. */
    @ArchTest
    static final ArchRule persistence_pos_reside_in_infrastructure_dao_po = classes()
            .that()
            .haveSimpleNameEndingWith("PO")
            .should()
            .resideInAPackage("com.yifulu.market.infrastructure.dao.po..")
            .allowEmptyShould(true);

    /** Persistence POs must never leak inward into domain, cases, api, or trigger layers. */
    @ArchTest
    static final ArchRule inner_layers_do_not_depend_on_persistence_pos = noClasses()
            .that()
            .resideInAnyPackage("com.yifulu.market.domain..", "com.yifulu.market.cases..", "com.yifulu.market.api..",
                    "com.yifulu.market.trigger..")
            .should()
            .dependOnClassesThat()
            .resideInAPackage("com.yifulu.market.infrastructure.dao.po..");

    /** Domain value objects (VO) must remain immutable. */
    @ArchTest
    static final ArchRule domain_value_objects_are_immutable = classes()
            .that()
            .resideInAPackage("..domain.*.model.valobj..")
            .should()
            .haveOnlyFinalFields();

    /** API DTOs and domain models forbid float/double fields; monetary amounts must use integer long *Cents. */
    @ArchTest
    static final ArchRule api_and_domain_do_not_use_floating_point_fields = noFields()
            .that()
            .areDeclaredInClassesThat()
            .resideInAnyPackage("com.yifulu.market.api.dto..", "com.yifulu.market.domain..")
            .should()
            .haveRawType(float.class)
            .orShould()
            .haveRawType(double.class)
            .orShould()
            .haveRawType(Float.class)
            .orShould()
            .haveRawType(Double.class);
}
