package com.yifulu.market.infrastructure.mybatis;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.RecordComponent;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import javax.sql.DataSource;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamReader;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.ResultFlag;
import org.apache.ibatis.mapping.ResultMap;
import org.apache.ibatis.mapping.ResultMapping;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.reflection.factory.DefaultObjectFactory;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.LocalCacheScope;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.apache.ibatis.type.TypeHandler;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

/**
 * 受控 MyBatis 配置守卫（落实总方案 §2.0 约束）。
 *
 * <p>核心防线：
 * <ul>
 *   <li>强制关闭激进二级缓存（{@code cacheEnabled = false}）；</li>
 *   <li>强制锁死一级缓存为语句级（{@code localCacheScope = LocalCacheScope.STATEMENT}），杜绝同会话重读陈旧快照或并发撕裂读；</li>
 *   <li>强制开启下划线到驼峰映射（{@code mapUnderscoreToCamelCase = true}）；</li>
 *   <li>严禁挂载隐式多租户插件、全局逻辑删除插件、自动分页 {@code COUNT(*)} 改写插件及任何未在白名单登记的拦截器，
 *       发现即在启动期 fail-fast 抛 {@link MyBatisGuardException}。</li>
 * </ul>
 */
public final class MyBatisConfigurationGuard {
    private static final String MAPPER_XML_PATTERN = "classpath*:mybatis/mapper/**/*.xml";
    private static final List<String> FORBIDDEN_INTERCEPTOR_KEYWORDS = List.of(
            "tenant",
            "multitenant",
            "logicdelete",
            "softdelete",
            "pagination",
            "pagehelper",
            "pageinterceptor",
            "mybatisplus",
            "blockattack");

    private MyBatisConfigurationGuard() {
    }

    /** 将受控默认参数写入 MyBatis Configuration（支持 Java record 预编译构造映射与构造器缓存）。 */
    public static void enforceDefaults(Configuration configuration) {
        Objects.requireNonNull(configuration, "configuration");
        configuration.setCacheEnabled(false);
        configuration.setLocalCacheScope(LocalCacheScope.STATEMENT);
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setArgNameBasedConstructorAutoMapping(true);
        configuration.setUseGeneratedKeys(false);
        configuration.setObjectFactory(new CachedRecordObjectFactory());
    }

