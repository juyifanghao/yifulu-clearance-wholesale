#!/usr/bin/env python3
"""SQL 探针与基线框架自证脚本（改坏 -> 失败 -> 恢复 -> 通过）。

验证四项核心防漂移能力：
1. 隔离库名白名单防误删/防误写其他业务库；
2. 重复测量 SQL 条数一致性校验（正常路径 5 次完全一致；人为注入漂移必定失败）；
3. 故意去掉 SCHEMA_NAME 过滤条件（enforce_schema_filter=False）并产生另一隔离库噪声语句
   -> 探针必须识别出跨库污染并抛出 ProbeContaminationError 报警；
4. 恢复 SCHEMA_NAME 过滤（enforce_schema_filter=True）
   -> 即使另一隔离库刚执行了查询，目标库探针读数依然 100% 干净且与无噪声时完全一致。
"""
from __future__ import annotations

import os
import pathlib
import secrets
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

VOLUME_DIR = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(VOLUME_DIR))

from run_volume_baseline import (  # noqa: E402
    RUNTIME_DIR,
    SpringAppProcess,
    drop_isolated_db,
    http_json,
    login_actor,
    prepare_generator_classpath,
    recreate_isolated_db,
    run_generator,
    run_mysql_admin,
)
from sql_probe import (  # noqa: E402
    HOUSEKEEPING_PREFIXES,
    MySqlDigestProbe,
    ProbeConsistencyError,
    ProbeContaminationError,
    ProbeError,
    ProbeSample,
    assert_housekeeping_filter_safe,
    assert_repeat_sql_consistent,
    find_mysql_exe,
    validate_safe_db_name,
)

SELFCHECK_DB = "yifulu_phase0_volume_selfcheck_test"
NOISE_DB = "yifulu_phase0_volume_noise_test"
SELFCHECK_PORT = 18086


def verify_db_whitelist() -> None:
    for forbidden in (
        "yifulu_market",
        "mysql",
        "information_schema",
        "yifulu_phase0_other_test",
        f"{SELFCHECK_DB}\n",
        f"{SELFCHECK_DB}'; DROP DATABASE yifulu_market;--",
    ):
        try:
            validate_safe_db_name(forbidden)
        except ValueError:
            continue
        raise AssertionError(f"安全护栏失效：错误放行了非白名单库名 {forbidden!r}")
    assert validate_safe_db_name(SELFCHECK_DB) == SELFCHECK_DB
    print("[selfcheck] PASS 1/5: 隔离库名白名单护栏拦截非白名单/换行/注入库名成功")


def verify_consistency_and_zero_floor_alarm() -> None:
    s_ok = ProbeSample(SELFCHECK_DB, 5, 3, 10, 2, 0, 1.0, 0, 0, ())
    s_drift = ProbeSample(SELFCHECK_DB, 8, 6, 20, 2, 0, 2.0, 0, 0, ())
    s_zero_sql = ProbeSample(SELFCHECK_DB, 4, 0, 0, 0, 0, 0.0, 0, 0, ())
    s_zero_exam = ProbeSample(SELFCHECK_DB, 5, 3, 0, 0, 0, 0.2, 0, 0, ())
    assert_repeat_sql_consistent("synthetic_ok", [s_ok, s_ok, s_ok])

    for label, bad_samples in (
        ("synthetic_drift", [s_ok, s_ok, s_drift, s_ok]),
        ("synthetic_zero_sql", [s_zero_sql, s_zero_sql, s_zero_sql]),
        ("synthetic_zero_examined", [s_zero_exam, s_zero_exam, s_zero_exam]),
    ):
        try:
            assert_repeat_sql_consistent(label, bad_samples)
        except ProbeConsistencyError as exc:
            print(f"[selfcheck] PASS 2/5 ({label}): 护栏报警触发成功 -> {exc}")
        else:
            raise AssertionError(f"一致性/非零下界护栏失效：{label} 未触发报警")


def verify_housekeeping_anti_swallow() -> None:
    assert_housekeeping_filter_safe(HOUSEKEEPING_PREFIXES)
    broken_prefixes = ("SELECT ",) + HOUSEKEEPING_PREFIXES
    try:
        assert_housekeeping_filter_safe(broken_prefixes)
    except ProbeError as exc:
        print(f"[selfcheck] PASS 3/5: 故意把 'SELECT ' 加入过滤前缀触发防吞语句报警成功 -> {exc}")
        return
    raise AssertionError("防吞语句护栏失效：未拦截吞掉 SELECT 的 HOUSEKEEPING_PREFIXES")


