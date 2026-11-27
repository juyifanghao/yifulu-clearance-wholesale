package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.*;
import com.yifulu.market.types.*;
import javax.sql.DataSource;
import java.sql.*;
import java.util.*;
import java.util.function.*;
/** MySQL 8 实现：聚合快照 + 同步目录读投影 + 筛选索引 + 唯一认领；支持 DataSource 连接池与读写锁分离。 */
public final class JdbcUnitOfWork implements UnitOfWork {
    @FunctionalInterface
    public interface ConnectionFactory {
        Connection open() throws SQLException;
    }
    private final ConnectionFactory factory;
    private final Codec codec;
    private final AutoCloseable closer;
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec) {
        this(factory, codec, null);
    }
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec, AutoCloseable closer) {
        this.factory = factory;
        this.codec = codec;
        this.closer = closer;
    }
    public JdbcUnitOfWork(DataSource dataSource, Codec codec) {
        this(dataSource::getConnection, codec, dataSource instanceof AutoCloseable c ? c : null);
    }
    public JdbcUnitOfWork(String url, String username, String password, Codec codec) {
        this(() -> DriverManager.getConnection(url, username, password), codec, null);
    }
    private static final int MAX_DEADLOCK_RETRIES = 3;
    @Override
    public <T> T transact(Function<Repository, T> work) {
        for (int attempt = 1;; attempt++) {
            try (var connection = factory.open()) {
                connection.setAutoCommit(false);
                connection.setReadOnly(false);
                connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
                try {
                    T result = work.apply(new Tx(connection, true));
                    connection.commit();
                    return result;
                } catch (RuntimeException | Error e) {
                    try {
                        connection.rollback();
                    } catch (SQLException rollback) {
                        e.addSuppressed(rollback);
                    }
                    if (isDeadlockConflict(e) && attempt < MAX_DEADLOCK_RETRIES && backoffDeadlock(attempt)) {
                        continue;
                    }
                    throw e;
                }
            } catch (SQLException e) {
                if (e.getErrorCode() == 1213 && attempt < MAX_DEADLOCK_RETRIES && backoffDeadlock(attempt)) {
                    continue;
                }
                throw sqlError(e);
            }
        }
    }
    private static boolean isDeadlockConflict(Throwable t) {
        for (Throwable cur = t; cur != null; cur = cur.getCause()) {
            if (cur instanceof SQLException sql && sql.getErrorCode() == 1213)
                return true;
        }
        return false;
    }
    private static boolean backoffDeadlock(int attempt) {
        if (Thread.currentThread().isInterrupted())
            return false;
        try {
            Thread.sleep(15L * attempt);
            return true;
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            return false;
        }
    }
    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        try (var connection = factory.open()) {
            connection.setAutoCommit(false);
            connection.setReadOnly(true);
            connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            try {
                T result = work.apply(new Tx(connection, false));
                connection.rollback();
                return result;
            } catch (RuntimeException | Error e) {
                try {
                    connection.rollback();
                } catch (SQLException rollback) {
                    e.addSuppressed(rollback);
                }
                throw e;
            } finally {
                try {
                    connection.setReadOnly(false);
                } catch (SQLException ignored) {
                }
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public boolean healthy() {
        try (var connection = factory.open()) {
            return connection.isValid(2);
        } catch (Exception e) {
            return false;
        }
    }
    @Override
    public void close() {
        if (closer != null)
            try {
                closer.close();
            } catch (Exception e) {
                throw new IllegalStateException("Failed to close JDBC pool", e);
            }
    }
    private RuntimeException sqlError(SQLException e) {
        if (e.getSQLState() != null && e.getSQLState().startsWith("23"))
            return new BusinessException("DATABASE_CONSTRAINT_CONFLICT");
        if (e.getErrorCode() == 1213 || e.getErrorCode() == 1205) {
            var ex = new BusinessException("DATABASE_RETRYABLE_CONFLICT");
            ex.initCause(e);
            return ex;
        }
        return new IllegalStateException("Database operation failed; check server-side SQLState " + e.getSQLState(), e);
    }
    private final class Tx implements Repository {
        final Connection c;
        final boolean locking;
        Tx(Connection c, boolean locking) {
            this.c = c;
            this.locking = locking;
        }
        private <T extends Aggregate> Optional<T> peek(Class<T> type, String id) throws SQLException {
            try (var p = c.prepareStatement(
                    "SELECT payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?")) {
                p.setString(1, AggregateTypes.name(type));
                p.setString(2, id);
                try (var r = p.executeQuery()) {
                    return r.next() ? Optional.of(codec.decodeSnapshot(r.getString(1), type)) : Optional.empty();
                }
            }
        }
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            return selectById(type, id, false);
        }
        @Override
        public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
            if (!locking)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            return selectById(type, id, true);
        }
        private <T extends Aggregate> Optional<T> selectById(Class<T> type, String id, boolean forUpdate) {
            String sql = "SELECT payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?"
                    + (forUpdate ? " FOR UPDATE" : "");
            try (var p = c.prepareStatement(sql)) {
                p.setString(1, AggregateTypes.name(type));
                p.setString(2, id);
                try (var r = p.executeQuery()) {
                    return r.next() ? Optional.of(codec.decodeSnapshot(r.getString(1), type)) : Optional.empty();
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        @Override
        public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
            String typeName = AggregateTypes.name(type);
            if (ids == null || ids.isEmpty())
                return Map.of();
            var uniqueIds = new ArrayList<String>();
            var seen = new HashSet<String>();
            for (String id : ids) {
                if (id != null && !id.isBlank() && seen.add(id))
                    uniqueIds.add(id);
            }
            if (uniqueIds.isEmpty())
                return Map.of();
            var fetched = new HashMap<String, T>(uniqueIds.size());
            for (int start = 0; start < uniqueIds.size(); start += 200) {
                List<String> chunk = uniqueIds.subList(start, Math.min(start + 200, uniqueIds.size()));
                String placeholders = String.join(",", Collections.nCopies(chunk.size(), "?"));
                String sql = "SELECT aggregate_id, payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id IN ("
                        + placeholders + ")";
                try (var p = c.prepareStatement(sql)) {
                    p.setString(1, typeName);
                    for (int i = 0; i < chunk.size(); i++)
                        p.setString(i + 2, chunk.get(i));
                    try (var r = p.executeQuery()) {
                        while (r.next())
                            fetched.put(r.getString(1), codec.decodeSnapshot(r.getString(2), type));
                    }
                } catch (SQLException e) {
                    throw sqlError(e);
                }
            }
            var ordered = new LinkedHashMap<String, T>(fetched.size());
            for (String id : uniqueIds) {
                T val = fetched.get(id);
                if (val != null)
                    ordered.put(id, val);
            }
            return Collections.unmodifiableMap(ordered);
        }
        public <T extends Aggregate> List<T> query(Class<T> type, Query q) {
            StringBuilder sql = new StringBuilder("SELECT payload FROM aggregate_snapshot WHERE aggregate_type=?");
            var args = new ArrayList<String>();
            args.add(AggregateTypes.name(type));
            if (q.ownerId() != null) {
                sql.append(" AND owner_id=?");
                args.add(q.ownerId());
            }
            if (q.merchantId() != null) {
                sql.append(" AND merchant_id=?");
                args.add(q.merchantId());
            }
            if (q.state() != null) {
                sql.append(" AND aggregate_state=?");
                args.add(q.state());
            }
            if (q.afterId() != null) {
                sql.append(" AND aggregate_id>?");
                args.add(q.afterId());
            }
            sql.append(" ORDER BY aggregate_id LIMIT ?");
            try (var p = c.prepareStatement(sql.toString())) {
                for (int i = 0; i < args.size(); i++)
                    p.setString(i + 1, args.get(i));
                p.setInt(args.size() + 1, q.limit());
                try (var r = p.executeQuery()) {
                    var out = new ArrayList<T>();
                    while (r.next())
                        out.add(codec.decodeSnapshot(r.getString(1), type));
                    return out;
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        public List<String> searchCatalogIds(CatalogQuery q) {
            StringBuilder sql = new StringBuilder(
                    "SELECT listing_id FROM catalog_projection WHERE listing_state='PUBLISHED' AND merchant_state='ACTIVE' AND (expires_at_ms IS NULL OR expires_at_ms>?)");
            var args = new ArrayList<Object>();
            args.add(q.activeAt().toEpochMilli());
            if (q.scene() != null) {
                sql.append(" AND scene=?");
                args.add(q.scene());
            }
            if (q.category() != null) {
                sql.append(" AND category=?");
                args.add(q.category());
            }
            if (q.merchantId() != null) {
                sql.append(" AND merchant_id=?");
                args.add(q.merchantId());
            }
            if (q.spuId() != null) {
                sql.append(" AND spu_id=?");
                args.add(q.spuId());
            }
            if (q.saleMode() != null) {
                sql.append(" AND sale_mode=?");
                args.add(q.saleMode());
            }
            if (q.keyword() != null) {
                String escaped = "%" + q.keyword().replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
                sql.append(" AND (title LIKE ? ESCAPE '!' OR sku_code LIKE ? ESCAPE '!')");
                args.add(escaped);
                args.add(escaped);
            }
            if (q.afterId() != null) {
                sql.append(" AND listing_id>?");
                args.add(q.afterId());
            }
            sql.append(" ORDER BY listing_id LIMIT ?");
            args.add(q.limit());
            try (var p = c.prepareStatement(sql.toString())) {
                for (int i = 0; i < args.size(); i++)
                    p.setObject(i + 1, args.get(i));
                try (var r = p.executeQuery()) {
                    var out = new ArrayList<String>();
                    while (r.next())
                        out.add(r.getString(1));
                    return out;
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        public void save(Aggregate a, long expected) {
            if (!locking)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            BusinessException.require(expected == -1 ? a.version() == 0 : a.version() > expected,
                    "INVALID_AGGREGATE_VERSION");
            String sql = expected == -1
                    ? "INSERT INTO aggregate_snapshot(owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version,aggregate_type,aggregate_id) VALUES(?,?,?,?,?,?,?,?)"
                    : "UPDATE aggregate_snapshot SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=?,payload_schema_version=? WHERE aggregate_type=? AND aggregate_id=? AND version=?";
            try (var p = c.prepareStatement(sql)) {
                p.setString(1, a.ownerId());
                p.setString(2, a.merchantId());
                p.setString(3, a.state());
                p.setLong(4, a.version());
                p.setString(5, codec.encode(a));
                p.setInt(6, AggregateTypes.PAYLOAD_SCHEMA_VERSION);
                p.setString(7, AggregateTypes.name(a.getClass()));
                p.setString(8, a.id());
                if (expected != -1)
                    p.setLong(9, expected);
                BusinessException.require(p.executeUpdate() == 1, "VERSION_CONFLICT");
                syncProjection(a);
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        private void syncProjection(Aggregate a) throws SQLException {
            if (a instanceof Merchant m) {
                try (var p = c.prepareStatement("UPDATE catalog_projection SET merchant_state=? WHERE merchant_id=?")) {
                    p.setString(1, m.state());
                    p.setString(2, m.id());
                    p.executeUpdate();
                }
            } else if (a instanceof InventoryItem inv) {
                try (var p = c.prepareStatement("UPDATE catalog_projection SET available_qty=? WHERE listing_id=?")) {
                    p.setInt(1, inv.available());
                    p.setString(2, inv.id());
                    p.executeUpdate();
                }
            } else if (a instanceof ClearanceLot lot) {
                try (var p = c.prepareStatement(
                        "UPDATE catalog_projection SET category=?,sale_mode=?,price_cents=?,expires_at_ms=?,title=? WHERE listing_id=?")) {
                    p.setString(1, lot.category());
                    p.setString(2, lot.saleMode());
                    p.setLong(3, lot.unitOrLotPriceCents());
                    p.setLong(4, lot.expiresAt().toEpochMilli());
                    p.setString(5, lot.title());
                    p.setString(6, lot.id());
                    p.executeUpdate();
                }
            } else if (a instanceof WholesaleOffer off) {
                try (var p = c.prepareStatement(
                        "UPDATE catalog_projection SET category=?,spu_id=?,sku_code=?,price_cents=?,title=? WHERE listing_id=?")) {
                    p.setString(1, off.category());
                    p.setString(2, off.spuId());
                    p.setString(3, off.skuCode());
                    p.setLong(4, off.tiers().get(0).unitPriceCents());
                    p.setString(5, off.title());
                    p.setString(6, off.id());
                    p.executeUpdate();
                }
            } else if (a instanceof Listing l) {
                String merchantState = peek(Merchant.class, l.merchantId()).map(Merchant::state).orElse("");
                int avail = peek(InventoryItem.class, l.targetId()).map(InventoryItem::available).orElse(0);
                String category = "", spuId = "", skuCode = "", saleMode = "", title = "";
                long priceCents = 0;
                Long expiresAtMs = null;
                if (l.scene().equals("CLEARANCE")) {
                    var lotOpt = peek(ClearanceLot.class, l.targetId());
                    if (lotOpt.isPresent()) {
                        var lot = lotOpt.get();
                        category = lot.category();
                        saleMode = lot.saleMode();
                        priceCents = lot.unitOrLotPriceCents();
                        expiresAtMs = lot.expiresAt().toEpochMilli();
                        title = lot.title();
                    }
                } else {
                    var offOpt = peek(WholesaleOffer.class, l.targetId());
                    if (offOpt.isPresent()) {
                        var off = offOpt.get();
                        category = off.category();
                        spuId = off.spuId();
                        skuCode = off.skuCode();
                        priceCents = off.tiers().get(0).unitPriceCents();
                        title = off.title();
                    }
                }
                String upsert = "INSERT INTO catalog_projection(listing_id,scene,merchant_id,category,spu_id,"
                        + "sku_code,sale_mode,price_cents,available_qty,listing_state,merchant_state,expires_at_ms,"
                        + "title) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE scene=VALUES(scene),"
                        + "merchant_id=VALUES(merchant_id),category=VALUES(category),spu_id=VALUES(spu_id),"
                        + "sku_code=VALUES(sku_code),sale_mode=VALUES(sale_mode),price_cents=VALUES(price_cents),"
                        + "listing_state=VALUES(listing_state),expires_at_ms=VALUES(expires_at_ms),"
                        + "title=VALUES(title)";
                try (var p = c.prepareStatement(upsert)) {
                    p.setString(1, l.id());
                    p.setString(2, l.scene());
                    p.setString(3, l.merchantId());
                    p.setString(4, category);
                    p.setString(5, spuId);
                    p.setString(6, skuCode);
                    p.setString(7, saleMode);
                    p.setLong(8, priceCents);
                    p.setInt(9, avail);
                    p.setString(10, l.state());
                    p.setString(11, merchantState);
                    if (expiresAtMs == null)
                        p.setNull(12, Types.BIGINT);
                    else
                        p.setLong(12, expiresAtMs);
                    p.setString(13, title);
                    p.executeUpdate();
                }
            }
        }
        public Optional<String> claimOwner(String ns, String key) {
            String sql = "SELECT owner_id FROM unique_claim WHERE claim_namespace=? AND claim_key=?";
            try (var p = c.prepareStatement(sql)) {
                p.setString(1, ns);
                p.setString(2, key);
                try (var r = p.executeQuery()) {
                    return r.next() ? Optional.of(r.getString(1)) : Optional.empty();
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        public void claim(String ns, String key, String owner) {
            if (!locking)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            Optional<String> old = claimOwner(ns, key);
            if (old.isPresent()) {
                BusinessException.require(old.get().equals(owner), "UNIQUE_CLAIM_CONFLICT");
                return;
            }
            try (var p = c
                    .prepareStatement("INSERT INTO unique_claim(claim_namespace,claim_key,owner_id) VALUES(?,?,?)")) {
                p.setString(1, ns);
                p.setString(2, key);
                p.setString(3, owner);
                p.executeUpdate();
            } catch (SQLException e) {
                if (e.getSQLState() != null && e.getSQLState().startsWith("23")) {
                    Optional<String> existing = claimOwner(ns, key);
                    if (existing.isPresent() && existing.get().equals(owner))
                        return;
                    throw new BusinessException("UNIQUE_CLAIM_CONFLICT");
                }
                throw sqlError(e);
            }
        }
    }
}