    /** 校验 SqlSessionFactory（默认拦截器白名单为空：不允许挂载任何隐式插件）。 */
    public static void verify(SqlSessionFactory sessionFactory) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        verify(sessionFactory.getConfiguration(), Set.of());
    }

    /** 校验 Configuration（默认不允许挂载任何拦截器）。 */
    public static void verify(Configuration configuration) {
        verify(configuration, Set.of());
    }

    /** 校验 Configuration 配置项与拦截器列表，任何黑名单或未知拦截器均立即失败。 */
    public static void verify(
            Configuration configuration,
            Set<Class<? extends Interceptor>> allowedInterceptors) {
        Objects.requireNonNull(configuration, "configuration");
        Set<Class<? extends Interceptor>> allowlist = allowedInterceptors == null ? Set.of() : allowedInterceptors;
        var violations = new ArrayList<String>();
        if (configuration.isCacheEnabled()) {
            violations.add("禁止开启 MyBatis 二级缓存（cacheEnabled 必须为 false）");
        }
        if (configuration.getLocalCacheScope() != LocalCacheScope.STATEMENT) {
            violations.add("必须锁死 MyBatis 一级缓存为语句级（localCacheScope 必须为 LocalCacheScope.STATEMENT）");
        }
        if (!configuration.isMapUnderscoreToCamelCase()) {
            violations.add("必须开启下划线转驼峰映射（mapUnderscoreToCamelCase 必须为 true）");
        }
        for (Interceptor interceptor : configuration.getInterceptors()) {
            inspectInterceptor(interceptor, allowlist, violations);
        }
        if (!violations.isEmpty()) {
            throw new MyBatisGuardException(
                    "MyBatis 安全配置守卫校验失败: " + String.join("; ", violations),
                    violations);
        }
    }

    /** 构建并校验受控原生 MyBatis SqlSessionFactory（默认零插件）。 */
    public static SqlSessionFactory buildGuardedSessionFactory(
            DataSource dataSource,
            Collection<Class<?>> mapperInterfaces) {
        return buildGuardedSessionFactory(dataSource, mapperInterfaces, List.of());
    }

    /** 构建并校验受控原生 MyBatis SqlSessionFactory，仅允许显式登记且非黑名单的拦截器。 */
    public static SqlSessionFactory buildGuardedSessionFactory(
            DataSource dataSource,
            Collection<Class<?>> mapperInterfaces,
            Collection<Interceptor> explicitInterceptors) {
        Objects.requireNonNull(dataSource, "dataSource");
        Environment environment = new Environment("v2-relational", new JdbcTransactionFactory(), dataSource);
        Configuration configuration = new RecordOptimizedConfiguration(environment);
        enforceDefaults(configuration);
        registerMappersAndXml(configuration, mapperInterfaces);
        var allowedClasses = new HashSet<Class<? extends Interceptor>>();
        if (explicitInterceptors != null) {
            for (Interceptor interceptor : explicitInterceptors) {
                Objects.requireNonNull(interceptor, "interceptor");
                configuration.addInterceptor(interceptor);
                allowedClasses.add(interceptor.getClass());
            }
        }
        verify(configuration, allowedClasses);
        return new SqlSessionFactoryBuilder().build(configuration);
    }

    /**
     * 构建并校验 Spring 托管 {@link SqlSessionFactory}（使用 {@link SqlSessionFactoryBean} 与
     * {@link SpringManagedTransactionFactory}），创建后强制通过 {@link #verify(SqlSessionFactory)} 锁死
     * {@code LocalCacheScope.STATEMENT}、关闭二级缓存与零黑名单隐式插件。
     */
    public static SqlSessionFactory buildSpringSessionFactory(
            DataSource dataSource,
            Collection<Class<?>> mapperInterfaces) {
        Objects.requireNonNull(dataSource, "dataSource");
        Configuration configuration = new RecordOptimizedConfiguration();
        enforceDefaults(configuration);
        registerMappersAndXml(configuration, mapperInterfaces);
        var factoryBean = new SqlSessionFactoryBean();
        factoryBean.setDataSource(dataSource);
        factoryBean.setEnvironment("v2-relational");
        factoryBean.setTransactionFactory(new SpringManagedTransactionFactory());
        factoryBean.setConfiguration(configuration);
        SqlSessionFactory factory;
        try {
            factoryBean.afterPropertiesSet();
            factory = factoryBean.getObject();
        } catch (Exception ex) {
            throw new IllegalStateException("构建 Spring 托管 MyBatis SqlSessionFactory 失败", ex);
        }
        if (factory == null) {
            throw new IllegalStateException("SqlSessionFactoryBean 返回空的 SqlSessionFactory");
        }
        verify(factory);
        return factory;
    }

    private static void inspectInterceptor(
            Interceptor interceptor,
            Set<Class<? extends Interceptor>> allowlist,
            List<String> violations) {
        if (interceptor == null) {
            violations.add("检测到空的 MyBatis Interceptor 实例");
            return;
        }
        String className = interceptor.getClass().getName();
        String lowerName = className.toLowerCase(Locale.ROOT);
        for (String keyword : FORBIDDEN_INTERCEPTOR_KEYWORDS) {
            if (lowerName.contains(keyword)) {
                violations.add("禁止挂载黑名单隐式插件 [" + keyword + "]: " + className);
                return;
            }
        }
        if (!allowlist.contains(interceptor.getClass())) {
            violations.add("检测到未在白名单登记的未知 MyBatis 插件: " + className);
        }
    }

    /**
     * 先按传入的 {@code mapperInterfaces} 白名单过滤并加载 {@code classpath*:mybatis/mapper/**&#47;*.xml}，
     * 再补注册纯注解 Mapper（避免子域装配被其他域 XML 污染或发生 {@code MappedStatement} 冲突）。
     */
    private static void registerMappersAndXml(
            Configuration configuration,
            Collection<Class<?>> mapperInterfaces) {
        if (mapperInterfaces == null || mapperInterfaces.isEmpty()) {
            return;
        }
        var allowedNamespaces = new HashSet<String>(mapperInterfaces.size());
        for (Class<?> mapperInterface : mapperInterfaces) {
            Objects.requireNonNull(mapperInterface, "mapperInterface");
            allowedNamespaces.add(mapperInterface.getName());
        }
        Resource[] resources;
        try {
            resources = new PathMatchingResourcePatternResolver(
                    MyBatisConfigurationGuard.class.getClassLoader())
                    .getResources(MAPPER_XML_PATTERN);
        } catch (IOException ex) {
            throw new IllegalStateException("扫描 MyBatis XML 映射文件失败: " + MAPPER_XML_PATTERN, ex);
        }
        for (Resource resource : resources) {
            String namespace = readMapperNamespace(resource);
            if (namespace == null || !allowedNamespaces.contains(namespace)) {
                continue;
            }
            try {
                String resourceId = resource.getURI().toString();
                if (!configuration.isResourceLoaded(resourceId)) {
                    try (InputStream inputStream = resource.getInputStream()) {
                        new XMLMapperBuilder(
                                inputStream,
                                configuration,
                                resourceId,
                                configuration.getSqlFragments())
                                .parse();
                    }
                }
            } catch (IOException ex) {
                throw new IllegalStateException("加载 MyBatis XML 映射文件失败: " + resource.getDescription(), ex);
            }
        }
        for (Class<?> mapperInterface : mapperInterfaces) {
            if (!configuration.hasMapper(mapperInterface)) {
                configuration.addMapper(mapperInterface);
            }
        }
    }

    private static String readMapperNamespace(Resource resource) {
        XMLInputFactory factory = XMLInputFactory.newInstance();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, Boolean.FALSE);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, Boolean.FALSE);
        try (InputStream inputStream = resource.getInputStream()) {
            XMLStreamReader reader = factory.createXMLStreamReader(inputStream);
            try {
                while (reader.hasNext()) {
                    if (reader.next() == XMLStreamConstants.START_ELEMENT
                            && "mapper".equals(reader.getLocalName())) {
                        return reader.getAttributeValue(null, "namespace");
                    }
                }
            } finally {
                reader.close();
            }
        } catch (IOException | XMLStreamException ex) {
            throw new IllegalStateException("解析 MyBatis XML namespace 失败: " + resource.getDescription(), ex);
        }
        return null;
    }

    static String toSnakeCase(String camelCase) {
        var out = new StringBuilder(camelCase.length() + 8);
        for (int i = 0; i < camelCase.length(); i++) {
            char c = camelCase.charAt(i);
            if (Character.isUpperCase(c)) {
                if (i > 0 && (Character.isLowerCase(camelCase.charAt(i - 1))
                        || Character.isDigit(camelCase.charAt(i - 1)))) {
                    out.append('_');
                }
                out.append(Character.toLowerCase(c));
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    /**
     * 启动期为所有无显式 {@code <resultMap>} 的 Java {@code record} 行对象自动生成显式构造器 {@link ResultMap}：
     * 让 MyBatis {@code DefaultResultSetHandler} 走零注解反射的 {@code createParameterizedResultObject} 快速路径，
     * 彻底消除逐行逐列调用 {@code Parameter.getAnnotation(Param.class)} 导致的字节码重复解析与高并发锁争用。
     */
    static final class RecordOptimizedConfiguration extends Configuration {
        private final ConcurrentHashMap<Class<?>, List<ResultMapping>> recordConstructorMappings = new ConcurrentHashMap<>();

        RecordOptimizedConfiguration() {
            super();
        }

        RecordOptimizedConfiguration(Environment environment) {
            super(environment);
        }

        @Override
        public void addMappedStatement(MappedStatement ms) {
            super.addMappedStatement(optimizeRecordResultMaps(ms));
        }

        private MappedStatement optimizeRecordResultMaps(MappedStatement ms) {
            List<ResultMap> originalMaps = ms.getResultMaps();
            if (originalMaps == null || originalMaps.isEmpty()) {
                return ms;
            }
            boolean changed = false;
            var rewrittenMaps = new ArrayList<ResultMap>(originalMaps.size());
            for (ResultMap rm : originalMaps) {
                ResultMap candidate = rewriteIfEligibleRecordResultMap(rm);
                if (candidate != rm) {
                    changed = true;
                }
                rewrittenMaps.add(candidate);
            }
            if (!changed) {
                return ms;
            }
            var builder = new MappedStatement.Builder(this, ms.getId(), ms.getSqlSource(), ms.getSqlCommandType())
                    .resource(ms.getResource())
                    .parameterMap(ms.getParameterMap())
                    .resultMaps(rewrittenMaps)
                    .fetchSize(ms.getFetchSize())
                    .timeout(ms.getTimeout())
                    .statementType(ms.getStatementType())
                    .resultSetType(ms.getResultSetType())
                    .cache(ms.getCache())
                    .flushCacheRequired(ms.isFlushCacheRequired())
                    .useCache(ms.isUseCache())
                    .resultOrdered(ms.isResultOrdered())
                    .keyGenerator(ms.getKeyGenerator())
                    .keyProperty(joinDelimited(ms.getKeyProperties()))
                    .keyColumn(joinDelimited(ms.getKeyColumns()))
                    .databaseId(ms.getDatabaseId())
                    .lang(ms.getLang())
                    .resultSets(joinDelimited(ms.getResultSets()))
                    .dirtySelect(ms.isDirtySelect());
            return builder.build();
        }

        private ResultMap rewriteIfEligibleRecordResultMap(ResultMap rm) {
            Class<?> type = rm.getType();
            if (type == null
                    || !type.isRecord()
                    || !rm.getConstructorResultMappings().isEmpty()
                    || !rm.getResultMappings().isEmpty()
                    || rm.hasNestedResultMaps()) {
                return rm;
            }
            List<ResultMapping> mappings = recordConstructorMappings.computeIfAbsent(
                    type, this::buildRecordConstructorMappings);
            if (mappings.isEmpty()) {
                return rm;
            }
            return new ResultMap.Builder(this, rm.getId(), type, mappings, false).build();
        }

        private List<ResultMapping> buildRecordConstructorMappings(Class<?> recordType) {
            RecordComponent[] components = recordType.getRecordComponents();
            if (components == null || components.length == 0) {
                return List.of();
            }
            var registry = getTypeHandlerRegistry();
            var mappings = new ArrayList<ResultMapping>(components.length);
            for (RecordComponent component : components) {
                Class<?> javaType = component.getType();
                TypeHandler<?> handler = registry.getTypeHandler(javaType);
                if (handler == null) {
                    return List.of();
                }
                String column = toSnakeCase(component.getName());
                mappings.add(new ResultMapping.Builder(this, component.getName(), column, javaType)
                        .typeHandler(handler)
                        .flags(List.of(ResultFlag.CONSTRUCTOR))
                        .build());
            }
            return List.copyOf(mappings);
        }

        private static String joinDelimited(String[] values) {
            if (values == null || values.length == 0) {
                return null;
            }
            return String.join(",", values);
        }
    }

    /** 缓存 Java {@code record} 主构造器的轻量 {@link DefaultObjectFactory}，避免逐行调用 {@code getDeclaredConstructor}。 */
    static final class CachedRecordObjectFactory extends DefaultObjectFactory {
        private static final long serialVersionUID = 1L;
        private final ConcurrentHashMap<Class<?>, CanonicalRecordConstructor> cache = new ConcurrentHashMap<>();

        @Override
        public <T> T create(Class<T> type, List<Class<?>> constructorArgTypes, List<Object> constructorArgs) {
            if (type != null && type.isRecord() && constructorArgTypes != null && constructorArgs != null) {
                CanonicalRecordConstructor cached = cache.computeIfAbsent(type, CachedRecordObjectFactory::resolve);
                if (cached.matches(constructorArgTypes)) {
                    try {
                        @SuppressWarnings("unchecked")
                        T instance = (T) cached.constructor.newInstance(constructorArgs.toArray());
                        return instance;
                    } catch (ReflectiveOperationException ex) {
                        return super.create(type, constructorArgTypes, constructorArgs);
                    }
                }
            }
            return super.create(type, constructorArgTypes, constructorArgs);
        }

        private static CanonicalRecordConstructor resolve(Class<?> recordType) {
            RecordComponent[] components = recordType.getRecordComponents();
            Class<?>[] paramTypes = new Class<?>[components.length];
            for (int i = 0; i < components.length; i++) {
                paramTypes[i] = components[i].getType();
            }
            try {
                Constructor<?> ctor = recordType.getDeclaredConstructor(paramTypes);
                ctor.setAccessible(true);
                return new CanonicalRecordConstructor(ctor, paramTypes);
            } catch (NoSuchMethodException | SecurityException ex) {
                return new CanonicalRecordConstructor(null, new Class<?>[0]);
            }
        }

        private record CanonicalRecordConstructor(Constructor<?> constructor, Class<?>[] paramTypes) {
            boolean matches(List<Class<?>> argTypes) {
                if (constructor == null || argTypes.size() != paramTypes.length) {
                    return false;
                }
                for (int i = 0; i < paramTypes.length; i++) {
                    if (!Objects.equals(paramTypes[i], argTypes.get(i))) {
                        return false;
                    }
                }
                return true;
            }
        }
    }
}
