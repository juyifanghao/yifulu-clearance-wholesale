package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.*;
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
    private RuntimeException sqlError(SQLException sqlException) {
        if (sqlException.getSQLState() != null && sqlException.getSQLState().startsWith("23"))
            return new BusinessException("DATABASE_CONSTRAINT_CONFLICT");
        if (sqlException.getErrorCode() == 1213 || sqlException.getErrorCode() == 1205) {
            var ex = new BusinessException("DATABASE_RETRYABLE_CONFLICT");
            ex.initCause(sqlException);
            return ex;
        }
        return new IllegalStateException(
                "Database operation failed; check server-side SQLState " + sqlException.getSQLState(), sqlException);
    }
    private final class Tx implements Repository {
        final Connection connection;
        final boolean locking;
        Tx(Connection c, boolean locking) {
            this.connection = c;
            this.locking = locking;
        }
        private <T extends Aggregate> Optional<T> peek(Class<T> type, String id) throws SQLException {
            String typeName = AggregateTypes.name(type);
            try (var p = connection.prepareStatement(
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
            try (var p = connection.prepareStatement(sql)) {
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
                try (var p = connection.prepareStatement(sql)) {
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
        public <T extends Aggregate> List<T> query(Class<T> type, Query aggregateQuery) {
            String typeName = AggregateTypes.name(type);
            StringBuilder sql = new StringBuilder(
                    "SELECT aggregate_id, payload FROM aggregate_snapshot WHERE aggregate_type=?");
            var args = new ArrayList<String>();
            args.add(typeName);
            if (aggregateQuery.ownerId() != null) {
                sql.append(" AND owner_id=?");
                args.add(aggregateQuery.ownerId());
            }
            if (aggregateQuery.merchantId() != null) {
                sql.append(" AND merchant_id=?");
                args.add(aggregateQuery.merchantId());
            }
            if (aggregateQuery.state() != null) {
                sql.append(" AND aggregate_state=?");
                args.add(aggregateQuery.state());
            }
            if (aggregateQuery.afterId() != null) {
                sql.append(" AND aggregate_id>?");
                args.add(aggregateQuery.afterId());
            }
            sql.append(" ORDER BY aggregate_id LIMIT ?");
            try (var p = connection.prepareStatement(sql.toString())) {
                for (int i = 0; i < args.size(); i++)
                    p.setString(i + 1, args.get(i));
                p.setInt(args.size() + 1, aggregateQuery.limit());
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
        public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query pageQuery) {
            String typeName = AggregateTypes.name(type);
            Long cursorUpdatedAtMs = null;
            String cursorId = null;
            if (pageQuery.afterId() != null) {
                var composite = CompositeCursor.tryParse(pageQuery.afterId());
                if (composite.isPresent()) {
                    cursorUpdatedAtMs = composite.get().updatedAtMs();
                    cursorId = composite.get().aggregateId();
                } else {
                    StringBuilder cSql = new StringBuilder(
                            "SELECT updated_at_ms FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?");
                    var cArgs = new ArrayList<Object>();
                    cArgs.add(typeName);
                    cArgs.add(pageQuery.afterId());
                    if (pageQuery.ownerId() != null) {
                        cSql.append(" AND owner_id=?");
                        cArgs.add(pageQuery.ownerId());
                    }
                    if (pageQuery.merchantId() != null) {
                        cSql.append(" AND merchant_id=?");
                        cArgs.add(pageQuery.merchantId());
                    }
                    if (pageQuery.state() != null) {
                        cSql.append(" AND aggregate_state=?");
                        cArgs.add(pageQuery.state());
                    }
                    try (var cp = connection.prepareStatement(cSql.toString())) {
                        for (int i = 0; i < cArgs.size(); i++)
                            cp.setObject(i + 1, cArgs.get(i));
                        try (var cr = cp.executeQuery()) {
                            if (!cr.next())
                                return new NewestPage<>(List.of(), null);
                            cursorUpdatedAtMs = cr.getLong(1);
                            cursorId = pageQuery.afterId();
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
            if (pageQuery.ownerId() != null) {
                sql.append(" AND owner_id=?");
                args.add(pageQuery.ownerId());
            }
            if (pageQuery.merchantId() != null) {
                sql.append(" AND merchant_id=?");
                args.add(pageQuery.merchantId());
            }
            if (pageQuery.state() != null) {
                sql.append(" AND aggregate_state=?");
                args.add(pageQuery.state());
            }
            if (cursorUpdatedAtMs != null) {
                sql.append(" AND updated_at_ms<=? AND (updated_at_ms<? OR aggregate_id>?)");
                args.add(cursorUpdatedAtMs);
                args.add(cursorUpdatedAtMs);
                args.add(cursorId);
            }
            sql.append(" ORDER BY updated_at_ms DESC, aggregate_id ASC LIMIT ?");
            args.add(pageQuery.limit());
            try (var p = connection.prepareStatement(sql.toString())) {
                for (int i = 0; i < args.size(); i++)
                    p.setObject(i + 1, args.get(i));
                try (var r = p.executeQuery()) {
                    var entries = new ArrayList<NewestEntry<T>>();
                    while (r.next()) {
                        T decoded = decodeAggregate(type, typeName, r.getString(1), r.getString(2));
                        entries.add(new NewestEntry<>(decoded, r.getLong(3)));
                    }
                    String nextCursor = entries.size() < pageQuery.limit() || entries.isEmpty()
                            ? null
                            : entries.get(entries.size() - 1).cursor();
                    return new NewestPage<>(List.copyOf(entries), nextCursor);
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
            StringBuilder sql = new StringBuilder(
                    "SELECT listing_id FROM catalog_projection WHERE listing_state='PUBLISHED' AND merchant_state='ACTIVE' AND (expires_at_ms IS NULL OR expires_at_ms>?)");
            var args = new ArrayList<Object>();
            args.add(catalogQuery.activeAt().toEpochMilli());
            if (catalogQuery.scene() != null) {
                sql.append(" AND scene=?");
                args.add(catalogQuery.scene());
            }
            if (catalogQuery.category() != null) {
                sql.append(" AND category=?");
                args.add(catalogQuery.category());
            }
            if (catalogQuery.merchantId() != null) {
                sql.append(" AND merchant_id=?");
                args.add(catalogQuery.merchantId());
            }
            if (catalogQuery.spuId() != null) {
                sql.append(" AND spu_id=?");
                args.add(catalogQuery.spuId());
            }
            if (catalogQuery.saleMode() != null) {
                sql.append(" AND sale_mode=?");
                args.add(catalogQuery.saleMode());
            }
            if (catalogQuery.keyword() != null) {
                String escaped = "%" + catalogQuery.keyword().replace("!", "!!").replace("%", "!%").replace("_", "!_")
                        + "%";
                sql.append(" AND (title LIKE ? ESCAPE '!' OR sku_code LIKE ? ESCAPE '!')");
                args.add(escaped);
                args.add(escaped);
            }
            if (catalogQuery.afterId() != null) {
                sql.append(" AND listing_id>?");
                args.add(catalogQuery.afterId());
            }
            sql.append(" ORDER BY listing_id LIMIT ?");
            args.add(catalogQuery.limit());
            try (var p = connection.prepareStatement(sql.toString())) {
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
        public void save(Aggregate aggregate, long expected) {
            if (!locking)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            BusinessException.require(expected == -1 ? aggregate.version() == 0 : aggregate.version() > expected,
                    "INVALID_AGGREGATE_VERSION");
            String sql = expected == -1
                    ? "INSERT INTO aggregate_snapshot(owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version,updated_at_ms,aggregate_type,aggregate_id) VALUES(?,?,?,?,?,?,?,?,?)"
                    : "UPDATE aggregate_snapshot SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=?,payload_schema_version=?,updated_at_ms=? WHERE aggregate_type=? AND aggregate_id=? AND version=?";
            try (var snapshotWrite = connection.prepareStatement(sql)) {
                snapshotWrite.setString(1, aggregate.ownerId());
                snapshotWrite.setString(2, aggregate.merchantId());
                snapshotWrite.setString(3, aggregate.state());
                snapshotWrite.setLong(4, aggregate.version());
                snapshotWrite.setString(5, encodeAggregate(aggregate));
                snapshotWrite.setInt(6, AggregateTypes.PAYLOAD_SCHEMA_VERSION);
                snapshotWrite.setLong(7, nextUpdatedAtMillis());
                snapshotWrite.setString(8, AggregateTypes.name(aggregate.getClass()));
                snapshotWrite.setString(9, aggregate.id());
                if (expected != -1)
                    snapshotWrite.setLong(10, expected);
                BusinessException.require(snapshotWrite.executeUpdate() == 1, "VERSION_CONFLICT");
                syncProjection(aggregate);
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        private void syncProjection(Aggregate changedAggregate) throws SQLException {
            if (changedAggregate instanceof Merchant m) {
                try (var p = connection
                        .prepareStatement("UPDATE catalog_projection SET merchant_state=? WHERE merchant_id=?")) {
                    p.setString(1, m.state());
                    p.setString(2, m.id());
                    p.executeUpdate();
                }
            } else if (changedAggregate instanceof InventoryItem inv) {
                try (var p = connection
                        .prepareStatement("UPDATE catalog_projection SET available_qty=? WHERE listing_id=?")) {
                    p.setInt(1, inv.available());
                    p.setString(2, inv.id());
                    p.executeUpdate();
                }
            } else if (changedAggregate instanceof ClearanceLot lot) {
                try (var updateLotProjection = connection.prepareStatement(
                        "UPDATE catalog_projection SET category=?,sale_mode=?,price_cents=?,expires_at_ms=?,title=? WHERE listing_id=?")) {
                    updateLotProjection.setString(1, lot.category());
                    updateLotProjection.setString(2, lot.saleMode());
                    updateLotProjection.setLong(3, lot.unitOrLotPriceCents());
                    updateLotProjection.setLong(4, lot.expiresAt().toEpochMilli());
                    updateLotProjection.setString(5, lot.title());
                    updateLotProjection.setString(6, lot.id());
                    updateLotProjection.executeUpdate();
                }
            } else if (changedAggregate instanceof WholesaleOffer off) {
                try (var updateOfferProjection = connection.prepareStatement(
                        "UPDATE catalog_projection SET category=?,spu_id=?,sku_code=?,price_cents=?,title=? WHERE listing_id=?")) {
                    updateOfferProjection.setString(1, off.category());
                    updateOfferProjection.setString(2, off.spuId());
                    updateOfferProjection.setString(3, off.skuCode());
                    updateOfferProjection.setLong(4, off.tiers().get(0).unitPriceCents());
                    updateOfferProjection.setString(5, off.title());
                    updateOfferProjection.setString(6, off.id());
                    updateOfferProjection.executeUpdate();
                }
            } else if (changedAggregate instanceof Listing listing) {
                String merchantState = peek(Merchant.class, listing.merchantId()).map(Merchant::state).orElse("");
                int avail = peek(InventoryItem.class, listing.targetId()).map(InventoryItem::available).orElse(0);
                String category = "", spuId = "", skuCode = "", saleMode = "", title = "";
                long priceCents = 0;
                Long expiresAtMs = null;
                if (listing.scene().equals("CLEARANCE")) {
                    var lotOpt = peek(ClearanceLot.class, listing.targetId());
                    if (lotOpt.isPresent()) {
                        var lot = lotOpt.get();
                        category = lot.category();
                        saleMode = lot.saleMode();
                        priceCents = lot.unitOrLotPriceCents();
                        expiresAtMs = lot.expiresAt().toEpochMilli();
                        title = lot.title();
                    }
                } else {
                    var offOpt = peek(WholesaleOffer.class, listing.targetId());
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
                try (var upsertListingProjection = connection.prepareStatement(upsert)) {
                    upsertListingProjection.setString(1, listing.id());
                    upsertListingProjection.setString(2, listing.scene());
                    upsertListingProjection.setString(3, listing.merchantId());
                    upsertListingProjection.setString(4, category);
                    upsertListingProjection.setString(5, spuId);
                    upsertListingProjection.setString(6, skuCode);
                    upsertListingProjection.setString(7, saleMode);
                    upsertListingProjection.setLong(8, priceCents);
                    upsertListingProjection.setInt(9, avail);
                    upsertListingProjection.setString(10, listing.state());
                    upsertListingProjection.setString(11, merchantState);
                    if (expiresAtMs == null)
                        upsertListingProjection.setNull(12, Types.BIGINT);
                    else
                        upsertListingProjection.setLong(12, expiresAtMs);
                    upsertListingProjection.setString(13, title);
                    upsertListingProjection.executeUpdate();
                }
            }
        }
        public Optional<String> claimOwner(String ns, String key) {
            String sql = "SELECT owner_id FROM unique_claim WHERE claim_namespace=? AND claim_key=?";
            try (var p = connection.prepareStatement(sql)) {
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
            try (var p = connection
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
            try (var p = connection.prepareStatement(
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
