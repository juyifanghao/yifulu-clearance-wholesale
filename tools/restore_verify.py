#!/usr/bin/env python3
"""S03 恢复演练校验工具（mysql-v2 关系基线 + 最小权限隔离 + 零生产配置回退 + 冲突拒写保护）：
AES-256-GCM 解密 -> 清单 SHA-256 校验 -> SHOW GRANTS 最小权限门禁 -> 仅新建 yifulu_rv_*_restore_verify_test 临时库导入
-> mysql-v2 42 表基线、PII 字段级密文全量解密与 AAD 绑定及 local/S3 证据完整性核验 -> finally 仅删除本进程成功新建的临时库。

推荐专用最小权限演练账号配置（MySQL 8.0+）：
    CREATE USER 'yifulu_restore_drill'@'%' IDENTIFIED BY '<strong-random-password>';
    GRANT ALL PRIVILEGES ON `yifulu\_rv\_%`.* TO 'yifulu_restore_drill'@'%';
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import backup_market  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ALLOWED_EVIDENCE_PURPOSES = backup_market.ALLOWED_EVIDENCE_PURPOSES
HEX_256_RE = backup_market.HEX_256_RE
compute_evidence_catalog_sha256 = backup_market.compute_evidence_catalog_sha256
enforce_backup_key_separation = backup_market.enforce_backup_key_separation
resolve_cipher_classpath = backup_market.resolve_cipher_classpath
resolve_java_binary = backup_market.resolve_java_binary
resolve_jdk_tool = backup_market.resolve_jdk_tool
resolve_mysql_tool = backup_market.resolve_mysql_tool
sha256_file = backup_market.sha256_file
validate_evidence_purpose_prefix = backup_market.validate_evidence_purpose_prefix
validate_evidence_storage_key = backup_market.validate_evidence_storage_key
write_mysql_defaults_file = backup_market.write_mysql_defaults_file

JDBC_MYSQL_RE = re.compile(r"^(jdbc:mysql://([^/:?]+)(?::(\d+))?/)([^?]*)(\?.*)?$")
TEMP_SCHEMA_RE = re.compile(r"^yifulu_rv_[a-z0-9_]+_restore_verify_test$")
GRANT_LINE_RE = re.compile(r"^\s*GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+(.+?)\s*$", re.IGNORECASE)
OBJECT_PREFIX_RE = re.compile(r"^(?:TABLE|FUNCTION|PROCEDURE)\s+", re.IGNORECASE)
ALLOWED_GRANT_DB_RE = re.compile(r"yifulu(?:\\_|_)rv(?:\\_|_)(?:\\[_%]|[a-z0-9_%])+", re.IGNORECASE)
SQUOTE_SCAN_RE = re.compile(r"[\\']")
DQUOTE_SCAN_RE = re.compile(r'[\\"]')
BACKTICK_SCAN_RE = re.compile(r"`")
SQL_VAR_RE = re.compile(r"@+[A-Za-z0-9_.$]*")
SQL_HEX_RE = re.compile(r"0[xX][0-9a-fA-F]+(?![A-Za-z0-9_$])")
SQL_NUM_RE = re.compile(r"(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?![A-Za-z0-9_$])")
SQL_WORD_RE = re.compile(r"[A-Za-z0-9_$]+")
SQL_SAFE_MODE_STR_RE = re.compile(r"[A-Z0-9_, ]*")
FORBIDDEN_SQL_MODES = {"NO_BACKSLASH_ESCAPES", "ANSI_QUOTES", "ANSI"}
FORBIDDEN_SQL_MODE_SCOPES = {"GLOBAL", "PERSIST", "PERSIST_ONLY"}
STANDARD_MVN_SETTINGS = [
    Path("D:/develop/Maven/apache-maven-3.8.8/conf/settings.xml"),
    Path.home() / ".m2/settings.xml",
]
ALLOWED_BUNDLE_ENTRIES = frozenset({"manifest.json", "database.sql", "private-evidence.tar.gz"})


def parse_jdbc_target(jdbc_url: str) -> tuple[str, str, int, str, str]:
    match = JDBC_MYSQL_RE.match(jdbc_url.strip())
    if not match:
        raise ValueError(f"Unsupported MySQL JDBC URL: {jdbc_url}")
    prefix = match.group(1)
    host = match.group(2)
    port = int(match.group(3) or "3306")
    db_name = (match.group(4) or "").strip()
    query_suffix = match.group(5) or "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC"
    return prefix, host, port, db_name, query_suffix


def _candidate_maven_repo_roots() -> list[Path]:
    settings_candidates: list[Path] = [Path.home() / ".m2/settings.xml"]
    for env_var in ("MAVEN_HOME", "M2_HOME"):
        home_val = os.environ.get(env_var, "").strip()
        if home_val:
            settings_candidates.append(Path(home_val) / "conf/settings.xml")
    settings_candidates.extend(STANDARD_MVN_SETTINGS)

    repo_roots: list[Path] = []
    seen_settings: set[Path] = set()
    seen_repos: set[Path] = set()
    for settings_xml in settings_candidates:
        resolved_settings = settings_xml.expanduser()
        if resolved_settings in seen_settings or not resolved_settings.is_file():
            continue
        seen_settings.add(resolved_settings)
        try:
            tree = ET.fromstring(resolved_settings.read_text(encoding="utf-8"))
            for elem in tree.iter():
                if elem.tag.endswith("localRepository") and elem.text and elem.text.strip():
                    repo_path = Path(elem.text.strip()).expanduser()
                    if repo_path not in seen_repos:
                        seen_repos.add(repo_path)
                        repo_roots.append(repo_path)
        except Exception:
            pass

    default_repo = (Path.home() / ".m2/repository").expanduser()
    if default_repo not in seen_repos:
        repo_roots.append(default_repo)
    return repo_roots


VERIFIER_EXTRA_DEPENDENCY_SPECS: tuple[tuple[str, str, str, int | None], ...] = (
    ("com/github/jsqlparser", "jsqlparser", "JSQLPARSER_JAR", 5),
    ("com/fasterxml/jackson/core", "jackson-databind", "JACKSON_DATABIND_JAR", 2),
    ("com/fasterxml/jackson/core", "jackson-core", "JACKSON_CORE_JAR", 2),
    ("com/fasterxml/jackson/core", "jackson-annotations", "JACKSON_ANNOTATIONS_JAR", 2),
)


def _jar_version_key(jar_path: Path) -> tuple[tuple[int, ...], int, str]:
    ver_dir = jar_path.parent.name
    nums = tuple(int(part) for part in re.findall(r"\d+", ver_dir or jar_path.stem))
    is_release = 0 if "-" in ver_dir else 1
    return (nums, is_release, jar_path.name)


def _extract_jar_from_fat_jar(work_dir: Path, artifact_id: str, min_major: int | None = None) -> Path | None:
    prefix = f"BOOT-INF/lib/{artifact_id}-"
    for fat_jar in sorted((ROOT / "market-app/target").glob("market-app-*.jar")):
        if fat_jar.name.endswith(".jar.original"):
            continue
        with zipfile.ZipFile(fat_jar, "r") as zf:
            matches: list[tuple[tuple[int, ...], str]] = []
            for member in zf.namelist():
                if not (member.startswith(prefix) and member.endswith(".jar")):
                    continue
                version_tail = member[len(prefix) : -len(".jar")]
                nums = tuple(int(part) for part in re.findall(r"\d+", version_tail))
                if min_major is not None and (not nums or nums[0] < min_major):
                    continue
                matches.append((nums, member))
            if matches:
                matches.sort(key=lambda item: (item[0], item[1]))
                chosen = matches[-1][1]
                extracted = work_dir / Path(chosen).name
                if not extracted.is_file():
                    extracted.write_bytes(zf.read(chosen))
                return extracted
    return None


def find_dependency_jar(
    work_dir: Path,
    *,
    group_path: str,
    artifact_id: str,
    env_var: str | None = None,
    min_major: int | None = None,
) -> Path:
    if env_var:
        explicit = os.environ.get(env_var)
        if explicit and Path(explicit).is_file():
            return Path(explicit)

    for repo in _candidate_maven_repo_roots():
        candidates = list(repo.glob(f"{group_path}/{artifact_id}/*/*.jar"))
        non_sources: list[Path] = []
        for candidate in candidates:
            name = candidate.name
            if not name.startswith(f"{artifact_id}-"):
                continue
            if (
                name.endswith("-sources.jar")
                or name.endswith("-javadoc.jar")
                or name.endswith("-tests.jar")
                or name.endswith("-test-sources.jar")
            ):
                continue
            nums = _jar_version_key(candidate)[0]
            if min_major is not None and (not nums or nums[0] < min_major):
                continue
            non_sources.append(candidate)
        if non_sources:
            non_sources.sort(key=_jar_version_key)
            return non_sources[-1]

    extracted = _extract_jar_from_fat_jar(work_dir, artifact_id, min_major=min_major)
    if extracted is not None:
        return extracted

    hint = f"JAVA_CLASSPATH or {env_var}" if env_var else "JAVA_CLASSPATH"
    raise FileNotFoundError(f"{artifact_id} jar not found; set {hint}")


def find_mysql_driver_jar(work_dir: Path) -> Path:
    return find_dependency_jar(
        work_dir,
        group_path="com/mysql",
        artifact_id="mysql-connector-j",
        env_var="MYSQL_JDBC_JAR",
    )


def find_verifier_dependency_jars(work_dir: Path) -> list[Path]:
    jars: list[Path] = [find_mysql_driver_jar(work_dir)]
    for group_path, artifact_id, env_var, min_major in VERIFIER_EXTRA_DEPENDENCY_SPECS:
        jars.append(
            find_dependency_jar(
                work_dir,
                group_path=group_path,
                artifact_id=artifact_id,
                env_var=env_var,
                min_major=min_major,
            )
        )
    return jars


def _verifier_source_paths() -> list[Path]:
    sources: list[Path] = []
    sources.extend(sorted(ROOT.glob("market-types/src/main/java/**/*.java")))
    sources.extend(sorted(ROOT.glob("market-domain/src/main/java/**/*.java")))
    infra_root = ROOT / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure"
    sources.extend(sorted((infra_root / "crypto").glob("*.java")))
    sources.extend([
        infra_root / "gateway/GatewayErrorCode.java",
        infra_root / "mybatis/pii/PiiEncryptedColumn.java",
        infra_root / "persistence/RestoreIntegrityVerifier.java",
        infra_root / "security/BackupArchiveCipher.java",
        infra_root / "security/Crypto.java",
        infra_root / "storage/LocalBlobStore.java",
        infra_root / "storage/s3/S3ObjectKeyGuard.java",
    ])
    return [p for p in sources if p.is_file()]


def resolve_verifier_classpath(work_dir: Path, build_dir: Path | None = None) -> str:
    explicit = os.environ.get("JAVA_CLASSPATH")
    if explicit:
        return explicit
    sep = os.pathsep
    source_paths = _verifier_source_paths()
    latest_src_mtime = max((p.stat().st_mtime for p in source_paths), default=0.0)
    dep_jars = find_verifier_dependency_jars(work_dir)
    dep_cp = sep.join(str(jar) for jar in dep_jars)

    module_dirs = [
        ROOT / "market-types/target/classes",
        ROOT / "market-domain/target/classes",
        ROOT / "market-infrastructure/target/classes",
    ]
    target_markers = [
        ROOT / "market-infrastructure/target/classes/com/yifulu/market/infrastructure/security/BackupArchiveCipher.class",
        ROOT / "market-infrastructure/target/classes/com/yifulu/market/infrastructure/persistence/RestoreIntegrityVerifier.class",
    ]
    if (
        build_dir is None
        and all(m.is_file() and m.stat().st_mtime >= latest_src_mtime for m in target_markers)
        and all((d / "com").is_dir() for d in module_dirs)
    ):
        base_entries = [str(d) for d in module_dirs]
    else:
        resolved_build_dir = Path(build_dir) if build_dir is not None else (work_dir / "restore-verifier-classes")
        build_markers = [
            resolved_build_dir / "com/yifulu/market/infrastructure/security/BackupArchiveCipher.class",
            resolved_build_dir / "com/yifulu/market/infrastructure/persistence/RestoreIntegrityVerifier.class",
        ]
        if not all(m.is_file() and m.stat().st_mtime >= latest_src_mtime for m in build_markers):
            resolved_build_dir.mkdir(parents=True, exist_ok=True)
            arg_file = resolved_build_dir / "restore-verifier-sources.txt"
            arg_file.write_text(
                "\n".join('"' + str(p).replace("\\", "/") + '"' for p in source_paths),
                encoding="utf-8",
            )
            javac = resolve_jdk_tool("javac")
            subprocess.run(
                [
                    javac,
                    "-J-Dfile.encoding=UTF-8",
                    "--release",
                    "17",
                    "-encoding",
                    "UTF-8",
                    "-cp",
                    dep_cp,
                    "-d",
                    str(resolved_build_dir),
                    "@" + str(arg_file),
                ],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
        base_entries = [str(resolved_build_dir)]
    return sep.join([*base_entries, *(str(jar) for jar in dep_jars)])


def _validate_set_statement(
    set_tokens: list[tuple[str, str, bool]],
    safe_sql_mode_vars: set[str],
    line_no: int,
) -> None:
    body = set_tokens[1:]
    if not body:
        return
    clauses: list[list[tuple[str, str, bool]]] = []
    cur: list[tuple[str, str, bool]] = []
    depth = 0
    for tok in body:
        if tok[0] == "OTHER" and tok[1] == "(":
            depth += 1
        elif tok[0] == "OTHER" and tok[1] == ")" and depth > 0:
            depth -= 1
        elif depth == 0 and tok[0] == "OTHER" and tok[1] == ",":
            clauses.append(cur)
            cur = []
            continue
        cur.append(tok)
    if cur or clauses:
        clauses.append(cur)

    for clause in clauses:
        if not clause:
            continue
        eq_idx = -1
        eq_span = 1
        p_depth = 0
        for idx, tok in enumerate(clause):
            if tok[0] == "OTHER" and tok[1] == "(":
                p_depth += 1
            elif tok[0] == "OTHER" and tok[1] == ")" and p_depth > 0:
                p_depth -= 1
            elif p_depth == 0 and tok[0] == "OTHER":
                if tok[1] == "=":
                    eq_idx = idx
                    eq_span = 1
                    break
                if tok[1] == ":" and idx + 1 < len(clause) and clause[idx + 1][:2] == ("OTHER", "="):
                    eq_idx = idx
                    eq_span = 2
                    break

        touches_sql_mode = any(
            t[0] in ("WORD", "VAR", "BACKTICK") and "SQL_MODE" in t[1] for t in clause
        )
        if not touches_sql_mode:
            lhs_scan = clause[:eq_idx] if eq_idx >= 0 else clause
            for t in lhs_scan:
                if t[0] == "VAR" and t[1].startswith("@") and not t[1].startswith("@@"):
                    safe_sql_mode_vars.discard(t[1])
            continue

        if eq_idx <= 0 or eq_idx + eq_span >= len(clause):
            raise ValueError(f"Forbidden SQL_MODE assignment syntax at line {line_no}")
        lhs = clause[:eq_idx]
        rhs = clause[eq_idx + eq_span :]

        if len(lhs) == 1 and lhs[0][0] == "VAR" and lhs[0][1].startswith("@") and not lhs[0][1].startswith("@@"):
            if len(rhs) == 1 and rhs[0][0] == "VAR" and rhs[0][1] in (
                "@@SQL_MODE",
                "@@SESSION.SQL_MODE",
                "@@LOCAL.SQL_MODE",
            ):
                safe_sql_mode_vars.add(lhs[0][1])
                continue
            safe_sql_mode_vars.discard(lhs[0][1])
            raise ValueError(f"Forbidden SQL_MODE variable assignment at line {line_no}")

        for t in lhs:
            if t[0] in ("WORD", "BACKTICK") and t[1] in FORBIDDEN_SQL_MODE_SCOPES:
                raise ValueError(f"Forbidden {t[1]} SQL_MODE override at line {line_no}")
            if t[0] == "VAR" and any(
                t[1].startswith(f"@@{sc}.") or t[1] == f"@@{sc}" for sc in FORBIDDEN_SQL_MODE_SCOPES
            ):
                raise ValueError(f"Forbidden {t[1]} SQL_MODE override at line {line_no}")

        if len(rhs) == 1 and rhs[0][0] == "VAR" and rhs[0][1] in safe_sql_mode_vars:
            continue
        if (
            len(rhs) == 6
            and rhs[0][:2] == ("WORD", "IFNULL")
            and rhs[1][:2] == ("OTHER", "(")
            and rhs[2][0] == "VAR"
            and rhs[2][1] in safe_sql_mode_vars
            and rhs[3][:2] == ("OTHER", ",")
            and rhs[4] == ("SQUOTE", "", False)
            and rhs[5][:2] == ("OTHER", ")")
        ):
            continue
        if len(rhs) == 1 and rhs[0][0] in ("SQUOTE", "DQUOTE") and not rhs[0][2]:
            mode_val = rhs[0][1]
            if not SQL_SAFE_MODE_STR_RE.fullmatch(mode_val):
                raise ValueError(f"Forbidden SQL_MODE override at line {line_no}")
            modes = {m.strip() for m in mode_val.split(",") if m.strip()}
            if modes & FORBIDDEN_SQL_MODES:
                raise ValueError(f"Forbidden SQL_MODE override at line {line_no}")
            continue

        raise ValueError(f"Forbidden SQL_MODE override at line {line_no}")


def validate_sql_dump_safety(sql_path: Path) -> None:
    mode = "NORMAL"  # NORMAL | SQUOTE | DQUOTE | BACKTICK | BLOCK_COMMENT
    in_conditional = False
    prev2: tuple[str, str] | None = None
    prev1: tuple[str, str] | None = None
    stmt_first_word: str | None = None
    set_tokens: list[tuple[str, str, bool]] = []
    safe_sql_mode_vars: set[str] = set()
    squote_parts: list[str] = []
    squote_escaped = False
    dquote_parts: list[str] = []
    dquote_escaped = False
    backtick_parts: list[str] = []
    last_line_no = 1

    def finish_statement(line_no: int) -> None:
        nonlocal prev2, prev1, stmt_first_word, set_tokens
        if stmt_first_word == "SET":
            _validate_set_statement(set_tokens, safe_sql_mode_vars, line_no)
        prev2 = None
        prev1 = None
        stmt_first_word = None
        set_tokens = []

    def push_token(kind: str, upper_val: str, line_no: int, had_escape: bool = False) -> None:
        nonlocal prev2, prev1, stmt_first_word
        if kind == "SEMI":
            finish_statement(line_no)
            return
        if stmt_first_word is None:
            stmt_first_word = upper_val if kind == "WORD" else f"<{kind}>"
        if stmt_first_word == "SET":
            set_tokens.append((kind, upper_val, had_escape))
        else:
            if kind in ("WORD", "VAR", "BACKTICK") and "SQL_MODE" in upper_val:
                raise ValueError(f"Forbidden SQL_MODE reference outside SET at line {line_no}")
            if kind == "VAR" and upper_val.startswith("@") and not upper_val.startswith("@@"):
                safe_sql_mode_vars.discard(upper_val)
        if kind == "WORD" and upper_val in ("PREPARE", "EXECUTE", "DEALLOCATE"):
            raise ValueError(f"Forbidden dynamic SQL statement ({upper_val}) at line {line_no}")
        if kind == "WORD" and upper_val == "USE":
            raise ValueError(f"Forbidden cross-database SQL statement (USE) at line {line_no}")
        if kind == "WORD" and upper_val in ("DATABASE", "SCHEMA"):
            if prev1 in (
                ("WORD", "CREATE"),
                ("WORD", "DROP"),
                ("WORD", "ALTER"),
                ("WORD", "RENAME"),
            ) or (prev2 == ("WORD", "CREATE") and prev1 == ("WORD", "REPLACE")):
                raise ValueError(f"Forbidden cross-database SQL statement ({prev1[1]} {upper_val}) at line {line_no}")
        if kind == "WORD" and upper_val in ("OUTFILE", "DUMPFILE") and prev1 == ("WORD", "INTO"):
            raise ValueError(f"Forbidden SQL INTO {upper_val} clause at line {line_no}")
        if kind == "WORD" and upper_val in ("DATA", "XML") and prev1 == ("WORD", "LOAD"):
            raise ValueError(f"Forbidden SQL LOAD {upper_val} statement at line {line_no}")
        if kind == "WORD" and upper_val in ("GRANT", "REVOKE") and prev1 is None:
            raise ValueError(f"Forbidden SQL {upper_val} statement at line {line_no}")
        if prev1 is not None and prev1[0] == "DOT":
            left_is_ident = prev2 is not None and prev2[0] in ("WORD", "BACKTICK", "DQUOTE")
            right_is_ident = kind in ("WORD", "BACKTICK", "DQUOTE", "STAR")
            if left_is_ident or right_is_ident:
                raise ValueError(f"Forbidden cross-database SQL object reference at line {line_no}")
        prev2 = prev1
        prev1 = (kind, upper_val)

    with sql_path.open("r", encoding="utf-8", errors="replace") as sql_fh:
        for line_no, line in enumerate(sql_fh, start=1):
            last_line_no = line_no
            i = 0
            n = len(line)
            while i < n:
                if mode == "BLOCK_COMMENT":
                    end_idx = line.find("*/", i)
                    if end_idx < 0:
                        break
                    i = end_idx + 2
                    mode = "NORMAL"
                    continue
                if mode == "SQUOTE":
                    capture_squote = stmt_first_word == "SET"
                    m = SQUOTE_SCAN_RE.search(line, i)
                    if m is None:
                        if capture_squote:
                            squote_parts.append(line[i:])
                        break
                    pos = m.start()
                    if capture_squote:
                        squote_parts.append(line[i:pos])
                    if line[pos] == "\\":
                        squote_escaped = True
                        if pos + 1 < n:
                            if capture_squote:
                                squote_parts.append(line[pos : pos + 2])
                            i = pos + 2
                            continue
                        i = n
                        break
                    if pos + 1 < n and line[pos + 1] == "'":
                        if capture_squote:
                            squote_parts.append("'")
                        i = pos + 2
                        continue
                    squote_val = "".join(squote_parts).upper() if capture_squote else ""
                    push_token("SQUOTE", squote_val, line_no, had_escape=squote_escaped)
                    squote_parts = []
                    squote_escaped = False
                    mode = "NORMAL"
                    i = pos + 1
                    continue
                if mode == "DQUOTE":
                    capture_dquote = stmt_first_word == "SET"
                    m = DQUOTE_SCAN_RE.search(line, i)
                    if m is None:
                        if capture_dquote:
                            dquote_parts.append(line[i:])
                        break
                    pos = m.start()
                    if capture_dquote:
                        dquote_parts.append(line[i:pos])
                    if line[pos] == "\\":
                        dquote_escaped = True
                        if pos + 1 < n:
                            if capture_dquote:
                                dquote_parts.append(line[pos : pos + 2])
                            i = pos + 2
                            continue
                        i = n
                        break
                    if pos + 1 < n and line[pos + 1] == '"':
                        if capture_dquote:
                            dquote_parts.append('"')
                        i = pos + 2
                        continue
                    dquote_val = "".join(dquote_parts).upper() if capture_dquote else ""
                    push_token("DQUOTE", dquote_val, line_no, had_escape=dquote_escaped)
                    dquote_parts = []
                    dquote_escaped = False
                    mode = "NORMAL"
                    i = pos + 1
                    continue
                if mode == "BACKTICK":
                    m = BACKTICK_SCAN_RE.search(line, i)
                    if m is None:
                        backtick_parts.append(line[i:])
                        break
                    pos = m.start()
                    backtick_parts.append(line[i:pos])
                    if pos + 1 < n and line[pos + 1] == "`":
                        backtick_parts.append("`")
                        i = pos + 2
                        continue
                    push_token("BACKTICK", "".join(backtick_parts).upper(), line_no)
                    backtick_parts = []
                    mode = "NORMAL"
                    i = pos + 1
                    continue

                ch = line[i]
                if ord(ch) <= 32:
                    i += 1
                    continue
                if in_conditional and line.startswith("*/", i):
                    in_conditional = False
                    i += 2
                    continue
                if ch == "#":
                    break
                if line.startswith("--", i) and (i + 2 >= n or ord(line[i + 2]) <= 32):
                    break
                if line.startswith("/*", i):
                    after_open = i + 2
                    is_bang = after_open < n and line[after_open] == "!"
                    is_maria_bang = (
                        after_open + 1 < n and line[after_open] in ("M", "m") and line[after_open + 1] == "!"
                    )
                    if is_bang or is_maria_bang:
                        if in_conditional:
                            raise ValueError(f"Nested SQL conditional comment at line {line_no}")
                        j = after_open + (1 if is_bang else 2)
                        while j < n and line[j].isdigit():
                            j += 1
                        in_conditional = True
                        i = j
                        continue
                    mode = "BLOCK_COMMENT"
                    i = after_open
                    continue
                if ch == "'":
                    mode = "SQUOTE"
                    squote_parts = []
                    squote_escaped = False
                    i += 1
                    continue
                if ch == '"':
                    mode = "DQUOTE"
                    dquote_parts = []
                    dquote_escaped = False
                    i += 1
                    continue
                if ch == "`":
                    mode = "BACKTICK"
                    backtick_parts = []
                    i += 1
                    continue
                if ch == "\\":
                    raise ValueError(f"Forbidden mysql client escape command at line {line_no}")
                if ch == "@":
                    vm = SQL_VAR_RE.match(line, i)
                    assert vm is not None
                    push_token("VAR", vm.group(0).upper(), line_no)
                    i = vm.end()
                    continue
                if ch.isdigit() or (
                    ch == "."
                    and i + 1 < n
                    and line[i + 1].isdigit()
                    and (prev1 is None or prev1[0] not in ("WORD", "BACKTICK", "DQUOTE"))
                ):
                    hm = SQL_HEX_RE.match(line, i)
                    if hm is not None:
                        push_token("NUM", hm.group(0).upper(), line_no)
                        i = hm.end()
                        continue
                    nm = SQL_NUM_RE.match(line, i)
                    if nm is not None:
                        push_token("NUM", nm.group(0).upper(), line_no)
                        i = nm.end()
                        continue
                wm = SQL_WORD_RE.match(line, i)
                if wm is not None:
                    push_token("WORD", wm.group(0).upper(), line_no)
                    i = wm.end()
                    continue
                if ch == ".":
                    push_token("DOT", ".", line_no)
                elif ch == "*":
                    push_token("STAR", "*", line_no)
                elif ch == ";":
                    push_token("SEMI", ";", line_no)
                else:
                    push_token("OTHER", ch, line_no)
                i += 1

    if prev1 is not None and prev1[0] == "DOT" and prev2 is not None and prev2[0] in ("WORD", "BACKTICK", "DQUOTE"):
        raise ValueError("Forbidden trailing cross-database dot reference at EOF")
    if mode != "NORMAL" or in_conditional:
        raise ValueError(f"Unterminated SQL lexical construct at EOF (mode={mode}, conditional={in_conditional})")
    if stmt_first_word == "SET":
        finish_statement(last_line_no)


def resolve_manifest_storage_mode(manifest: dict[str, Any]) -> str:
    raw_storage_backend = manifest.get("storageBackend")
    raw_evidence_mode = manifest.get("evidenceStorageMode")
    if (
        raw_storage_backend is not None
        and raw_evidence_mode is not None
        and str(raw_storage_backend).strip().lower() != str(raw_evidence_mode).strip().lower()
    ):
        raise ValueError(
            f"Conflicting manifest storageBackend ({raw_storage_backend!r}) and "
            f"evidenceStorageMode ({raw_evidence_mode!r})"
        )
    resolved = str(raw_evidence_mode or raw_storage_backend or "local").strip().lower()
    if resolved not in {"local", "s3"}:
        raise ValueError(f"Unsupported evidenceStorageMode / storageBackend in manifest: {resolved!r}")
    return resolved


def validate_manifest_evidence_catalog(manifest: dict[str, Any], *, required: bool) -> dict[str, Any] | None:
    catalog = manifest.get("evidenceCatalog")
    if catalog is None:
        if required:
            raise ValueError("manifest.evidenceCatalog is required in s3 storage mode")
        return None
    if not isinstance(catalog, dict):
        raise ValueError("manifest.evidenceCatalog must be an object")
    count = catalog.get("count")
    digest = catalog.get("sha256")
    rows = catalog.get("rows")
    if type(count) is not int or count < 0:
        raise ValueError("manifest.evidenceCatalog.count must be a non-negative integer")
    if not isinstance(digest, str) or not HEX_256_RE.fullmatch(digest):
        raise ValueError("manifest.evidenceCatalog.sha256 must be a 64-char hex digest")
    if not isinstance(rows, list) or len(rows) != count:
        raise ValueError("manifest.evidenceCatalog.rows length must match count")

    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("manifest.evidenceCatalog.rows entries must be objects")
        ev_id = row.get("id")
        key = row.get("storageKey")
        size = row.get("sizeBytes")
        row_sha = row.get("sha256")
        purpose = row.get("purpose")
        media_type = row.get("mediaType")
        if (
            not isinstance(ev_id, str)
            or not ev_id.strip()
            or type(size) is not int
            or size <= 0
            or not isinstance(row_sha, str)
            or not HEX_256_RE.fullmatch(row_sha)
            or not isinstance(purpose, str)
            or purpose not in ALLOWED_EVIDENCE_PURPOSES
            or not isinstance(media_type, str)
            or not media_type.strip()
        ):
            raise ValueError(f"Malformed evidenceCatalog row: {row!r}")
        validated_key = validate_evidence_storage_key(key)
        validate_evidence_purpose_prefix(purpose, validated_key)

    actual_sha = compute_evidence_catalog_sha256(rows)
    if actual_sha != digest.lower():
        raise ValueError(
            f"manifest.evidenceCatalog SHA-256 mismatch: expected={digest.lower()}, actual={actual_sha}"
        )
    return catalog


def _extract_local_evidence_tar(
    evidence_tar_path: Path,
    evidence_dir: Path,
    manifest: dict[str, Any],
) -> None:
    expected_blobs = manifest.get("evidenceFiles")
    if not isinstance(expected_blobs, dict):
        raise ValueError("manifest.evidenceFiles must be an object")
    for key in expected_blobs:
        validate_evidence_storage_key(key)

    resolved_root = evidence_dir.resolve()
    seen_members: set[str] = set()
    with tarfile.open(evidence_tar_path, "r:gz") as tar:
        for member in tar.getmembers():
            if not member.isfile() or member.issym() or member.islnk():
                raise ValueError(f"Unsafe tar member type in private-evidence.tar.gz: {member.name}")
            member_key = validate_evidence_storage_key(member.name)
            if member_key in seen_members:
                raise ValueError(f"Duplicate tar member in private-evidence.tar.gz: {member.name}")
            if member_key not in expected_blobs:
                raise ValueError(f"Unlisted tar member in private-evidence.tar.gz: {member.name}")
            seen_members.add(member_key)

            src = tar.extractfile(member)
            if src is None:
                raise ValueError(f"Unreadable tar member: {member.name}")

            dest = evidence_dir.joinpath(*member_key.split("/"))
            # Verify no directory component inside work_dir/private-evidence is a symlink before creation.
            cur = evidence_dir
            for seg in member_key.split("/")[:-1]:
                cur = cur / seg
                if cur.is_symlink():
                    raise ValueError(f"Symlink directory encountered during extraction: {cur}")
                cur.mkdir(exist_ok=True)
            resolved_dest = dest.resolve()
            resolved_dest.relative_to(resolved_root)
            if dest.is_symlink():
                raise ValueError(f"Symlink target encountered during extraction: {dest}")

            with src, dest.open("wb") as out_fh:
                shutil.copyfileobj(src, out_fh)
            blob_meta = expected_blobs[member_key]
            if dest.stat().st_size != blob_meta.get("sizeBytes") or sha256_file(dest) != blob_meta.get("sha256"):
                raise ValueError(f"Evidence blob checksum mismatch in archive: {member_key}")

    if seen_members != set(expected_blobs.keys()) or len(seen_members) != manifest.get("evidenceBlobCount", 0):
        raise ValueError(
            f"Evidence blob set mismatch: expected={sorted(expected_blobs.keys())}, actual={sorted(seen_members)}"
        )


def extract_and_verify_bundle(bundle_zip: Path, work_dir: Path) -> tuple[dict[str, Any], Path, Path | None]:
    with zipfile.ZipFile(bundle_zip, "r") as zf:
        raw_names = zf.namelist()
        if len(raw_names) != len(set(raw_names)):
            raise ValueError(f"Duplicate entries in backup bundle: {raw_names}")
        actual_entries = set(raw_names)
        if not actual_entries.issubset(ALLOWED_BUNDLE_ENTRIES) or not {"manifest.json", "database.sql"}.issubset(
            actual_entries
        ):
            raise ValueError(f"Unexpected backup bundle entries: {sorted(actual_entries)}")
        for name in actual_entries:
            zf.extract(name, path=work_dir)

    manifest_path = work_dir / "manifest.json"
    sql_path = work_dir / "database.sql"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    fmt_ver = manifest.get("formatVersion")
    if type(fmt_ver) is not int or fmt_ver not in (1, 2):
        raise ValueError(f"Unsupported backup formatVersion: {fmt_ver}")

    storage_mode = resolve_manifest_storage_mode(manifest)
    expected_entries = (
        {"manifest.json", "database.sql", "private-evidence.tar.gz"}
        if storage_mode == "local"
        else {"manifest.json", "database.sql"}
    )
    if actual_entries != expected_entries:
        raise ValueError(
            f"Backup bundle entries {sorted(actual_entries)} do not match storage mode {storage_mode!r} "
            f"(expected {sorted(expected_entries)})"
        )

    files_meta = manifest.get("files") or {}
    if not isinstance(files_meta, dict):
        raise ValueError("manifest.files must be an object")
    expected_file_keys = {"database.sql", "private-evidence.tar.gz"} if storage_mode == "local" else {"database.sql"}
    if set(files_meta.keys()) != expected_file_keys:
        raise ValueError(
            f"manifest.files keys {sorted(files_meta.keys())} do not match expected {sorted(expected_file_keys)}"
        )

    files_to_check: list[tuple[str, Path]] = [("database.sql", sql_path)]
    evidence_tar_path = work_dir / "private-evidence.tar.gz"
    if storage_mode == "local":
        files_to_check.append(("private-evidence.tar.gz", evidence_tar_path))

    for name, file_path in files_to_check:
        meta = files_meta.get(name) or {}
        actual_size = file_path.stat().st_size
        actual_sha = sha256_file(file_path)
        if actual_size != meta.get("sizeBytes") or actual_sha != meta.get("sha256"):
            raise ValueError(
                f"Checksum/size mismatch for {name}: expected ({meta.get('sizeBytes')}, {meta.get('sha256')}), "
                f"got ({actual_size}, {actual_sha})"
            )

    validate_sql_dump_safety(sql_path)

    if storage_mode == "local":
        evidence_dir = work_dir / "private-evidence"
        evidence_dir.mkdir(parents=True, exist_ok=True)
        _extract_local_evidence_tar(evidence_tar_path, evidence_dir, manifest)
        validate_manifest_evidence_catalog(manifest, required=False)
        return manifest, sql_path, evidence_dir

    if manifest.get("evidenceBlobCount", 0) != 0 or (manifest.get("evidenceFiles") or {}) != {}:
        raise ValueError("s3 storage mode must not declare local evidenceFiles or non-zero evidenceBlobCount")
    validate_manifest_evidence_catalog(manifest, required=True)
    return manifest, sql_path, None


def mysql_grant_db_matches(grant_db_pattern: str, candidate_db: str) -> bool:
    if not candidate_db:
        return False
    parts: list[str] = ["^"]
    idx = 0
    while idx < len(grant_db_pattern):
        ch = grant_db_pattern[idx]
        if ch == "\\" and idx + 1 < len(grant_db_pattern):
            parts.append(re.escape(grant_db_pattern[idx + 1]))
            idx += 2
            continue
        if ch == "%":
            parts.append(".*")
        elif ch == "_":
            parts.append(".")
        else:
            parts.append(re.escape(ch))
        idx += 1
    parts.append("$")
    return re.match("".join(parts), candidate_db, re.IGNORECASE) is not None


def extract_grant_db_pattern(target_expr: str) -> str | None:
    target = OBJECT_PREFIX_RE.sub("", target_expr.strip()).strip()
    if target == "*.*":
        return "*"
    if target.startswith("`"):
        pos = 1
        chars: list[str] = []
        while pos < len(target):
            if target[pos] == "`":
                if pos + 1 < len(target) and target[pos + 1] == "`":
                    chars.append("`")
                    pos += 2
                    continue
                remainder = target[pos + 1 :].strip()
                if not remainder.startswith(".") or len(remainder) < 2:
                    return None
                return "".join(chars)
            chars.append(target[pos])
            pos += 1
        return None
    if "." in target:
        db_part, obj_part = target.split(".", 1)
        db_part = db_part.strip()
        obj_part = obj_part.strip()
        if not db_part or not obj_part or any(ch.isspace() for ch in db_part):
            return None
        return db_part
    return None


def query_mysql_grant_lines(mysql_bin: str, cnf_path: Path, sql: str) -> list[str]:
    grants_res = subprocess.run(
        [mysql_bin, f"--defaults-extra-file={cnf_path}", "--batch", "--raw", "--skip-column-names", "-e", sql],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if grants_res.returncode != 0:
        err_msg = (grants_res.stderr or grants_res.stdout).strip()
        raise RuntimeError(f"{sql} failed: {err_msg}")
    lines = [ln.strip() for ln in grants_res.stdout.splitlines() if ln.strip()]
    if not lines:
        raise RuntimeError(f"{sql} returned empty output")
    return lines


def verify_mysql_least_privilege(
    mysql_bin: str,
    cnf_path: Path,
    protected_databases: set[str],
    allow_privileged_test_user: bool,
) -> list[str]:
    # Query BOTH SHOW GRANTS (expands active default/mandatory MySQL 8 roles) and
    # SHOW GRANTS FOR CURRENT_USER() (exposes direct and inactive role assignments).
    active_lines = query_mysql_grant_lines(mysql_bin, cnf_path, "SHOW GRANTS;")
    direct_lines = query_mysql_grant_lines(mysql_bin, cnf_path, "SHOW GRANTS FOR CURRENT_USER();")
    grant_lines = list(dict.fromkeys([*active_lines, *direct_lines]))
    if allow_privileged_test_user:
        return grant_lines

    for line in grant_lines:
        match = GRANT_LINE_RE.match(line)
        if match is None:
            raise RuntimeError(
                f"Restore user holds unrecognized or MySQL role grant ({line}). "
                "Fail-closed allowlist permits ONLY `GRANT USAGE ON *.*` and `GRANT ... ON \\`yifulu\\_rv\\_%\\`.*`."
            )
        privs = {item.strip().upper() for item in match.group(1).split(",") if item.strip()}
        if not privs:
            raise RuntimeError(f"Unable to parse privilege set from MySQL grant ({line})")
        raw_target = match.group(2).strip()
        to_clause = match.group(3).strip()
        if re.search(r"\bWITH\s+GRANT\s+OPTION\b", to_clause, re.IGNORECASE):
            raise RuntimeError(f"Restore user must not hold WITH GRANT OPTION ({line})")

        normalized_target = OBJECT_PREFIX_RE.sub("", raw_target).strip()
        db_pattern = extract_grant_db_pattern(normalized_target)
        if not db_pattern:
            raise RuntimeError(f"Fail-closed: unable to parse database scope from MySQL grant ({line})")

        if normalized_target == "*.*" or db_pattern == "*":
            if privs != {"USAGE"}:
                raise RuntimeError(
                    f"Restore user holds forbidden global privilege(s) {sorted(privs - {'USAGE'})} in ({line}). "
                    "Only `GRANT USAGE ON *.*` is permitted globally."
                )
            continue

        if privs != {"USAGE"}:
            if not ALLOWED_GRANT_DB_RE.fullmatch(db_pattern):
                raise RuntimeError(
                    f"Restore user holds grant outside `yifulu_rv_*` allowlist on {db_pattern!r} ({line}). "
                    "Use a dedicated least-privilege MySQL account granted ONLY `ALL PRIVILEGES ON \\`yifulu\\_rv\\_%\\`.*`."
                )
            for protected_db in sorted(protected_databases):
                if protected_db and mysql_grant_db_matches(db_pattern, protected_db):
                    raise RuntimeError(
                        f"Restore user holds privileges on protected database {protected_db!r} via ({line}). "
                        "Use a dedicated least-privilege MySQL account granted ONLY `ALL PRIVILEGES ON \\`yifulu\\_rv\\_%\\`.*`."
                    )
    return grant_lines


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Decrypt, verify, and test-restore an encrypted market backup bundle using dedicated restore credentials",
        epilog=(
            "Recommended least-privilege MySQL setup:\n"
            "  CREATE USER 'yifulu_restore_drill'@'%' IDENTIFIED BY '<strong-random-password>';\n"
            "  GRANT ALL PRIVILEGES ON `yifulu\\_rv\\_%`.* TO 'yifulu_restore_drill'@'%';"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--backup", required=True, help="Path to encrypted backup file (.enc)")
    parser.add_argument("--aad", default=None, help="Optional AAD filename override (defaults to --backup basename)")
    parser.add_argument(
        "--restore-jdbc-url",
        default=os.environ.get("RESTORE_VERIFY_JDBC_URL"),
        help="Dedicated restore MySQL JDBC URL (or set RESTORE_VERIFY_JDBC_URL; never falls back to JDBC_URL)",
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("RESTORE_VERIFY_HOST"),
        help="Dedicated restore MySQL host (or set RESTORE_VERIFY_HOST)",
    )
    env_restore_port = os.environ.get("RESTORE_VERIFY_PORT", "").strip()
    parser.add_argument(
        "--port",
        type=int,
        default=int(env_restore_port) if env_restore_port else None,
        help="Dedicated restore MySQL port (or set RESTORE_VERIFY_PORT; defaults to 3306 when --host is set)",
    )
    parser.add_argument(
        "--restore-user",
        default=os.environ.get("RESTORE_VERIFY_USER"),
        help="Dedicated least-privilege restore MySQL user (or set RESTORE_VERIFY_USER; never defaults to root or DB_USER)",
    )
    parser.add_argument(
        "--password-env",
        default="RESTORE_VERIFY_PASSWORD",
        help="Environment variable holding the restore user's password (default: RESTORE_VERIFY_PASSWORD)",
    )
    parser.add_argument(
        "--temp-schema",
        default=None,
        help="Optional temporary MySQL schema name (must match ^yifulu_rv_[a-z0-9_]+_restore_verify_test$)",
    )
    parser.add_argument(
        "--allow-privileged-test-user",
        action="store_true",
        help="Explicit test-only override permitting privileged MySQL users in isolated test harnesses",
    )
    parser.add_argument("--mysql-bin", default=None, help="Directory containing mysql client binary")
    args = parser.parse_args()

    backup_key = os.environ.get("BACKUP_ENCRYPTION_KEY", "").strip()
    if not backup_key:
        raise SystemExit("Missing BACKUP_ENCRYPTION_KEY environment variable")
    enforce_backup_key_separation(backup_key, dict(os.environ))

    backup_path = Path(args.backup).resolve()
    if not backup_path.is_file():
        raise SystemExit(f"Encrypted backup file not found: {backup_path}")
    aad_name = args.aad or backup_path.name

    restore_user = (args.restore_user or "").strip()
    if not restore_user:
        raise SystemExit(
            "Missing dedicated restore MySQL user: pass --restore-user or set RESTORE_VERIFY_USER "
            "(never falls back to DB_USER or root)"
        )

    if not args.restore_jdbc_url and not args.host:
        raise SystemExit(
            "Missing dedicated restore target: pass --restore-jdbc-url / RESTORE_VERIFY_JDBC_URL "
            "or --host / RESTORE_VERIFY_HOST (never falls back to JDBC_URL)"
        )

    password_env = (args.password_env or "").strip()
    if not password_env or password_env not in os.environ:
        raise SystemExit(
            f"Missing restore password environment variable {password_env!r} "
            "(never falls back to DB_PASSWORD or MYSQL_TEST_PASSWORD unless explicitly specified via --password-env)"
        )
    password = os.environ[password_env]

    query_suffix = "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC"
    host = (args.host or "").strip() or None
    port = args.port
    if args.restore_jdbc_url:
        _, parsed_host, parsed_port, _, query_suffix = parse_jdbc_target(args.restore_jdbc_url)
        host = host or parsed_host
        port = port or parsed_port
    if not host:
        raise SystemExit("Unable to determine restore MySQL host")
    port = port or 3306
    jdbc_prefix = f"jdbc:mysql://{host}:{port}/"

    temp_schema = args.temp_schema or f"yifulu_rv_{secrets.token_hex(6)}_restore_verify_test"
    if not TEMP_SCHEMA_RE.fullmatch(temp_schema):
        raise SystemExit(
            f"Temporary restore schema must match ^yifulu_rv_[a-z0-9_]+_restore_verify_test$, got: {temp_schema!r}"
        )

    protected_databases: set[str] = set()
    ambient_jdbc_url = os.environ.get("JDBC_URL", "").strip()
    if ambient_jdbc_url:
        _, _, _, prod_db, _ = parse_jdbc_target(ambient_jdbc_url)
        if not prod_db:
            raise SystemExit("Ambient JDBC_URL is set without an explicit database name; refusing restore")
        protected_databases.add(prod_db)
        if temp_schema.lower() == prod_db.lower():
            raise SystemExit(f"Refusing restore: temp_schema {temp_schema!r} collides with JDBC_URL database {prod_db!r}")

    mysql_bin = resolve_mysql_tool("mysql", args.mysql_bin)
    java_bin = resolve_java_binary()

    work_dir = Path(tempfile.mkdtemp(prefix="yifulu-restore-verify-"))
    cnf_path = work_dir / "client.cnf"
    created_by_this_process = False
    try:
        write_mysql_defaults_file(cnf_path, host, port, restore_user, password)
        cipher_cp = resolve_cipher_classpath(build_dir=work_dir / "cipher-classes")
        verifier_cp = resolve_verifier_classpath(work_dir, build_dir=work_dir / "verifier-classes")

        bundle_zip = work_dir / "decrypted-bundle.zip"
        dec_cmd = [
            java_bin,
            "-Dfile.encoding=UTF-8",
            "-cp",
            cipher_cp,
            "com.yifulu.market.infrastructure.security.BackupArchiveCipher",
            "decrypt",
            "--in",
            str(backup_path),
            "--out",
            str(bundle_zip),
            "--aad",
            aad_name,
        ]
        dec_res = subprocess.run(
            dec_cmd,
            cwd=ROOT,
            env={**os.environ, "BACKUP_ENCRYPTION_KEY": backup_key},
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if dec_res.returncode != 0:
            raise RuntimeError(f"BackupArchiveCipher decrypt failed: {dec_res.stderr.strip() or dec_res.stdout.strip()}")

        manifest, sql_path, evidence_dir = extract_and_verify_bundle(bundle_zip, work_dir)
        storage_mode = resolve_manifest_storage_mode(manifest)
        source_db = str(manifest.get("sourceDatabase") or "").strip()
        if not source_db:
            raise ValueError("manifest.sourceDatabase must be a non-empty string")
        if temp_schema.lower() == source_db.lower():
            raise RuntimeError(
                f"Refusing restore: temp_schema {temp_schema!r} collides with manifest.sourceDatabase {source_db!r}"
            )
        protected_databases.add(source_db)

        verify_mysql_least_privilege(
            mysql_bin,
            cnf_path,
            protected_databases,
            args.allow_privileged_test_user,
        )

        # NEVER execute DROP DATABASE IF EXISTS before CREATE DATABASE, and NEVER pass IF NOT EXISTS:
        # if temp_schema already exists, CREATE DATABASE fails non-zero and created_by_this_process stays False.
        create_sql = f"CREATE DATABASE `{temp_schema}` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
        create_res = subprocess.run(
            [mysql_bin, f"--defaults-extra-file={cnf_path}", "-e", create_sql],
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if create_res.returncode != 0:
            err_msg = (create_res.stderr or create_res.stdout).strip()
            raise RuntimeError(f"CREATE DATABASE `{temp_schema}` failed (refusing to overwrite): {err_msg}")
        created_by_this_process = True

        with sql_path.open("rb") as sql_in:
            imp_res = subprocess.run(
                [mysql_bin, f"--defaults-extra-file={cnf_path}", "--binary-mode", temp_schema],
                stdin=sql_in,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )
        if imp_res.returncode != 0:
            err_msg = imp_res.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"mysql restore into {temp_schema} failed: {err_msg}")

        temp_jdbc_url = f"{jdbc_prefix}{temp_schema}{query_suffix}"
        verify_env = {
            k: v
            for k, v in os.environ.items()
            if k not in {"JDBC_URL", "DB_USER", "DB_PASSWORD"}
        }
        verify_env[password_env] = password
        verify_cmd = [
            java_bin,
            "-Dfile.encoding=UTF-8",
            "-cp",
            verifier_cp,
            "com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier",
            "--jdbc-url",
            temp_jdbc_url,
            "--user",
            restore_user,
            "--password-env",
            password_env,
            "--storage-backend",
            storage_mode,
        ]
        if evidence_dir is not None:
            verify_cmd.extend(["--evidence-dir", str(evidence_dir)])
        catalog = manifest.get("evidenceCatalog")
        if isinstance(catalog, dict):
            verify_cmd.extend([
                "--expected-evidence-count",
                str(catalog["count"]),
                "--expected-catalog-sha256",
                str(catalog["sha256"]),
            ])

        ver_res = subprocess.run(
            verify_cmd,
            cwd=ROOT,
            env=verify_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if ver_res.returncode != 0:
            raise RuntimeError(
                f"RestoreIntegrityVerifier failed: {ver_res.stderr.strip() or ver_res.stdout.strip()}"
            )
        domain_report = json.loads(ver_res.stdout.strip().splitlines()[-1])
        if domain_report.get("status") != "VERIFIED":
            raise RuntimeError(f"Unexpected verifier report: {domain_report}")

        expected_schema_version = manifest.get("schemaVersion")
        if expected_schema_version is not None and domain_report.get("flywaySchemaVersion") != expected_schema_version:
            raise RuntimeError(
                f"Restored flywaySchemaVersion mismatch: expected={expected_schema_version!r}, "
                f"actual={domain_report.get('flywaySchemaVersion')!r}"
            )

        summary = {
            **domain_report,
            "status": "RESTORE_VERIFIED",
            "backup": str(backup_path),
            "tempSchema": temp_schema,
            "sourceDatabase": source_db,
            "manifestSchemaVersion": expected_schema_version,
            "evidenceStorageMode": storage_mode,
            "manifestChecksumsVerified": True,
        }
        print(json.dumps(summary, ensure_ascii=False))
        return 0
    finally:
        if created_by_this_process and cnf_path.is_file():
            subprocess.run(
                [
                    mysql_bin,
                    f"--defaults-extra-file={cnf_path}",
                    "-e",
                    f"DROP DATABASE IF EXISTS `{temp_schema}`;",
                ],
                check=False,
                capture_output=True,
            )
        shutil.rmtree(work_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
