package com.yifulu.market.cases;

import com.yifulu.market.cases.MerchantOnboardingCases.PayeeBackfillReport;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.stream.Stream;

/**
 * 商家收款主体（payeeRef）唯一占位与存量回填守卫。
 *
 * <p>在营（ACTIVE）与暂停（SUSPENDED）商家共同占据规范化后的 {@code payeeRef}（去首尾空白 + {@link Locale#ROOT} 大写摘要）。
 * 通过 {@code merchantPayeeArchive:merchants-v1} 版本标记实现稳态 O(1) 判定与一次性幂等回填：
 * <ul>
 *   <li>先抢占版本标记再扫描回填，确保 MySQL 并发首次写入串行化且无锁序死锁；</li>
 *   <li>按排序后的 {@code claimKey} 聚合历史商家，将存量重复收款户收敛为 {@code !ambiguous}，
 *       记录脱敏冲突商家分组日志与回填报告，既不拖垮无关商家准入，也继续以 409 {@code UNIQUE_CLAIM_CONFLICT} 拦截后续复用。</li>
 * </ul>
 */
final class MerchantPayeeBindings {
    static final String NAMESPACE = "merchantPayee";
    static final String INDEX_NAMESPACE = "merchantPayeeArchive";
    static final String INDEX_VERSION = "merchants-v1";
    static final String CONFLICT = "!ambiguous";
    static final String DUPLICATE_DETECTED_EVENT = "merchant.payee_backfill.duplicate_detected";
    private static final int PAGE_SIZE = 200;

    private record ReconcileResult(boolean backfilledSingle, List<String> newlyQuarantinedMerchants) {
        static final ReconcileResult NO_CHANGE = new ReconcileResult(false, List.of());
        static final ReconcileResult BACKFILLED_SINGLE = new ReconcileResult(true, List.of());

        static ReconcileResult quarantined(List<String> merchantIds) {
            return new ReconcileResult(false, merchantIds);
        }
    }

    private MerchantPayeeBindings() {
    }

    static String claimKey(SecurityPort security, String rawPayeeRef) {
        return security.hash(rawPayeeRef.strip().toUpperCase(Locale.ROOT));
    }

    static PayeeBackfillReport claim(
            Repository tx, SecurityPort security, String normalizedPayeeRef, String merchantId) {
        PayeeBackfillReport report = ensureIndexed(tx, security);
        tx.claim(NAMESPACE, claimKey(security, normalizedPayeeRef), merchantId);
        return report;
    }

    static PayeeBackfillReport backfillLegacyClaims(
            UnitOfWork uow, SecurityPort security, DiagnosticLogPort log) {
        boolean needsWrite = uow.readOnly(tx -> {
            if (tx.claimOwner(INDEX_NAMESPACE, INDEX_VERSION).isPresent()) {
                return false;
            }
            Map<String, List<String>> historicalGroups = collectHistoricalGroups(tx, security);
            for (Map.Entry<String, List<String>> entry : historicalGroups.entrySet()) {
                if (needsReconcile(tx, entry.getKey(), entry.getValue())) {
                    return true;
                }
            }
            return !historicalGroups.isEmpty();
        });
        if (!needsWrite) {
            return PayeeBackfillReport.EMPTY;
        }
        PayeeBackfillReport report = uow.transact(tx -> ensureIndexed(tx, security));
        emitDuplicateWarnings(log, report);
        return report;
    }

    static Map<String, List<String>> findDuplicateHistoricalGroups(UnitOfWork uow, SecurityPort security) {
        return uow.readOnly(tx -> {
            Map<String, List<String>> historicalGroups = collectHistoricalGroups(tx, security);
            var duplicates = new TreeMap<String, List<String>>();
            for (Map.Entry<String, List<String>> entry : historicalGroups.entrySet()) {
                List<String> colliding = resolveCollidingMerchants(tx, entry.getKey(), entry.getValue());
                if (colliding.size() >= 2) {
                    duplicates.put(entry.getKey(), colliding);
                }
            }
            return Collections.unmodifiableMap(duplicates);
        });
    }

    static void emitDuplicateWarnings(DiagnosticLogPort log, PayeeBackfillReport report) {
        if (log == null || report == null || report.duplicateMerchantGroups().isEmpty()) {
            return;
        }
        for (Map.Entry<String, List<String>> entry : report.duplicateMerchantGroups().entrySet()) {
            log.warn(
                    DUPLICATE_DETECTED_EVENT,
                    Map.of("claimKey", entry.getKey(), "merchantIds", entry.getValue()));
        }
    }

