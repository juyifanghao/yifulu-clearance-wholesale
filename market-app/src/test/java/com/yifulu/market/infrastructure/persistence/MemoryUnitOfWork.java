package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.util.function.Function;
/** 真实事务快照的单进程测试实现。不是生产数据库，也不冒充 MySQL 测试。 */
public class MemoryUnitOfWork implements CatalogUnitOfWork {
    private static final java.util.concurrent.atomic.AtomicLong UPDATED_SEQ = new java.util.concurrent.atomic.AtomicLong(
            0L);
    protected static long nextUpdatedSeq() {
        return UPDATED_SEQ.incrementAndGet();
    }
    protected static void advanceUpdatedSeqFloor(long floor) {
        UPDATED_SEQ.updateAndGet(cur -> Math.max(cur, floor));
    }
    protected Map<String, Aggregate> data = new HashMap<>();
    protected Map<String, String> claims = new HashMap<>();
    protected Map<String, Long> updatedAt = new HashMap<>();
    protected void commit(Map<String, Aggregate> next, Map<String, String> nextClaims,
            Map<String, Long> nextUpdatedAt) {
        data = next;
        claims = nextClaims;
        updatedAt = nextUpdatedAt;
    }
    /** Test-only helper for hydrating historical snapshots with arbitrary persisted versions. */
    public synchronized void loadSnapshot(Aggregate aggregate) {
        String key = AggregateTypes.name(aggregate.getClass()) + ":" + aggregate.id();
        data.put(key, aggregate);
        updatedAt.put(key, nextUpdatedSeq());
    }
    /** Test-only helper for hydrating historical unique claims. */
    public synchronized void loadClaim(String namespace, String key, String ownerId) {
        claims.put(namespace + ":" + key, ownerId);
    }
    @Override
    public synchronized <T> T transact(Function<Repository, T> work) {
        var next = new HashMap<>(data);
        var unique = new HashMap<>(claims);
        var nextUpdated = new HashMap<>(updatedAt);
        T result = work.apply(new Tx(next, unique, nextUpdated, false));
        commit(next, unique, nextUpdated);
        return result;
    }
    @Override
    public synchronized <T> T readCatalog(Function<CatalogReadRepository, T> work) {
        return work.apply(new Tx(data, claims, updatedAt, true));
    }
    @Override
    public synchronized PiiEncryptionStatus piiEncryptionStatus() {
        return new PiiEncryptionStatus(
                AggregateEnvelopeCipher.SENSITIVE_TYPES.size(),
                0L,
                0L,
                activeEncryptionKeyId(),
                true);
    }
    protected static final class Tx implements Repository, CatalogReadRepository {
        final Map<String, Aggregate> data;
        final Map<String, String> claims;
        final Map<String, Long> updatedAt;
        final boolean readOnly;
        Tx(Map<String, Aggregate> d, Map<String, String> c, Map<String, Long> u, boolean ro) {
            data = d;
            claims = c;
            updatedAt = u;
            readOnly = ro;
        }
        String key(Class<?> type, String id) {
            return AggregateTypes.name(type) + ":" + id;
        }
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            return Optional.ofNullable(type.cast(data.get(key(type, id))));
        }
        @Override
        public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            // 外层 transact() 为 synchronized 单进程串行，显式实现避免默认回退静默丢锁语义。
            return find(type, id);
        }
        @Override
        public <T extends Aggregate> Map<String, Long> countByMerchant(Class<T> type, Set<String> merchantIds,
                String state) {
            Objects.requireNonNull(state);
            var counts = new HashMap<String, Long>();
            if (!merchantIds.isEmpty())
                for (var row : data.values()) {
                    if (type.isInstance(row) && state.equals(row.state()) && merchantIds.contains(row.merchantId()))
                        counts.merge(row.merchantId(), 1L, Long::sum);
                }
            return Map.copyOf(counts);
        }
        @Override
        public <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
            var counts = new HashMap<String, Long>();
            for (var row : data.values()) {
                if (type.isInstance(row) && (merchantId == null || merchantId.equals(row.merchantId())))
                    counts.merge(row.state(), 1L, Long::sum);
            }
            return Map.copyOf(counts);
        }
        public <T extends Aggregate> List<T> query(Class<T> type, Query q) {
            return data.values().stream().filter(type::isInstance).map(type::cast)
                    .filter(a -> q.ownerId() == null || a.ownerId().equals(q.ownerId()))
                    .filter(a -> q.merchantId() == null || a.merchantId().equals(q.merchantId()))
                    .filter(a -> q.state() == null || a.state().equals(q.state()))
                    .filter(a -> q.afterId() == null || a.id().compareTo(q.afterId()) > 0)
                    .sorted(Comparator.comparing(Aggregate::id)).limit(q.limit()).toList();
        }
        @Override
        public <T extends Aggregate> List<T> queryNewest(Class<T> type, Query q) {
            return queryNewestPage(type, q).items();
        }
        @Override
        public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query pageQuery) {
            Long cursorTs = null;
            String cursorId = null;
            if (pageQuery.afterId() != null) {
                var composite = CompositeCursor.tryParse(pageQuery.afterId());
                if (composite.isPresent()) {
                    cursorTs = composite.get().updatedAtMs();
                    cursorId = composite.get().aggregateId();
                } else {
                    T anchor = find(type, pageQuery.afterId()).orElse(null);
                    if (anchor == null
                            || (pageQuery.ownerId() != null && !anchor.ownerId().equals(pageQuery.ownerId()))
                            || (pageQuery.merchantId() != null && !anchor.merchantId().equals(pageQuery.merchantId()))
                            || (pageQuery.state() != null && !anchor.state().equals(pageQuery.state())))
                        return new NewestPage<>(List.of(), null);
                    cursorTs = updatedAt.getOrDefault(key(type, pageQuery.afterId()), 0L);
                    cursorId = pageQuery.afterId();
                }
            }
            final Long resolvedCursorTs = cursorTs;
            final String resolvedCursorId = cursorId;
            var entries = data.values().stream().filter(type::isInstance).map(type::cast)
                    .filter(a -> pageQuery.ownerId() == null || a.ownerId().equals(pageQuery.ownerId()))
                    .filter(a -> pageQuery.merchantId() == null || a.merchantId().equals(pageQuery.merchantId()))
                    .filter(a -> pageQuery.state() == null || a.state().equals(pageQuery.state()))
                    .filter(a -> {
                        if (resolvedCursorTs == null)
                            return true;
                        long ts = updatedAt.getOrDefault(key(type, a.id()), 0L);
                        return ts <= resolvedCursorTs
                                && (ts < resolvedCursorTs || a.id().compareTo(resolvedCursorId) > 0);
                    })
                    .sorted(Comparator.<T>comparingLong(a -> updatedAt.getOrDefault(key(type, a.id()), 0L))
                            .reversed()
                            .thenComparing(Aggregate::id))
                    .limit(pageQuery.limit())
                    .map(a -> new NewestEntry<>(a, updatedAt.getOrDefault(key(type, a.id()), 0L)))
                    .toList();
            String nextCursor = entries.size() < pageQuery.limit() || entries.isEmpty()
                    ? null
                    : entries.get(entries.size() - 1).cursor();
            return new NewestPage<>(entries, nextCursor);
        }
        @Override
        public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
            String kw = catalogQuery.keyword() == null ? null : catalogQuery.keyword().toLowerCase(Locale.ROOT);
            return data.values().stream().filter(Listing.class::isInstance).map(Listing.class::cast)
                    .filter(l -> l.state().equals("PUBLISHED"))
                    .filter(l -> catalogQuery.afterId() == null || l.id().compareTo(catalogQuery.afterId()) > 0)
                    .filter(l -> catalogQuery.scene() == null || l.scene().equals(catalogQuery.scene()))
                    .filter(l -> catalogQuery.merchantId() == null || l.merchantId().equals(catalogQuery.merchantId()))
                    .filter(listing -> {
                        var m = find(Merchant.class, listing.merchantId()).orElse(null);
                        if (m == null || !m.state().equals("ACTIVE"))
                            return false;
                        if (listing.scene().equals("CLEARANCE")) {
                            if (catalogQuery.spuId() != null)
                                return false;
                            var lot = find(ClearanceLot.class, listing.targetId()).orElse(null);
                            if (lot == null || !catalogQuery.activeAt().isBefore(lot.expiresAt()))
                                return false;
                            if (catalogQuery.category() != null && !lot.category().equals(catalogQuery.category()))
                                return false;
                            if (catalogQuery.saleMode() != null && !lot.saleMode().equals(catalogQuery.saleMode()))
                                return false;
                            return kw == null || lot.title().toLowerCase(Locale.ROOT).contains(kw);
                        } else {
                            if (catalogQuery.saleMode() != null)
                                return false;
                            var off = find(WholesaleOffer.class, listing.targetId()).orElse(null);
                            if (off == null)
                                return false;
                            if (catalogQuery.category() != null && !off.category().equals(catalogQuery.category()))
                                return false;
                            if (catalogQuery.spuId() != null && !off.spuId().equals(catalogQuery.spuId()))
                                return false;
                            return kw == null || off.title().toLowerCase(Locale.ROOT).contains(kw)
                                    || off.skuCode().toLowerCase(Locale.ROOT).contains(kw);
                        }
                    })
                    .sorted(Comparator.comparing(Listing::id))
                    .limit(catalogQuery.limit())
                    .map(Listing::id)
                    .toList();
        }
        public void save(Aggregate aggregate, long expected) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            String key = key(aggregate.getClass(), aggregate.id());
            Aggregate old = data.get(key);
            if (expected == -1) {
                BusinessException.require(old == null && aggregate.version() == 0,
                        PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT);
            } else
                BusinessException.require(old != null && old.version() == expected && aggregate.version() > expected,
                        CommonErrorCode.VERSION_CONFLICT);
            data.put(key, aggregate);
            updatedAt.put(key, nextUpdatedSeq());
        }
        public Optional<String> claimOwner(String ns, String key) {
            return Optional.ofNullable(claims.get(ns + ":" + key));
        }
        public void claim(String ns, String key, String owner) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            String existing = claims.putIfAbsent(ns + ":" + key, owner);
            BusinessException.require(existing == null || existing.equals(owner),
                    CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        }
        @Override
        public void releaseClaim(String ns, String key, String owner) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            claims.remove(ns + ":" + key, owner);
        }
    }
}
