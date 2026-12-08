#!/usr/bin/env python3
"""生产规模数据量与 SQL 成本基线主执行脚本。

功能：
1. 从 market-app fat-jar 解压依赖并编译 verification/volume/java 数据生成器到 runtime-data/（不污染仓库）；
2. 创建/重建白名单隔离库 yifulu_phase0_volume_*_test，调用 VolumeDataGenerator 走真实加密与投影链路写入数据；
3. 以 STORE_BACKEND=mysql、LIVE_MODE=false、FLYWAY_ENABLED=true、独占端口 18086 启动 Spring Boot 宿主；
4. 使用 performance_schema 探针对全部必测读写路径执行多轮测量（读路径 >=5 次，写路径 20 次），
   校验每条只读路径重复测量 SQL 条数一致且零跨库污染，并输出原始 JSON 结果。
"""
from __future__ import annotations

import argparse
import json
import math
import os
import pathlib
import secrets
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from typing import Any, Callable

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

VOLUME_DIR = pathlib.Path(__file__).resolve().parent
REPO_ROOT = VOLUME_DIR.parents[1]
RUNTIME_DIR = REPO_ROOT / "runtime-data" / "phase0-volume-baseline"
JAR_PATH = REPO_ROOT / "market-app" / "target" / "market-app-2.1.0-candidate.jar"
PROFILES_PATH = VOLUME_DIR / "profiles.json"

sys.path.insert(0, str(VOLUME_DIR))
from sql_probe import (  # noqa: E402
    MySqlDigestProbe,
    ProbeSample,
    assert_repeat_sql_consistent,
    find_mysql_exe,
    validate_safe_db_name,
)


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * p
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return round(ordered[lo], 2)
    return round(ordered[lo] + (ordered[hi] - ordered[lo]) * (idx - lo), 2)


def run_mysql_admin(mysql_exe: str, host: str, port: int, user: str, password: str, sql: str) -> str:
    env = {**os.environ, "MYSQL_PWD": password}
    cmd = [
        mysql_exe,
        "-h",
        host,
        "-P",
        str(port),
        "-u",
        user,
        "--batch",
        "--raw",
        "--default-character-set=utf8mb4",
        "-e",
        sql,
    ]
    proc = subprocess.run(cmd, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"MySQL 命令执行失败 (rc={proc.returncode}): {proc.stderr.strip()}")
    return proc.stdout


def prepare_generator_classpath() -> tuple[pathlib.Path, str]:
    """从 fat-jar 提取依赖并编译 Java 数据生成器到 runtime-data 目录。"""
    if not JAR_PATH.is_file():
        raise FileNotFoundError(f"缺少构建产物 {JAR_PATH}，请先使用 Maven 构建 market-app")

    libs_dir = RUNTIME_DIR / "extracted-boot"
    classes_dir = RUNTIME_DIR / "generator-classes"
    stamp_file = libs_dir / ".jar-mtime"
    jar_mtime = str(JAR_PATH.stat().st_mtime_ns)

    if not stamp_file.is_file() or stamp_file.read_text(encoding="utf-8").strip() != jar_mtime:
        if libs_dir.exists():
            shutil.rmtree(libs_dir)
        libs_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(JAR_PATH, "r") as zf:
            for member in zf.namelist():
                if member.startswith("BOOT-INF/classes/") or member.startswith("BOOT-INF/lib/"):
                    zf.extract(member, libs_dir)
        stamp_file.write_text(jar_mtime, encoding="utf-8")

    boot_classes = libs_dir / "BOOT-INF" / "classes"
    boot_libs = sorted((libs_dir / "BOOT-INF" / "lib").glob("*.jar"))
    cp_entries = [str(classes_dir), str(boot_classes)] + [str(j) for j in boot_libs]
    classpath = os.pathsep.join(cp_entries)

    if classes_dir.exists():
        shutil.rmtree(classes_dir)
    classes_dir.mkdir(parents=True, exist_ok=True)

    java_sources = sorted((VOLUME_DIR / "java").rglob("*.java"))
    javac_cmd = [
        "javac",
        "-encoding",
        "UTF-8",
        "--release",
        "17",
        "-cp",
        classpath,
        "-d",
        str(classes_dir),
    ] + [str(src) for src in java_sources]
    proc = subprocess.run(javac_cmd, cwd=REPO_ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"编译 VolumeDataGenerator 失败:\n{proc.stdout}\n{proc.stderr}")
    return classes_dir, classpath


def recreate_isolated_db(mysql_exe: str, host: str, port: int, user: str, password: str, db_name: str) -> None:
    validate_safe_db_name(db_name)
    run_mysql_admin(
        mysql_exe,
        host,
        port,
        user,
        password,
        f"DROP DATABASE IF EXISTS `{db_name}`; "
        f"CREATE DATABASE `{db_name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
    )


def drop_isolated_db(mysql_exe: str, host: str, port: int, user: str, password: str, db_name: str) -> None:
    validate_safe_db_name(db_name)
    run_mysql_admin(mysql_exe, host, port, user, password, f"DROP DATABASE IF EXISTS `{db_name}`;")