    static PayeeBackfillReport ensureIndexed(Repository tx, SecurityPort security) {
        if (tx.claimOwner(INDEX_NAMESPACE, INDEX_VERSION).isPresent()) {
            return PayeeBackfillReport.EMPTY;
        }
        tx.claim(INDEX_NAMESPACE, INDEX_VERSION, INDEX_VERSION);
        Map<String, List<String>> historicalGroups = collectHistoricalGroups(tx, security);
        int backfilledClaims = 0;
        int quarantinedConflicts = 0;
        var duplicateGroups = new TreeMap<String, List<String>>();
        for (Map.Entry<String, List<String>> entry : historicalGroups.entrySet()) {
            ReconcileResult result = reconcileHistoricalGroup(tx, entry.getKey(), entry.getValue());
            if (result.backfilledSingle()) {
                backfilledClaims++;
            } else if (!result.newlyQuarantinedMerchants().isEmpty()) {
                quarantinedConflicts++;
                duplicateGroups.put(entry.getKey(), result.newlyQuarantinedMerchants());
            }
        }
        return new PayeeBackfillReport(backfilledClaims, quarantinedConflicts, duplicateGroups);
    }

    private static Map<String, List<String>> collectHistoricalGroups(ReadRepository tx, SecurityPort security) {
        var groups = new TreeMap<String, List<String>>();
        String cursor = null;
        do {
            // 按主键 (aggregate_type, aggregate_id) 单序扫描，避免 READ COMMITTED 下
            // ACTIVE <-> SUSPENDED 并发切换在按 state 分段扫描间隙漏扫存量商家。
            List<Merchant> page = tx.query(Merchant.class, new Repository.Query(null, null, null, cursor, PAGE_SIZE));
            for (Merchant merchant : page) {
                if (!merchant.stateEnum().reservesPayeeRef()) {
                    continue;
                }
                if (merchant.payeeRef() == null || merchant.payeeRef().isBlank()) {
                    continue;
                }
                String key = claimKey(security, merchant.payeeRef());
                groups.computeIfAbsent(key, ignored -> new ArrayList<>()).add(merchant.id());
            }
            cursor = page.size() == PAGE_SIZE ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);

        var frozen = new TreeMap<String, List<String>>();
        for (Map.Entry<String, List<String>> entry : groups.entrySet()) {
            frozen.put(entry.getKey(), entry.getValue().stream().sorted().distinct().toList());
        }
        return frozen;
    }

    private static List<String> resolveCollidingMerchants(
            ReadRepository tx, String key, List<String> groupMerchantIds) {
        Optional<String> previous = tx.claimOwner(NAMESPACE, key);
        if (previous.isEmpty() || CONFLICT.equals(previous.get())) {
            return groupMerchantIds;
        }
        String existingOwner = previous.get();
        if (groupMerchantIds.contains(existingOwner)) {
            return groupMerchantIds;
        }
        return Stream.concat(groupMerchantIds.stream(), Stream.of(existingOwner))
                .sorted()
                .distinct()
                .toList();
    }

    private static boolean needsReconcile(ReadRepository tx, String key, List<String> merchantIds) {
        String desiredOwner = merchantIds.size() == 1 ? merchantIds.get(0) : CONFLICT;
        Optional<String> previous = tx.claimOwner(NAMESPACE, key);
        if (previous.isEmpty()) {
            return true;
        }
        String existingOwner = previous.get();
        return !existingOwner.equals(desiredOwner) && !CONFLICT.equals(existingOwner);
    }

    private static ReconcileResult reconcileHistoricalGroup(Repository tx, String key, List<String> merchantIds) {
        String desiredOwner = merchantIds.size() == 1 ? merchantIds.get(0) : CONFLICT;
        Optional<String> previous = tx.claimOwner(NAMESPACE, key);
        if (previous.isEmpty()) {
            tx.claim(NAMESPACE, key, desiredOwner);
            return CONFLICT.equals(desiredOwner)
                    ? ReconcileResult.quarantined(merchantIds)
                    : ReconcileResult.BACKFILLED_SINGLE;
        }
        String existingOwner = previous.get();
        if (existingOwner.equals(desiredOwner) || CONFLICT.equals(existingOwner)) {
            return ReconcileResult.NO_CHANGE;
        }
        List<String> colliding = Stream.concat(merchantIds.stream(), Stream.of(existingOwner))
                .sorted()
                .distinct()
                .toList();
        tx.releaseClaim(NAMESPACE, key, existingOwner);
        tx.claim(NAMESPACE, key, CONFLICT);
        return ReconcileResult.quarantined(colliding);
    }
}
