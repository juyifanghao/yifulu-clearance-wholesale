#!/usr/bin/env python3
"""S03 恢复演练校验工具：AES-256-GCM 解密 -> 清单 SHA-256 校验 -> 临时 *_restore_verify_test 库导入 -> S05 聚合解密与证据完整性核验 -> finally 删库。"""
from __future__ import annotations

import argparse
import hashlib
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

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
JDBC_MYSQL_RE = re.compile(r"^(jdbc:mysql://([^/:?]+)(?::(\d+))?/)([^?]+)(\?.*)?$")
MYSQL_CLIENT_ESCAPE_RE = re.compile(r"^\s*\\[u.!]")
FORBIDDEN_SQL_STMT_RE = re.compile(
    r"(?:^|;|\*/)\s*(?:USE(?:\s+|`)|(?:CREATE|DROP)\s+(?:DATABASE|SCHEMA)\b)",
    re.IGNORECASE,
)
FORBIDDEN_CONDITIONAL_SQL_RE = re.compile(
    r"/\*!\d*\s*(?:USE(?:\s+|`)|(?:CREATE|DROP)\s+(?:DATABASE|SCHEMA)\b)",
    re.IGNORECASE,
)
STANDARD_MYSQL_BINS = [
    Path("D:/develop/mysql-8.0.31-winx64/bin"),
    Path("C:/Program Files/MySQL/MySQL Server 8.0/bin"),
    Path("C:/Program Files/MySQL/MySQL Server 8.4/bin"),
]
STANDARD_MVN_SETTINGS = [
    Path("D:/develop/Maven/apache-maven-3.8.8/conf/settings.xml"),
    Path.home() / ".m2/settings.xml",
]


def parse_jdbc_target(jdbc_url: str) -> tuple[str, str, int, str]:
    match = JDBC_MYSQL_RE.match(jdbc_url.strip())
    if not match:
        raise ValueError(f"Unsupported MySQL JDBC URL: {jdbc_url}")
    prefix = match.group(1)
    host = match.group(2)
    port = int(match.group(3) or "3306")
    query_suffix = match.group(5) or "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC"
    return prefix, host, port, query_suffix


def resolve_mysql_tool(tool_name: str, explicit_dir: str | None) -> str:
    exe_names = [f"{tool_name}.exe", tool_name] if os.name == "nt" else [tool_name]
    search_dirs: list[Path] = []
    if explicit_dir:
        search_dirs.append(Path(explicit_dir))
    env_dir = os.environ.get("MYSQL_BIN_DIR")
    if env_dir:
        search_dirs.append(Path(env_dir))
    for directory in search_dirs:
        for exe in exe_names:
            candidate = directory / exe
            if candidate.is_file():
                return str(candidate)
    found = shutil.which(tool_name)
    if found:
        return found
    for directory in STANDARD_MYSQL_BINS:
        for exe in exe_names:
            candidate = directory / exe
            if candidate.is_file():
                return str(candidate)
    raise FileNotFoundError(f"{tool_name} not found on PATH or standard MySQL bin directories")


def resolve_java_binary() -> str:
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        exe = "java.exe" if os.name == "nt" else "java"
        candidate = Path(java_home) / "bin" / exe
        if candidate.is_file():
            return str(candidate)
    found = shutil.which("java")
    if not found:
        raise FileNotFoundError("java runtime not found")
    return found