def run_generator(
    *,
    classpath: str,
    profile: str,
    jdbc_url: str,
    db_user: str,
    db_password: str,
    pickup_secret: str,
    bench_password: str,
    manifest_path: pathlib.Path,
    store_backend: str = "mysql",
    base_time_utc: str = "today-utc",
    gen_xmx: str = "1536m",
) -> dict[str, Any]:
    env = {
        **os.environ,
        "JDBC_URL": jdbc_url,
        "DB_USER": db_user,
        "DB_PASSWORD": db_password,
        "PICKUP_SECRET": pickup_secret,
        "BENCH_ACTOR_PASSWORD": bench_password,
    }
    cmd = [
        "java",
        "-Dfile.encoding=UTF-8",
        f"-Xmx{gen_xmx}",
        "-cp",
        classpath,
        "com.yifulu.market.volume.VolumeDataGenerator",
        "--config",
        str(PROFILES_PATH),
        "--profile",
        profile,
        "--store-backend",
        store_backend,
        "--manifest",
        str(manifest_path),
        "--base-time-utc",
        base_time_utc,
    ]
    proc = subprocess.run(cmd, cwd=REPO_ROOT, env=env)
    if proc.returncode != 0:
        raise RuntimeError(f"VolumeDataGenerator 失败 (rc={proc.returncode})")
    return json.loads(manifest_path.read_text(encoding="utf-8"))


def verify_v2_schema(
    mysql_exe: str, host: str, port: int, user: str, password: str, db_name: str
) -> dict[str, Any]:
    """核验 mysql-v2 隔离库严格满足 61 张关系表且零 aggregate_snapshot。"""
    validate_safe_db_name(db_name)
    out = run_mysql_admin(
        mysql_exe,
        host,
        port,
        user,
        password,
        f"SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '{db_name}' "
        "AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME;",
    )
    tables = [line.strip() for line in out.splitlines()[1:] if line.strip()]
    has_aggregate_snapshot = "aggregate_snapshot" in tables
    business_tables = [t for t in tables if t != "flyway_schema_history"]
    if has_aggregate_snapshot:
        raise RuntimeError(f"mysql-v2 隔离库 {db_name} 违规存在 aggregate_snapshot 表")
    if len(business_tables) != 61:
        raise RuntimeError(f"mysql-v2 隔离库 {db_name} 业务表数量异常: expected=61, actual={len(business_tables)}")
    return {
        "totalTables": len(tables),
        "businessTableCount": len(business_tables),
        "hasAggregateSnapshot": has_aggregate_snapshot,
    }


def capture_watermark_explain(
    mysql_exe: str, host: str, port: int, user: str, password: str, db_name: str
) -> list[dict[str, str]]:
    """采集 V8 看板水位线自检 SQL 的真实 EXPLAIN 计划，佐证 aggregate_snapshot 退化走 PRIMARY 读 LOB。"""
    validate_safe_db_name(db_name)
    watermark_sql = (
        f"USE `{db_name}`; "
        "EXPLAIN SELECT "
        "(SELECT ready FROM dashboard_rebuild_state WHERE generation=1), "
        "s_ord.cnt, s_ord.max_ts, f_ord.cnt, f_ord.max_ts, f_ord.min_ver, "
        "s_pay.cnt, s_pay.max_ts, f_pay.cnt, f_pay.max_ts, f_pay.min_ver, "
        "s_ref.cnt, s_ref.max_ts, f_ref.cnt, f_ref.max_ts, f_ref.min_ver "
        "FROM "
        "(SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at_ms),-1) AS max_ts FROM aggregate_snapshot WHERE aggregate_type='TradeOrder') s_ord, "
        "(SELECT COUNT(*) AS cnt, COALESCE(MAX(snapshot_updated_at_ms),-1) AS max_ts, COALESCE(MIN(aggregate_version),0) AS min_ver FROM dashboard_order_fact) f_ord, "
        "(SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at_ms),-1) AS max_ts FROM aggregate_snapshot WHERE aggregate_type='PaymentOrder') s_pay, "
        "(SELECT COUNT(*) AS cnt, COALESCE(MAX(snapshot_updated_at_ms),-1) AS max_ts, COALESCE(MIN(aggregate_version),0) AS min_ver FROM dashboard_payment_fact) f_pay, "
        "(SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at_ms),-1) AS max_ts FROM aggregate_snapshot WHERE aggregate_type='RefundOrder') s_ref, "
        "(SELECT COUNT(*) AS cnt, COALESCE(MAX(snapshot_updated_at_ms),-1) AS max_ts, COALESCE(MIN(aggregate_version),0) AS min_ver FROM dashboard_refund_fact) f_ref;"
    )
    out = run_mysql_admin(mysql_exe, host, port, user, password, watermark_sql)
    lines = [line for line in out.splitlines() if line.strip()]
    if len(lines) < 2:
        return []
    headers = lines[0].split("\t")
    rows = []
    for line in lines[1:]:
        cols = line.split("\t")
        rows.append({headers[i]: (cols[i] if i < len(cols) else "") for i in range(len(headers))})
    return rows


