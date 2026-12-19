package com.yifulu.market.domain.catalog.service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 面向中国 B2B 批发与企业清仓场景的轻量多词/尾词切分与静态行业同义词检索计划。
 *
 * <p>策略：
 * <ol>
 *   <li>按空白与常见标点拆分为多个查询短语（Terms）；</li>
 *   <li>单个中文复合词若命中常见商品尾词（如 {@code 注塑杯} -> {@code 注塑} + {@code 杯}，{@code 塑料杯} -> {@code 塑料} + {@code 杯}），
 *       拆分为词干与尾词两个子组（Sub-groups），同短语内子组以 {@code AND} 连接；</li>
 *   <li>词干命中内置 B2B 批采同义词典时展开同义词以 {@code OR} 连接（如 {@code 塑料} -> {@code 塑料/PP/PET/PE/注塑}）；</li>
 *   <li>默认所有短语 {@code AND} 优先；当存在 {@code >= 2} 个短语且严格 {@code AND} 命中为 0 时，由调用方降级为短语间 {@code OR} 召回。</li>
 * </ol>
 */
public final class CatalogKeywordSearch {
    private static final Pattern TERM_SPLIT = Pattern.compile("[\\s,，、/|;；+]+");
    private static final int MAX_TERMS = 5;
    private static final int MAX_SYNONYMS_PER_GROUP = 6;

    /** MySQL 8.x/8.4 默认 {@code innodb_ft_default_stopword} 中会被 ngram(token_size=2) 整词剔除的双字母停用词。 */
    private static final Set<String> DEFAULT_TWO_CHAR_STOPWORDS = Set.of("be", "by", "de", "en", "of", "on", "or",
            "to");

    /** 常见 B2B 商品尾词（单字名词），用于将「注塑杯」「塑料杯」「铁货架」拆为「修饰词 + 品类名」。 */
    private static final Set<Character> COMMON_PRODUCT_SUFFIXES = Set.of(
            '杯', '箱', '架', '袋', '笔', '纸', '带', '膜', '柜', '机', '桌', '椅',
            '灯', '瓶', '碗', '盒', '套', '桶', '管', '线', '尺', '板', '车', '梯',
            '锁', '枪', '刀', '刷', '布', '垫', '帘', '罩', '盘', '锅', '炉', '扇',
            '泵', '阀', '钉', '夹', '绳', '签', '秤', '台', '罐', '壶');

    /** 高频 B2B 批发耗材与清仓设备静态同义词表（双向/单向映射，严格控制展开量避免噪声）。 */
    private static final Map<String, List<String>> SYNONYMS = buildSynonyms();

    private CatalogKeywordSearch() {
    }

    /** 一个查询短语由 1..N 个子组组成，子组之间为 AND，每个子组内为同义词 OR。 */
    public record TermGroup(List<List<String>> subGroups) {}

    /**
     * 单个变体的安全检索表示（严格隔离 MySQL boolean operators {@code + - > < ( ) ~ * " @}）：
     * <ul>
     *   <li>{@code pureFulltextPhrase}: 非空表示纯连续 {@code [CJK | ASCII字母数字]} 且码点数 {@code >= 2}，
     *       可直接以 {@code "词段"} 走 {@code ngram FULLTEXT} 精确短语匹配（无需额外 {@code LIKE}）；</li>
     *   <li>{@code fulltextExpr}: 非空表示含分隔符/符号但存在至少一个码点数 {@code >= 2} 的词段，
     *       先以 {@code +"词段1" +"词段2"} 过滤倒排索引，再辅以 {@code likePattern} 校验原始顺序与单字；</li>
     *   <li>{@code likePattern}: 已转义的 {@code LIKE '%...%' ESCAPE '!'} 模式。</li>
     * </ul>
     */
    public record VariantPattern(String raw, String pureFulltextPhrase, String fulltextExpr, String likePattern) {
        public boolean isPureFulltext() {
            return pureFulltextPhrase != null;
        }

