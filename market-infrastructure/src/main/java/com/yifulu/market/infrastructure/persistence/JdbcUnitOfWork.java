package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.types.*;
import javax.sql.DataSource;
import java.sql.*;
import java.util.*;
import java.util.function.*;
/** MySQL 8 实现：聚合快照（含敏感聚合 AES-256-GCM 信封加密）+ 同步目录读投影 + 筛选索引 + 唯一认领；支持 DataSource 连接池与读写锁分离。 */
public final class JdbcUnitOfWork implements UnitOfWork {
    @FunctionalInterface
    public interface ConnectionFactory {
        Connection open() throws SQLException;
    }
    private final ConnectionFactory factory;
    private final Codec codec;
    private final AggregateEnvelopeCipher cipher;
    private final AutoCloseable closer;
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec) {
        this(factory, codec, AggregateEnvelopeCipher.defaultDevCipher(codec), null);
    }
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec, AutoCloseable closer) {
        this(factory, codec, AggregateEnvelopeCipher.defaultDevCipher(codec), closer);
    }
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec, AggregateEnvelopeCipher cipher,
            AutoCloseable closer) {
        this.factory = Objects.requireNonNull(factory, "factory");
        this.codec = Objects.requireNonNull(codec, "codec");
        this.cipher = Objects.requireNonNull(cipher, "cipher");
        this.closer = closer;
    }
    public JdbcUnitOfWork(DataSource dataSource, Codec codec) {
        this(dataSource::getConnection, codec, AggregateEnvelopeCipher.defaultDevCipher(codec),
                dataSource instanceof AutoCloseable c ? c : null);
    }
    public JdbcUnitOfWork(DataSource dataSource, Codec codec, AggregateEnvelopeCipher cipher) {
        this(dataSource::getConnection, codec, cipher, dataSource instanceof AutoCloseable c ? c : null);
    }
    public JdbcUnitOfWork(String url, String username, String password, Codec codec) {
        this(() -> DriverManager.getConnection(url, username, password), codec,
                AggregateEnvelopeCipher.defaultDevCipher(codec), null);
    }
    public JdbcUnitOfWork(String url, String username, String password, Codec codec, AggregateEnvelopeCipher cipher) {
        this(() -> DriverManager.getConnection(url, username, password), codec, cipher, null);
    }
    private static final int MAX_DEADLOCK_RETRIES = 3;
    private static final java.util.concurrent.atomic.AtomicLong LAST_UPDATED_AT_MS = new java.util.concurrent.atomic.AtomicLong(
            0L);
    private static long nextUpdatedAtMillis() {
        long now = System.currentTimeMillis();
        return LAST_UPDATED_AT_MS.updateAndGet(prev -> Math.max(now, prev + 1L));
    }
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
    private static final int MAX_REENCRYPT_CAS_ATTEMPTS = 3;
    private static final String VALID_ENVELOPE_SQL_EXPR = "("
            + "JSON_TYPE(payload) = 'OBJECT' "
            + "AND JSON_LENGTH(payload) = 5 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$._enc')) = 'STRING' "
            + "AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$._enc')) = 'AES-256-GCM' "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.v')) = 'INTEGER' "
            + "AND JSON_EXTRACT(payload, '$.v') = 1 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.kid')) = 'STRING' "
            + "AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.kid'))) > 0 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.iv')) = 'STRING' "
            + "AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.iv'))) > 0 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.ct')) = 'STRING' "
            + "AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.ct'))) > 0"
            + ")";
    private static final String ACTIVE_KID_MATCH_SQL_EXPR = "CAST(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.kid')) "
            + "AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_bin = "
            + "CAST(? AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_bin";
    @Override
    public String activeEncryptionKeyId() {
        return cipher.activeKeyId();
    }
    @Override
    public PiiEncryptionStatus piiEncryptionStatus() {
        List<String> sensitiveTypes = AggregateEnvelopeCipher.SENSITIVE_TYPES.stream().sorted().toList();
        String placeholders = String.join(",", Collections.nCopies(sensitiveTypes.size(), "?"));
        String sql = "SELECT "
                + "COALESCE(SUM(CASE WHEN NOT COALESCE(" + VALID_ENVELOPE_SQL_EXPR + ", FALSE) THEN 1 ELSE 0 END), 0), "
                + "COALESCE(SUM(CASE WHEN COALESCE(" + VALID_ENVELOPE_SQL_EXPR + ", FALSE) "
                + "AND NOT COALESCE(" + ACTIVE_KID_MATCH_SQL_EXPR + ", FALSE) THEN 1 ELSE 0 END), 0) "
                + "FROM aggregate_snapshot WHERE aggregate_type IN (" + placeholders + ")";
        try (var conn = factory.open()) {
            conn.setReadOnly(true);
            try (var ps = conn.prepareStatement(sql)) {
                int idx = 1;
                ps.setString(idx++, cipher.activeKeyId());
                for (String t : sensitiveTypes) {
                    ps.setString(idx++, t);
                }
                try (var rs = ps.executeQuery()) {
                    rs.next();
                    return new PiiEncryptionStatus(
                            sensitiveTypes.size(),
                            rs.getLong(1),
                            rs.getLong(2),
                            cipher.activeKeyId(),
                            cipher.allowPlaintextRead());
                }
            } finally {
                try {
                    conn.setReadOnly(false);
                } catch (SQLException ignored) {
                }
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public int reencryptSensitiveAggregates(int batchLimit) {
        if (batchLimit <= 0)
            throw new IllegalArgumentException("batchLimit must be > 0");
        List<String> sensitiveTypes = AggregateEnvelopeCipher.SENSITIVE_TYPES.stream().sorted().toList();
        String placeholders = String.join(",", Collections.nCopies(sensitiveTypes.size(), "?"));
        String selectSql = "SELECT aggregate_type, aggregate_id, version, payload FROM aggregate_snapshot "
                + "WHERE aggregate_type IN (" + placeholders + ") "
                + "AND (aggregate_type > ? OR (aggregate_type = ? AND aggregate_id > ?)) "
                + "AND NOT COALESCE(" + VALID_ENVELOPE_SQL_EXPR + " AND " + ACTIVE_KID_MATCH_SQL_EXPR + ", FALSE) "
                + "ORDER BY aggregate_type, aggregate_id LIMIT ?";
        String rereadSql = "SELECT version, payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?";
        String updateSql = "UPDATE aggregate_snapshot SET payload=? "
                + "WHERE aggregate_type=? AND aggregate_id=? AND version=?";
        int pageSize = Math.min(Math.max(batchLimit, 64), 500);
        String cursorType = "";
        String cursorId = "";
        int updatedTotal = 0;
        while (updatedTotal < batchLimit) {
            record Candidate(String type, String id, long version, String payload) {}
            var rows = new ArrayList<Candidate>(pageSize);
            try (var conn = factory.open()) {
                conn.setAutoCommit(true);
                conn.setReadOnly(false);
                try (var sel = conn.prepareStatement(selectSql)) {
                    int idx = 1;
                    for (String t : sensitiveTypes)
                        sel.setString(idx++, t);
                    sel.setString(idx++, cursorType);
                    sel.setString(idx++, cursorType);
                    sel.setString(idx++, cursorId);
                    sel.setString(idx++, cipher.activeKeyId());
                    sel.setInt(idx, pageSize);
                    try (var rs = sel.executeQuery()) {
                        while (rs.next())
                            rows.add(new Candidate(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getString(4)));
                    }
                }
                if (rows.isEmpty())
                    break;
                try (var upd = conn.prepareStatement(updateSql);
                        var reread = conn.prepareStatement(rereadSql)) {
                    for (Candidate row : rows) {
                        cursorType = row.type();
                        cursorId = row.id();
                        Class<? extends Aggregate> typeClass = AggregateTypes.type(row.type());
                        long currentVersion = row.version();
                        String currentPayload = row.payload();
                        boolean settled = false;
                        for (int casAttempt = 1; casAttempt <= MAX_REENCRYPT_CAS_ATTEMPTS; casAttempt++) {
                            if (!cipher.needsReencryption(currentPayload)) {
                                settled = true;
                                break;
                            }
                            String plainJson = cipher.decryptIfNeeded(row.type(), row.id(), currentPayload);
                            Aggregate verified = codec.decodeSnapshot(plainJson, typeClass);
                            if (!verified.id().equals(row.id()))
                                throw new IllegalStateException(AggregateEnvelopeCipher.FAILURE_CODE);
                            String reencrypted = cipher.encrypt(row.type(), row.id(), plainJson);
                            upd.setString(1, reencrypted);
                            upd.setString(2, row.type());
                            upd.setString(3, row.id());
                            upd.setLong(4, currentVersion);
                            if (upd.executeUpdate() == 1) {
                                updatedTotal++;
                                settled = true;
                                break;
                            }
                            reread.setString(1, row.type());
                            reread.setString(2, row.id());
                            try (var latestRs = reread.executeQuery()) {
                                if (!latestRs.next()) {
                                    settled = true;
                                    break;
                                }
                                currentVersion = latestRs.getLong(1);
                                currentPayload = latestRs.getString(2);
                            }
                            if (!cipher.needsReencryption(currentPayload)) {
                                settled = true;
                                break;
                            }
                        }
                        if (!settled)
                            throw new IllegalStateException(AggregateEnvelopeCipher.REENCRYPT_CONFLICT_CODE);
                        if (updatedTotal >= batchLimit)
                            break;
                    }
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
            if (rows.size() < pageSize)
                break;
        }
        return updatedTotal;
    }
    private <T extends Aggregate> T decodeAggregate(Class<T> type, String typeName, String aggregateId,
            String rawPayload) {
        String plainJson = cipher.decryptIfNeeded(typeName, aggregateId, rawPayload);
        T decoded = codec.decodeSnapshot(plainJson, type);
        if (!decoded.id().equals(aggregateId))
            throw new IllegalStateException(AggregateEnvelopeCipher.FAILURE_CODE);
        return decoded;
    }
    private String encodeAggregate(Aggregate a) {
        String typeName = AggregateTypes.name(a.getClass());
        String plainJson = codec.encode(a);
        return cipher.isSensitiveType(typeName) ? cipher.encrypt(typeName, a.id(), plainJson) : plainJson;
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
            String typeName = AggregateTypes.name(type);
            try (var p = c.prepareStatement(
                    "SELECT payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?")) {
                p.setString(1, typeName);
                p.setString(2, id);
                try (var r = p.executeQuery()) {
                    return r.next()
                            ? Optional.of(decodeAggregate(type, typeName, id, r.getString(1)))
                            : Optional.empty();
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
            String typeName = AggregateTypes.name(type);
            String sql = "SELECT payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?"
                    + (forUpdate ? " FOR UPDATE" : "");
            try (var p = c.prepareStatement(sql)) {
                p.setString(1, typeName);
                p.setString(2, id);
                try (var r = p.executeQuery()) {
                    return r.next()
                            ? Optional.of(decodeAggregate(type, typeName, id, r.getString(1)))
                            : Optional.empty();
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
                        while (r.next()) {
                            String rowId = r.getString(1);
                            fetched.put(rowId, decodeAggregate(type, typeName, rowId, r.getString(2)));
                        }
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
            String typeName = AggregateTypes.name(type);
            StringBuilder sql = new StringBuilder(
                    "SELECT aggregate_id, payload FROM aggregate_snapshot WHERE aggregate_type=?");
            var args = new ArrayList<String>();
            args.add(typeName);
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
                        out.add(decodeAggregate(type, typeName, r.getString(1), r.getString(2)));
                    return out;
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        @Override
        public <T extends Aggregate> List<T> queryNewest(Class<T> type, Query q) {
            return queryNewestPage(type, q).items();
        }
        @Override
        public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query q) {
            String typeName = AggregateTypes.name(type);
            Long cursorUpdatedAtMs = null;
            String cursorId = null;
            if (q.afterId() != null) {
                var composite = CompositeCursor.tryParse(q.afterId());
                if (composite.isPresent()) {
                    cursorUpdatedAtMs = composite.get().updatedAtMs();
                    cursorId = composite.get().aggregateId();
                } else {
                    StringBuilder cSql = new StringBuilder(
                            "SELECT updated_at_ms FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?");
                    var cArgs = new ArrayList<Object>();
                    cArgs.add(typeName);
                    cArgs.add(q.afterId());
                    if (q.ownerId() != null) {
                        cSql.append(" AND owner_id=?");
                        cArgs.add(q.ownerId());
                    }
                    if (q.merchantId() != null) {
                        cSql.append(" AND merchant_id=?");
                        cArgs.add(q.merchantId());
                    }
                    if (q.state() != null) {
                        cSql.append(" AND aggregate_state=?");
                        cArgs.add(q.state());
                    }
                    try (var cp = c.prepareStatement(cSql.toString())) {
                        for (int i = 0; i < cArgs.size(); i++)
                            cp.setObject(i + 1, cArgs.get(i));
                        try (var cr = cp.executeQuery()) {
                            if (!cr.next())
                                return new NewestPage<>(List.of(), null);
                            cursorUpdatedAtMs = cr.getLong(1);
                            cursorId = q.afterId();
                        }
                    } catch (SQLException e) {
                        throw sqlError(e);
                    }
                }
            }
            StringBuilder sql = new StringBuilder(
                    "SELECT aggregate_id, payload, updated_at_ms FROM aggregate_snapshot WHERE aggregate_type=?");
            var args = new ArrayList<Object>();
            args.add(typeName);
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
            if (cursorUpdatedAtMs != null) {
                sql.append(" AND updated_at_ms<=? AND (updated_at_ms<? OR aggregate_id>?)");
                args.add(cursorUpdatedAtMs);
                args.add(cursorUpdatedAtMs);
                args.add(cursorId);
            }
            sql.append(" ORDER BY updated_at_ms DESC, aggregate_id ASC LIMIT ?");
            args.add(q.limit());
            try (var p = c.prepareStatement(sql.toString())) {
                for (int i = 0; i < args.size(); i++)
                    p.setObject(i + 1, args.get(i));
                try (var r = p.executeQuery()) {
                    var entries = new ArrayList<NewestEntry<T>>();
                    while (r.next()) {
                        T decoded = decodeAggregate(type, typeName, r.getString(1), r.getString(2));
                        entries.add(new NewestEntry<>(decoded, r.getLong(3)));
                    }
                    String nextCursor = entries.size() < q.limit() || entries.isEmpty()
                            ? null
                            : entries.get(entries.size() - 1).cursor();
                    return new NewestPage<>(List.copyOf(entries), nextCursor);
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
                    ? "INSERT INTO aggregate_snapshot(owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version,updated_at_ms,aggregate_type,aggregate_id) VALUES(?,?,?,?,?,?,?,?,?)"
                    : "UPDATE aggregate_snapshot SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=?,payload_schema_version=?,updated_at_ms=? WHERE aggregate_type=? AND aggregate_id=? AND version=?";
            try (var p = c.prepareStatement(sql)) {
                p.setString(1, a.ownerId());
                p.setString(2, a.merchantId());
                p.setString(3, a.state());
                p.setLong(4, a.version());
                p.setString(5, encodeAggregate(a));
                p.setInt(6, AggregateTypes.PAYLOAD_SCHEMA_VERSION);
                p.setLong(7, nextUpdatedAtMillis());
                p.setString(8, AggregateTypes.name(a.getClass()));
                p.setString(9, a.id());
                if (expected != -1)
                    p.setLong(10, expected);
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
        @Override
        public void releaseClaim(String ns, String key, String owner) {
            if (!locking)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            try (var p = c.prepareStatement(
                    "DELETE FROM unique_claim WHERE claim_namespace=? AND claim_key=? AND owner_id=?")) {
                p.setString(1, ns);
                p.setString(2, key);
                p.setString(3, owner);
                p.executeUpdate();
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
    }
}