class SpringAppProcess:
    """管理独占端口 18086 的 Spring Boot MySQL 宿主进程。"""

    def __init__(
        self,
        *,
        port: int,
        jdbc_url: str,
        db_user: str,
        db_password: str,
        pickup_secret: str,
        admin_login: str,
        admin_password: str,
        data_dir: pathlib.Path,
        store_backend: str = "mysql",
        app_xmx: str = "1g",
    ) -> None:
        self.port = port
        self.base_url = f"http://127.0.0.1:{port}"
        self.jdbc_url = jdbc_url
        self.db_user = db_user
        self.db_password = db_password
        self.pickup_secret = pickup_secret
        self.admin_login = admin_login
        self.admin_password = admin_password
        self.data_dir = data_dir
        self.store_backend = store_backend
        self.app_xmx = app_xmx
        self.log_path = data_dir / "spring-volume.log"
        self.proc: subprocess.Popen[str] | None = None
        self._log_fp: Any = None

    def start(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        env = {
            **os.environ,
            "PORT": str(self.port),
            "STORE_BACKEND": self.store_backend,
            "JDBC_URL": self.jdbc_url,
            "DB_USER": self.db_user,
            "DB_PASSWORD": self.db_password,
            "FLYWAY_ENABLED": "true",
            "LIVE_MODE": "false",
            "TEST_PAYMENTS_ENABLED": "true",
            "PICKUP_SECRET": self.pickup_secret,
            "BOOTSTRAP_ADMIN_LOGIN": self.admin_login,
            "BOOTSTRAP_ADMIN_PASSWORD": self.admin_password,
            "DATA_DIR": str(self.data_dir / "app-data"),
            "DISK_MIN_FREE_BYTES": "1024",
            # 单线程顺序基准测量仅需 1 条常驻连接，避免 HikariCP 30s housekeeper 中途扩池触发驱动握手 SQL
            "DB_POOL_MIN_IDLE": "1",
            "DB_POOL_MAX": "4",
            # 将后台定时任务间隔拉长至 24 小时，避免测量期间 JobRunner.tick 并发污染 SQL 探针计数
            "MARKET_JOBS_DELAY": "86400000",
        }
        self._log_fp = self.log_path.open("w", encoding="utf-8")
        self.proc = subprocess.Popen(
            [
                "java",
                "-Dfile.encoding=UTF-8",
                f"-Xmx{self.app_xmx}",
                "-jar",
                str(JAR_PATH),
                "--market.jobs.delay=86400000",
            ],
            cwd=REPO_ROOT,
            env=env,
            stdout=self._log_fp,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time.time() + 120
        while time.time() < deadline:
            if self.proc.poll() is not None:
                tail = self.log_path.read_text(encoding="utf-8", errors="replace")[-3000:]
                raise RuntimeError(f"Spring Boot 提前退出 (rc={self.proc.returncode}):\n{tail}")
            try:
                with urllib.request.urlopen(self.base_url + "/api/health", timeout=2.0) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                    if payload.get("data", {}).get("status") == "UP":
                        return
            except Exception:
                time.sleep(0.25)
        tail = self.log_path.read_text(encoding="utf-8", errors="replace")[-3000:]
        raise RuntimeError(f"Spring Boot 健康检查超时:\n{tail}")

    def stop(self) -> None:
        if self.proc is not None and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        if self._log_fp is not None:
            self._log_fp.close()
            self._log_fp = None


def http_json(
    base_url: str,
    method: str,
    path: str,
    *,
    token: str | None = None,
    body: dict[str, Any] | None = None,
    idempotency_key: str | None = None,
    timeout: float = 180.0,
) -> tuple[int, int, float, dict[str, Any]]:
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    data_bytes = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(base_url + path, data=data_bytes, headers=headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            parsed = json.loads(raw.decode("utf-8")) if raw else {}
            return resp.status, len(raw), elapsed_ms, parsed
    except urllib.error.HTTPError as err:
        raw = err.read()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        detail = raw.decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"HTTP {err.code} on {method} {path}: {detail}") from err


def login_actor(base_url: str, login: str, password: str) -> str:
    status, _, _, payload = http_json(
        base_url,
        "POST",
        "/api/auth/login",
        body={"login": login, "password": password},
    )
    if status != 200 or not payload.get("data", {}).get("token"):
        raise RuntimeError(f"登录失败: {login} -> {payload}")
    return payload["data"]["token"]


def measure_read_path(
    *,
    name: str,
    category: str,
    method: str,
    path: str,
    base_url: str,
    token: str | None,
    probe: MySqlDigestProbe,
    repeats: int,
    warmup: int = 1,
    http_timeout: float = 180.0,
    response_validator: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """对单条只读路径执行预热 + N 次重复测量，返回汇总指标与最后一次响应体。"""
    last_payload: dict[str, Any] = {}
    for _ in range(warmup):
        _, _, _, last_payload = http_json(base_url, method, path, token=token, timeout=http_timeout)

    latencies: list[float] = []
    samples: list[ProbeSample] = []
    resp_bytes_list: list[int] = []
    extra_meta: dict[str, Any] = {}

    for _ in range(repeats):
        probe.reset()
        status, resp_bytes, elapsed_ms, payload = http_json(
            base_url, method, path, token=token, timeout=http_timeout
        )
        sample = probe.collect()
        if status != 200:
            raise RuntimeError(f"{name}: 非 200 响应 status={status}")
        if response_validator is not None:
            extra_meta = response_validator(payload)
        latencies.append(elapsed_ms)
        resp_bytes_list.append(resp_bytes)
        samples.append(sample)
        last_payload = payload

    assert_repeat_sql_consistent(name, samples)
    rep = samples[-1]
    result = {
        "name": name,
        "category": category,
        "method": method,
        "path": path,
        "repeats": repeats,
        "sqlCount": rep.business_sql_count,
        "totalSqlCount": rep.total_sql_count,
        "sqlCountConsistent": True,
        "rowsExamined": rep.rows_examined,
        "rowsSent": rep.rows_sent,
        "rowsAffected": rep.rows_affected,
        "noIndexUsed": rep.no_index_used,
        "selectScan": rep.select_scan,
        "dbTimerMsP50": percentile([s.db_timer_ms for s in samples], 0.50),
        "latencyMsP50": percentile(latencies, 0.50),
        "latencyMsP95": percentile(latencies, 0.95),
        "latencyMsP99": percentile(latencies, 0.99),
        "latencyMsMin": round(min(latencies), 2),
        "latencyMsMax": round(max(latencies), 2),
        "responseBytes": resp_bytes_list[-1],
        "meta": extra_meta,
        "topDigests": rep.to_dict(max_digests=8)["topDigests"],
    }
    print(
        f"[bench] {name:34s} sql={result['sqlCount']:4d} "
        f"exam={result['rowsExamined']:8d} sent={result['rowsSent']:7d} "
        f"p50={result['latencyMsP50']:8.2f}ms p95={result['latencyMsP95']:8.2f}ms "
        f"bytes={result['responseBytes']:8d}"
    )
    return result, last_payload


def measure_write_pair(
    *,
    base_url: str,
    buyer_token: str,
    listing_id: str,
    probe: MySqlDigestProbe,
    repeats: int = 20,
) -> list[dict[str, Any]]:
    """交替测量 checkout.preview 与 order.place 各 repeats 次（默认 20 次）。"""
    preview_latencies: list[float] = []
    preview_samples: list[ProbeSample] = []
    preview_bytes: list[int] = []

    place_latencies: list[float] = []
    place_samples: list[ProbeSample] = []
    place_bytes: list[int] = []

    # 预热 1 对（不计入统计）
    warm_prev_body = {
        "selections": [{"listingId": listing_id, "quantity": 1, "quotationId": ""}],
        "delivery": {
            "method": "SHIP",
            "receiver": "基线收货人",
            "phone": "13800001111",
            "address": "浙江省杭州市滨江区测试路 1 号",
        },
        "pickupPointId": "",
        "fromCart": False,
    }
    _, _, _, warm_prev = http_json(
        base_url,
        "POST",
        "/api/commands/checkout.preview",
        token=buyer_token,
        body=warm_prev_body,
        idempotency_key=f"warm-prev-{uuid.uuid4()}",
    )
    warm_quote_id = warm_prev["data"]["id"]
    http_json(
        base_url,
        "POST",
        "/api/commands/order.place",
        token=buyer_token,
        body={"checkoutQuoteId": warm_quote_id},
        idempotency_key=f"warm-place-{uuid.uuid4()}",
    )

    for idx in range(repeats):
        prev_body = {
            "selections": [{"listingId": listing_id, "quantity": 1, "quotationId": ""}],
            "delivery": {
                "method": "SHIP",
                "receiver": f"基线收货人{idx}",
                "phone": "13800001111",
                "address": f"浙江省杭州市滨江区测试路 {idx + 2} 号",
            },
            "pickupPointId": "",
            "fromCart": False,
        }
        probe.reset()
        st1, b1, ms1, prev_resp = http_json(
            base_url,
            "POST",
            "/api/commands/checkout.preview",
            token=buyer_token,
            body=prev_body,
            idempotency_key=f"bench-prev-{idx}-{uuid.uuid4()}",
        )
        s1 = probe.collect()
        if st1 != 200 or prev_resp.get("txOutcome") != "COMMITTED":
            raise RuntimeError(f"checkout.preview 失败或未提交: {prev_resp}")
        quote_id = prev_resp["data"]["id"]
        assert quote_id and prev_resp["data"].get("totalCents", 0) > 0, f"checkout.preview 语义异常: {prev_resp}"
        preview_latencies.append(ms1)
        preview_samples.append(s1)
        preview_bytes.append(b1)

        probe.reset()
        st2, b2, ms2, place_resp = http_json(
            base_url,
            "POST",
            "/api/commands/order.place",
            token=buyer_token,
            body={"checkoutQuoteId": quote_id},
            idempotency_key=f"bench-place-{idx}-{uuid.uuid4()}",
        )
        s2 = probe.collect()
        if st2 != 200 or place_resp.get("txOutcome") != "COMMITTED":
            raise RuntimeError(f"order.place 失败或未提交: {place_resp}")
        assert place_resp["data"].get("id") and place_resp["data"].get("totalCents", 0) > 0, (
            f"order.place 语义异常: {place_resp}"
        )
        place_latencies.append(ms2)
        place_samples.append(s2)
        place_bytes.append(b2)

    assert_repeat_sql_consistent("write_checkout_preview", preview_samples)
    assert_repeat_sql_consistent("write_order_place", place_samples)

    results = []
    for name, path, lats, samps, bts in (
        ("write_checkout_preview", "/api/commands/checkout.preview", preview_latencies, preview_samples, preview_bytes),
        ("write_order_place", "/api/commands/order.place", place_latencies, place_samples, place_bytes),
    ):
        rep = samps[-1]
        entry = {
            "name": name,
            "category": "写路径",
            "method": "POST",
            "path": path,
            "repeats": repeats,
            "sqlCount": rep.business_sql_count,
            "totalSqlCount": rep.total_sql_count,
            "sqlCountConsistent": True,
            "rowsExamined": rep.rows_examined,
            "rowsSent": rep.rows_sent,
            "rowsAffected": rep.rows_affected,
            "noIndexUsed": rep.no_index_used,
            "selectScan": rep.select_scan,
            "dbTimerMsP50": percentile([s.db_timer_ms for s in samps], 0.50),
            "latencyMsP50": percentile(lats, 0.50),
            "latencyMsP95": percentile(lats, 0.95),
            "latencyMsP99": percentile(lats, 0.99),
            "latencyMsMin": round(min(lats), 2),
            "latencyMsMax": round(max(lats), 2),
            "responseBytes": bts[-1],
            "meta": {"listingId": listing_id},
            "topDigests": rep.to_dict(max_digests=8)["topDigests"],
        }
        print(
            f"[bench] {name:34s} sql={entry['sqlCount']:4d} "
            f"exam={entry['rowsExamined']:8d} sent={entry['rowsSent']:7d} "
            f"p50={entry['latencyMsP50']:8.2f}ms p95={entry['latencyMsP95']:8.2f}ms "
            f"bytes={entry['responseBytes']:8d}"
        )
        results.append(entry)
    return results


def run_benchmark_suite(
    *,
    profile: str,
    store_backend: str = "mysql",
    db_name: str,
    port: int,
    mysql_host: str,
    mysql_port: int,
    db_user: str,
    db_password: str,
    read_repeats: int,
    write_repeats: int,
    reuse_db: bool,
    drop_after: bool,
    output_path: pathlib.Path,
    base_time_utc: str = "today-utc",
    skip_writes: bool = False,
    app_xmx: str = "1g",
    gen_xmx: str = "1536m",
) -> dict[str, Any]:
    validate_safe_db_name(db_name)
    mysql_exe = find_mysql_exe()
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    profiles_doc = json.loads(PROFILES_PATH.read_text(encoding="utf-8"))
    profile_cfg = profiles_doc["profiles"][profile]
    backend_suffix = "" if store_backend == "mysql" else f"-{store_backend}"

    secret_file = RUNTIME_DIR / f"secret-{profile}{backend_suffix}.json"
    if reuse_db and secret_file.is_file():
        sec_data = json.loads(secret_file.read_text(encoding="utf-8"))
        pickup_secret = sec_data["pickupSecret"]
        bench_password = sec_data["benchPassword"]
    else:
        pickup_secret = secrets.token_hex(32)
        bench_password = "VolBench!" + secrets.token_hex(8)
        secret_file.write_text(
            json.dumps({"pickupSecret": pickup_secret, "benchPassword": bench_password}),
            encoding="utf-8",
        )

    jdbc_url = (
        f"jdbc:mysql://{mysql_host}:{mysql_port}/{db_name}"
        "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC&rewriteBatchedStatements=true"
    )
    manifest_path = RUNTIME_DIR / f"seed-manifest-{profile}{backend_suffix}.json"

    if not reuse_db:
        print(f"[runner] 重建隔离库 {db_name} (backend={store_backend}) 并编译生成器...")
        _, classpath = prepare_generator_classpath()
        recreate_isolated_db(mysql_exe, mysql_host, mysql_port, db_user, db_password, db_name)
        manifest = run_generator(
            classpath=classpath,
            profile=profile,
            jdbc_url=jdbc_url,
            db_user=db_user,
            db_password=db_password,
            pickup_secret=pickup_secret,
            bench_password=bench_password,
            manifest_path=manifest_path,
            store_backend=store_backend,
            base_time_utc=base_time_utc,
            gen_xmx=gen_xmx,
        )
    else:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    v2_schema_check: dict[str, Any] | None = None
    if store_backend == "mysql-v2":
        v2_schema_check = verify_v2_schema(mysql_exe, mysql_host, mysql_port, db_user, db_password, db_name)

    app = SpringAppProcess(
        port=port,
        jdbc_url=jdbc_url,
        db_user=db_user,
        db_password=db_password,
        pickup_secret=pickup_secret,
        admin_login=manifest["actors"]["admin"]["login"],
        admin_password=bench_password,
        data_dir=RUNTIME_DIR / f"spring-{profile}{backend_suffix}",
        store_backend=store_backend,
        app_xmx=app_xmx,
    )
    probe = MySqlDigestProbe(
        host=mysql_host,
        port=mysql_port,
        user=db_user,
        password=db_password,
        target_schema=db_name,
        mysql_exe=mysql_exe,
    )

    try:
        print(f"[runner] 启动 Spring Boot 宿主 (port={port}, db={db_name})...")
        app.start()
        probe.wait_quiescent(quiet_seconds=1.0, max_attempts=30)

        tokens = {
            role: login_actor(app.base_url, info["login"], bench_password)
            for role, info in manifest["actors"].items()
        }
        probe.wait_quiescent()

        targets = manifest["targets"]
        mega_mch = targets["megaMerchantId"]
        bench_sup = targets["benchSupplierId"]
        sample_ord = targets["sampleMerchantOrderId"]
        cat_q = urllib.parse.urlencode(
            {"category": targets["searchCategory"], "q": targets["searchKeyword"]}
        )

        measurements: list[dict[str, Any]] = []

        def add_read(
            name: str,
            category: str,
            path: str,
            token: str | None,
            validator: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
            repeats_override: int | None = None,
        ) -> dict[str, Any]:
            entry, payload = measure_read_path(
                name=name,
                category=category,
                method="GET",
                path=path,
                base_url=app.base_url,
                token=token,
                probe=probe,
                repeats=repeats_override or read_repeats,
                response_validator=validator,
            )
            measurements.append(entry)
            return payload

        # 1. GET /api/me：普通买家、多商家用户、供应商成员
        def validate_me_buyer(d: dict[str, Any]) -> dict[str, Any]:
            data = d["data"]
            m_cnt = len(data.get("merchants", []))
            s_cnt = len(data.get("suppliers", []))
            assert data.get("id") == manifest["actors"]["buyer"]["userId"], f"me_buyer id 异常: {data}"
            assert m_cnt == 0 and s_cnt == 0, f"me_buyer 期望 0 商家 0 供应商，实际 merchants={m_cnt}, suppliers={s_cnt}"
            return {"merchants": m_cnt, "suppliers": s_cnt}

        def validate_me_multi(d: dict[str, Any]) -> dict[str, Any]:
            data = d["data"]
            m_cnt = len(data.get("merchants", []))
            s_cnt = len(data.get("suppliers", []))
            expected_m = profile_cfg["multiMerchantCount"]
            assert m_cnt == expected_m, f"me_multi_merchant 期望 {expected_m} 家商家，实际 {m_cnt}"
            return {"merchants": m_cnt, "suppliers": s_cnt}

        def validate_me_supplier(d: dict[str, Any]) -> dict[str, Any]:
            data = d["data"]
            m_cnt = len(data.get("merchants", []))
            s_cnt = len(data.get("suppliers", []))
            assert s_cnt >= 1, f"me_supplier 期望 >=1 家供应商作用域，实际 {s_cnt}"
            return {"merchants": m_cnt, "suppliers": s_cnt}

        add_read("me_buyer", "身份与上下文", "/api/me", tokens["buyer"], validate_me_buyer)
        add_read("me_multi_merchant", "身份与上下文", "/api/me", tokens["multiMerchant"], validate_me_multi)
        add_read("me_supplier", "身份与上下文", "/api/me", tokens["supplier"], validate_me_supplier)

        # 2. 商家视角列表：订单、支付、退款、售后（首页和第 2 页）
        require_page2 = profile in {"10k", "100k", "1m"}
        for view in ("orders", "payments", "refunds", "aftersales"):
            p1_path = f"/api/query?view={view}&scope=merchant&merchantId={mega_mch}"

            def validate_merchant_p1(d: dict[str, Any], _view: str = view) -> dict[str, Any]:
                items = d["data"].get("items", [])
                nxt = d["data"].get("nextCursor")
                assert len(items) > 0, f"merchant_{_view}_p1 返回空列表"
                if require_page2:
                    assert len(items) == 100, f"merchant_{_view}_p1 期望满页 100 条，实际 {len(items)}"
                    assert nxt, f"merchant_{_view}_p1 在 {profile} 档缺失 nextCursor，无法执行第 2 页压测"
                return {"items": len(items), "hasNext": bool(nxt)}

            p1_payload = add_read(
                f"merchant_{view}_p1",
                "商家视角分页列表",
                p1_path,
                tokens["megaMerchant"],
                validate_merchant_p1,
            )
            next_cursor = p1_payload["data"].get("nextCursor")
            p1_first_id = p1_payload["data"]["items"][0].get("id")
            if next_cursor:
                p2_path = f"{p1_path}&cursor={urllib.parse.quote(next_cursor, safe='')}"

                def validate_merchant_p2(
                    d: dict[str, Any], _view: str = view, _first_id: Any = p1_first_id
                ) -> dict[str, Any]:
                    items = d["data"].get("items", [])
                    assert len(items) > 0, f"merchant_{_view}_p2 返回空列表"
                    assert items[0].get("id") != _first_id, f"merchant_{_view}_p2 未翻页（首项与第 1 页重复）"
                    return {"items": len(items), "hasNext": bool(d["data"].get("nextCursor"))}

                add_read(
                    f"merchant_{view}_p2",
                    "商家视角分页列表",
                    p2_path,
                    tokens["megaMerchant"],
                    validate_merchant_p2,
                )
            elif require_page2:
                raise AssertionError(f"merchant_{view}_p2 在 {profile} 档被跳过：缺少 nextCursor")

        # 3. 按 orderId 过滤的支付、包裹、退款列表
        for view in ("payments", "shipments", "refunds"):

            def validate_order_filter(d: dict[str, Any], _view: str = view) -> dict[str, Any]:
                items = d["data"].get("items", [])
                assert len(items) >= 1, f"filter_{_view}_by_order 返回 0 条（orderId={sample_ord}）"
                for row in items:
                    assert row.get("orderId") == sample_ord, (
                        f"filter_{_view}_by_order 返回了不匹配的 orderId={row.get('orderId')} != {sample_ord}"
                    )
                return {"items": len(items), "orderId": sample_ord}

            add_read(
                f"filter_{view}_by_order",
                "按 orderId 过滤",
                f"/api/query?view={view}&scope=merchant&merchantId={mega_mch}&orderId={sample_ord}",
                tokens["megaMerchant"],
                validate_order_filter,
            )

        # 4. 供应商视角 shipments 和 dispatches 列表
        def validate_supplier_list(d: dict[str, Any], view_name: str) -> dict[str, Any]:
            items = d["data"].get("items", [])
            assert len(items) > 0, f"supplier_{view_name}_p1 返回空列表（supplierId={bench_sup}）"
            for row in items:
                assert row.get("supplierId") == bench_sup, (
                    f"supplier_{view_name}_p1 出现跨供应商记录: {row.get('supplierId')} != {bench_sup}"
                )
            return {"items": len(items)}

        add_read(
            "supplier_shipments_p1",
            "供应商视角列表",
            f"/api/query?view=shipments&scope=supplier&supplierId={bench_sup}",
            tokens["supplier"],
            lambda d: validate_supplier_list(d, "shipments"),
        )
        add_read(
            "supplier_dispatches_p1",
            "供应商视角列表",
            f"/api/query?view=dispatches&scope=supplier&supplierId={bench_sup}",
            tokens["supplier"],
            lambda d: validate_supplier_list(d, "dispatches"),
        )

        # 5. 平台看板与商家看板（7d、30d、all）
        for scope_key, scope_label, query_prefix, tok in (
            ("platform", "平台看板", "/api/dashboard?scope=platform", tokens["admin"]),
            ("merchant", "商家看板", f"/api/dashboard?scope=merchant&merchantId={mega_mch}", tokens["megaMerchant"]),
        ):
            prev_orders_created = -1
            for win in ("7d", "30d", "all"):

                def validate_dashboard(d: dict[str, Any], _s: str = scope_key, _w: str = win) -> dict[str, Any]:
                    data = d["data"]
                    oc = data.get("ordersCreated")
                    assert isinstance(oc, int) and oc > 0, (
                        f"dashboard_{_s}_{_w} ordersCreated 异常: {oc}（检查 baseTimeUtc 是否过期）"
                    )
                    assert len(data) >= 6, f"dashboard_{_s}_{_w} 返回字段数异常: {len(data)}"
                    return {"ordersCreated": oc, "keys": len(data)}

                dash_payload = add_read(
                    f"dashboard_{scope_key}_{win}",
                    scope_label,
                    f"{query_prefix}&window={win}",
                    tok,
                    validate_dashboard,
                )
                cur_orders_created = dash_payload["data"]["ordersCreated"]
                assert cur_orders_created >= prev_orders_created, (
                    f"dashboard_{scope_key}_{win} 窗口单调性违例: {cur_orders_created} < {prev_orders_created}"
                )
                prev_orders_created = cur_orders_created

        # 6. 供应商对账报表（JSON）
        def validate_reconciliation(d: dict[str, Any]) -> dict[str, Any]:
            summary = d["data"].get("summary", {})
            rows = d["data"].get("rows", [])
            rc = summary.get("rowCount", 0)
            assert rc > 0 and len(rows) == rc, f"supplier_reconciliation_json 行数异常: rowCount={rc}, len={len(rows)}"
            return {"rowCount": rc}

        add_read(
            "supplier_reconciliation_json",
            "对账报表",
            f"/api/reports/supplier-reconciliation?merchantId={mega_mch}&supplierId={bench_sup}",
            tokens["megaMerchant"],
            validate_reconciliation,
        )

        # 7. 公开商品目录搜索（关键词 + 类目）、商品详情（普通商家 & 海量自提点超级商家）
        def validate_catalog_search(d: dict[str, Any]) -> dict[str, Any]:
            items = d["data"].get("items", [])
            assert len(items) > 0, (
                f"catalog_search_kw_cat 返回 0 条结果（category={targets['searchCategory']}, q={targets['searchKeyword']}）"
            )
            for item in items:
                assert item.get("category") == targets["searchCategory"], (
                    f"catalog_search_kw_cat 类目不匹配: {item.get('category')} != {targets['searchCategory']}"
                )
            return {"items": len(items)}

        def validate_detail_pickups(d: dict[str, Any], expected_points: int, label: str) -> dict[str, Any]:
            pts = len(d["data"].get("pickupPoints", []))
            assert pts == expected_points, f"{label} 自提点数不匹配: actual={pts}, expected={expected_points}"
            return {"pickupPoints": pts}

        add_read("catalog_search_kw_cat", "公开商品目录", f"/api/catalog?{cat_q}", None, validate_catalog_search)
        add_read(
            "catalog_detail_normal",
            "公开商品目录",
            f"/api/catalog/{targets['normalListingId']}",
            None,
            lambda d: validate_detail_pickups(
                d, profile_cfg["normalMerchantPickupPoints"], "catalog_detail_normal"
            ),
        )
        add_read(
            "catalog_detail_mega_pickup",
            "公开商品目录",
            f"/api/catalog/{targets['megaPickupListingId']}",
            None,
            lambda d: validate_detail_pickups(
                d, profile_cfg["megaMerchantPickupPoints"], "catalog_detail_mega_pickup"
            ),
        )

        # 8. 读取旧发票（触发 InvoiceDocumentBindings 全表扫描路径并验证历史归档凭证被真实还原）
        expected_legacy_evi = targets.get("legacyEvidenceId", "evi_legacy_bench")

        def validate_legacy_invoice(d: dict[str, Any]) -> dict[str, Any]:
            data = d["data"]
            inv_no = data.get("invoiceNo") or ""
            history = data.get("history") or []
            assert inv_no, f"legacy_invoice_read 缺少 invoiceNo: {data}"
            assert len(history) >= 1, (
                "legacy_invoice_read 未返回历史归档票据 history（疑似 tracksDocumentsFromCreation=true 短路了 InvoiceDocumentBindings）"
            )
            assert any(doc.get("evidenceId") == expected_legacy_evi for doc in history), (
                f"legacy_invoice_read 历史归档缺少预期凭证 {expected_legacy_evi}: {history}"
            )
            return {"invoiceNo": inv_no, "historyLen": len(history)}

        add_read(
            "legacy_invoice_read",
            "历史兼容路径",
            f"/api/resources/invoices/{targets['legacyInvoiceId']}",
            tokens["buyer"],
            validate_legacy_invoice,
        )

        # 9. 写路径：checkout.preview + order.place 各测 20 次（--skip-writes 时跳过以防 --reuse-db 累积写脏数据）
        if not skip_writes:
            write_results = measure_write_pair(
                base_url=app.base_url,
                buyer_token=tokens["buyer"],
                listing_id=targets["writeBenchListingId"],
                probe=probe,
                repeats=write_repeats,
            )
            measurements.extend(write_results)

        explain_watermark = (
            []
            if store_backend == "mysql-v2"
            else capture_watermark_explain(mysql_exe, mysql_host, mysql_port, db_user, db_password, db_name)
        )

        report = {
            "profile": profile,
            "storeBackend": store_backend,
            "measuredAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "baseTimeUtc": manifest.get("baseTimeUtc", ""),
            "dbName": db_name,
            "port": port,
            "readRepeats": read_repeats,
            "writeRepeats": 0 if skip_writes else write_repeats,
            "seed": manifest["seed"],
            "generationElapsedSeconds": round(manifest.get("elapsedMillis", 0) / 1000.0, 2),
            "aggregateCounts": manifest["aggregateCounts"],
            "storageStats": {
                **manifest["storageStats"],
                "totalMiB": round(manifest["storageStats"].get("totalBytes", 0) / (1024.0 * 1024.0), 2),
            },
            "v2SchemaCheck": v2_schema_check,
            "explainWatermark": explain_watermark,
            "measurements": measurements,
        }
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[runner] 原始测量结果已写入: {output_path}")
        return report
    finally:
        app.stop()
        if drop_after:
            print(f"[runner] 清理隔离测试库 {db_name}...")
            drop_isolated_db(mysql_exe, mysql_host, mysql_port, db_user, db_password, db_name)


def main() -> None:
    parser = argparse.ArgumentParser(description="运行生产规模数据量与 SQL 成本基线测量（支持 mysql 与 mysql-v2）")
    parser.add_argument("--profile", required=True, choices=["smoke", "10k", "100k", "1m"])
    parser.add_argument("--store-backend", default="mysql", choices=["mysql", "mysql-v2"], help="存储引擎模式（默认 mysql，V2 关系型请传 mysql-v2）")
    parser.add_argument("--db-name", default="yifulu_phase0_volume_main_test")
    parser.add_argument("--port", type=int, default=18086)
    parser.add_argument("--mysql-host", default="127.0.0.1")
    parser.add_argument("--mysql-port", type=int, default=3306)
    parser.add_argument("--db-user", default="root")
    parser.add_argument("--read-repeats", type=int, default=5)
    parser.add_argument("--write-repeats", type=int, default=20)
    parser.add_argument("--reuse-db", action="store_true", help="复用已生成的数据，跳过重建库和灌数")
    parser.add_argument("--skip-writes", action="store_true", help="跳过 checkout.preview / order.place 写路径（建议配合 --reuse-db 使用）")
    parser.add_argument("--drop-after", action="store_true", help="测量完成后删除隔离测试库")
    parser.add_argument("--base-time-utc", default="today-utc", help="数据时间锚点：today-utc（默认，当日 00:00:00Z）、profile 或 ISO-8601 时间戳")
    parser.add_argument("--app-xmx", default="1g", help="Spring Boot 宿主 JVM 最大堆内存（默认 1g）")
    parser.add_argument("--gen-xmx", default="1536m", help="数据生成器 JVM 最大堆内存（默认 1536m）")
    parser.add_argument("--output", default="", help="输出 JSON 文件路径（默认 results-<profile>.json 或 results-v2-<profile>.json）")
    args = parser.parse_args()

    db_password = os.environ.get("MYSQL_PWD") or os.environ.get("DB_PASSWORD") or os.environ.get("MYSQL_TEST_PASSWORD")
    if not db_password:
        raise SystemExit("缺少数据库密码环境变量：请设置 MYSQL_PWD 或 DB_PASSWORD")

    default_name = (
        f"results-v2-{args.profile}.json"
        if args.store_backend == "mysql-v2"
        else f"results-{args.profile}.json"
    )
    output_path = pathlib.Path(args.output) if args.output else VOLUME_DIR / default_name
    run_benchmark_suite(
        profile=args.profile,
        store_backend=args.store_backend,
        db_name=args.db_name,
        port=args.port,
        mysql_host=args.mysql_host,
        mysql_port=args.mysql_port,
        db_user=args.db_user,
        db_password=db_password,
        read_repeats=args.read_repeats,
        write_repeats=args.write_repeats,
        reuse_db=args.reuse_db,
        drop_after=args.drop_after,
        output_path=output_path,
        base_time_utc=args.base_time_utc,
        skip_writes=args.skip_writes,
        app_xmx=args.app_xmx,
        gen_xmx=args.gen_xmx,
    )


if __name__ == "__main__":
    main()
