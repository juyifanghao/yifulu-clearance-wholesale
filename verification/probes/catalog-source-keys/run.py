"""Run only against a fresh server owned by this process. See README.md."""
import argparse
import contextlib
import hashlib
import itertools
import json
import math
import os
import platform
from pathlib import Path
import random
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import zipfile

import pymysql

from fixture import COLUMNS, KEYS, EXPIRY, KID, key, merchants, projection, snapshots

BASE = "06549e00cd8d1e42d6f11fff0074da32d6c3d986"
OLD = "fe5058d4ff692cd088a3454bac2ae4ee85d04d74"
DAO = "market-infrastructure/src/main/java/com/yifulu/market/infrastructure/dao/CatalogProjectionDao.java"
MAIN = "com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild"
SEED = 20261130
BATCH = 1000
VERSIONS = ("v4", "v5")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def elapsed_ms(start):
    return round((time.perf_counter_ns() - start) / 1_000_000, 4)


def summary(ms):
    xs = sorted(ms)
    return {f"p{p}_ms": xs[math.ceil(len(xs) * p / 100) - 1] for p in (50, 95, 99)}


def insert_sql(table, columns):
    return f"INSERT INTO {table} ({','.join(columns)}) VALUES ({','.join(['%s'] * len(columns))})"


def migrations(db, src, version):
    # Execute full files in a single session, including session variables and PREPARE.
    sql = next((src / "db/migration").glob(f"V{version}__*.sql")).read_text(encoding="utf-8")
    with db.cursor() as c:
        c.execute(sql)
        while c.nextset():
            pass


def statements(tree):
    source = subprocess.check_output(["git", "show", f"{tree}:{DAO}"]).decode()
    out = {}
    for op, method in (("stock", "updateAvailableQuantity"), ("wholesale", "updateWholesale"),
                       ("clearance", "updateClearance")):
        body = source.split("void " + method + "(", 1)[1].split("public void", 1)[0]
        match = re.search(r'prepareStatement\(\s*"(UPDATE [^"]+)"\s*\)', body)
        require(match, f"could not extract {method} from pinned DAO")
        out[op] = match[1].replace("?", "%s")
    return out


