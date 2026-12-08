#!/usr/bin/env python3
"""MySQL performance_schema SQL 成本探针。

设计要点：
1. 仅读取并 TRUNCATE performance_schema.events_statements_summary_by_digest，
   严禁 SET GLOBAL、严禁开启 general_log、严禁读写非白名单业务库；
2. 默认强制按 SCHEMA_NAME = <目标隔离库> 过滤，并对返回行执行二次防污染校验：
   只要混入任何非目标库（含 NULL / performance_schema / 其他业务库）的语句，立即抛出
   ProbeContaminationError 报警；
3. 每次测量前校验数据库处于静默态（无后台定时任务并发刷 SQL），并对同一只读路径
   多次重复测量校验 SQL 条数一致性，发现漂移即抛出 ProbeConsistencyError；
4. 同时统计 total_sql_count（全部语句）与 business_sql_count（剔除连接池探活/事务边界语句
   如 SELECT 1 / SET autocommit / SET SESSION TRANSACTION / COMMIT / ROLLBACK），
   两者均落盘保存，避免口徑歧义。
"""
from __future__ import annotations

import dataclasses
import os
import re
import shutil
import subprocess
import time
from typing import Any

SAFE_DB_RE = re.compile(r"\Ayifulu_phase0_volume_[a-z0-9_]+_test\Z")

# 绝不允许被 HOUSEKEEPING_PREFIXES 吞掉的典型业务 SQL 哨兵样本
BUSINESS_SQL_SENTINELS = (
    "SELECT `payload` , `payload_schema_version` FROM `aggregate_snapshot` WHERE `aggregate_type` = ? AND `aggregate_id` = ?",
    "SELECT COUNT ( * ) FROM `dashboard_order_fact` WHERE `merchant_id` = ?",
    "INSERT INTO `aggregate_snapshot` VALUES ( ? )",
    "UPDATE `aggregate_snapshot` SET `version` = ? WHERE `aggregate_id` = ?",
)

# JDBC/HikariCP 连接管理、驱动会话初始化与事务边界语句，非业务数据访问 SQL
HOUSEKEEPING_PREFIXES = (
    "SET AUTOCOMMIT",
    "SET SESSION TRANSACTION",
    "SET TRANSACTION",
    "SET NAMES",
    "SET CHARACTER_SET_RESULTS",
    "SET SQL_MODE",
    "COMMIT",
    "ROLLBACK",
    "SELECT 1",
    "SELECT @@",
    "SHOW WARNINGS",
    "SHOW SESSION",
    "SHOW VARIABLES",
)


class ProbeError(RuntimeError):
    """SQL 探针异常基类。"""


class ProbeContaminationError(ProbeError):
    """检测到跨库或未按 SCHEMA_NAME 过滤的污染语句。"""


class ProbeConsistencyError(ProbeError):
    """同一路径在同一数据档重复测量时 SQL 条数不一致。"""


@dataclasses.dataclass(frozen=True)
class DigestRow:
    schema_name: str | None
    digest: str
    digest_text: str
    count_star: int
    rows_examined: int
    rows_sent: int
    rows_affected: int
    timer_wait_ps: int
    no_index_used: int
    select_scan: int

    @property
    def is_housekeeping(self) -> bool:
        return is_housekeeping_digest(self.digest_text)

    def to_dict(self) -> dict[str, Any]:
        return {
            "schemaName": self.schema_name,
            "digest": self.digest,
            "digestText": self.digest_text,
            "count": self.count_star,
            "rowsExamined": self.rows_examined,
            "rowsSent": self.rows_sent,
            "rowsAffected": self.rows_affected,
            "timerWaitMs": round(self.timer_wait_ps / 1_000_000_000.0, 3),
            "noIndexUsed": self.no_index_used,
            "selectScan": self.select_scan,
            "housekeeping": self.is_housekeeping,
        }


@dataclasses.dataclass(frozen=True)
class ProbeSample:
    schema_name: str
    total_sql_count: int
    business_sql_count: int
    rows_examined: int
    rows_sent: int
    rows_affected: int
    db_timer_ms: float
    no_index_used: int
    select_scan: int
    digests: tuple[DigestRow, ...]

    def to_dict(self, *, max_digests: int = 12) -> dict[str, Any]:
        top_digests = sorted(
            (d for d in self.digests if not d.is_housekeeping),
            key=lambda d: (d.rows_examined, d.count_star, d.timer_wait_ps),
            reverse=True,
        )[:max_digests]
        return {
            "schemaName": self.schema_name,
            "totalSqlCount": self.total_sql_count,
            "businessSqlCount": self.business_sql_count,
            "rowsExamined": self.rows_examined,
            "rowsSent": self.rows_sent,
            "rowsAffected": self.rows_affected,
            "dbTimerMs": round(self.db_timer_ms, 3),
            "noIndexUsed": self.no_index_used,
            "selectScan": self.select_scan,
            "topDigests": [d.to_dict() for d in top_digests],
        }


