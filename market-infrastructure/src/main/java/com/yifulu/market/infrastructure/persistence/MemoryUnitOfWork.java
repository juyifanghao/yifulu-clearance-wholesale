package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.*;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.types.*;
import java.util.*;
import java.util.function.Function;
/** 真实事务快照的单进程测试实现。不是生产数据库，也不冒充 MySQL 测试。 */
public class MemoryUnitOfWork implements UnitOfWork {
    protected Map<String, Aggregate> data = new HashMap<>();
    protected Map<String, String> claims = new HashMap<>();
    protected void commit(Map<String, Aggregate> next, Map<String, String> nextClaims) {
        data = next;
        claims = nextClaims;
    }
    @Override
    public synchronized <T> T transact(Function<Repository, T> work) {
        var next = new HashMap<>(data);
        var unique = new HashMap<>(claims);
        T result = work.apply(new Tx(next, unique, false));
        commit(next, unique);
        return result;
    }
    @Override
    public synchronized <T> T readOnly(Function<ReadRepository, T> work) {
        return work.apply(new Tx(data, claims, true));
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
    protected static final class Tx implements Repository {
        final Map<String, Aggregate> data;
        final Map<String, String> claims;
        final boolean readOnly;
        Tx(Map<String, Aggregate> d, Map<String, String> c, boolean ro) {
            data = d;
            claims = c;
            readOnly = ro;
        }
        String key(Class<?> type, String id) {
            return AggregateTypes.name(type) + ":" + id;
        }
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            return Optional.ofNullable(type.cast(data.get(key(type, id))));
        }
        public <T extends Aggregate> List<T> query(Class<T> type, Query q) {
            return data.values().stream().filter(type::isInstance).map(type::cast)
                    .filter(a -> q.ownerId() == null || a.ownerId().equals(q.ownerId()))
                    .filter(a -> q.merchantId() == null || a.merchantId().equals(q.merchantId()))
                    .filter(a -> q.state() == null || a.state().equals(q.state()))
                    .filter(a -> q.afterId() == null || a.id().compareTo(q.afterId()) > 0)
                    .sorted(Comparator.comparing(Aggregate::id)).limit(q.limit()).toList();
        }
        public List<String> searchCatalogIds(CatalogQuery q) {
            String kw = q.keyword() == null ? null : q.keyword().toLowerCase(Locale.ROOT);
            return data.values().stream().filter(Listing.class::isInstance).map(Listing.class::cast)
                    .filter(l -> l.state().equals("PUBLISHED"))
                    .filter(l -> q.afterId() == null || l.id().compareTo(q.afterId()) > 0)
                    .filter(l -> q.scene() == null || l.scene().equals(q.scene()))
                    .filter(l -> q.merchantId() == null || l.merchantId().equals(q.merchantId()))
                    .filter(l -> {
                        var m = find(Merchant.class, l.merchantId()).orElse(null);
                        if (m == null || !m.state().equals("ACTIVE"))
                            return false;
                        if (l.scene().equals("CLEARANCE")) {
                            if (q.spuId() != null)
                                return false;
                            var lot = find(ClearanceLot.class, l.targetId()).orElse(null);
                            if (lot == null || !q.activeAt().isBefore(lot.expiresAt()))
                                return false;
                            if (q.category() != null && !lot.category().equals(q.category()))
                                return false;
                            if (q.saleMode() != null && !lot.saleMode().equals(q.saleMode()))
                                return false;
                            return kw == null || lot.title().toLowerCase(Locale.ROOT).contains(kw);
                        } else {
                            if (q.saleMode() != null)
                                return false;
                            var off = find(WholesaleOffer.class, l.targetId()).orElse(null);
                            if (off == null)
                                return false;
                            if (q.category() != null && !off.category().equals(q.category()))
                                return false;
                            if (q.spuId() != null && !off.spuId().equals(q.spuId()))
                                return false;
                            return kw == null || off.title().toLowerCase(Locale.ROOT).contains(kw)
                                    || off.skuCode().toLowerCase(Locale.ROOT).contains(kw);
                        }
                    })
                    .sorted(Comparator.comparing(Listing::id))
                    .limit(q.limit())
                    .map(Listing::id)
                    .toList();
        }
        public void save(Aggregate a, long expected) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            String key = key(a.getClass(), a.id());
            Aggregate old = data.get(key);
            if (expected == -1) {
                BusinessException.require(old == null && a.version() == 0, "DUPLICATE_OR_BAD_INSERT");
            } else
                BusinessException.require(old != null && old.version() == expected && a.version() > expected,
                        "VERSION_CONFLICT");
            data.put(key, a);
        }
        public Optional<String> claimOwner(String ns, String key) {
            return Optional.ofNullable(claims.get(ns + ":" + key));
        }
        public void claim(String ns, String key, String owner) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            String existing = claims.putIfAbsent(ns + ":" + key, owner);
            BusinessException.require(existing == null || existing.equals(owner), "UNIQUE_CLAIM_CONFLICT");
        }
        @Override
        public void releaseClaim(String ns, String key, String owner) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            claims.remove(ns + ":" + key, owner);
        }
    }
}
