"""Candidate only. Called on the private synthetic database created by measure.py."""
import base64
from datetime import date, timedelta
import hashlib
import hmac
import json
import time

from measure import percentiles


def evaluate(db, cipher, secret, samples):
    def token(merchant, day):
        return hmac.digest(secret, b"fund-day-v1\0"+merchant.encode()+b"\0"+day.encode(), hashlib.sha256)

    def unpad(s):
        return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

    def decode(kind, ident, envelope):
        obj=json.loads(envelope)
        return json.loads(cipher.decrypt(unpad(obj["iv"]),unpad(obj["ct"]),f"{kind}:{ident}".encode()))

    def timed(c, sql, args):
        start=time.perf_counter()
        c.execute(sql,args)
        rows=c.fetchall()
        return rows,(time.perf_counter()-start)*1000

    with db.cursor() as c:
        c.execute("""CREATE TEMPORARY TABLE bench_fund_day(
            token BINARY(32) NOT NULL,kind VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            PRIMARY KEY(token,kind,id)) ENGINE=InnoDB""")
        start=time.perf_counter()
        inserted=0
        day0=date(2024,11,1)
        expected={n:set() for n in (1,30)}
        for kind in ("PaymentOrder","RefundOrder"):
            anchor=""
            while True:
                c.execute("""SELECT aggregate_id,merchant_id,payload FROM aggregate_snapshot
                   WHERE aggregate_type=%s AND aggregate_state='SUCCEEDED' AND aggregate_id>%s
                   ORDER BY aggregate_id LIMIT 1000""",(kind,anchor))
                page=c.fetchall()
                if not page:
                    break
                values=[]
                for ident,merchant,envelope in page:
                    fact=decode(kind,ident,envelope)
                    at=(fact["paidAt"] if kind=="PaymentOrder" else fact.get("providerRefundedAt") or fact.get("confirmedAt"))
                    if at is None:
                        continue
                    day=date.fromisoformat(at[:10])  # fixture uses canonical UTC 'Z'
                    values.append((token(merchant,day.isoformat()),kind,ident))
                    if merchant=="m0":
                        for days in expected:
                            if day0<=day<day0+timedelta(days=days):
                                expected[days].add((kind,ident))
                if values:
                    c.executemany("INSERT INTO bench_fund_day VALUES(%s,%s,%s)",values)
                inserted+=len(values)
                anchor=page[-1][0]
        result={"backfill_s":round(time.perf_counter()-start,3),"keys":inserted,"windows":{}}
        for days,reference in expected.items():
            args=[token("m0",(day0+timedelta(days=i)).isoformat()) for i in range(days)]
            marks=",".join(["%s"]*days)
            sql=f"""SELECT a.aggregate_type,a.aggregate_id,a.payload FROM bench_fund_day b
                JOIN aggregate_snapshot a ON a.aggregate_type=b.kind AND a.aggregate_id=b.id
                WHERE b.token IN ({marks}) AND a.merchant_id='m0' AND a.aggregate_state='SUCCEEDED'"""
            c.execute("EXPLAIN "+sql,args)
            plan=c.fetchall()
            timings=[]
            for _ in range(samples):
                rows,ms=timed(c,sql,args)
                if {(r[0],r[1]) for r in rows}!=reference or len(rows)!=len(reference):
                    raise AssertionError("candidate missed or duplicated a fact")
                timings.append(ms)
            result["windows"][days]={"rows_before_channel_filter":len(reference),
                                     "bytes":sum(len(r[2].encode()) for r in rows),
                                     "samples":samples,"explain":plan,**percentiles(timings)}
        return result
