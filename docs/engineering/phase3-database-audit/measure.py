"""Isolated SQL workload. Run from the checkout after installing PyMySQL, cryptography and psutil.
python measure.py --mysql-bin /path/to/bin --output /new/result.json --sizes 10000 100000 1000000
No existing database endpoint is accepted. Timings include fetching rows over loopback.
"""
import argparse
import base64
import json
import math
import os
import platform
import random
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path

import psutil
import pymysql
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

SEED = 20261130
START = datetime(2024, 1, 1, tzinfo=timezone.utc)
KINDS = ("TradeOrder", "PaymentOrder", "Shipment", "RefundOrder", "Listing", "PickupPoint",
         "AuditEntry", "CommandReceipt", "OutboxEvent", "Listing")
SENSITIVE = {"TradeOrder", "PaymentOrder", "RefundOrder", "CommandReceipt", "PickupPoint", "Shipment"}


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def encoded(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def group(n, rng, cipher):
    merchant = "m0" if rng.random() < .45 else f"m{rng.randrange(1, 501)}"
    buyer = f"u{rng.randrange(3000)}"
    stamp = (START + timedelta(days=rng.randrange(730), seconds=rng.randrange(86400))).isoformat().replace("+00:00", "Z")
    pending = n % 100 == 99
    lines = [dict(lineId=str(i), listingId=f"l{n}", stockId=f"s{n}", contentVersion=1, title="中文清仓商品",
                  quantity=1, goodsCents=100, priceBasis="批发", disclosureSnapshot="合成披露", quotationId="",
                  fulfillmentMode="COMPANY_WAREHOUSE", supplierId="", supplierSkuCode="", supplierCostCents=None)
             for i in range(1 + (n % 10 if n % 3 == 0 else 0))]
    amount = len(lines) * 100
    for k, kind in enumerate(KINDS):
        ident = f"r{n:07d}-{k}"
        order, payment = f"r{n:07d}-0", f"r{n:07d}-1"
        obj = dict(id=ident, version=1, merchantId=merchant, ownerId=buyer)
        state = ""
        if kind == "PaymentOrder":
            state = "PENDING" if pending else "SUCCEEDED"
            obj.update(orderId=order, channel="BANK" if n % 3 else "WECHAT", payeeRef=merchant,
                       amountCents=amount, paidAt=None if pending else stamp, refundedCents=0 if pending else 100,
                       providerTradeNo=None if pending else f"t{n}", payerOpenId="")
        elif kind == "RefundOrder":
            state = "PENDING" if pending else "SUCCEEDED"
            obj.update(orderId=order, paymentId=payment, afterSalesId=f"a{n}", amountCents=100,
                       providerRefundNo=f"f{n}", providerRefundedAt=None if pending else stamp,
                       confirmedAt=None if pending else stamp, requestedBy="", authorizedBy="", settlementChannel="")
        elif kind == "TradeOrder":
            state = "PENDING_PAYMENT" if pending else "PAID"
            obj.update(scene="WHOLESALE", lines=lines, goodsCents=amount, freightCents=0, totalCents=amount,
                       delivery=dict(method="SHIP", receiver="合成", phone="00000000000", address="测试地址"),
                       payeeRef=merchant, paymentState="UNPAID" if pending else "PAID", shipped={}, received={},
                       createdAt=stamp, expiresAt=stamp, sellerType="",
                       refundBudget=dict(heldQty={}, paidQty={}, heldCents={}, paidCents={}, freightHeld=0, freightPaid=0))
        elif kind == "Shipment":
            state = "SHIPPED" if n % 20 == 0 else "RECEIVED"
            obj.update(orderId=order, method="SHIP", quantities={"0":1}, received={} if state == "SHIPPED" else {"0":1},
                       carrier="合成物流", trackingNo=f"w{n}", fulfillmentMode="COMPANY_WAREHOUSE")
        elif kind == "PickupPoint":
            state = "ACTIVE" if n % 10 else "DISABLED"
            obj.pop("ownerId")
            obj.update(name="合成自提点", address="测试地址", contactPhone="00000000000", businessHours="", enabled=state=="ACTIVE", updatedAt=stamp)
        elif kind == "Listing":
            state = "PUBLISHED" if n % 5 else "SUSPENDED"
            obj.pop("ownerId")
            obj.update(scene="WHOLESALE", targetId=ident, contentVersion=1, reviewReason="", publishedAt=stamp, stockId=ident)
        elif kind == "OutboxEvent":
            obj.pop("ownerId")
            state = "NEW" if n % 100 == 0 else "SENT"
            obj.update(eventType="OrderCreated", aggregateType="TradeOrder", aggregateId=order, aggregateVersion=1,
                       actorId=buyer, occurredAt=stamp, payload={}, attempts=0, nextAttemptAt=stamp)
        elif kind == "CommandReceipt":
            obj.pop("merchantId")
            obj.update(command="CreateOrder", fingerprint=f"fp{n}", resultType="TradeOrder", resultJson=compact({"id":order}), createdAt=stamp)
        else:
            obj.update(command="CreateOrder", targetType="TradeOrder", targetId=order, requestKey=f"k{n}", occurredAt=stamp)
        if kind not in {"AuditEntry","CommandReceipt","PickupPoint"}:
            obj["state"] = state
        if n % 50 == 0 and kind == "TradeOrder":
            obj.pop("sellerType")
        raw = compact(obj)
        if kind in SENSITIVE:
            iv = os.urandom(12)
            raw = compact(dict(_enc="AES-256-GCM",v=1,kid="fixture",iv=encoded(iv),
                               ct=encoded(cipher.encrypt(iv,raw.encode(),f"{kind}:{ident}".encode()))))
        row = (kind,ident,obj.get("ownerId",""),obj.get("merchantId",""),state,1,raw,1 if n%50==0 else 2,
               0 if n%50==0 else 1700000000000+n//8)
        projection = (ident,"WHOLESALE",merchant,f"c{n%8}",f"spu{n%30}",f"SKU-{n}-{k}","",100,1,state,"ACTIVE",None,
                      ("稀有轴承" if n%131==0 else "中文清仓商品")+str(n)) if kind=="Listing" else None
        yield row, projection


def fill(db, first, end, rng, cipher):
    with db.cursor() as c:
        c.execute("SHOW COLUMNS FROM catalog_projection LIKE 'stock_id'")
        source_keys = c.fetchone() is not None
        columns = ("listing_id,scene,merchant_id,category,spu_id,sku_code,sale_mode,price_cents,"
                   "available_qty,listing_state,merchant_state,expires_at_ms,title")
        if source_keys:
            columns += ",stock_id,target_id"
        markers = ",".join(["%s"] * len(columns.split(",")))
        insert_projection = f"INSERT INTO catalog_projection({columns}) VALUES ({markers})"
        for begin in range(first//10, end//10, 100):
            rows, catalog, claims = [], [], []
            for n in range(begin,min(begin+100,end//10)):
                for row, projection in group(n,rng,cipher):
                    rows.append(row)
                    if projection:
                        catalog.append((*projection, row[1], row[1]) if source_keys else projection)
                claims.append(("fixture.payment",f"t{n}",f"r{n:07d}-1"))
            c.executemany("INSERT INTO aggregate_snapshot(aggregate_type,aggregate_id,owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version,updated_at_ms) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",rows)
            c.executemany(insert_projection,catalog)
            c.executemany("INSERT INTO unique_claim VALUES (%s,%s,%s)",claims)
            db.commit()


def percentiles(samples):
    ordered = sorted(samples)
    return {f"p{p}_ms":round(ordered[math.ceil(len(ordered)*p/100)-1],3) for p in (50,95,99)}


def read(c, sql):
    c.execute(sql)
    return c.fetchall()


def inspect(db, n, samples, process):
    deep = f"r{n//20:07d}"
    base = "SELECT aggregate_id,payload FROM aggregate_snapshot WHERE "
    cat = "SELECT listing_id FROM catalog_projection WHERE listing_state='PUBLISHED' AND merchant_state='ACTIVE' AND (expires_at_ms IS NULL OR expires_at_ms>1760000000000)"
    queries = {
        "payment_page":base+"aggregate_type='PaymentOrder' AND merchant_id='m0' AND aggregate_state='SUCCEEDED' AND aggregate_id>'"+deep+"' ORDER BY aggregate_id LIMIT 100",
        "refund_page":base+"aggregate_type='RefundOrder' AND merchant_id='m0' AND aggregate_state='SUCCEEDED' ORDER BY aggregate_id LIMIT 100",
        "pickup_page":base+"aggregate_type='PickupPoint' AND aggregate_state='ACTIVE' ORDER BY aggregate_id LIMIT 100",
        "pickup_group_candidate":"SELECT merchant_id,COUNT(*) FROM aggregate_snapshot WHERE aggregate_type='PickupPoint' AND merchant_id IN ('m1','m2','m3') AND aggregate_state='ACTIVE' GROUP BY merchant_id",
        "pickup_hot_candidate":"SELECT merchant_id,COUNT(*) FROM aggregate_snapshot WHERE aggregate_type='PickupPoint' AND merchant_id IN ('m0','m2','m3') AND aggregate_state='ACTIVE' GROUP BY merchant_id",
        "catalog_zh":cat+" AND (title LIKE '%稀有%' ESCAPE '!' OR sku_code LIKE '%稀有%' ESCAPE '!') ORDER BY listing_id LIMIT 20",
        "catalog_sku":cat+" AND (title LIKE '%SKU-132-%' ESCAPE '!' OR sku_code LIKE '%SKU-132-%' ESCAPE '!') ORDER BY listing_id LIMIT 20",
        "catalog_combined":cat+" AND scene='WHOLESALE' AND category='c2' AND merchant_id='m0' AND (title LIKE '%轴承%' ESCAPE '!' OR sku_code LIKE '%轴承%' ESCAPE '!') ORDER BY listing_id LIMIT 20",
        "outbox":base+"aggregate_type='OutboxEvent' AND aggregate_state='NEW' ORDER BY aggregate_id LIMIT 100",
        "newest":"SELECT aggregate_id,payload,updated_at_ms FROM aggregate_snapshot WHERE aggregate_type='TradeOrder' AND merchant_id='m0' AND updated_at_ms<=1700000000100 AND (updated_at_ms<1700000000100 OR aggregate_id>'r0000800-0') ORDER BY updated_at_ms DESC,aggregate_id LIMIT 20"}
    with db.cursor() as c:
        read(c,"ANALYZE TABLE aggregate_snapshot,catalog_projection,unique_claim")
        read(c,"SET SESSION information_schema_stats_expiry=0")
        tables = read(c, "SELECT table_name,data_length,index_length FROM information_schema.tables "
                         "WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name")
        counts = {}
        for name, _, _ in tables:
            identifier = "`" + name.replace("`", "``") + "`"
            counts[name] = read(c, f"SELECT COUNT(*) FROM {identifier}")[0][0]
        result=dict(rows=counts, table_bytes=tables,
                    payload_bytes=read(c,"SELECT aggregate_type,MIN(OCTET_LENGTH(payload)),AVG(OCTET_LENGTH(payload)),MAX(OCTET_LENGTH(payload)),SUM(OCTET_LENGTH(payload)) FROM aggregate_snapshot GROUP BY aggregate_type"),
                    plans={})
        for name,sql in queries.items():
            plan=read(c,"EXPLAIN "+sql)
            analyze=read(c,"EXPLAIN ANALYZE "+sql)
            stats=[]
            cpu=process.cpu_times()
            io=process.io_counters()
            for _ in range(samples):
                start=time.perf_counter()
                count=len(read(c,sql))
                stats.append((time.perf_counter()-start)*1000)
            after=process.cpu_times()
            result["plans"][name]=dict(sql=sql,explain=plan,analyze=analyze,rows=count,samples=samples,
                cpu_seconds=after.user+after.system-cpu.user-cpu.system,rss=process.memory_info().rss,
                read_bytes=process.io_counters().read_bytes-io.read_bytes,**percentiles(stats))
        result["scanned_history"] = read(c,"SELECT aggregate_type,COUNT(*),SUM(OCTET_LENGTH(payload)) FROM aggregate_snapshot WHERE merchant_id='m0' AND aggregate_state='SUCCEEDED' GROUP BY aggregate_type")
        result["all_active_pickups"] = read(c,"SELECT COUNT(*),SUM(OCTET_LENGTH(payload)) FROM aggregate_snapshot WHERE aggregate_type='PickupPoint' AND aggregate_state='ACTIVE'")
    return result


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--mysql-bin",type=Path,required=True)
    ap.add_argument("--output",type=Path,required=True)
    ap.add_argument("--sizes",type=int,nargs="+",default=[10000,100000,1000000])
    ap.add_argument("--samples",type=int,default=100)
    ap.add_argument("--day-index",action="store_true",help="measure an isolated keyed daily lookup")
    ap.add_argument("--probe-classpath",help="compiled WindowProbe, repository .build and Connector/J")
    ap.add_argument("--probe-main", default="com.yifulu.market.verification.WindowProbe",
                    help="fully qualified entry point for the supplied local probe classpath")
    a=ap.parse_args()
    if a.output.exists() or sorted(set(a.sizes))!=a.sizes or any(n<=0 or n%10 for n in a.sizes) or a.samples<=0:
        ap.error("output must be new; sizes must be increasing positive multiples of ten")
    mysqlbin=a.mysql_bin.resolve()
    exe=lambda name: str(mysqlbin/(name+(".exe" if os.name=="nt" else "")))
    migrations=sorted(Path("db/migration").glob("V*.sql"),key=lambda p:int(p.name.split("__")[0][1:]))
    if not migrations:
        ap.error("run from the project root")
    result=dict(seed=SEED,revision=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip(),
                samples=a.samples,cache="warm after ANALYZE and EXPLAIN ANALYZE",concurrency=1,
                hardware=dict(os=platform.platform(),cpu=platform.processor(),logical=psutil.cpu_count(),ram=psutil.virtual_memory().total),scales={})
    rng=random.Random(SEED)
    key=AESGCM.generate_key(bit_length=256)
    cipher=AESGCM(key)
    with tempfile.TemporaryDirectory(prefix="market-db-bench-") as tmp:
        server=[exe("mysqld"),"--no-defaults",f"--basedir={mysqlbin.parent}",f"--datadir={tmp}/data"]
        subprocess.run(server+["--initialize-insecure"],check=True)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        with open(Path(tmp)/"mysql.log","wb") as log:
            password=None
            proc=subprocess.Popen(server+[f"--port={port}","--bind-address=127.0.0.1","--mysqlx=0","--console","--innodb-buffer-pool-size=256M"],stdout=log,stderr=subprocess.STDOUT)
            try:
                for _ in range(200):
                    if proc.poll() is not None:
                        raise RuntimeError("isolated mysqld exited")
                    try:
                        db=pymysql.connect(host="127.0.0.1",port=port,user="root",charset="utf8mb4",autocommit=True)
                        break
                    except pymysql.OperationalError:
                        time.sleep(.1)
                else:
                    raise RuntimeError("mysqld startup timeout")
                with db, db.cursor() as c:
                    if Path(read(c,"SELECT @@datadir")[0][0]).resolve()!=Path(tmp,"data").resolve():
                        raise RuntimeError("unexpected datadir")
                    password=secrets.token_hex(32)
                    c.execute("ALTER USER CURRENT_USER() IDENTIFIED BY %s",(password,))
                    c.execute("CREATE DATABASE workload_test")
                    db.select_db("workload_test")
                    for migration in migrations:
                        with migration.open("rb") as f:
                            subprocess.run([exe("mysql"),"--no-defaults","--protocol=tcp","-h127.0.0.1",f"-P{port}","-uroot","--default-character-set=utf8mb4","workload_test"],stdin=f,env=dict(os.environ,MYSQL_PWD=password),check=True)
                    result["mysql"]=read(c,"SELECT VERSION(),@@innodb_buffer_pool_size,@@transaction_isolation,@@innodb_flush_log_at_trx_commit")
                    pidfile=Path(read(c,"SELECT @@pid_file")[0][0])
                    engine=psutil.Process(int(pidfile.read_text().strip()))
                    if a.probe_classpath:
                        bootstrap = Path(__file__).resolve().with_name("PrepareWorkload.java")
                        subprocess.run(["java","-cp",a.probe_classpath,str(bootstrap),str(port)],
                                       env=dict(os.environ,BENCH_PASSWORD=password),check=True)
                    previous=0
                    for size in a.sizes:
                        db.autocommit(False)
                        fill(db,previous,size,rng,cipher)
                        db.autocommit(True)
                        result["scales"][size]=inspect(db,size,a.samples,engine)
                        if a.day_index and size==a.sizes[-1]:
                            from day_index import evaluate
                            result["scales"][size]["day_index"]=evaluate(db,cipher,secrets.token_bytes(32),a.samples)
                        if a.probe_classpath and size==a.sizes[-1]:
                            probe=subprocess.run(["java","-Xmx384m","-XX:ActiveProcessorCount=2",
                                "-cp",a.probe_classpath,a.probe_main,str(port)],
                                env=dict(os.environ,BENCH_KEY=key.hex(),BENCH_PASSWORD=password),
                                stdout=subprocess.PIPE,text=True,encoding="utf8",check=True)
                            result["scales"][size]["java_probe"]=probe.stdout.splitlines()
                        a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2,default=str),encoding="utf8")
                        print("completed",size,flush=True)
                        previous=size
            finally:
                if password and proc.poll() is None:
                    subprocess.run([exe("mysqladmin"),"--no-defaults","--protocol=tcp","-h127.0.0.1",
                                    f"-P{port}","-uroot","shutdown"],env=dict(os.environ,MYSQL_PWD=password),
                                   stdout=subprocess.DEVNULL,timeout=60)
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.terminate()
                    proc.wait()


if __name__=="__main__":
    main()
