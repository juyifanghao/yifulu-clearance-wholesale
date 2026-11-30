package com.yifulu.market.verification;

import com.sun.management.ThreadMXBean;
import com.yifulu.market.cases.BaselineCatalogQueryService;
import com.yifulu.market.cases.CatalogQueryService;
import com.yifulu.market.cases.ReadPage;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import java.lang.management.ManagementFactory;
import java.lang.reflect.*;
import java.sql.*;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

/** Runs inside measure.py's disposable instance. Both services share one JVM and fixture. */
public class WindowProbe {
    private static Connection counted(String url, AtomicInteger statements) throws SQLException {
        Connection raw = DriverManager.getConnection(url, "root", System.getenv("BENCH_PASSWORD"));
        return (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(), new Class[]{Connection.class},
                (proxy, method, args) -> {
                    if (method.getName().equals("prepareStatement"))
                        statements.incrementAndGet();
                    try {
                        return method.invoke(raw, args);
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                });
    }

    public static void main(String[] args) {
        String url = "jdbc:mysql://127.0.0.1:" + Integer.parseInt(args[0])
                + "/workload_test?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        var counter = new AtomicInteger();
        try (var db = new JdbcUnitOfWork(() -> counted(url, counter), new RecordJsonCodec());
                var f = new CoreVerification.Fixture(db)) {
            for (int i = 0; i < 105; i++)
                f.offer(1, 1, 12);
            var oldService = new BaselineCatalogQueryService(f.s, db);
            var newService = new CatalogQueryService(f.s, db);
            Supplier<ReadPage> oldPage = () -> oldService.catalog("WHOLESALE", null, f.merchant.id(), null);
            Supplier<ReadPage> newPage = () -> newService.catalog("WHOLESALE", null, f.merchant.id(), null);
            ReadPage expected = oldPage.get();
            if (expected.items().size() != 100 || expected.nextCursor() == null)
                throw new AssertionError("full page required");
            var tail = oldService.catalog("WHOLESALE", null, f.merchant.id(), expected.nextCursor());
            if (tail.items().size() != 5 || tail.nextCursor() != null
                    || !tail.equals(newService.catalog("WHOLESALE", null, f.merchant.id(), expected.nextCursor())))
                throw new AssertionError("tail differs");
            var threads = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
            for (int i = -4; i < 30; i++) {
                for (int step = 0; step < 2; step++) {
                    boolean candidate = ((i + step) & 1) == 0;
                    counter.set(0);
                    long bytes = threads.getCurrentThreadAllocatedBytes();
                    long start = System.nanoTime();
                    ReadPage page = (candidate ? newPage : oldPage).get();
                    long elapsed = System.nanoTime() - start;
                    long allocated = threads.getCurrentThreadAllocatedBytes() - bytes;
                    if (!expected.equals(page))
                        throw new AssertionError("contents or cursor differs");
                    if (candidate && counter.get() > 305)
                        throw new AssertionError("shared facts repeatedly queried: " + counter.get());
                    if (i >= 0)
                        System.out.printf(Locale.ROOT, "CATALOG,%s,%d,%d,%.3f,%d%n",
                                candidate ? "after" : "before", i, counter.get(), elapsed / 1e6, allocated);
                }
            }
        }
    }
}