def find_mysql_driver_jar(work_dir: Path) -> Path:
    explicit = os.environ.get("MYSQL_JDBC_JAR")
    if explicit and Path(explicit).is_file():
        return Path(explicit)

    repo_roots: list[Path] = [Path.home() / ".m2/repository"]
    for settings_xml in STANDARD_MVN_SETTINGS:
        if settings_xml.is_file():
            try:
                tree = ET.fromstring(settings_xml.read_text(encoding="utf-8"))
                for elem in tree.iter():
                    if elem.tag.endswith("localRepository") and elem.text and elem.text.strip():
                        repo_roots.insert(0, Path(elem.text.strip()))
            except Exception:
                pass
    for repo in repo_roots:
        candidates = sorted(repo.glob("com/mysql/mysql-connector-j/*/*.jar"))
        non_sources = [
            c for c in candidates if not c.name.endswith("-sources.jar") and not c.name.endswith("-javadoc.jar")
        ]
        if non_sources:
            return non_sources[-1]

    for fat_jar in sorted((ROOT / "market-app/target").glob("market-app-*.jar")):
        if fat_jar.name.endswith(".jar.original"):
            continue
        with zipfile.ZipFile(fat_jar, "r") as zf:
            for member in zf.namelist():
                if member.startswith("BOOT-INF/lib/mysql-connector-j-") and member.endswith(".jar"):
                    extracted = work_dir / "mysql-connector-j.jar"
                    extracted.write_bytes(zf.read(member))
                    return extracted
    raise FileNotFoundError("mysql-connector-j jar not found; set JAVA_CLASSPATH or MYSQL_JDBC_JAR")