        public boolean hasFulltextGuard() {
            return fulltextExpr != null;
        }
    }

    /**
     * 单个同义词子组（subGroup）面向 MyBatis {@code CatalogQueryMapper} 的安全全文与回退子句。
     */
    public record SubGroupClause(
            String mergedFulltextQuery,
            List<VariantPattern> guardedVariants,
            List<String> fallbackLikePatterns,
            List<String> matchedMerchantIds) {
        public SubGroupClause withMatchedMerchantIds(List<String> merchantIds) {
            return new SubGroupClause(
                    mergedFulltextQuery,
                    guardedVariants,
                    fallbackLikePatterns,
                    merchantIds == null || merchantIds.isEmpty() ? List.of() : List.copyOf(merchantIds));
        }
    }

    public record SearchPlan(String rawKeyword, List<TermGroup> terms) {
        public boolean isEmpty() {
            return terms.isEmpty();
        }

        public boolean supportsFallbackOr() {
            return terms.size() >= 2;
        }

        /** 构造面向 MySQL 8.4 {@code ngram FULLTEXT} + 单字/符号 {@code LIKE} 安全回退的嵌套检索子句。 */
        public List<List<SubGroupClause>> toSubGroupClauses() {
            var out = new ArrayList<List<SubGroupClause>>(terms.size());
            for (TermGroup term : terms) {
                var groups = new ArrayList<SubGroupClause>(term.subGroups().size());
                for (List<String> variants : term.subGroups()) {
                    var purePhrases = new ArrayList<String>();
                    var guarded = new ArrayList<VariantPattern>();
                    var fallbackLikes = new ArrayList<String>();
                    for (String variant : variants) {
                        VariantPattern vp = buildVariantPattern(variant);
                        if (vp.isPureFulltext()) {
                            purePhrases.add(vp.pureFulltextPhrase());
                        } else if (vp.hasFulltextGuard()) {
                            guarded.add(vp);
                        } else {
                            fallbackLikes.add(vp.likePattern());
                        }
                    }
                    String mergedFt = purePhrases.isEmpty() ? null : String.join(" ", purePhrases);
                    groups.add(new SubGroupClause(
                            mergedFt,
                            List.copyOf(guarded),
                            List.copyOf(fallbackLikes),
                            List.of()));
                }
                out.add(List.copyOf(groups));
            }
            return List.copyOf(out);
        }

        /** 内存文本匹配（与 MySQL SQL 语义严格一致，供 MemoryUnitOfWork 与单元测试复用）。 */
        public boolean matchesText(String searchableText, boolean matchAnyTerm) {
            if (terms.isEmpty()) {
                return true;
            }
            if (searchableText == null || searchableText.isBlank()) {
                return false;
            }
            String lower = searchableText.toLowerCase(Locale.ROOT);
            if (matchAnyTerm) {
                for (TermGroup term : terms) {
                    if (matchesTerm(lower, term)) {
                        return true;
                    }
                }
                return false;
            }
            for (TermGroup term : terms) {
                if (!matchesTerm(lower, term)) {
                    return false;
                }
            }
            return true;
        }

        private static boolean matchesTerm(String lowerText, TermGroup term) {
            for (List<String> variants : term.subGroups()) {
                boolean groupMatched = false;
                for (String variant : variants) {
                    if (lowerText.contains(variant.toLowerCase(Locale.ROOT))) {
                        groupMatched = true;
                        break;
                    }
                }
                if (!groupMatched) {
                    return false;
                }
            }
            return true;
        }
    }

    public static SearchPlan parse(String rawKeyword) {
        if (rawKeyword == null || rawKeyword.isBlank()) {
            return new SearchPlan("", List.of());
        }
        String stripped = rawKeyword.strip();
        String[] parts = TERM_SPLIT.split(stripped);
        var terms = new ArrayList<TermGroup>();
        var seenTerms = new LinkedHashSet<String>();
        for (String part : parts) {
            String token = part.strip();
            if (token.isEmpty()) {
                continue;
            }
            String dedupKey = token.toLowerCase(Locale.ROOT);
            if (!seenTerms.add(dedupKey)) {
                continue;
            }
            terms.add(expandTerm(token));
            if (terms.size() >= MAX_TERMS) {
                break;
            }
        }
        return new SearchPlan(stripped, List.copyOf(terms));
    }

