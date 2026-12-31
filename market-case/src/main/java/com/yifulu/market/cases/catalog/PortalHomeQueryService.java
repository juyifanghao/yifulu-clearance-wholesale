package com.yifulu.market.cases.catalog;

import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO;
import com.yifulu.market.api.dto.trade.FrequentPurchaseItemResponseDTO;
import com.yifulu.market.cases.commerce.FrequentPurchaseQueryService;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 旗舰首屏聚合只读 CQRS 查询服务（{@code GET /api/portal/home}）。
 *
 * <p>公开无状态区块委托外部 Bean {@link PortalHomePublicCacheService} 走 Spring Cache（30s TTL），
 * 登录态 {@code quickRebuy} 按当前 {@link Actor} 实时加载；类级刻意不加 {@code @Transactional}，
 * 避免挂起外层只读连接再触发内层 {@code NOT_SUPPORTED} 缓存查询导致 HikariCP 双连接池死锁。
 */
@Service
public class PortalHomeQueryService {
    public static final String BRAND_NAME = "聚方好货";
    public static final String LEGAL_ENTITY_NAME = "江西聚方好智能科技有限公司";
    public static final String SUPPORT_PHONE = "400-800-1688";

    private static final long FLASH_WINDOW_MS = 8L * 3600L * 1000L;
    private static final int MAX_QUICK_REBUY = 4;

    private final PortalHomePublicCacheService publicCache;
    private final ReadOnlyCaseRuntime runtime;
    private final FrequentPurchaseQueryService frequentPurchases;

    public PortalHomeQueryService(
            QueryFacade queries,
            ReadOnlyCaseRuntime runtime,
            FrequentPurchaseQueryService frequentPurchases) {
        this(new PortalHomePublicCacheService(queries, runtime), runtime, frequentPurchases);
    }

    @Autowired
    public PortalHomeQueryService(
            PortalHomePublicCacheService publicCache,
            ReadOnlyCaseRuntime runtime,
            FrequentPurchaseQueryService frequentPurchases) {
        this.publicCache = Objects.requireNonNull(publicCache, "publicCache");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.frequentPurchases = Objects.requireNonNull(frequentPurchases, "frequentPurchases");
    }

    public PortalHomeResponseDTO loadHome(Actor actor) {
        Instant now = runtime.now();
        long nowEpochMs = now.toEpochMilli();
        long flashEndsAtEpochMs = ((nowEpochMs / FLASH_WINDOW_MS) + 1L) * FLASH_WINDOW_MS;
        Settings settings = runtime.settings();

        PortalHomePublicCacheService.PublicPortalHomeSnapshot snapshot = publicCache.loadPublic(settings);

        List<FrequentPurchaseItemResponseDTO> quickRebuy = actor == null
                ? List.of()
                : frequentPurchases.query(actor, null, MAX_QUICK_REBUY).items();

        return new PortalHomeResponseDTO(
                nowEpochMs,
                BRAND_NAME,
                LEGAL_ENTITY_NAME,
                SUPPORT_PHONE,
                settings.siteNotice(),
                settings.enabledSceneNames(),
                settings.allowedSellerTypeNames(),
                snapshot.banners(),
                snapshot.kingkongCategories(),
                snapshot.dualChannels(),
                flashEndsAtEpochMs,
                snapshot.flashDeals(),
                snapshot.hotRankings(),
                quickRebuy);
    }
}