@contextlib.contextmanager
def server(mysql_bin, tmp):
    binary = shutil.which("mysqld", path=str(mysql_bin))
    require(binary, "mysqld missing from supplied directory")
    version = subprocess.check_output([binary, "--no-defaults", "--version"], text=True)
    require(re.search(r'\b8\.4\.\d+', version), "MySQL 8.4 required")
    data = tmp / "datadir"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    password = secrets.token_hex(32)
    init = tmp / "init.sql"
    init.write_text(f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{password}';\n", encoding="ascii")
    base = [binary, "--no-defaults", f"--basedir={mysql_bin.parent}", f"--datadir={data}"]
    with (tmp / "server.log").open("wb") as log:
        subprocess.run([*base, "--initialize-insecure"], check=True, stdout=log, stderr=log)
        proc = subprocess.Popen([*base, "--bind-address=127.0.0.1", f"--port={port}", "--mysqlx=OFF",
                                 "--skip-log-bin", "--innodb-buffer-pool-size=256M",
                                 "--max-connections=12", "--table-open-cache=256", "--performance-schema=OFF",
                                 "--innodb-flush-log-at-trx-commit=1", f"--init-file={init}"],
                                stdout=log, stderr=log)
        auth = dict(host="127.0.0.1", port=port, user="root", password=password, charset="utf8mb4",
                    autocommit=True, client_flag=pymysql.constants.CLIENT.MULTI_STATEMENTS)
        db = None
        try:
            for _ in range(300):
                if proc.poll() is not None:
                    detail = (tmp / "server.log").read_text(encoding="utf-8", errors="replace")
                    errors = [line.replace(password, "[redacted]") for line in detail.splitlines()
                              if "[ERROR]" in line]
                    raise RuntimeError("private mysqld exited: " + " ".join(errors)[-1200:])
                try:
                    db = pymysql.connect(**auth, connect_timeout=1)
                    break
                except pymysql.MySQLError:
                    time.sleep(.2)
            require(db is not None, "private mysqld did not become ready")
            with db.cursor() as c:
                c.execute("SELECT @@datadir")
                require(Path(c.fetchone()[0]).resolve() == data.resolve(), "unexpected datadir")
            init.unlink()
            yield db, auth
        finally:
            if db is not None:
                try:
                    with db.cursor() as c:
                        c.execute("SHUTDOWN")
                except pymysql.MySQLError:
                    pass
                db.close()
            try:
                proc.wait(timeout=40)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(timeout=20)


def load_pair(conns, count):
    times = {v: [] for v in VERSIONS}
    for start in range(0, count, BATCH):
        rows = [projection(i, count) for i in range(start, start + BATCH)]
        for v in (VERSIONS if start // BATCH % 2 == 0 else reversed(VERSIONS)):
            cols = COLUMNS + (KEYS if v == "v5" else ())
            values = [tuple(r[k] for k in cols) for r in rows]
            sql = insert_sql("catalog_projection", cols)
            with conns[v].cursor() as c:
                clock = time.perf_counter_ns()
                changed = c.executemany(sql, values)
                conns[v].commit()
                times[v].append(elapsed_ms(clock))
                require(changed == BATCH, "incomplete insert batch")
    return {v: dict(batch_rows=BATCH, samples_ms=a, total_ms=round(sum(a), 3), **summary(a))
            for v, a in times.items()}


def verify_rows(db, count, cols):
    with db.cursor(pymysql.cursors.SSCursor) as c:
        c.execute(f"SELECT {','.join(cols)} FROM catalog_projection ORDER BY listing_id")
        n = 0
        for n, actual in enumerate(c, 1):
            r = projection(n - 1, count)
            require(actual == tuple(r[k] for k in cols), f"projection mismatch at ordinal {n}")
        require(n == count, "unexpected projection count")
    db.commit()


def sizes(db):
    with db.cursor() as c:
        c.execute("ANALYZE TABLE catalog_projection")
        c.fetchall()
        c.execute("SET SESSION information_schema_stats_expiry=0")
        c.execute("SELECT DATA_LENGTH,INDEX_LENGTH,DATA_FREE FROM information_schema.tables "
                  "WHERE table_schema=database() AND table_name='catalog_projection'")
        data, indexes, free = c.fetchone()
        c.execute("SELECT index_name,stat_value * @@innodb_page_size FROM mysql.innodb_index_stats "
                  "WHERE database_name=database() AND table_name='catalog_projection' AND stat_name='size'")
        return dict(data_bytes=data, secondary_bytes=indexes, free_bytes=free, allocated_by_index=dict(c.fetchall()))


def params(op, r, value, v):
    if op == "stock":
        args = (value, r["stock_id"])
    elif op == "wholesale":
        args = (r["category"], r["spu_id"], r["sku_code"], value, r["title"], r["target_id"])
    else:
        args = (r["category"], r["sale_mode"], value, EXPIRY, r["title"], r["target_id"])
    return args + ((r["merchant_id"],) if v == "v5" else ())


def hot(conns, queries, count, samples):
    rng = random.Random(SEED)
    results = {}
    for op in ("stock", "wholesale", "clearance"):
        pool = [2 * i + int(op == "clearance") for i in rng.sample(range((count - 4) // 2), 40)]
        sequence = pool + [pool[i % len(pool)] for i in range(samples)]
        measurements = {v: [] for v in VERSIONS}
        plans = {}
        for index, i in enumerate(sequence):
            row = projection(i, count)
            for v in (VERSIONS if index % 2 == 0 else reversed(VERSIONS)):
                db = conns[v]
                sql = queries[v][op]
                value = 10000 + index
                args = params(op, row, value, v)
                if index == 0:
                    with db.cursor(pymysql.cursors.DictCursor) as c:
                        c.execute("EXPLAIN " + sql, args)
                        plans[v] = c.fetchall()
                with db.cursor() as c:
                    clock = time.perf_counter_ns()
                    changed = c.execute(sql, args)
                    db.commit()
                    ms = elapsed_ms(clock)
                    require(changed == 1, "matched same-key update must change one row")
                    column = "available_qty" if op == "stock" else "price_cents"
                    c.execute(f"SELECT {column} FROM catalog_projection WHERE listing_id=%s", (row["listing_id"],))
                    require(c.fetchone() == (value,), "wrong same-key write")
                    db.commit()
                if index >= len(pool):
                    measurements[v].append(ms)
        results[op] = {v: dict(sql=queries[v][op], explain=plans[v], samples_ms=a, **summary(a))
                       for v, a in measurements.items()}
    return results


def aliases(conns, queries, count, samples):
    results = {}
    for name, index in (("absent_pk", count - 4), ("colliding_pk", count - 2)):
        row = projection(index, count)
        for op in ("stock", "wholesale"):
            src = row["stock_id" if op == "stock" else "target_id"]
            col = "available_qty" if op == "stock" else "price_cents"
            for trial in range(8 + samples):
                for v in (VERSIONS if trial % 2 == 0 else reversed(VERSIONS)):
                    db = conns[v]
                    with db.cursor() as c:
                        value = 990001 + trial
                        sql = queries[v][op]
                        args = params(op, row, value, v)
                        label = f"{name}_{op}_{v}"
                        if trial == 0:
                            with db.cursor(pymysql.cursors.DictCursor) as plan:
                                plan.execute("EXPLAIN " + sql, args)
                                results[label] = dict(explain=plan.fetchall(), samples_ms=[])
                        clock = time.perf_counter_ns()
                        hits = c.execute(sql, args)
                        ms = elapsed_ms(clock)
                        c.execute(f"SELECT listing_id FROM catalog_projection WHERE listing_id IN (%s,%s) AND {col}=%s",
                                  (src, row["listing_id"], value))
                        changed = [r[0] for r in c.fetchall()]
                        expected = [row["listing_id"]] if v == "v5" else ([src] if name == "colliding_pk" else [])
                        require(changed == expected and hits == len(expected), "alias oracle mismatch")
                        result = results[label]
                        result.update(changed=hits, intended=row["listing_id"] in changed,
                                      unrelated=bool(changed and row["listing_id"] not in changed))
                        if trial >= 8:
                            result["samples_ms"].append(ms)
                        db.rollback()
    for result in results.values():
        result.update(summary(result["samples_ms"]))
    return results


def compile_entry(src, classes):
    roots = sorted(src.glob("market-*/src/main/java"))
    main = next(src.rglob("CatalogProjectionRebuild.java"))
    subprocess.run(["javac", "-J-Xmx128m", "-J-XX:+UseSerialGC", "-J-XX:ActiveProcessorCount=2",
                    "--release", "17", "-encoding", "UTF-8", "-d", classes,
                    "-sourcepath", os.pathsep.join(map(str, roots)), main], cwd=classes.parent, check=True)


def measure_rebuild(db, auth, src, classes, driver, count, candidate):
    print("Preparing V4 history and authoritative snapshots", flush=True)
    snap_cols = ("aggregate_type", "aggregate_id", "owner_id", "merchant_id", "aggregate_state", "version", "payload",
                 "payload_schema_version")
    secret = secrets.token_bytes(32)
    insert = insert_sql("aggregate_snapshot", snap_cols)
    with db.cursor() as c:
        c.execute("INSERT INTO catalog_projection SELECT * FROM v4.catalog_projection")
        c.executemany(insert, list(merchants(secret)))
        for start in range(0, count, BATCH):
            batch = itertools.chain.from_iterable(snapshots(projection(i, count)) for i in range(start, start + BATCH))
            c.executemany(insert, list(batch))
            db.commit()
        # Missing + orphan on top of the unpopulated source columns of the historical rows.
        c.execute("DELETE FROM catalog_projection WHERE listing_id=%s", (key(0),))
        require(c.rowcount == 1, "missing control setup")
        c.execute("UPDATE catalog_projection SET listing_id='fixture_orphan' WHERE listing_id=%s", (key(1),))
        require(c.rowcount == 1, "orphan control setup")
        db.commit()
    clock = time.perf_counter_ns()
    migrations(db, src, 5)
    db.commit()  # Release the generation-row insert before handing off to the maintenance JVM.
    alter = elapsed_ms(clock)
    env = dict(os.environ, JDBC_URL=f"jdbc:mysql://127.0.0.1:{auth['port']}/upgrade_test"
               "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC",
               DB_USER="root", DB_PASSWORD=auth["password"], PII_KEYS=KID + ":" + secret.hex(),
               PII_ACTIVE_KEY_ID=KID, PII_ALLOW_PLAINTEXT_READ="false", LIVE_MODE="true",
               PICKUP_SECRET=secrets.token_hex(32))
    env.pop("BACKUP_ENCRYPTION_KEY", None)
    def launch(mode, settings):
        return subprocess.run(["java", "-Xms16m", "-Xmx128m", "-XX:ActiveProcessorCount=2", "-XX:+UseSerialGC",
                               "-XX:ReservedCodeCacheSize=48m", "-XX:TieredStopAtLevel=1", "-cp",
                               os.pathsep.join(map(str, (classes, driver))), MAIN, mode],
                              cwd=classes.parent, env=settings, capture_output=True, text=True, errors="replace")

    guards = {}
    if candidate != BASE:
        wrong_key = launch("check", {**env, "PII_KEYS": KID + ":" + secrets.token_hex(32)})
        require(wrong_key.returncode and "PII_DECRYPTION_FAILED" in wrong_key.stderr,
                "check must reject an unrelated Merchant key")
        guards["unrelated_key_rejected"] = True
        with db.cursor() as c:
            where = " WHERE aggregate_type='Listing' AND aggregate_id=%s"
            c.execute("SELECT payload FROM aggregate_snapshot" + where, (key(1),))
            original = c.fetchone()[0]
            c.execute("UPDATE aggregate_snapshot SET payload=JSON_SET(payload,'$.contentVersion',9999)" + where,
                      (key(1),))
            db.commit()
            stale = launch("check", env)
            require(stale.returncode and "Published catalog content version mismatch" in stale.stderr,
                    "check must reject stale approval of a published target")
            guards["stale_approval_rejected"] = True
            c.execute("UPDATE aggregate_snapshot SET payload=%s" + where, (original, key(1)))
            db.commit()
    results = {}
    for label, mode, expected in [
        ("check_before", "check", (count, 2, count - 2, 1)),
        ("repair", "rebuild", (count, 2, count - 2, 1)),
        ("check_after", "check", (count, 0, 0, 0)),
        ("second_rebuild", "rebuild", (count, 0, 0, 0)),
    ]:
        print("Running production entry:", label, flush=True)
        clock = time.perf_counter_ns()
        proc = launch(mode, env)
        duration = elapsed_ms(clock)
        match = re.search(r"Report\[listings=(\d+), missing=(\d+), different=(\d+), orphan=(\d+)\]", proc.stdout)
        if not match:
            raise RuntimeError(f"maintenance {label} exit={proc.returncode}: "
                               + proc.stderr.replace(auth["password"], "[redacted]").replace(secret.hex(), "[redacted]")[-1600:])
        values = tuple(map(int, match.groups()))
        require(values == expected and (proc.returncode != 0) == (label == "check_before"),
                f"{label} returned {values} exit={proc.returncode}")
        results[label] = dict(zip(("listings", "missing", "different", "orphan"), values),
                              wall_ms=duration, exit_code=proc.returncode)
    verify_rows(db, count, COLUMNS + KEYS)
    with db.cursor() as c:
        c.execute("SELECT ready FROM catalog_rebuild_state WHERE generation=1")
        require(c.fetchone() == (1,), "generation not ready")
        c.execute("SELECT aggregate_type,COUNT(*) FROM aggregate_snapshot GROUP BY aggregate_type")
        sources = dict(c.fetchall())
        require(sum(sources.values()) == 3 * count + 101, "source count changed")
    return dict(v5_ddl_ms=alter, entry=MAIN, stages=results, ready=True,
                verified_projection_rows=count, source_rows=sources, encrypted_merchants=101,
                reviewed_target_versions=[1, 9], guard_controls=guards)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mysql-bin", type=Path, required=True)
    parser.add_argument("--driver", type=Path, required=True)
    parser.add_argument("--rows", type=int, default=100000)
    parser.add_argument("--samples", type=int, default=40)
    parser.add_argument("--candidate", default=BASE, help="Git ref in the calling checkout, e.g. HEAD")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    require(args.rows >= 100000 and args.rows % BATCH == 0 and args.samples >= 30,
            "at least 100000 rows in whole batches and 30 samples required")
    require(not args.output.exists(), "choose a new result path")
    driver = args.driver.resolve(strict=True)
    candidate = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options",
                                         args.candidate + "^{commit}"], text=True).strip()
    tree = subprocess.check_output(["git", "rev-parse", candidate + "^{tree}"], text=True).strip()
    queries = dict(v4=statements(OLD), v5=statements(candidate))
    with tempfile.TemporaryDirectory(prefix="catalog-source-keys-") as tmp_name:
        tmp = Path(tmp_name)
        src, classes = tmp / "src", tmp / "classes"
        classes.mkdir()
        archive = tmp / "sources.zip"
        subprocess.run(["git", "archive", "--format=zip", "-o", archive, candidate], check=True)
        with zipfile.ZipFile(archive) as z:
            z.extractall(src)
        compile_entry(src, classes)
        with server(args.mysql_bin.resolve(strict=True), tmp) as (admin, auth), contextlib.ExitStack() as stack:
            conns = {}
            with admin.cursor() as c:
                c.execute("SELECT VERSION(),@@innodb_buffer_pool_size,@@innodb_flush_log_at_trx_commit,"
                          "@@log_bin,@@innodb_page_size,@@transaction_isolation")
                config = dict(zip(("version", "buffer_pool", "flush_log_at_commit", "binlog", "page_size",
                                   "isolation"), c.fetchone()))
                for v in (*VERSIONS, "upgrade_test"):
                    c.execute("CREATE DATABASE " + v)
                    db = stack.enter_context(pymysql.connect(**{**auth, "database": v, "autocommit": False}))
                    for i in range(1, 6 if v == "v5" else 5):
                        migrations(db, src, i)
                    db.commit()
                    conns[v] = db
            upgrade = conns.pop("upgrade_test")
            print("Loading paired projections", flush=True)
            writes = load_pair(conns, args.rows)
            for v, db in conns.items():
                verify_rows(db, args.rows, COLUMNS + (KEYS if v == "v5" else ()))
            physical = {v: sizes(db) for v, db in conns.items()}
            updates = hot(conns, queries, args.rows, args.samples)
            controls = aliases(conns, queries, args.rows, args.samples)
            rebuild = measure_rebuild(upgrade, auth, src, classes, driver, args.rows, candidate)
    result = dict(candidate=candidate, candidate_tree=tree, comparator=OLD, mysql=config, connector_jar=driver.name,
                  connector_sha256=hashlib.sha256(driver.read_bytes()).hexdigest(),
                  java=subprocess.check_output(["java", "-version"], stderr=subprocess.STDOUT, text=True).splitlines()[0],
                  os=platform.system(), python=platform.python_version(), logical_cpus=os.cpu_count(),
                  seed=SEED, rows_per_arm=args.rows, hot_pairs=args.samples, warm_pairs=40,
                  projection_insert=writes, sizes=physical, same_key=updates, alias_controls=controls,
                  rebuild=rebuild)
    with args.output.open("x", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False, default=str)
        f.write("\n")


if __name__ == "__main__":
    main()