    public static String escapeLike(String keyword) {
        return "%" + keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }

    /** 判定 2 码点 ngram 是否会被 MySQL 默认 {@code innodb_ft_enable_stopword=ON} 停用词表剔除。 */
    private static boolean isDefaultNgramStopwordBigram(String twoCodePointBigram) {
        String lower = twoCodePointBigram.toLowerCase(Locale.ROOT);
        if (lower.indexOf('a') >= 0 || lower.indexOf('i') >= 0) {
            return true;
        }
        return DEFAULT_TWO_CHAR_STOPWORDS.contains(lower);
    }

    /** 将单个词段变体安全分类为纯短语 FULLTEXT、停用词感知 FULLTEXT+LIKE 或单字/纯停用词 LIKE 回退。 */
    public static VariantPattern buildVariantPattern(String rawVariant) {
        String likePattern = escapeLike(rawVariant);
        List<String> runs = extractWordRuns(rawVariant);
        var ftTokens = new ArrayList<String>();
        boolean singleExactRun = runs.size() == 1 && runs.get(0).equals(rawVariant);
        boolean allBigramsSurvived = singleExactRun && rawVariant.codePointCount(0, rawVariant.length()) >= 2;
        for (String run : runs) {
            int[] codePoints = run.codePoints().toArray();
            if (codePoints.length < 2) {
                continue;
            }
            int segStart = -1;
            int segEnd = -1;
            for (int j = 0; j < codePoints.length - 1; j++) {
                String bigram = new String(codePoints, j, 2);
                if (isDefaultNgramStopwordBigram(bigram)) {
                    allBigramsSurvived = false;
                    if (segStart >= 0) {
                        ftTokens.add("+\"" + new String(codePoints, segStart, segEnd - segStart) + "\"");
                        segStart = -1;
                        segEnd = -1;
                    }
                } else {
                    if (segStart < 0) {
                        segStart = j;
                    }
                    segEnd = j + 2;
                }
            }
            if (segStart >= 0) {
                ftTokens.add("+\"" + new String(codePoints, segStart, segEnd - segStart) + "\"");
            }
        }
        if (allBigramsSurvived) {
            return new VariantPattern(rawVariant, "\"" + rawVariant + "\"", null, likePattern);
        }
        if (!ftTokens.isEmpty()) {
            return new VariantPattern(rawVariant, null, String.join(" ", ftTokens), likePattern);
        }
        return new VariantPattern(rawVariant, null, null, likePattern);
    }

    private static List<String> extractWordRuns(String text) {
        var runs = new ArrayList<String>();
        int n = text.length();
        int i = 0;
        while (i < n) {
            int cp = text.codePointAt(i);
            if (!isSearchWordCodePoint(cp)) {
                i += Character.charCount(cp);
                continue;
            }
            int start = i;
            while (i < n) {
                int nextCp = text.codePointAt(i);
                if (!isSearchWordCodePoint(nextCp)) {
                    break;
                }
                i += Character.charCount(nextCp);
            }
            runs.add(text.substring(start, i));
        }
        return runs;
    }

