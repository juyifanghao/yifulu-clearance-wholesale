package com.yifulu.market.cases;

import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/**
 * 商家收款主体（payeeRef）唯一占位与存量回填守卫。
 *
 * <p>在营（ACTIVE）与暂停（SUSPENDED）商家共同占据规范化后的 {@code payeeRef}（去首尾空白 + {@link Locale#ROOT} 大写摘要）。
 * 通过 {@code merchantPayeeArchive:merchants-v1} 版本标记实现稳态 O(1) 判定与一次性幂等回填：
 * <ul>
 *   <li>先抢占版本标记再扫描回填，确保 MySQL 并发首次写入串行化且无锁序死锁；</li>
 *   <li>按排序后的 {@code claimKey} 聚合历史商家，将存量重复收款户收敛为 {@code !ambiguous}，
 *       既不拖垮无关商家准入，也继续以 409 {@code UNIQUE_CLAIM_CONFLICT} 拦截后续复用。</li>
 * </ul>
 */
final class MerchantPayeeBindings {
    static final String NAMESPACE = "merchantPayee";
    static final String INDEX_NAMESPACE = "merchantPayeeArchive";
    static final String INDEX_VERSION = "merchants-v1";
    static final String CONFLICT = "!ambiguous";
    private static final int PAGE_SIZE = 200;

    private MerchantPayeeBindings() {
    }

    static String claimKey(SecurityPort security, String rawPayeeRef) {
        return security.hash(rawPayeeRef.strip().toUpperCase(Locale.ROOT));
    }

    static void claim(Repository tx, SecurityPort security, String normalizedPayeeRef, String merchantId) {
        ensureIndexed(tx, security);
        tx.claim(NAMESPACE, claimKey(security, normalizedPayeeRef), merchantId);
    }

    static void backfillLegacyClaims(UnitOfWork uow, SecurityPort security) {
        boolean needsWrite = uow.readOnly(tx -> {
            if (tx.claimOwner(INDEX_NAMESPACE, INDEX_VERSION).isPresent()) {
                return false;
            }
            Map<String, String> historicalOwners = collectHistoricalOwners(tx, security);
            for (var entry : historicalOwners.entrySet()) {
                if (needsReconcile(tx, entry.getKey(), entry.getValue())) {
                    return true;
                }
            }
            return false;
        });
        if (!needsWrite) {
            return;
        }
        uow.transact(tx -> {
            ensureIndexed(tx, security);
            return null;
        });
    }

    static void ensureIndexed(Repository tx, SecurityPort security) {
        if (tx.claimOwner(INDEX_NAMESPACE, INDEX_VERSION).isPresent()) {
            return;
        }
        tx.claim(INDEX_NAMESPACE, INDEX_VERSION, INDEX_VERSION);
        Map<String, String> historicalOwners = collectHistoricalOwners(tx, security);
        for (var entry : historicalOwners.entrySet()) {
            reconcileHistoricalClaim(tx, entry.getKey(), entry.getValue());
        }
    }

    private static Map<String, String> collectHistoricalOwners(ReadRepository tx, SecurityPort security) {
        var owners = new TreeMap<String, String>();
        String cursor = null;
        do {
            // 按主键 (aggregate_type, aggregate_id) 单序扫描，避免 READ COMMITTED 下
            // ACTIVE <-> SUSPENDED 并发切换在按 state 分段扫描间隙漏扫存量商家。
            var page = tx.query(Merchant.class, new Repository.Query(null, null, null, cursor, PAGE_SIZE));
            for (var merchant : page) {
                if (!merchant.stateEnum().reservesPayeeRef()) {
                    continue;
                }
                if (merchant.payeeRef() == null || merchant.payeeRef().isBlank()) {
                    continue;
                }
                String key = claimKey(security, merchant.payeeRef());
                owners.merge(key, merchant.id(), (previous, next) -> previous.equals(next) ? previous : CONFLICT);
            }
            cursor = page.size() == PAGE_SIZE ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return owners;
    }

    private static boolean needsReconcile(ReadRepository tx, String key, String desiredOwner) {
        var previous = tx.claimOwner(NAMESPACE, key);
        if (previous.isEmpty()) {
            return true;
        }
        String existingOwner = previous.get();
        return !existingOwner.equals(desiredOwner) && !CONFLICT.equals(existingOwner);
    }

    private static void reconcileHistoricalClaim(Repository tx, String key, String desiredOwner) {
        var previous = tx.claimOwner(NAMESPACE, key);
        if (previous.isEmpty()) {
            tx.claim(NAMESPACE, key, desiredOwner);
            return;
        }
        String existingOwner = previous.get();
        if (existingOwner.equals(desiredOwner) || CONFLICT.equals(existingOwner)) {
            return;
        }
        tx.releaseClaim(NAMESPACE, key, existingOwner);
        tx.claim(NAMESPACE, key, CONFLICT);
    }
}