def main() -> None:
    db_password = os.environ.get("MYSQL_PWD") or os.environ.get("DB_PASSWORD") or os.environ.get("MYSQL_TEST_PASSWORD")
    if not db_password:
        raise SystemExit("缺少数据库密码环境变量：请设置 MYSQL_PWD 或 DB_PASSWORD")

    verify_db_whitelist()
    verify_consistency_and_zero_floor_alarm()
    verify_housekeeping_anti_swallow()

    mysql_exe = find_mysql_exe()
    pickup_secret = secrets.token_hex(32)
    bench_password = "SelfCheck!" + secrets.token_hex(8)
    jdbc_url = (
        f"jdbc:mysql://127.0.0.1:3306/{SELFCHECK_DB}"
        "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC&rewriteBatchedStatements=true"
    )
    manifest_path = RUNTIME_DIR / "seed-manifest-selfcheck.json"

    _, classpath = prepare_generator_classpath()
    recreate_isolated_db(mysql_exe, "127.0.0.1", 3306, "root", db_password, SELFCHECK_DB)
    recreate_isolated_db(mysql_exe, "127.0.0.1", 3306, "root", db_password, NOISE_DB)
    run_mysql_admin(
        mysql_exe,
        "127.0.0.1",
        3306,
        "root",
        db_password,
        f"CREATE TABLE `{NOISE_DB}`.noise_probe(id INT PRIMARY KEY); INSERT INTO `{NOISE_DB}`.noise_probe VALUES (1);",
    )

    app: SpringAppProcess | None = None
    try:
        manifest = run_generator(
            classpath=classpath,
            profile="smoke",
            jdbc_url=jdbc_url,
            db_user="root",
            db_password=db_password,
            pickup_secret=pickup_secret,
            bench_password=bench_password,
            manifest_path=manifest_path,
        )
        app = SpringAppProcess(
            port=SELFCHECK_PORT,
            jdbc_url=jdbc_url,
            db_user="root",
            db_password=db_password,
            pickup_secret=pickup_secret,
            admin_login=manifest["actors"]["admin"]["login"],
            admin_password=bench_password,
            data_dir=RUNTIME_DIR / "spring-selfcheck",
        )
        app.start()

        strict_probe = MySqlDigestProbe(
            password=db_password,
            target_schema=SELFCHECK_DB,
            mysql_exe=mysql_exe,
            enforce_schema_filter=True,
        )
        strict_probe.wait_quiescent()
        buyer_token = login_actor(app.base_url, manifest["actors"]["buyer"]["login"], bench_password)

        # 预热一次
        http_json(app.base_url, "GET", "/api/me", token=buyer_token)

        # 自证 3：同一路径重复测量 5 次，SQL 条数必须严格一致
        samples: list[ProbeSample] = []
        for _ in range(5):
            strict_probe.reset()
            st, _, _, _ = http_json(app.base_url, "GET", "/api/me", token=buyer_token)
            assert st == 200
            samples.append(strict_probe.collect())
        assert_repeat_sql_consistent("live_me_buyer", samples, min_business_sql=1, min_rows_examined=1)
        baseline_sql_count = samples[0].business_sql_count
        baseline_rows_examined = samples[0].rows_examined
        assert baseline_sql_count >= 1 and baseline_rows_examined >= 1
        print(
            f"[selfcheck] PASS 4/5: 真实 MySQL + Spring Boot 重复测量 /api/me x5 "
            f"业务 SQL 严格一致 = {baseline_sql_count}（rowsExamined={baseline_rows_examined}）"
        )

        # 自证 4：故意漏掉 SCHEMA_NAME 过滤 + 制造另一隔离库查询噪声 -> 必须报警；恢复后读数恢复干净一致
        broken_probe = MySqlDigestProbe(
            password=db_password,
            target_schema=SELFCHECK_DB,
            mysql_exe=mysql_exe,
            enforce_schema_filter=False,
        )
        broken_probe.reset()
        # 在噪声库执行一条语句，模拟同机其他库并发流量
        run_mysql_admin(
            mysql_exe,
            "127.0.0.1",
            3306,
            "root",
            db_password,
            f"USE `{NOISE_DB}`; SELECT COUNT(*) FROM noise_probe;",
        )
        st, _, _, _ = http_json(app.base_url, "GET", "/api/me", token=buyer_token)
        assert st == 200
        try:
            broken_probe.collect(validate_contamination=True)
        except ProbeContaminationError as exc:
            print(f"[selfcheck] PASS 5a/5: 故意取消 SCHEMA_NAME 过滤成功触发跨库污染报警 -> {exc}")
        else:
            raise AssertionError("防污染护栏失效：取消 SCHEMA_NAME 过滤后未检测到噪声库/NULL语句")

        # 恢复严格过滤（仍伴随噪声库并发语句），读数应与无噪声基线完全一致
        strict_probe.reset()
        run_mysql_admin(
            mysql_exe,
            "127.0.0.1",
            3306,
            "root",
            db_password,
            f"USE `{NOISE_DB}`; SELECT COUNT(*) FROM noise_probe;",
        )
        st, _, _, _ = http_json(app.base_url, "GET", "/api/me", token=buyer_token)
        assert st == 200
        clean_sample = strict_probe.collect(validate_contamination=True)
        assert clean_sample.business_sql_count == baseline_sql_count and clean_sample.business_sql_count >= 1, (
            f"恢复严格过滤后 SQL 条数异常: got={clean_sample.business_sql_count}, expected={baseline_sql_count}"
        )
        assert clean_sample.rows_examined >= 1, f"恢复严格过滤后 rows_examined 异常: {clean_sample.rows_examined}"
        print(
            f"[selfcheck] PASS 5b/5: 恢复 SCHEMA_NAME 过滤后，噪声库语句被完全隔离，"
            f"业务 SQL 条数恢复精确值 = {clean_sample.business_sql_count}（rowsExamined={clean_sample.rows_examined}）"
        )
        print("[selfcheck] ALL 5 SELF-FALSIFICATION CHECKS PASSED")
    finally:
        if app is not None:
            app.stop()
        drop_isolated_db(mysql_exe, "127.0.0.1", 3306, "root", db_password, SELFCHECK_DB)
        drop_isolated_db(mysql_exe, "127.0.0.1", 3306, "root", db_password, NOISE_DB)


if __name__ == "__main__":
    main()
