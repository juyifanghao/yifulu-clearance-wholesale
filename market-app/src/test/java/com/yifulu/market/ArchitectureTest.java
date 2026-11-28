package com.yifulu.market;

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

@AnalyzeClasses(packages = "com.yifulu.market", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {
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
            .should().callMethod(com.yifulu.market.domain.inventory.InventoryItem.class, "reserve", int.class);

    @ArchTest
    static final ArchRule trigger_does_not_own_persistence = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.trigger..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.springframework..",
                    "org.slf4j..",
                    "ch.qos.logback..",
                    "org.flywaydb..",
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app..");

    @ArchTest
    static final ArchRule infrastructure_does_not_depend_inward_on_application = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.infrastructure..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.springframework..",
                    "org.slf4j..",
                    "ch.qos.logback..",
                    "org.flywaydb..",
                    "com.yifulu.market.cases..",
                    "com.yifulu.market.trigger..",
                    "com.yifulu.market.app..");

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
}
