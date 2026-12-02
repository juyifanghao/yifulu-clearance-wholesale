package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/**
 * 验证 {@code tools/generate_baseline.py}（SQL + Java Flyway 双目录迁移扫描）与
 * {@code tools/check_delivery.py}（测试证据绑定清洁工作树与 HEAD SHA）的正向与负向门禁行为。
 */
class DeliveryAndBaselineGateTest {

    private static Path findRepoRoot() {
        Path root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.isRegularFile(root.resolve("tools/generate_baseline.py"))) {
            root = root.getParent();
        }
        assertNotNull(root, "未能定位仓库根目录下的 tools/generate_baseline.py");
        return root;
    }

    @Test
    void baselineScannerDiscoversSqlAndJavaFlywayMigrationsAndSummaryGateRejectsDirtyOrStaleEvidence()
            throws Exception {
        Path root = findRepoRoot();
        String script = """
                import sys, tempfile
                from pathlib import Path
                sys.path.insert(0, str(Path('tools').resolve()))
                import generate_baseline as gb
                import check_delivery as cd

                def expect_fail(label, fn):
                    try:
                        fn()
                    except (AssertionError, ValueError) as exc:
                        return str(exc)
                    raise RuntimeError(f"Expected gate failure for [{label}], but it passed!")

                # 1. Verify SQL + Java Flyway migration discovery & duplicate rejection
                with tempfile.TemporaryDirectory() as tmp:
                    t = Path(tmp)
                    (t / "db/migration").mkdir(parents=True)
                    (t / "market-app/src/main/flyway/db/migration").mkdir(parents=True)
                    for v in ("V1__init.sql", "V2__idx.sql", "V5__catalog_keys.sql"):
                        (t / "db/migration" / v).write_text("-- sql", encoding="utf-8")
                    (t / "market-app/src/main/flyway/db/migration/V6__rebuild_catalog_history.java").write_text(
                        "package db.migration;", encoding="utf-8"
                    )
                    assert gb.collect_migrations(t) == ["V1", "V2", "V5", "V6"]

                    # Duplicate V5 across SQL and Java MUST fail
                    (t / "market-app/src/main/flyway/db/migration/V5__dup.java").write_text(
                        "package db.migration;", encoding="utf-8"
                    )
                    expect_fail("duplicate Flyway version", lambda: gb.collect_migrations(t))

                # 2. Verify summary evidence gate enforces HEAD commit, dirty==False, clean working tree, and valid timestamps
                head = cd.current_commit()
                clean_summary = {
                    "commit": head,
                    "dirty": False,
                    "startedAt": "2026-11-30T08:00:00+00:00",
                    "finishedAt": "2026-11-30T08:01:00+00:00",
                }
                cd.assert_summary_evidence("core", clean_summary, allow_stale=False, tree_dirty=False)

                expect_fail("stale commit", lambda: cd.assert_summary_evidence(
                    "core", {**clean_summary, "commit": "0000000"}, allow_stale=False, tree_dirty=False
                ))
                expect_fail("summary recorded on dirty tree", lambda: cd.assert_summary_evidence(
                    "core", {**clean_summary, "dirty": True}, allow_stale=False, tree_dirty=False
                ))
                expect_fail("missing dirty flag", lambda: cd.assert_summary_evidence(
                    "core", {k: v for k, v in clean_summary.items() if k != "dirty"}, allow_stale=False, tree_dirty=False
                ))
                expect_fail("working tree modified after summary", lambda: cd.assert_summary_evidence(
                    "core", clean_summary, allow_stale=False, tree_dirty=True
                ))
                expect_fail("reversed timestamps", lambda: cd.assert_summary_evidence(
                    "core",
                    {**clean_summary, "startedAt": "2026-11-30T09:00:00Z", "finishedAt": "2026-11-30T08:00:00Z"},
                    allow_stale=False,
                    tree_dirty=False,
                ))
                print("DELIVERY_BASELINE_FALSIFICATION_OK")
                """;

        Process proc = new ProcessBuilder("python", "-")
                .directory(root.toFile())
                .redirectErrorStream(true)
                .start();
        try (var stdin = proc.getOutputStream()) {
            stdin.write(script.getBytes(StandardCharsets.UTF_8));
        }
        String out = new String(proc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int code = proc.waitFor();
        assertEquals(0, code, () -> "Delivery/Baseline 门禁测试失败:\n" + out);
        assertTrue(out.contains("DELIVERY_BASELINE_FALSIFICATION_OK"), () -> "缺少通过标记:\n" + out);
    }
}