def resolve_verifier_classpath(work_dir: Path) -> str:
    explicit = os.environ.get("JAVA_CLASSPATH")
    if explicit:
        return explicit
    sep = os.pathsep
    source_paths = sorted(
        p for p in ROOT.glob("market-*/src/main/java/**/*.java") if "/app/spring/" not in p.as_posix()
    )
    latest_src_mtime = max((p.stat().st_mtime for p in source_paths), default=0.0)

    module_dirs = [
        ROOT / "market-types/target/classes",
        ROOT / "market-domain/target/classes",
        ROOT / "market-infrastructure/target/classes",
    ]
    target_markers = [
        ROOT / "market-infrastructure/target/classes/com/yifulu/market/infrastructure/security/BackupArchiveCipher.class",
        ROOT / "market-infrastructure/target/classes/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.class",
        ROOT / "market-infrastructure/target/classes/com/yifulu/market/infrastructure/persistence/RestoreIntegrityVerifier.class",
    ]
    if all(m.is_file() and m.stat().st_mtime >= latest_src_mtime for m in target_markers) and all(
        (d / "com").is_dir() for d in module_dirs
    ):
        base_entries = [str(d) for d in module_dirs]
    else:
        build_dir = ROOT / ".build"
        build_markers = [
            build_dir / "com/yifulu/market/infrastructure/security/BackupArchiveCipher.class",
            build_dir / "com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.class",
            build_dir / "com/yifulu/market/infrastructure/persistence/RestoreIntegrityVerifier.class",
        ]
        if not all(m.is_file() and m.stat().st_mtime >= latest_src_mtime for m in build_markers):
            build_dir.mkdir(exist_ok=True)
            arg_file = build_dir / "restore-verifier-sources.txt"
            arg_file.write_text(
                "\n".join('"' + str(p).replace("\\", "/") + '"' for p in source_paths),
                encoding="utf-8",
            )
            javac = shutil.which("javac") or "javac"
            subprocess.run(
                [javac, "--release", "17", "-encoding", "UTF-8", "-d", str(build_dir), "@" + str(arg_file)],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
        base_entries = [str(build_dir)]
    driver_jar = find_mysql_driver_jar(work_dir)
    return sep.join([*base_entries, str(driver_jar)])


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def write_mysql_defaults_file(path: Path, host: str, port: int, user: str, password: str) -> None:
    for field_name, field_val in (("host", host), ("user", user), ("password", password)):
        if any(ch in field_val for ch in ("\r", "\n", "\x00")):
            raise ValueError(f"Illegal control character in MySQL {field_name}")
    escaped_pw = password.replace("\\", "\\\\").replace('"', '\\"')
    content = (
        "[client]\n"
        f"host={host}\n"
        f"port={port}\n"
        f"user={user}\n"
        f'password="{escaped_pw}"\n'
        "default-character-set=utf8mb4\n"
    )
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(content)


def validate_sql_dump_safety(sql_path: Path) -> None:
    with sql_path.open("r", encoding="utf-8", errors="replace") as sql_fh:
        for line_no, line in enumerate(sql_fh, start=1):
            if MYSQL_CLIENT_ESCAPE_RE.match(line):
                raise ValueError(f"Forbidden mysql client escape command at line {line_no}: {line.strip()}")
            if FORBIDDEN_SQL_STMT_RE.search(line) or FORBIDDEN_CONDITIONAL_SQL_RE.search(line):
                raise ValueError(f"Forbidden cross-database SQL statement at line {line_no}: {line.strip()}")


def extract_and_verify_bundle(bundle_zip: Path, work_dir: Path) -> tuple[dict, Path, Path]:
    expected_entries = {"manifest.json", "database.sql", "private-evidence.tar.gz"}
    with zipfile.ZipFile(bundle_zip, "r") as zf:
        actual_entries = set(zf.namelist())
        if actual_entries != expected_entries:
            raise ValueError(f"Unexpected backup bundle entries: {sorted(actual_entries)}")
        for name in expected_entries:
            zf.extract(name, path=work_dir)

    manifest_path = work_dir / "manifest.json"
    sql_path = work_dir / "database.sql"
    evidence_tar_path = work_dir / "private-evidence.tar.gz"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("formatVersion") != 1:
        raise ValueError(f"Unsupported backup formatVersion: {manifest.get('formatVersion')}")

    files_meta = manifest.get("files") or {}
    for name, file_path in [("database.sql", sql_path), ("private-evidence.tar.gz", evidence_tar_path)]:
        meta = files_meta.get(name) or {}
        actual_size = file_path.stat().st_size
        actual_sha = sha256_file(file_path)
        if actual_size != meta.get("sizeBytes") or actual_sha != meta.get("sha256"):
            raise ValueError(
                f"Checksum/size mismatch for {name}: expected ({meta.get('sizeBytes')}, {meta.get('sha256')}), "
                f"got ({actual_size}, {actual_sha})"
            )

    validate_sql_dump_safety(sql_path)

    evidence_dir = work_dir / "private-evidence"
    evidence_dir.mkdir(parents=True, exist_ok=True)
    expected_blobs = manifest.get("evidenceFiles")
    if not isinstance(expected_blobs, dict):
        raise ValueError("manifest.evidenceFiles must be an object")

    seen_members: set[str] = set()
    with tarfile.open(evidence_tar_path, "r:gz") as tar:
        for member in tar.getmembers():
            if not member.isfile() or member.issym() or member.islnk():
                raise ValueError(f"Unsafe tar member type in private-evidence.tar.gz: {member.name}")
            if "/" in member.name or "\\" in member.name or ".." in member.name:
                raise ValueError(f"Unsafe path in private-evidence.tar.gz: {member.name}")
            if not re.fullmatch(r"file_[0-9a-f]{32}\.bin", member.name):
                raise ValueError(f"Unexpected evidence filename: {member.name}")
            if member.name in seen_members:
                raise ValueError(f"Duplicate tar member in private-evidence.tar.gz: {member.name}")
            if member.name not in expected_blobs:
                raise ValueError(f"Unlisted tar member in private-evidence.tar.gz: {member.name}")
            seen_members.add(member.name)

            src = tar.extractfile(member)
            if src is None:
                raise ValueError(f"Unreadable tar member: {member.name}")
            dest = evidence_dir / member.name
            with src, dest.open("wb") as out_fh:
                shutil.copyfileobj(src, out_fh)
            blob_meta = expected_blobs[member.name]
            if dest.stat().st_size != blob_meta.get("sizeBytes") or sha256_file(dest) != blob_meta.get("sha256"):
                raise ValueError(f"Evidence blob checksum mismatch in archive: {member.name}")

    if seen_members != set(expected_blobs.keys()) or len(seen_members) != manifest.get("evidenceBlobCount", 0):
        raise ValueError(
            f"Evidence blob set mismatch: expected={sorted(expected_blobs.keys())}, actual={sorted(seen_members)}"
        )
    return manifest, sql_path, evidence_dir


def main() -> int:
    parser = argparse.ArgumentParser(description="Decrypt, verify, and test-restore an encrypted market backup bundle")
    parser.add_argument("--backup", required=True, help="Path to encrypted backup file (.enc)")
    parser.add_argument("--aad", default=None, help="Optional AAD filename override (defaults to --backup basename)")
    parser.add_argument("--jdbc-url", default=os.environ.get("MYSQL_TEST_URL") or os.environ.get("JDBC_URL"))
    parser.add_argument("--host", default=os.environ.get("MYSQL_HOST"))
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--user", default=os.environ.get("MYSQL_TEST_USER") or os.environ.get("DB_USER") or "root")
    parser.add_argument("--password-env", default="MYSQL_TEST_PASSWORD")
    parser.add_argument(
        "--temp-schema",
        default=None,
        help="Temporary MySQL schema name (must end with _restore_verify_test)",
    )
    parser.add_argument("--mysql-bin", default=None, help="Directory containing mysql client binary")
    args = parser.parse_args()

    backup_key = os.environ.get("BACKUP_ENCRYPTION_KEY", "").strip()
    if not backup_key:
        raise SystemExit("Missing BACKUP_ENCRYPTION_KEY environment variable")

    backup_path = Path(args.backup).resolve()
    if not backup_path.is_file():
        raise SystemExit(f"Encrypted backup file not found: {backup_path}")
    aad_name = args.aad or backup_path.name

    query_suffix = "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC"
    host = args.host
    port = args.port
    if args.jdbc_url:
        _, parsed_host, parsed_port, query_suffix = parse_jdbc_target(args.jdbc_url)
        host = host or parsed_host
        port = port or parsed_port
    host = host or "127.0.0.1"
    port = port or 3306
    jdbc_prefix = f"jdbc:mysql://{host}:{port}/"

    temp_schema = args.temp_schema or f"yifulu_wt54_{secrets.token_hex(4)}_restore_verify_test"
    if not re.fullmatch(r"[a-z0-9_]+_restore_verify_test", temp_schema):
        raise SystemExit(
            f"Temporary restore schema must match ^[a-z0-9_]+_restore_verify_test$, got: {temp_schema!r}"
        )

    password_env = args.password_env
    password = os.environ.get(password_env)
    if password is None:
        if args.password_env == "MYSQL_TEST_PASSWORD" and "DB_PASSWORD" in os.environ:
            password_env = "DB_PASSWORD"
            password = os.environ["DB_PASSWORD"]
        else:
            password = ""

    mysql_bin = resolve_mysql_tool("mysql", args.mysql_bin)
    java_bin = resolve_java_binary()

    work_dir = Path(tempfile.mkdtemp(prefix="yifulu-restore-verify-"))
    cnf_path = work_dir / "client.cnf"
    schema_touched = False
    try:
        write_mysql_defaults_file(cnf_path, host, port, args.user, password)
        verifier_cp = resolve_verifier_classpath(work_dir)

        bundle_zip = work_dir / "decrypted-bundle.zip"
        dec_cmd = [
            java_bin,
            "-Dfile.encoding=UTF-8",
            "-cp",
            verifier_cp,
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

        schema_touched = True
        create_sql = (
            f"DROP DATABASE IF EXISTS `{temp_schema}`; "
            f"CREATE DATABASE `{temp_schema}` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
        )
        subprocess.run(
            [mysql_bin, f"--defaults-extra-file={cnf_path}", "-e", create_sql],
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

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
        verify_env = {**os.environ, password_env: password}
        verify_cmd = [
            java_bin,
            "-Dfile.encoding=UTF-8",
            "-cp",
            verifier_cp,
            "com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier",
            "--jdbc-url",
            temp_jdbc_url,
            "--user",
            args.user,
            "--password-env",
            password_env,
            "--evidence-dir",
            str(evidence_dir),
        ]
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

        summary = {
            **domain_report,
            "status": "RESTORE_VERIFIED",
            "backup": str(backup_path),
            "tempSchema": temp_schema,
            "sourceDatabase": manifest.get("sourceDatabase"),
            "manifestChecksumsVerified": True,
        }
        print(json.dumps(summary, ensure_ascii=False))
        return 0
    finally:
        if schema_touched and cnf_path.is_file():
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