def validate_safe_db_name(db_name: str) -> str:
    if not isinstance(db_name, str) or not SAFE_DB_RE.fullmatch(db_name):
        raise ValueError(
            f"拒绝操作非隔离测试库: {db_name!r}（必须精确匹配 \\Ayifulu_phase0_volume_[a-z0-9_]+_test\\Z）"
        )
    return db_name


def is_housekeeping_digest(digest_text: str, prefixes: tuple[str, ...] = HOUSEKEEPING_PREFIXES) -> bool:
    upper = digest_text.replace("`", "").strip().upper()
    if upper in {"COMMIT", "ROLLBACK", "SELECT 1", "BEGIN", "START TRANSACTION"}:
        return True
    return any(upper.startswith(prefix) for prefix in prefixes)


def assert_housekeeping_filter_safe(prefixes: tuple[str, ...] = HOUSEKEEPING_PREFIXES) -> None:
    """守卫 HOUSEKEEPING_PREFIXES：防止误配前缀（如 'SELECT '）吞掉真实业务 SQL 导致 SQL=0 假绿。"""
    swallowed = [sql for sql in BUSINESS_SQL_SENTINELS if is_housekeeping_digest(sql, prefixes)]
    if swallowed:
        raise ProbeError(
            f"HOUSEKEEPING_PREFIXES 误配：吞掉了 {len(swallowed)} 条业务 SQL 哨兵 ({swallowed[0][:60]}...)"
        )


def find_mysql_exe() -> str:
    exe = shutil.which("mysql")
    if exe:
        return exe
    for candidate in (
        r"D:\develop\mysql-8.0.31-winx64\bin\mysql.exe",
        r"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe",
    ):
        if os.path.isfile(candidate):
            return candidate
    raise FileNotFoundError("未找到 mysql 客户端可执行文件，请检查 PATH 或 MySQL 安装路径")


