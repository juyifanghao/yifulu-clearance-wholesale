"""Run the pickup count comparison on a disposable, loopback-only MySQL instance."""
import argparse
import json
import os
import platform
import random
import secrets
import socket
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

import psutil
import pymysql
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BASE = "8d6954ec799b6b560421166c58c9cf9ee3dc9802"
FIXTURE = "docs/engineering/phase3-database-audit/measure.py"
TEST = "com.yifulu.market.verification.PickupCountIT"


def seed_fixture():
    # Keep a single source for the DB-00 distribution, including encrypted payloads and indexes.
    source = subprocess.check_output(["git", "show", BASE + ":" + FIXTURE], cwd=ROOT)
    namespace = {"__name__": "pickup_fixture"}
    exec(compile(source, FIXTURE, "exec"), namespace)
    return namespace


def run_it(maven, env):
    subprocess.run([maven, "-q", "-pl", "market-app", "-am", "-Dtest=PickupCountIT",
                    "-Dsurefire.failIfNoSpecifiedTests=false", "test"], cwd=ROOT, env=env, check=True)
    suite = ET.parse(ROOT / "market-app/target/surefire-reports" / ("TEST-" + TEST + ".xml")).getroot()
    if [suite.get(k) for k in ("tests", "failures", "errors", "skipped")] != ["1", "0", "0", "0"]:
        raise RuntimeError("Expected one passing PickupCountIT")
    return suite.find("testcase").get("name")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--mysql-home", required=True, type=Path)
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--rows", type=int, default=1_000_000)
    p.add_argument("--pairs", type=int, default=8)
    p.add_argument("--maven", help="also run PickupCountIT on the private instance before seeding")
    p.add_argument("--m2", type=Path, default=Path.home() / ".m2/repository")
    a = p.parse_args()
    if a.output.exists() or a.rows < 1000 or a.rows % 1000 or a.pairs < 2 or a.pairs % 2:
        p.error("use a new output, a positive multiple of 1000 rows and an even pair count >= 2")
    fixture = seed_fixture()
    home = a.mysql_home.resolve()
    server, client, admin = [str(home / "bin" / (s + (".exe" if os.name == "nt" else "")))
                              for s in ("mysqld", "mysql", "mysqladmin")]
    jars = [a.m2 / s for s in (
        "com/mysql/mysql-connector-j/9.7.0/mysql-connector-j-9.7.0.jar",
        "com/zaxxer/HikariCP/6.3.3/HikariCP-6.3.3.jar",
        "org/slf4j/slf4j-api/2.0.18/slf4j-api-2.0.18.jar")]
    if not all(path.is_file() for path in jars):
        p.error("missing Connector/J, HikariCP or slf4j in --m2")
    sourcepath = os.pathsep.join(str(ROOT / module / "src/main/java") for module in
                                 ("market-types", "market-domain", "market-infrastructure"))
    pwd = secrets.token_hex(32)
    key = AESGCM.generate_key(bit_length=256)
    report = {"fixtureCommit": BASE, "seed": fixture["SEED"], "rows": a.rows, "pairs": a.pairs,
              "productionTree": subprocess.check_output(["git","rev-parse","HEAD:market-infrastructure/src/main"],
                                                         cwd=ROOT,text=True).strip(),
              "os": platform.platform(), "cpu": platform.processor(), "logicalCpus": psutil.cpu_count(),
              "ramBytes": psutil.virtual_memory().total, "jvmFlags": ["-Xms384m","-Xmx384m","-XX:ActiveProcessorCount=2"]}
    with tempfile.TemporaryDirectory(prefix="pickup-bench-") as tmp:
        work = Path(tmp)
        cp = os.pathsep.join(map(str, [work, *jars]))
        subprocess.run(["javac","--release","17","-encoding","UTF-8","-proc:none","-classpath",cp,
                        "-sourcepath",sourcepath,"-d",str(work),str(HERE/"PickupComparison.java")],check=True)
        data = work / "data"
        cmd = [server, "--no-defaults", "--basedir="+str(home), "--datadir="+str(data),
               "--skip-log-bin", "--mysqlx=OFF", "--innodb-buffer-pool-size=256M",
               "--log-error="+str(work/"server.log")]
        subprocess.run(cmd+["--initialize-insecure"],cwd=work,check=True)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        init = work / "private-init.sql"
        init.write_text("ALTER USER 'root'@'localhost' IDENTIFIED BY '"+pwd+"';\nCREATE DATABASE workload_test;\n",
                        encoding="ascii")
        cli = ["--no-defaults","--protocol=tcp","--host=127.0.0.1","--port="+str(port),"--user=root"]
        env = dict(os.environ, MYSQL_PWD=pwd)
        process = subprocess.Popen(cmd+["--bind-address=127.0.0.1","--port="+str(port),"--init-file="+str(init)],
                                   cwd=work,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            for _ in range(240):
                if process.poll() is not None:
                    raise RuntimeError("private mysqld stopped during startup")
                try:
                    db = pymysql.connect(host="127.0.0.1",port=port,user="root",password=pwd,db="workload_test",
                                         charset="utf8mb4",autocommit=True,connect_timeout=1)
                    break
                except pymysql.OperationalError:
                    time.sleep(.25)
            else:
                raise RuntimeError("private mysqld failed to become ready")
            with db, db.cursor() as c:
                c.execute("SELECT @@datadir, VERSION(), @@innodb_buffer_pool_size")
                actual, report["mysql"], report["bufferPoolBytes"] = c.fetchone()
                if Path(actual).resolve() != data.resolve():
                    raise RuntimeError("wrong MySQL datadir")
                init.unlink()
                if a.maven:
                    testenv = dict(env,ALLOW_TEST_DATABASE="true",MYSQL_TEST_USER="root",MYSQL_TEST_PASSWORD=pwd,
                                   MYSQL_TEST_URL=f"jdbc:mysql://127.0.0.1:{port}/workload_test?sslMode=DISABLED&allowPublicKeyRetrieval=true")
                    report["integrationTest"] = run_it(a.maven,testenv)
                for migration in sorted((ROOT/"db/migration").glob("V*.sql"),key=lambda f:int(f.name[1:].split("__")[0])):
                    subprocess.run([client,*cli,"--default-character-set=utf8mb4","workload_test"],
                                   input=migration.read_bytes(),env=env,check=True)
                print("Seeding "+str(a.rows)+" snapshots on MySQL "+report["mysql"],flush=True)
                rng, cipher = random.Random(fixture["SEED"]), AESGCM(key)
                db.autocommit(False)
                for start in range(0,a.rows,100000):
                    end=min(a.rows,start+100000)
                    fixture["fill"](db,start,end,rng,cipher)
                    print("Seeded",end,flush=True)
                db.autocommit(True)
                c.execute("ANALYZE TABLE aggregate_snapshot")
                c.fetchall()
                c.execute("SELECT COUNT(*),COUNT(IF(aggregate_type='PickupPoint',1,NULL)),"
                          "COUNT(IF(aggregate_type='PickupPoint' AND aggregate_state='ACTIVE',1,NULL)) FROM aggregate_snapshot")
                total, report["pickupRows"], report["activeRows"] = c.fetchone()
                if total != a.rows:
                    raise RuntimeError("fixture size mismatch")
                jenv=dict(os.environ,PICKUP_PASSWORD=pwd,PICKUP_KEY=key.hex())
                result = subprocess.run(["java",*report["jvmFlags"],"-cp",cp,"PickupComparison",str(port),
                                         str(a.pairs),str(report["activeRows"])],env=jenv,text=True,
                                        encoding="utf-8",stdout=subprocess.PIPE,check=True)
                report.update(json.loads(result.stdout))
        finally:
            if process.poll() is None:
                try:
                    subprocess.run([admin,*cli,"shutdown"],env=env,cwd=work,capture_output=True,timeout=15)
                    process.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
    with a.output.open("x",encoding="utf-8") as f:
        json.dump(report,f,indent=2,ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()
