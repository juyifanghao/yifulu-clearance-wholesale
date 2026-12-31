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
    void catalogQueryMapperXmlUsesNgramFulltextWithoutStorefrontJoinAndSafelyHandlesFallbacks() {
        Configuration config = catalogQueryConfiguration();
        var base = new HashMap<String, Object>();
        base.put("activeAt", java.time.LocalDateTime.now());
        base.put("afterId", "");
        base.put("limit", 20);
        base.put("inStockOnly", false);
        base.put("singleUnitOnly", false);
        base.put("sampleOnly", false);
        base.put("mixedBatchOnly", false);
        base.put("ascending", true);
        base.put("hasCursor", false);
        base.put("matchAnyTerm", false);

        List<String> catalogStatements = List.of(
                "searchClearanceCatalogIds",
                "searchWholesaleCatalogIds",
                "searchClearanceCatalogByPrice",
                "searchWholesaleCatalogByPrice");

        // 1) 无关键词与有关键词都彻底移除 LEFT JOIN storefront sf
        for (String stmt : catalogStatements) {
            String noKwSql = boundSql(config, stmt, base).getSql();
            assertFalse(noKwSql.contains("LEFT JOIN storefront"), stmt + " must not LEFT JOIN storefront");
        }

        // 2) 纯连续 >= 2 码点中文/英文词段合并为单条 ngram BOOLEAN MODE 短语，无多余 LIKE
        var purePlan = CatalogKeywordSearch.parse("胶带");
        var pureParams = new HashMap<String, Object>(base);
        pureParams.put("keywordTerms", purePlan.toSubGroupClauses());
        for (String stmt : catalogStatements) {
            BoundSql bound = boundSql(config, stmt, pureParams);
            String sql = bound.getSql();
            assertFalse(sql.contains("LEFT JOIN storefront"), stmt + " must not LEFT JOIN storefront");
            assertFalse(sql.contains("merchant_id IN"), stmt + " must omit merchant_id IN when no merchant matched");
            assertTrue(sql.contains("AGAINST(? IN BOOLEAN MODE)"), stmt + " must use FULLTEXT BOOLEAN MODE: " + sql);
            assertFalse(sql.contains("LIKE ?"), stmt + " pure phrase should not append redundant LIKE: " + sql);
            List<Object> values = boundParameterValues(config, bound, pureParams);
            assertTrue(values.stream().anyMatch(v -> "\"胶带\" \"封箱\" \"胶纸\" \"透明胶\" \"BOPP\"".equals(v)),
                    stmt + " unexpected fulltext binding: " + values);
        }

        // 2b) 整词命中同义词且含商品尾词（"封箱胶带" -> 词干同义短语组 AND 尾词 "带" LIKE 回退）
        var compoundSynPlan = CatalogKeywordSearch.parse("封箱胶带");
        var compoundSynParams = new HashMap<String, Object>(base);
        compoundSynParams.put("keywordTerms", compoundSynPlan.toSubGroupClauses());
        BoundSql compoundSynBound = boundSql(config, "searchWholesaleCatalogIds", compoundSynParams);
        assertTrue(compoundSynBound.getSql().contains("AGAINST(? IN BOOLEAN MODE)"));
        assertTrue(compoundSynBound.getSql().contains("LIKE ? ESCAPE '!'"));
        List<Object> compoundSynValues = boundParameterValues(config, compoundSynBound, compoundSynParams);
        assertTrue(compoundSynValues.contains("\"封箱胶\" \"胶带\" \"封箱\" \"透明胶\" \"BOPP\""),
                compoundSynValues.toString());
        assertTrue(compoundSynValues.contains("%带%"), compoundSynValues.toString());

        // 3) 复合尾词拆分 ("注塑杯" / "塑料杯") 与含单字同义词 ("纸杯")：单字绝不进入 MATCH，走 LIKE ESCAPE '!' 回退
        var splitPlan = CatalogKeywordSearch.parse("注塑杯");
        var splitParams = new HashMap<String, Object>(base);
        splitParams.put("keywordTerms", splitPlan.toSubGroupClauses());
        for (String stmt : catalogStatements) {
            BoundSql bound = boundSql(config, stmt, splitParams);
            String sql = bound.getSql();
            assertTrue(sql.contains("AGAINST(? IN BOOLEAN MODE)"), sql);
            assertTrue(sql.contains("LIKE ? ESCAPE '!'"), sql);
            List<Object> values = boundParameterValues(config, bound, splitParams);
            assertTrue(values.contains("\"注塑\""), values.toString());
            assertTrue(values.contains("%杯%"), values.toString());
            assertFalse(values.contains("\"杯\""), "Single-char token must never be passed into ngram MATCH: " + values);
        }

        var mixedSynPlan = CatalogKeywordSearch.parse("封箱胶带 纸杯");
        var mixedSynParams = new HashMap<String, Object>(base);
        mixedSynParams.put("keywordTerms", mixedSynPlan.toSubGroupClauses());
        mixedSynParams.put("matchAnyTerm", true);
        BoundSql mixedBound = boundSql(config, "searchWholesaleCatalogIds", mixedSynParams);
        List<Object> mixedValues = boundParameterValues(config, mixedBound, mixedSynParams);
        assertTrue(mixedValues.contains("\"纸杯\" \"咖啡杯\" \"热饮杯\""), mixedValues.toString());
        assertTrue(mixedValues.contains("%纸%"), mixedValues.toString());

        // 4) 连字符 SKU 与布尔操作符注入防护 ("SKU-OTHER-01", "A+级 -01*(test)\"@")
        var skuPlan = CatalogKeywordSearch.parse("SKU-OTHER-01");
        var skuParams = new HashMap<String, Object>(base);
        skuParams.put("keywordTerms", skuPlan.toSubGroupClauses());
        BoundSql skuBound = boundSql(config, "searchWholesaleCatalogByPrice", skuParams);
        assertTrue(skuBound.getSql().contains("AGAINST(? IN BOOLEAN MODE)"));
        assertTrue(skuBound.getSql().contains("LIKE ? ESCAPE '!'"));
        List<Object> skuValues = boundParameterValues(config, skuBound, skuParams);
        assertTrue(skuValues.contains("+\"SKU\" +\"OTHER\" +\"01\""), skuValues.toString());
        assertTrue(skuValues.contains("%SKU-OTHER-01%"), skuValues.toString());

        var evilPlan = CatalogKeywordSearch.parse("A+级 -01*(test)\"@");
        var evilClauses = evilPlan.toSubGroupClauses();
        for (var subGroups : evilClauses) {
            for (var sg : subGroups) {
                if (sg.mergedFulltextQuery() != null) {
                    assertFalse(sg.mergedFulltextQuery().matches(".*[+\\-><()~*@].*"), sg.mergedFulltextQuery());
                }
                for (var gv : sg.guardedVariants()) {
                    assertFalse(gv.fulltextExpr().matches(".*[\\-><()~*@].*"), gv.fulltextExpr());
                }
            }
        }
        var evilParams = new HashMap<String, Object>(base);
        evilParams.put("keywordTerms", evilClauses);
        BoundSql evilBound = boundSql(config, "searchWholesaleCatalogIds", evilParams);
        assertTrue(evilBound.getSql().contains("AGAINST(? IN BOOLEAN MODE)"));
        assertTrue(evilBound.getSql().contains("LIKE ? ESCAPE '!'"));

        // 4b) MySQL ngram 默认停用词感知（innodb_ft_enable_stopword=ON：含 a/i 或双字母停用词的 2-gram 会被剔除）
        var a4Clause = CatalogKeywordSearch.parse("A4").toSubGroupClauses().get(0).get(0);
        assertEquals(null, a4Clause.mergedFulltextQuery());
        assertTrue(a4Clause.guardedVariants().isEmpty());
        assertEquals(List.of("%A4%"), a4Clause.fallbackLikePatterns());

        var skuA4Clause = CatalogKeywordSearch.parse("SKU-A4-01").toSubGroupClauses().get(0).get(0);
        assertEquals(null, skuA4Clause.mergedFulltextQuery());
        assertEquals(1, skuA4Clause.guardedVariants().size());
        assertEquals("+\"SKU\" +\"01\"", skuA4Clause.guardedVariants().get(0).fulltextExpr());
        assertEquals("%SKU-A4-01%", skuA4Clause.guardedVariants().get(0).likePattern());

        var tapeClause = CatalogKeywordSearch.parse("TAPE").toSubGroupClauses().get(0).get(0);
        assertEquals(null, tapeClause.mergedFulltextQuery());
        assertEquals(1, tapeClause.guardedVariants().size());
        assertEquals("+\"PE\"", tapeClause.guardedVariants().get(0).fulltextExpr());
        assertEquals("%TAPE%", tapeClause.guardedVariants().get(0).likePattern());

        // 5) 命中店铺名/法人名商家 ID 后，拆分为纯全文路与独立 AND merchant_id IN (...) 商家路（严禁 OR 击穿 V9 FULLTEXT）
        var shopTerm = CatalogKeywordSearch.parse("星河 注塑杯").toSubGroupClauses();
        var pureFtParams = new HashMap<String, Object>(base);
        pureFtParams.put("keywordTerms", shopTerm);
        String woPureFtSql = boundSql(config, "searchWholesaleCatalogIds", pureFtParams).getSql();
        assertFalse(woPureFtSql.contains("LEFT JOIN storefront"), woPureFtSql);
        assertFalse(woPureFtSql.contains("OR wo.merchant_id IN"), woPureFtSql);
        assertTrue(woPureFtSql.contains("MATCH(wo.title, wo.sku_code, wo.description) AGAINST(? IN BOOLEAN MODE)"),
                woPureFtSql);
        String clPureFtSql = boundSql(config, "searchClearanceCatalogIds", pureFtParams).getSql();
        assertFalse(clPureFtSql.contains("OR cl.merchant_id IN"), clPureFtSql);

        var merchantBranchParams = new HashMap<String, Object>(base);
        merchantBranchParams.put("merchantIds", List.of("mch_star"));
        merchantBranchParams.put("keywordTerms", List.of(shopTerm.get(1)));
        String woShopSql = boundSql(config, "searchWholesaleCatalogIds", merchantBranchParams).getSql();
        assertFalse(woShopSql.contains("LEFT JOIN storefront"), woShopSql);
        assertTrue(woShopSql.contains("AND wo.merchant_id IN"), woShopSql);
        String clShopSql = boundSql(config, "searchClearanceCatalogIds", merchantBranchParams).getSql();
        assertTrue(clShopSql.contains("AND cl.merchant_id IN"), clShopSql);
        String singleMerchantSql = boundSql(
                config, "selectActiveMerchantNamesById", Map.of("merchantId", "mch_star")).getSql();
        assertTrue(singleMerchantSql.contains("WHERE m.id = ?"), singleMerchantSql);

        // 6) 新增三条商家名检索语句契约（全文索引 + ix_merchant_state_updated 回退驱动）
        var ftMerchantParams = Map.<String, Object>of("ftQuery", "\"星河\"");
        String sfFtSql = boundSql(config, "findActiveMerchantIdsByShopNameFulltext", ftMerchantParams).getSql();
        assertTrue(sfFtSql.contains("MATCH(sf.shop_name) AGAINST(? IN BOOLEAN MODE)"), sfFtSql);
        assertTrue(sfFtSql.contains("INNER JOIN merchant m ON m.id = sf.merchant_id"), sfFtSql);

        String mFtSql = boundSql(config, "findActiveMerchantIdsByLegalNameFulltext", ftMerchantParams).getSql();
        assertTrue(mFtSql.contains("MATCH(m.legal_name) AGAINST(? IN BOOLEAN MODE)"), mFtSql);

        var fbParams = Map.<String, Object>of("pat", "%星%");
        String fbSql = boundSql(config, "findActiveMerchantIdsByNameLikeFallback", fbParams).getSql();
        assertTrue(fbSql.contains("FROM merchant m USE INDEX (ix_merchant_state_updated)"), fbSql);
        assertTrue(fbSql.contains("LEFT JOIN storefront sf ON sf.merchant_id = m.id"), fbSql);
    }

    private static List<Object> boundParameterValues(
            Configuration config, BoundSql bound, Map<String, Object> params) {
        MetaObject meta = config.newMetaObject(params);
        var values = new java.util.ArrayList<Object>();
        for (ParameterMapping pm : bound.getParameterMappings()) {
            String prop = pm.getProperty();
            values.add(bound.hasAdditionalParameter(prop) ? bound.getAdditionalParameter(prop) : meta.getValue(prop));
        }
        return values;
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
