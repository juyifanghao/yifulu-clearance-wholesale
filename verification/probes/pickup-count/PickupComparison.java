import com.sun.management.ThreadMXBean;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.lang.management.ManagementFactory;
import java.sql.*;
import java.util.*;

/** One JVM, one physical workload connection. A separate session observes completed SELECT counters. */
public final class PickupComparison {
    public record Sample(int pair, int position, String scenario, String path, long nanos, long allocatedBytes,
                         long selects, long rowsSent, long rowsExamined) {}
    private record Counters(long selects, long sent, long examined) {}
    private record Scenario(String name, Set<String> ids) {}

    // Counting block from ResourceQueryService at fe5058d; preserve Integer::sum and the final empty page.
    private static Map<String, Integer> legacy(ReadRepository tx, Set<String> merchantIds) {
        var counts = new HashMap<String, Integer>();
        String cursor = null;
        do {
            var page = tx.query(PickupPoint.class, new Repository.Query(null, null, "ACTIVE", cursor, 100));
            for (var point : page) {
                if (point.enabled() && merchantIds.contains(point.merchantId()))
                    counts.merge(point.merchantId(), 1, Integer::sum);
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return counts;
    }

    private static Counters readCounters(PreparedStatement observer) throws SQLException {
        try (var rs = observer.executeQuery()) {
            if (!rs.next()) throw new IllegalStateException("missing workload thread SELECT instrumentation");
            return new Counters(rs.getLong(1), rs.getLong(2), rs.getLong(3));
        }
    }

    private static long queryLong(Connection c, String sql) throws SQLException {
        try (var s = c.createStatement(); var rs = s.executeQuery(sql)) {
            rs.next();
            return rs.getLong(1);
        }
    }

    private static Map<String, Long> oracle(Connection c, Set<String> ids) throws SQLException {
        var result = new TreeMap<String, Long>();
        try (var s = c.prepareStatement("SELECT COUNT(*) FROM aggregate_snapshot WHERE aggregate_type='PickupPoint'"
                + " AND aggregate_state='ACTIVE' AND merchant_id=?")) {
            for (var id : ids) {
                s.setString(1, id);
                try (var rs = s.executeQuery()) {
                    rs.next();
                    if (rs.getLong(1) > 0) result.put(id, rs.getLong(1));
                }
            }
        }
        return result;
    }

    private static Sample measure(int pair, int position, Scenario scenario, boolean old, JdbcUnitOfWork db,
                                  ThreadMXBean bean, PreparedStatement observer, Map<String, Long> expected,
                                  long activeRows) throws SQLException {
        Counters before = readCounters(observer);
        long allocated = bean.getCurrentThreadAllocatedBytes();
        long start = System.nanoTime();
        Map<String, ? extends Number> result = old
                ? db.readOnly(tx -> legacy(tx, scenario.ids()))
                : db.readOnly(tx -> tx.countByMerchant(PickupPoint.class, scenario.ids(), "ACTIVE"));
        long elapsed = System.nanoTime() - start;
        long allocation = bean.getCurrentThreadAllocatedBytes() - allocated;
        Counters after = readCounters(observer);
        var normalized = new TreeMap<String, Long>();
        result.forEach((k, v) -> normalized.put(k, v.longValue()));
        var sample = new Sample(pair, position, scenario.name(), old ? "legacy" : "countByMerchant", elapsed,
                allocation, after.selects() - before.selects(), after.sent() - before.sent(),
                after.examined() - before.examined());
        if (!normalized.equals(expected) || sample.selects() != (old ? activeRows / 100 + 1 : 1)
                || sample.rowsSent() != (old ? activeRows : expected.size()) || allocation < 0) {
            throw new AssertionError("Count, instrumentation or allocation mismatch: " + sample);
        }
        return sample;
    }

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(args[0]), pairs = Integer.parseInt(args[1]);
        long active = Long.parseLong(args[2]);
        String url = "jdbc:mysql://127.0.0.1:" + port + "/workload_test?sslMode=DISABLED&allowPublicKeyRetrieval=true";
        String pwd = System.getenv("PICKUP_PASSWORD");
        HikariConfig cfg = new HikariConfig();
        cfg.setJdbcUrl(url);
        cfg.setUsername("root");
        cfg.setPassword(pwd);
        cfg.setMaximumPoolSize(1);
        cfg.setMinimumIdle(1);
        cfg.setMaxLifetime(0);
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromKeyring(Map.of("fixture",
                HexFormat.of().parseHex(System.getenv("PICKUP_KEY"))), "fixture", codec);
        var bean = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
        if (!bean.isThreadAllocatedMemorySupported()) throw new IllegalStateException("Thread allocation unavailable");
        bean.setThreadAllocatedMemoryEnabled(true);
        var scenarios = List.of(new Scenario("page", Set.of("m1", "m2", "m3")),
                new Scenario("hot", Set.of("m0", "m2", "m3")),
                new Scenario("zero", Set.of("absent1", "absent2", "absent3")));
        var expected = new LinkedHashMap<String, Map<String, Long>>();
        var samples = new ArrayList<Sample>();
        try (var pool = new HikariDataSource(cfg); var db = new JdbcUnitOfWork(pool, codec, cipher);
             var monitor = DriverManager.getConnection(url, "root", pwd)) {
            long connectionId;
            try (var c = pool.getConnection()) { connectionId = queryLong(c, "SELECT CONNECTION_ID()"); }
            long thread = queryLong(monitor, "SELECT THREAD_ID FROM performance_schema.threads WHERE PROCESSLIST_ID="
                    + connectionId);
            try (var counter = monitor.prepareStatement("SELECT COUNT_STAR,SUM_ROWS_SENT,SUM_ROWS_EXAMINED FROM "
                    + "performance_schema.events_statements_summary_by_thread_by_event_name "
                    + "WHERE THREAD_ID=? AND EVENT_NAME='statement/sql/select'")) {
                counter.setLong(1, thread);
                for (var scenario : scenarios) expected.put(scenario.name(), oracle(monitor, scenario.ids()));
                if (expected.get("page").size() != 3 || expected.get("hot").getOrDefault("m0", 0L) <= active / 4
                        || !expected.get("zero").isEmpty()) throw new AssertionError("Unexpected scenario distribution");
                // Discard two pairs per scenario. Alternate AB / BA and rotate the starting scenario.
                for (int pair = -2; pair < pairs; pair++) {
                    for (int i = 0; i < scenarios.size(); i++) {
                        var scenario = scenarios.get(Math.floorMod(pair + i, scenarios.size()));
                        for (int position = 0; position < 2; position++) {
                            boolean old = Math.floorMod(pair + position, 2) == 0;
                            var sample = measure(pair, position, scenario, old, db, bean, counter,
                                    expected.get(scenario.name()), active);
                            if (pair >= 0) samples.add(sample);
                        }
                    }
                    System.err.println(pair < 0 ? "warm-up pair complete" : "measured pair " + (pair + 1));
                }
            }
            try (var c = pool.getConnection()) {
                if (queryLong(c, "SELECT CONNECTION_ID()") != connectionId)
                    throw new AssertionError("physical workload connection changed");
            }
        }
        System.out.println(codec.encode(Map.of("javaVersion", System.getProperty("java.version"),
                "warmupPairs", 2, "expectedCounts", expected, "samples", samples)));
    }
}
