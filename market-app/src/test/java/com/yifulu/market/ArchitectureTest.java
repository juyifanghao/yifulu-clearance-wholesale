package com.yifulu.market;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.equivalentTo;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAnyPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;

import com.tngtech.archunit.core.domain.JavaMethod;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchCondition;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.lang.ConditionEvents;
import com.tngtech.archunit.lang.SimpleConditionEvent;
import static com.tngtech.archunit.lang.conditions.ArchConditions.callMethod;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.methods;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noFields;
import java.util.Set;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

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
            .and().doNotHaveFullyQualifiedName("com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter")
            .and().doNotHaveFullyQualifiedName("com.yifulu.market.trigger.HistoricalSnapshot")
            .should().callMethod(com.yifulu.market.types.Codec.class, "encode", Object.class)
            .orShould()
            .callMethod(com.yifulu.market.types.Codec.class, "encodeTo", Object.class, java.io.OutputStream.class);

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

    /**
     * 用例层（{@code market-case}）仅允许使用轻量级 Spring 声明式注解与标准缓存抽象
     * （{@code @Service} / {@code @Autowired} / {@code @Transactional} / {@code @Cacheable} / {@code CacheManager}），
     * 严禁依赖 Web/Servlet、MyBatis、JDBC、具体 Redis/Redisson 实现、日志框架或任何外层模块。
     */
    @ArchTest
    static final ArchRule case_layer_does_not_depend_outward = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.cases..")
            .should()
            .dependOnClassesThat(
                    resideInAnyPackage(
                            "org.mybatis..",
                            "java.sql..",
                            "javax.sql..",
                            "jakarta.servlet..",
                            "org.springframework.web..",
                            "org.redisson..",
                            "org.slf4j..",
                            "ch.qos.logback..",
                            "org.flywaydb..",
                            "com.yifulu.market.trigger..",
                            "com.yifulu.market.infrastructure..",
                            "com.yifulu.market.app..")
                            .or(resideInAnyPackage("org.springframework..")
                                    .and(com.tngtech.archunit.base.DescribedPredicate.not(resideInAnyPackage(
                                            "org.springframework.stereotype..",
                                            "org.springframework.beans.factory.annotation..",
                                            "org.springframework.transaction.annotation..",
                                            "org.springframework.transaction.support..",
                                            "org.springframework.cache..")))));

    /** 用例层根包 {@code com.yifulu.market.cases} 下永久禁止平铺任何业务类，所有类必须归位到明确业务子域或 {@code shared} 包。 */
    @ArchTest
    static final ArchRule case_root_package_contains_no_flat_classes = noClasses()
            .should()
            .resideInAPackage("com.yifulu.market.cases");

    /** 永久禁止重新引入已物理删空退役的手动用例装配配置 {@code MarketUseCaseConfig}。 */
    @ArchTest
    static final ArchRule market_use_case_config_is_permanently_removed = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market..")
            .should()
            .haveSimpleName("MarketUseCaseConfig");

    @ArchTest
    static final ArchRule checkout_reserves_stock_through_its_repository = noClasses()
            .that().haveFullyQualifiedName("com.yifulu.market.cases.commerce.CheckoutCases")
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
            .and()
            .resideOutsideOfPackage("com.yifulu.market.trigger.job..")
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
                                    "org.springframework.core.io..",
                                    "org.springframework.stereotype..",
                                    "org.springframework.validation.."))));

    @ArchTest
    static final ArchRule trigger_job_adapters_only_use_scheduling_spring_packages = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.trigger.job..")
            .should()
            .dependOnClassesThat(
                    resideInAnyPackage("org.springframework..")
                            .and(com.tngtech.archunit.base.DescribedPredicate.not(resideInAnyPackage(
                                    "org.springframework.scheduling..",
                                    "org.springframework.stereotype..",
                                    "org.springframework.beans.factory.."))));

    /** P1-5：全部 @Scheduled 定时触发器必须归位到 com.yifulu.market.trigger.job..，严禁散落在 market-app 或 market-case。 */
    @ArchTest
    static final ArchRule scheduled_annotations_reside_exclusively_in_trigger_job = methods()
            .that()
            .areAnnotatedWith(Scheduled.class)
            .should()
            .beDeclaredInClassesThat()
            .resideInAPackage("com.yifulu.market.trigger.job..");

    /** P1-5：永久禁止重新引入已物理删除的全表内存水合扫描器 JobScan。 */
    @ArchTest
    static final ArchRule retired_job_scan_is_permanently_removed = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market..")
            .should()
            .haveSimpleName("JobScan");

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
                                            "org.springframework.transaction..",
                                            "org.springframework.core.io..",
                                            "org.springframework.security.crypto..")))));

    @ArchTest
    static final ArchRule non_spring_packages_remain_pure_jdk = noClasses()
            .that()
            .resideInAnyPackage("com.yifulu.market.types..", "com.yifulu.market.app..")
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

    @ArchTest
    static final ArchRule api_package_only_uses_jdk_types_and_jakarta_validation = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market.api..")
            .should()
            .dependOnClassesThat(
                    resideInAnyPackage(
                            "org.springframework..",
                            "org.slf4j..",
                            "ch.qos.logback..",
                            "org.flywaydb..",
                            "com.zaxxer..",
                            "com.yifulu.market.app.spring..")
                            .or(resideInAnyPackage("jakarta..")
                                    .and(com.tngtech.archunit.base.DescribedPredicate.not(
                                            resideInAnyPackage("jakarta.validation..")))));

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

    /** 永久禁止在生产代码重新引入已拆除的自研 HTTP 路由壳、Transport 壳、旧命令注册表或单机路由装配器。 */
    @ArchTest
    static final ArchRule legacy_router_and_command_catalog_shells_are_permanently_removed = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market..")
            .should().haveSimpleName("ApiRouter")
            .orShould().haveSimpleName("PublicRouteHandler")
            .orShould().haveSimpleName("SpecialRouteDispatcher")
            .orShould().haveSimpleName("SpringHttpAdapter")
            .orShould().haveSimpleName("HttpEnvelope")
            .orShould().haveSimpleName("SpecialContract")
            .orShould().haveSimpleName("SpecialModels")
            .orShould().haveSimpleName("CommandCatalog")
            .orShould().haveSimpleName("CommandSpec")
            .orShould().haveSimpleNameEndingWith("CommandRegistry")
            .orShould().haveSimpleName("Transport")
            .orShould().haveSimpleName("StandaloneRuntimeAssembler")
            .orShould().haveSimpleName("RuntimeWiring")
            .orShould().haveSimpleName("ScalarRequests")
            .orShould().haveSimpleName("CommandRequests")
            .orShould().haveSimpleName("CommandResponses")
            .orShould().haveSimpleName("DedicatedRequests")
            .orShould().haveSimpleName("DedicatedResponses")
            .orShould().haveSimpleName("ReadResponses");

    /** 永久禁止在生产代码重新引入已拆除的手写反射 RecordJsonCodec 或废弃信封加密器 AggregateEnvelopeCipher。 */
    @ArchTest
    static final ArchRule retired_record_json_codec_and_envelope_cipher_are_permanently_removed = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market..")
            .should().haveSimpleName("RecordJsonCodec")
            .orShould().haveSimpleName("AggregateEnvelopeCipher");

    /** Phase D-3：永久禁止在生产代码重新引入已物理拆散的 {@code infrastructure.mybatis.engine} 巨石包。 */
    @ArchTest
    static final ArchRule retired_mybatis_engine_package_is_permanently_removed = noClasses()
            .should()
            .resideInAPackage("..infrastructure.mybatis.engine..");

    /** Phase D-3：永久禁止在生产代码重新引入已物理删除的冗余胶水类 {@code RelationalBatchConverters} 与 {@code RelationalEngineWriteMapper}。 */
    @ArchTest
    static final ArchRule retired_mybatis_glue_classes_are_permanently_removed = noClasses()
            .that()
            .resideInAPackage("com.yifulu.market..")
            .should().haveSimpleName("RelationalBatchConverters")
            .orShould().haveSimpleName("RelationalEngineWriteMapper");

    /** Phase D-3：永久禁止 {@code DashboardQueryService} 声明任何 {@code *Fallback*} 内存全扫兜底方法。 */
    @ArchTest
    static final ArchRule dashboard_query_service_declares_no_fallback_methods = methods()
            .that()
            .areDeclaredIn(com.yifulu.market.cases.operations.DashboardQueryService.class)
            .should(new ArchCondition<JavaMethod>("not declare any *Fallback* method") {
                @Override
                public void check(JavaMethod method, ConditionEvents events) {
                    if (method.getName().toLowerCase(java.util.Locale.ROOT).contains("fallback")) {
                        events.add(SimpleConditionEvent.violated(
                                method,
                                "DashboardQueryService must not declare fallback method: " + method.getName()));
                    }
                }
            });

    private static final Set<String> ALLOWED_BINARY_MEDIA_CONTROLLER_METHODS = Set.of(
            "com.yifulu.market.trigger.http.PublicCatalogController#shopLogo",
            "com.yifulu.market.trigger.http.PublicCatalogController#publicMedia",
            "com.yifulu.market.trigger.http.QueryResourceController#orderMedia",
            "com.yifulu.market.trigger.http.QueryResourceController#evidence");

    /** 禁止控制器重新引入返回 ResponseEntity<byte[]> 的通配路由壳，或声明 /api/** 与 /api/commands/{...} 通配映射。 */
    @ArchTest
    static final ArchRule controllers_forbid_wildcard_routes_and_non_media_byte_array_shells = methods()
            .that()
            .areDeclaredInClassesThat().areAnnotatedWith(RestController.class)
            .should(new ArchCondition<JavaMethod>(
                    "not return ResponseEntity<byte[]> outside explicit binary media endpoints or declare wildcard /api/** routes") {
                @Override
                public void check(JavaMethod method, ConditionEvents events) {
                    String methodId = method.getOwner().getName() + "#" + method.getName();
                    boolean returnsByteArrayResponseEntity = method
                            .getReturnType() instanceof com.tngtech.archunit.core.domain.JavaParameterizedType pt
                            && pt.toErasure().isEquivalentTo(org.springframework.http.ResponseEntity.class)
                            && pt.getActualTypeArguments().size() == 1
                            && pt.getActualTypeArguments().get(0).toErasure().isEquivalentTo(byte[].class);
                    if (returnsByteArrayResponseEntity
                            && !ALLOWED_BINARY_MEDIA_CONTROLLER_METHODS.contains(methodId)) {
                        events.add(SimpleConditionEvent.violated(method,
                                methodId + " returns ResponseEntity<byte[]> outside allowed binary media endpoints"));
                    }
                    method.getAnnotations().forEach(annotation -> {
                        String rawName = annotation.getRawType().getName();
                        if (!rawName.startsWith("org.springframework.web.bind.annotation.")
                                || !rawName.endsWith("Mapping")) {
                            return;
                        }
                        for (String attr : Set.of("value", "path")) {
                            annotation.tryGetExplicitlyDeclaredProperty(attr).ifPresent(val -> {
                                if (val instanceof String[] paths) {
                                    for (String path : paths) {
                                        if (path.contains("**") || path.contains("/commands/{")) {
                                            events.add(SimpleConditionEvent.violated(method,
                                                    methodId + " declares forbidden wildcard route: " + path));
                                        }
                                    }
                                }
                            });
                        }
                    });
                }
            });

    @ArchTest
    static final ArchRule rest_controllers_forbid_class_level_wildcard_mappings = noClasses()
            .that()
            .areAnnotatedWith(RestController.class)
            .and()
            .areAnnotatedWith(RequestMapping.class)
            .should(new ArchCondition<com.tngtech.archunit.core.domain.JavaClass>(
                    "declare wildcard /api/** class-level @RequestMapping") {
                @Override
                public void check(com.tngtech.archunit.core.domain.JavaClass clazz, ConditionEvents events) {
                    RequestMapping mapping = clazz.getAnnotationOfType(RequestMapping.class);
                    for (String path : mapping.value()) {
                        if (path.contains("**")) {
                            events.add(SimpleConditionEvent.violated(clazz,
                                    clazz.getName() + " declares forbidden class-level wildcard @RequestMapping: "
                                            + path));
                        }
                    }
                    for (String path : mapping.path()) {
                        if (path.contains("**")) {
                            events.add(SimpleConditionEvent.violated(clazz,
                                    clazz.getName() + " declares forbidden class-level wildcard @RequestMapping: "
                                            + path));
                        }
                    }
                }
            });
}