class MySqlDigestProbe:
    """基于 performance_schema.events_statements_summary_by_digest 的单请求 SQL 探针。"""

    def __init__(
        self,
        *,
        host: str = "127.0.0.1",
        port: int = 3306,
        user: str = "root",
        password: str,
        target_schema: str,
        mysql_exe: str | None = None,
        enforce_schema_filter: bool = True,
    ) -> None:
        self.host = host
        self.port = port
        self.user = user
        self.password = password
        self.target_schema = validate_safe_db_name(target_schema)
        self.mysql_exe = mysql_exe or find_mysql_exe()
        self.enforce_schema_filter = enforce_schema_filter
        assert_housekeeping_filter_safe()

    def _run_sql(self, sql: str) -> str:
        # 故意不指定默认库 (-D)，确保探针自身执行的 performance_schema 查询 SCHEMA_NAME=NULL，
        # 绝不混入目标测试库 yifulu_phase0_volume_*_test 的统计。
        env = {**os.environ, "MYSQL_PWD": self.password}
        cmd = [
            self.mysql_exe,
            "-h",
            self.host,
            "-P",
            str(self.port),
            "-u",
            self.user,
            "--batch",
            "--raw",
            "--skip-column-names",
            "--default-character-set=utf8mb4",
            "-e",
            sql,
        ]
        proc = subprocess.run(cmd, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if proc.returncode != 0:
            raise ProbeError(f"mysql 执行失败 (rc={proc.returncode}): {proc.stderr.strip()}")
        return proc.stdout

    def reset(self) -> None:
        """清空摘要表，开始一次新的隔离采样窗口。"""
        self._run_sql("TRUNCATE TABLE performance_schema.events_statements_summary_by_digest;")

    def wait_quiescent(self, *, quiet_seconds: float = 0.35, max_attempts: int = 10) -> None:
        """确认目标库在短窗口内无后台定时任务语句干扰。"""
        for _ in range(max_attempts):
            self.reset()
            time.sleep(quiet_seconds)
            sample = self.collect()
            if sample.business_sql_count == 0:
                self.reset()
                return
        raise ProbeConsistencyError(
            f"目标库 {self.target_schema} 持续存在后台 SQL 干扰，无法进入静默测量窗口"
        )

    def collect(self, *, validate_contamination: bool = True) -> ProbeSample:
        """采集当前摘要表指标并做严格跨库污染校验。"""
        where_clause = f"WHERE SCHEMA_NAME = '{self.target_schema}'" if self.enforce_schema_filter else ""
        sql = (
            "SELECT "
            "COALESCE(SCHEMA_NAME, '<NULL>'), "
            "COALESCE(DIGEST, ''), "
            "REPLACE(REPLACE(REPLACE(COALESCE(DIGEST_TEXT, ''), '\\t', ' '), '\\r', ' '), '\\n', ' '), "
            "COUNT_STAR, "
            "SUM_ROWS_EXAMINED, "
            "SUM_ROWS_SENT, "
            "SUM_ROWS_AFFECTED, "
            "SUM_TIMER_WAIT, "
            "SUM_NO_INDEX_USED, "
            "SUM_SELECT_SCAN "
            "FROM performance_schema.events_statements_summary_by_digest "
            f"{where_clause};"
        )
        raw = self._run_sql(sql)
        rows: list[DigestRow] = []
        foreign_rows: list[DigestRow] = []

        for line in raw.splitlines():
            if not line.strip():
                continue
            parts = line.split("\t")
            if len(parts) < 10:
                raise ProbeError(
                    f"performance_schema 输出列数异常（期望 >=10 列，实际 {len(parts)} 列）: {line[:120]!r}"
                )
            schema_val = None if parts[0] == "<NULL>" else parts[0]
            row = DigestRow(
                schema_name=schema_val,
                digest=parts[1],
                digest_text=parts[2],
                count_star=int(parts[3]),
                rows_examined=int(parts[4]),
                rows_sent=int(parts[5]),
                rows_affected=int(parts[6]),
                timer_wait_ps=int(parts[7]),
                no_index_used=int(parts[8]),
                select_scan=int(parts[9]),
            )
            if row.schema_name != self.target_schema:
                foreign_rows.append(row)
            rows.append(row)

        if validate_contamination and foreign_rows:
            preview = ", ".join(
                f"{r.schema_name or '<NULL>'}:{r.digest_text[:60]}({r.count_star})"
                for r in foreign_rows[:5]
            )
            raise ProbeContaminationError(
                f"探针检测到 {len(foreign_rows)} 条非目标库({self.target_schema})语句混入: {preview}"
            )

        total_sql = sum(r.count_star for r in rows)
        biz_rows = [r for r in rows if not r.is_housekeeping]
        biz_sql = sum(r.count_star for r in biz_rows)
        rows_examined = sum(r.rows_examined for r in biz_rows)
        rows_sent = sum(r.rows_sent for r in biz_rows)
        rows_affected = sum(r.rows_affected for r in biz_rows)
        db_timer_ms = sum(r.timer_wait_ps for r in biz_rows) / 1_000_000_000.0
        no_index_used = sum(r.no_index_used for r in biz_rows)
        select_scan = sum(r.select_scan for r in biz_rows)

        return ProbeSample(
            schema_name=self.target_schema,
            total_sql_count=total_sql,
            business_sql_count=biz_sql,
            rows_examined=rows_examined,
            rows_sent=rows_sent,
            rows_affected=rows_affected,
            db_timer_ms=db_timer_ms,
            no_index_used=no_index_used,
            select_scan=select_scan,
            digests=tuple(rows),
        )


def assert_repeat_sql_consistent(
    case_name: str,
    samples: list[ProbeSample],
    *,
    min_business_sql: int = 1,
    min_rows_examined: int = 1,
) -> None:
    """断言同档数据重复测量的业务 SQL 条数严格一致，且满足非零下界（防止吞语句/开关失效假绿）。"""
    if not samples:
        raise ProbeConsistencyError(f"{case_name}: 采样列表为空")
    counts = [s.business_sql_count for s in samples]
    if min(counts) < min_business_sql:
        raise ProbeConsistencyError(
            f"{case_name}: 业务 SQL 条数低于下界 {min_business_sql} ({counts})，"
            "可能存在 performance_schema 采集异常或过滤前缀误吞业务语句"
        )
    examined = [s.rows_examined for s in samples]
    if min(examined) < min_rows_examined:
        raise ProbeConsistencyError(
            f"{case_name}: 扫描行数低于下界 {min_rows_examined} ({examined})，疑似未触发真实数据库访问"
        )
    if min(counts) != max(counts):
        raise ProbeConsistencyError(
            f"{case_name}: 重复测量业务 SQL 条数不一致 ({counts})，可能存在后台任务或缓存漂移"
        )
