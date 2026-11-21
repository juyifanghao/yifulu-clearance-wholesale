package com.yifulu.market;

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

@AnalyzeClasses(
        packages = "com.yifulu.market",
        importOptions = ImportOption.DoNotIncludeTests.class
)
class ArchitectureTest {
    @ArchTest
    static final ArchRule domain_is_framework_free = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.domain..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "org.springframework..",
                    "com.yifulu.market.cases..",
                    "com.yifulu.market.trigger..",
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app.."
            );

    @ArchTest
    static final ArchRule case_layer_does_not_depend_outward = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.cases..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "com.yifulu.market.trigger..",
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app.."
            );

    @ArchTest
    static final ArchRule trigger_does_not_own_persistence = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.trigger..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "com.yifulu.market.infrastructure..",
                    "com.yifulu.market.app.."
            );

    @ArchTest
    static final ArchRule infrastructure_does_not_depend_inward_on_application = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.infrastructure..")
            .should()
            .dependOnClassesThat()
            .resideInAnyPackage(
                    "com.yifulu.market.cases..",
                    "com.yifulu.market.trigger..",
                    "com.yifulu.market.app.."
            );
}