    private static boolean isSearchWordCodePoint(int cp) {
        if ((cp >= '0' && cp <= '9') || (cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z')) {
            return true;
        }
        Character.UnicodeBlock block = Character.UnicodeBlock.of(cp);
        return block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS
                || block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS_EXTENSION_A
                || block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS_EXTENSION_B
                || block == Character.UnicodeBlock.CJK_COMPATIBILITY_IDEOGRAPHS;
    }

    private static TermGroup expandTerm(String token) {
        String lower = token.toLowerCase(Locale.ROOT);
        // 1. 优先命中整词同义词（如 "封箱胶带"、"一次性手套"、"塑料杯"）
        List<String> exactSynonyms = SYNONYMS.get(lower);
        if (exactSynonyms != null && !exactSynonyms.isEmpty()) {
            // 若同时存在复合商品尾词（如 "塑料杯"），转为「词干同义组 AND 尾词」，避免误召回无尾词商品
            if (canSplitProductSuffix(token)) {
                String prefix = token.substring(0, token.length() - 1);
                String suffix = token.substring(token.length() - 1);
                List<String> prefixVariants = expandVariants(prefix, exactSynonyms);
                return new TermGroup(List.of(prefixVariants, List.of(suffix)));
            }
            return new TermGroup(List.of(expandVariants(token, exactSynonyms)));
        }
        // 2. 拆解常见中文复合商品尾词（如 "注塑杯" -> "注塑" + "杯"，"重型架" -> "重型" + "架"）
        if (canSplitProductSuffix(token)) {
            String prefix = token.substring(0, token.length() - 1);
            String suffix = token.substring(token.length() - 1);
            List<String> prefixSyn = SYNONYMS.get(prefix.toLowerCase(Locale.ROOT));
            List<String> prefixVariants = prefixSyn != null
                    ? expandVariants(prefix, prefixSyn)
                    : List.of(prefix);
            List<String> suffixSyn = SYNONYMS.get(suffix.toLowerCase(Locale.ROOT));
            List<String> suffixVariants = suffixSyn != null
                    ? expandVariants(suffix, suffixSyn)
                    : List.of(suffix);
            return new TermGroup(List.of(prefixVariants, suffixVariants));
        }
        return new TermGroup(List.of(List.of(token)));
    }

    private static boolean canSplitProductSuffix(String token) {
        if (token.length() < 3 || token.length() > 6) {
            return false;
        }
        char last = token.charAt(token.length() - 1);
        if (!COMMON_PRODUCT_SUFFIXES.contains(last)) {
            return false;
        }
        for (int i = 0; i < token.length(); i++) {
            if (!isCjk(token.charAt(i))) {
                return false;
            }
        }
        // 避免拆分“纸箱/纸杯/胶带”之外的常见专名（如“旗舰店”尾字不在集合中）
        return true;
    }

    private static boolean isCjk(char ch) {
        Character.UnicodeBlock block = Character.UnicodeBlock.of(ch);
        return block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS
                || block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS_EXTENSION_A
                || block == Character.UnicodeBlock.CJK_COMPATIBILITY_IDEOGRAPHS;
    }

    private static List<String> expandVariants(String primary, List<String> additions) {
        var variants = new LinkedHashSet<String>();
        variants.add(primary);
        if (additions != null) {
            for (String item : additions) {
                if (item != null && !item.isBlank()) {
                    variants.add(item.strip());
                }
                if (variants.size() >= MAX_SYNONYMS_PER_GROUP) {
                    break;
                }
            }
        }
        return List.copyOf(variants);
    }

    private static Map<String, List<String>> buildSynonyms() {
        var map = new LinkedHashMap<String, List<String>>();
        // 饮品/餐饮包装耗材
        map.put("塑料", List.of("PP", "PET", "PE", "注塑", "塑胶"));
        map.put("塑料杯", List.of("PP", "PET", "注塑", "奶茶", "饮品"));
        map.put("奶茶杯", List.of("饮品", "注塑", "PP", "塑料"));
        map.put("一次性杯", List.of("饮品", "奶茶", "注塑", "PP", "纸杯"));
        map.put("打包盒", List.of("餐盒", "快餐盒", "外卖盒", "保鲜盒"));
        map.put("餐盒", List.of("打包盒", "快餐盒", "外卖盒"));
        map.put("吸管", List.of("饮品管", "奶茶管", "PLA", "PP"));
        map.put("纸杯", List.of("纸", "咖啡杯", "热饮杯"));
        map.put("打包袋", List.of("手提袋", "外卖袋", "背心袋", "塑料袋"));
        map.put("塑料袋", List.of("手提袋", "背心袋", "打包袋", "PE袋"));
        map.put("垃圾袋", List.of("清洁袋", "加厚袋", "平口袋"));
        map.put("餐巾纸", List.of("抽纸", "纸巾", "面巾纸", "擦手纸"));
        map.put("抽纸", List.of("纸巾", "面巾纸", "餐巾纸"));
        // 物流包装/封箱耗材
        map.put("胶带", List.of("封箱", "胶纸", "透明胶", "BOPP"));
        map.put("封箱胶带", List.of("封箱胶", "胶带", "封箱", "透明胶", "BOPP"));
        map.put("透明胶", List.of("封箱胶带", "胶带", "BOPP"));
        map.put("纸箱", List.of("瓦楞", "快递箱", "包装箱", "周转箱"));
        map.put("快递箱", List.of("纸箱", "瓦楞", "飞机盒"));
        map.put("缠绕膜", List.of("拉伸膜", "托盘膜", "PE膜", "保鲜膜"));
        map.put("气泡膜", List.of("泡泡纸", "防震膜", "充气袋"));
        map.put("打包带", List.of("捆扎带", "PET带", "PP带"));
        map.put("热敏纸", List.of("面单纸", "标签纸", "不干胶", "快递单"));
        map.put("标签纸", List.of("热敏纸", "不干胶", "条码纸"));
        // 劳保防护/日杂五金
        map.put("手套", List.of("丁腈", "乳胶", "PVC", "劳保", "防护"));
        map.put("一次性手套", List.of("丁腈", "乳胶", "PE手套", "食品级手套"));
        map.put("丁腈", List.of("手套", "劳保", "防护"));
        map.put("劳保", List.of("防护", "工作服", "手套", "安全帽"));
        map.put("口罩", List.of("防护口罩", "KN95", "N95"));
        // 办公文具
        map.put("打印纸", List.of("A4", "复印纸", "办公用纸"));
        map.put("a4纸", List.of("A4", "复印纸", "打印纸"));
        map.put("中性笔", List.of("签字笔", "水笔", "圆珠笔", "办公笔"));
        map.put("文件夹", List.of("档案盒", "资料册", "快劳夹"));
        // 商业清仓/二手设备/仓储货架
        map.put("货架", List.of("重型架", "仓储架", "横梁架", "展示架", "陈列架"));
        map.put("重型货架", List.of("货架", "横梁", "仓储", "阁楼"));
        map.put("冷柜", List.of("冰柜", "冰箱", "冷藏", "冷冻", "展示柜"));
        map.put("冰柜", List.of("冷柜", "冷藏", "冷冻", "冰箱"));
        map.put("冰箱", List.of("冷柜", "冰柜", "冷藏", "冷冻"));
        map.put("收银台", List.of("收银机", "POS", "吧台", "前台"));
        map.put("收银机", List.of("POS", "收银台", "扫码枪"));
        map.put("厨具", List.of("厨房设备", "灶具", "不锈钢", "操作台", "工作台"));
        map.put("餐饮设备", List.of("厨具", "冷柜", "制冰机", "咖啡机", "操作台"));
        map.put("空调", List.of("柜机", "挂机", "中央空调", "制冷"));
        map.put("叉车", List.of("地牛", "堆高车", "搬运车", "液压车"));
        map.put("托盘", List.of("卡板", "栈板", "川字托盘", "田字托盘"));
        map.put("办公桌", List.of("工位", "电脑桌", "会议桌", "老板桌"));
        map.put("办公椅", List.of("转椅", "人体工学椅", "网布椅", "会议椅"));
        map.put("咖啡机", List.of("意式", "半自动", "磨豆机", "水吧"));
        map.put("制冰机", List.of("商用制冰", "冰块机", "水吧"));
        map.put("打印机", List.of("复印机", "一体机", "激光打印", "热敏打印"));
        map.put("电脑", List.of("台式机", "笔记本", "显示器", "主机"));
        return Map.copyOf(map);
    }
}
