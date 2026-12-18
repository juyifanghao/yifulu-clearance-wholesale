package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.service.CatalogKeywordSearch;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryMapper;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.ParameterMapping;
import org.apache.ibatis.reflection.MetaObject;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;

/**
 * 后端读模型契约回归测试（#584 / #588）：
 * 1) {@link CatalogQueryService#shop(String)} 过滤停用类目、父级停用类目与仅支持已关闭场景的类目并保持平台规范顺序；
 * 2) 公共目录按店铺名/法人名检索批发与清仓商品（内存仓储与 {@link CatalogQueryMapper} XML 同构）；
 * 3) 自提门店统一自然排序（支持中文数字 一~九十九、阿拉伯数字 1~999 及无序号稳定兜底）。
 */
class CatalogShopAndPickupContractTest {

    @Test
    void shopFiltersDisabledParentDisabledAndClosedSceneCategoriesInCanonicalOrder() {
        var wholesaleOnlySettings = new Settings(
                false,
                Set.of("GENERAL", "EQUIPMENT", "PACKAGING"),
                true,
                true,
                "LOCAL_TEST_ONLY",
                "LOCAL_TEST_ONLY",
                Duration.ofMinutes(30),
                Duration.ofMinutes(5),
                Duration.ofDays(7),
                Duration.ofHours(72),
                Duration.ofHours(24),
                Set.of(MarketScene.WHOLESALE),
                EnumSet.allOf(SellerType.class),
                true);
        try (var f = new MarketTestWorld(new MemoryUnitOfWork(), wholesaleOnlySettings)) {
            // 定义 5 个类目：2 个有效（自定义 sortOrder 20 & 5）、1 个直接停用、1 个父级停用子类目、1 个仅支持已关闭的 CLEARANCE 场景
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "PACKAGING", "包装耗材", "", Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE), 5, true));
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "GENERAL", "日用百货", "", Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE), 20, true));
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "DISABLED_CAT", "已停用类目", "", Set.of(MarketScene.WHOLESALE), 1, true));
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "PARENT_OFF", "父级停用", "", Set.of(MarketScene.WHOLESALE), 2, true));
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "CHILD_OF_OFF", "子类目", "PARENT_OFF", Set.of(MarketScene.WHOLESALE), 3, true));
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "CLEARANCE_ONLY", "仅清仓类目", "", Set.of(MarketScene.CLEARANCE), 4, true));

            var proof = f.proof(OTHER, "QUALIFICATION");
            var applied = f.merchantCases.apply(OTHER, f.key(), new MerchantApplyRequestDTO(
                    "多类目核验商户",
                    proof.id(),
                    Set.of("GENERAL", "PACKAGING", "DISABLED_CAT", "CHILD_OF_OFF", "CLEARANCE_ONLY")));
            var approved = f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(
                    applied.id(), true, "通过", "payee-multi-cat"));

            // 后续停用 DISABLED_CAT 与 PARENT_OFF（历史审批记录不变，但公开店铺投影必须实时剔除）
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "DISABLED_CAT", "已停用类目", "", Set.of(MarketScene.WHOLESALE), 1, false));
            f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    "PARENT_OFF", "父级停用", "", Set.of(MarketScene.WHOLESALE), 2, false));

            var shop = f.query.shop(approved.id());
            assertEquals(List.of("PACKAGING", "GENERAL"), List.copyOf(shop.categories()));
            assertFalse(shop.categories().contains("DISABLED_CAT"));
            assertFalse(shop.categories().contains("CHILD_OF_OFF"));
            assertFalse(shop.categories().contains("CLEARANCE_ONLY"));
        }
    }

    @Test
    void catalogSearchMatchesStorefrontShopNameAndMerchantLegalNameForWholesaleAndClearance() {
        try (var f = new MarketTestWorld()) {
            // 商家 1：已维护自定义店铺名
            var logo = f.proof(SELLER, "PRODUCT");
            f.merchantCases.saveStorefront(SELLER, f.key(), new StorefrontSaveRequestDTO(
                    f.merchant.id(), "星河源头严选旗舰店", logo.id(), "厂家直供", "400-111-2222", "萧山一号仓"));
            var sellerOffer = f.offer(2, 1, 30);
            var sellerLot = f.lot("PIECE", 5);

            // 商家 2：未创建 storefront（验证 LEFT JOIN / 内存仓储均不会漏掉且可按法人名检索）
            var otherQual = f.proof(OTHER, "QUALIFICATION");
            var otherApplied = f.merchantCases.apply(OTHER, f.key(), new MerchantApplyRequestDTO(
                    "钱塘精密机电制造有限公司", otherQual.id(), Set.of("GENERAL", "EQUIPMENT")));
            var otherMerchant = f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(
                    otherApplied.id(), true, "通过", "payee-other-legal"));
            var otherImg = f.proof(OTHER, "PRODUCT");
            var otherOffer = f.listings.wholesale(OTHER, f.key(), new Commands.WholesaleCreate(
                    otherMerchant.id(), "spu-other", "SKU-OTHER-01", "标准不锈钢螺丝", "GENERAL", "盒",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 2500)), "", Set.of(DeliveryMethod.SHIP), 0,
                    "工厂直发", List.of(otherImg.id()), 50, Map.of()));
            f.listings.reviewListing(REVIEWER, f.key(), new ListingReviewRequestDTO(
                    otherOffer.id(), otherOffer.version(), true, "通过"));

            // 1) 按店铺名检索，同时命中批发与清仓，不误命中商家 2
            var byShopName = f.query.catalog(null, "星河源头严选", null, null);
            var shopIds = byShopName.items().stream()
                    .map(item -> ((CatalogItemView) item).id())
                    .collect(java.util.stream.Collectors.toSet());
            assertEquals(Set.of(sellerOffer.id(), sellerLot.id()), shopIds);

            // 2) 按店铺名分场景检索批发与清仓
            var wholesaleByShop = f.query.catalog("WHOLESALE", "旗舰店", null, null);
            assertEquals(List.of(sellerOffer.id()), wholesaleByShop.items().stream()
                    .map(item -> ((CatalogItemView) item).id())
                    .toList());
            var clearanceByShop = f.query.catalog("CLEARANCE", "旗舰店", null, null);
            assertEquals(List.of(sellerLot.id()), clearanceByShop.items().stream()
                    .map(item -> ((CatalogItemView) item).id())
                    .toList());

            // 3) 按法人名检索无 storefront 的商家 2，以及有 storefront 的商家 1
            var byOtherLegal = f.query.catalog("WHOLESALE", "钱塘精密机电", null, null);
            assertEquals(List.of(otherOffer.id()), byOtherLegal.items().stream()
                    .map(item -> ((CatalogItemView) item).id())
                    .toList());
            var bySellerLegal = f.query.catalog("CLEARANCE", "测试清仓商家", null, null);
            assertEquals(List.of(sellerLot.id()), bySellerLegal.items().stream()
                    .map(item -> ((CatalogItemView) item).id())
                    .toList());
        }
    }

    @Test
    void catalogQueryMapperXmlDynamicallyJoinsStorefrontOnlyWhenKeywordPresent() {
        Configuration config = catalogQueryConfiguration();
        var noKw = new HashMap<String, Object>();
        noKw.put("inStockOnly", false);
        noKw.put("singleUnitOnly", false);
        noKw.put("sampleOnly", false);
        noKw.put("mixedBatchOnly", false);
        noKw.put("ascending", true);
        noKw.put("hasCursor", false);

        assertFalse(boundSql(config, "searchClearanceCatalogIds", noKw).getSql().contains("LEFT JOIN storefront"));
        assertFalse(boundSql(config, "searchWholesaleCatalogIds", noKw).getSql().contains("LEFT JOIN storefront"));
        assertFalse(boundSql(config, "searchClearanceCatalogByPrice", noKw).getSql().contains("LEFT JOIN storefront"));
        assertFalse(boundSql(config, "searchWholesaleCatalogByPrice", noKw).getSql().contains("LEFT JOIN storefront"));

        var withKw = new HashMap<String, Object>(noKw);
        withKw.put("keywordLike", "%星河%");

        String clIdSql = boundSql(config, "searchClearanceCatalogIds", withKw).getSql();
        assertTrue(clIdSql.contains("LEFT JOIN storefront sf ON sf.merchant_id = cl.merchant_id"));
        assertTrue(clIdSql.contains("cl.title LIKE ? ESCAPE '!'"));
        assertTrue(clIdSql.contains("sf.shop_name LIKE ? ESCAPE '!'"));
        assertTrue(clIdSql.contains("m.legal_name LIKE ? ESCAPE '!'"));

        String woIdSql = boundSql(config, "searchWholesaleCatalogIds", withKw).getSql();
        assertTrue(woIdSql.contains("LEFT JOIN storefront sf ON sf.merchant_id = wo.merchant_id"));
        assertTrue(woIdSql.contains("wo.title LIKE ? ESCAPE '!'"));
        assertTrue(woIdSql.contains("wo.sku_code LIKE ? ESCAPE '!'"));
        assertTrue(woIdSql.contains("sf.shop_name LIKE ? ESCAPE '!'"));
        assertTrue(woIdSql.contains("m.legal_name LIKE ? ESCAPE '!'"));

        String clPriceSql = boundSql(config, "searchClearanceCatalogByPrice", withKw).getSql();
        assertTrue(clPriceSql.contains("LEFT JOIN storefront sf ON sf.merchant_id = cl.merchant_id"));
        assertTrue(clPriceSql.contains("sf.shop_name LIKE ? ESCAPE '!'"));

        String woPriceSql = boundSql(config, "searchWholesaleCatalogByPrice", withKw).getSql();
        assertTrue(woPriceSql.contains("LEFT JOIN storefront sf ON sf.merchant_id = wo.merchant_id"));
        assertTrue(woPriceSql.contains("sf.shop_name LIKE ? ESCAPE '!'"));
    }

    @Test
    void catalogQueryMapperXmlBindsMultiTermKeywordPatternsThroughMyBatisForeach() {
        Configuration config = catalogQueryConfiguration();
        for (String query : List.of("注塑杯", "塑料杯", "封箱胶带 纸杯")) {
            var plan = CatalogKeywordSearch.parse(query);
            List<List<List<String>>> keywordTerms = plan.toLikeTerms();
            var flatPatterns = new ArrayList<String>();
            for (List<List<String>> groups : keywordTerms) {
                for (List<String> patterns : groups) {
                    flatPatterns.addAll(patterns);
                }
            }
            for (boolean matchAny : new boolean[]{false, true}) {
                var params = new HashMap<String, Object>();
                params.put("activeAt", java.time.LocalDateTime.now());
                params.put("afterId", "");
                params.put("limit", 20);
                params.put("inStockOnly", false);
                params.put("singleUnitOnly", false);
                params.put("sampleOnly", false);
                params.put("mixedBatchOnly", false);
                params.put("ascending", true);
                params.put("hasCursor", false);
                params.put("keywordTerms", keywordTerms);
                params.put("keywordPatterns", List.copyOf(flatPatterns));
                params.put("matchAnyTerm", matchAny);

                for (String statementId : List.of(
                        "searchClearanceCatalogIds",
                        "searchWholesaleCatalogIds",
                        "searchClearanceCatalogByPrice",
                        "searchWholesaleCatalogByPrice")) {
                    BoundSql bound = boundSql(config, statementId, params);
                    String sql = bound.getSql();
                    assertFalse(sql.contains("]["), "Must not emit multi-dimensional MyBatis bracket syntax: " + sql);
                    MetaObject meta = config.newMetaObject(params);
                    int keywordBindings = 0;
                    for (ParameterMapping pm : bound.getParameterMappings()) {
                        String prop = pm.getProperty();
                        Object value = bound.hasAdditionalParameter(prop)
                                ? bound.getAdditionalParameter(prop)
                                : meta.getValue(prop);
                        if (prop.startsWith("__frch_pat_") || prop.startsWith("keywordPatterns[")) {
                            assertTrue(
                                    value instanceof String s && s.startsWith("%") && s.endsWith("%"),
                                    "Unexpected bound keyword pattern for " + prop + ": " + value);
                            keywordBindings++;
                        }
                    }
                    assertTrue(keywordBindings >= flatPatterns.size());
                }
            }
        }
    }

    private static Configuration catalogQueryConfiguration() {
        DataSource stubDataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> null);
        return MyBatisConfigurationGuard
                .buildGuardedSessionFactory(stubDataSource, List.of(CatalogQueryMapper.class))
                .getConfiguration();
    }

    private static BoundSql boundSql(Configuration config, String methodName, Map<String, Object> params) {
        return config.getMappedStatement(CatalogQueryMapper.class.getName() + "." + methodName)
                .getBoundSql(params);
    }

    @Test
    void enabledPickupPointsSortNaturallyAcrossChineseAndArabicOrdinalsWithUnnumberedFallback() {
        try (var f = new MarketTestWorld()) {
            // 故意乱序创建：二十号、十一号、无序号总仓、十号、二号、一号、100号、3号
            for (String name : List.of(
                    "杭州萧山二十号自提点",
                    "杭州萧山十一号自提点",
                    "杭州萧山总仓自提点",
                    "杭州萧山十号自提点",
                    "杭州萧山二号自提点",
                    "杭州萧山一号自提点",
                    "杭州萧山100号自提点",
                    "杭州萧山3号自提点",
                    "杭州萧山滨江分仓")) {
                f.merchantCases.createPickupPoint(SELLER, f.key(), new PickupPointCreateRequestDTO(
                        f.merchant.id(), name, "地址-" + name, "13800001111", "09:00-18:00"));
            }

            List<String> expectedOrder = List.of(
                    "杭州萧山一号自提点",
                    "杭州萧山二号自提点",
                    "杭州萧山3号自提点",
                    "杭州萧山十号自提点",
                    "杭州萧山十一号自提点",
                    "杭州萧山二十号自提点",
                    "杭州萧山100号自提点",
                    "杭州萧山滨江分仓",
                    "杭州萧山总仓自提点");

            // 1) 店铺主页读取
            var shopPoints = f.query.shop(f.merchant.id()).pickupPoints().stream()
                    .map(CatalogQueryService.PickupPointView::name)
                    .toList();
            assertEquals(expectedOrder, shopPoints);

            // 2) 商品详情读取（批发 + 清仓与店铺主页完全一致）
            var offer = f.offer(1, 1, 20);
            var wholesaleDetail = (CatalogItemView.WholesaleView) f.query.detail(offer.id());
            assertEquals(expectedOrder, wholesaleDetail.pickupPoints().stream()
                    .map(CatalogQueryService.PickupPointView::name)
                    .toList());

            var lot = f.lot("PIECE", 5);
            var clearanceDetail = (CatalogItemView.ClearanceView) f.query.detail(lot.id());
            assertEquals(expectedOrder, clearanceDetail.pickupPoints().stream()
                    .map(CatalogQueryService.PickupPointView::name)
                    .toList());
        }
    }
}
