#!/usr/bin/env python3
"""S03 加密备份工具：mysqldump + 私有证据归档 + SHA-256 清单 + AES-256-GCM 流式分块认证加密。"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from typing import BinaryIO

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
JDBC_MYSQL_RE = re.compile(r"^jdbc:mysql://([^/:?]+)(?::(\d+))?/([^?]+)(?:\?.*)?$")
HEX_256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
KEY_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
EVIDENCE_FILE_RE = re.compile(r"file_[0-9a-f]{32}\.bin")
STANDARD_MYSQL_BINS = [
    Path("D:/develop/mysql-8.0.31-winx64/bin"),
    Path("C:/Program Files/MySQL/MySQL Server 8.0/bin"),
    Path("C:/Program Files/MySQL/MySQL Server 8.4/bin"),
]


def parse_jdbc_url(jdbc_url: str) -> tuple[str, int, str]:
    match = JDBC_MYSQL_RE.match(jdbc_url.strip())
    if not match:
        raise ValueError(f"Unsupported MySQL JDBC URL: {jdbc_url}")
    host = match.group(1)
    port = int(match.group(2) or "3306")
    database = match.group(3)
    return host, port, database


def decode_key_32_bytes(encoded: str, label: str) -> bytes:
    trimmed = (encoded or "").strip()
    if not trimmed:
        raise ValueError(f"{label} must not be blank")
    try:
        if HEX_256_RE.match(trimmed):
            raw = bytes.fromhex(trimmed)
        else:
            padded = trimmed + ("=" * ((4 - len(trimmed) % 4) % 4))
            if "+" in trimmed or "/" in trimmed:
                raw = base64.b64decode(padded, validate=True)
            else:
                raw = base64.urlsafe_b64decode(padded)
    except Exception as exc:
        raise ValueError(f"{label} is not valid 64-char hex or base64") from exc
    if len(raw) != 32:
        raise ValueError(f"{label} must decode to exactly 32 bytes (256 bits), got {len(raw)}")
    return raw


def enforce_backup_key_separation(backup_key_raw: str, env: dict[str, str]) -> None:
    backup_bytes = decode_key_32_bytes(backup_key_raw, "BACKUP_ENCRYPTION_KEY")
    live_mode = env.get("LIVE_MODE", "false").strip().lower() == "true"
    if live_mode and len(set(backup_bytes)) == 1:
        raise ValueError("LIVE_MODE=true rejects trivial constant-byte BACKUP_ENCRYPTION_KEY")

    raw_pii_keys = env.get("PII_KEYS", "").strip()
    if raw_pii_keys:
        for raw_entry in raw_pii_keys.split(","):
            item = raw_entry.strip()
            if not item or ":" not in item:
                raise ValueError("Malformed PII_KEYS entry")
            kid, encoded_key = item.split(":", 1)
            kid = kid.strip()
            if not KEY_ID_RE.match(kid):
                raise ValueError(f"Invalid key ID in PII_KEYS: {kid}")
            pii_bytes = decode_key_32_bytes(encoded_key, f"PII_KEYS[{kid}]")
            if hmac.compare_digest(backup_bytes, pii_bytes):
                raise ValueError(
                    f"BACKUP_ENCRYPTION_KEY must not reuse PII_KEYS[{kid}] (cryptographic key separation required)"
                )
    else:
        pickup_secret = env.get("PICKUP_SECRET", "")
        if pickup_secret:
            derived = hmac.new(
                pickup_secret.encode("utf-8"), b"market-pii-envelope-v1", hashlib.sha256
            ).digest()
            if hmac.compare_digest(backup_bytes, derived):
                raise ValueError("BACKUP_ENCRYPTION_KEY must not match derived PII encryption key")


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


def resolve_cipher_classpath() -> str:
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
    ]
    if all(m.is_file() and m.stat().st_mtime >= latest_src_mtime for m in target_markers) and all(
        (d / "com").is_dir() for d in module_dirs
    ):
        return sep.join(str(d) for d in module_dirs)

    build_dir = ROOT / ".build"
    build_markers = [
        build_dir / "com/yifulu/market/infrastructure/security/BackupArchiveCipher.class",
        build_dir / "com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.class",
    ]
    if all(m.is_file() and m.stat().st_mtime >= latest_src_mtime for m in build_markers):
        return str(build_dir)

    build_dir.mkdir(exist_ok=True)
    arg_file = build_dir / "backup-cipher-sources.txt"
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
    return str(build_dir)


def sha256_file(path: Path) -> str:
    with path.open("rb") as fh:
        return sha256_stream(fh)


def sha256_stream(stream: BinaryIO) -> str:
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(65536), b""):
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


def verify_dump_footer(path: Path, stderr_size: int) -> None:
    with path.open("rb") as dump:
        size = dump.seek(0, os.SEEK_END)
        if size == 0:
            raise RuntimeError("mysqldump produced an empty SQL dump")
        dump.seek(max(0, size - 1024))
        tail = dump.read(1024)
    if not re.search(rb"(?:^|\n)-- Dump completed on \d{4}-\d{2}-\d{2} +\d{1,2}:\d{2}:\d{2}\r?\n\Z", tail):
        ending = "CRLF" if tail.endswith(b"\r\n") else "LF" if tail.endswith(b"\n") else "unterminated"
        raise RuntimeError(
            f"mysqldump output missing complete final 'Dump completed' line "
            f"(exit=0, bytes={size}, tailBytes={len(tail)}, ending={ending}, stderrBytes={stderr_size})"
        )


def archive_private_evidence(evidence_dir: Path, tar_gz_path: Path) -> dict[str, dict[str, int | str]]:
    if evidence_dir.is_symlink():
        raise ValueError(f"Symlink evidence directory rejected: {evidence_dir}")
    if not evidence_dir.is_dir():
        raise ValueError(f"Evidence directory does not exist or is not a directory: {evidence_dir}")
    directory = evidence_dir.lstat()
    flags = (os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
             | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0))
    with tarfile.open(tar_gz_path, "w:gz") as tar:
        for item in sorted(evidence_dir.iterdir(), key=lambda p: p.name):
            listed = item.lstat()
            if stat.S_ISLNK(listed.st_mode):
                raise ValueError(f"Symlink evidence file rejected: {item}")
            if not stat.S_ISREG(listed.st_mode) or not EVIDENCE_FILE_RE.fullmatch(item.name):
                continue
            with os.fdopen(os.open(item, flags), "rb") as source:
                opened = os.fstat(source.fileno())
                if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(listed, opened):
                    raise ValueError(f"Evidence file changed before archiving: {item.name}")
                member = tarfile.TarInfo(item.name)
                member.size = opened.st_size
                member.mode = stat.S_IMODE(opened.st_mode)
                member.mtime = opened.st_mtime
                tar.addfile(member, source)
                final = os.fstat(source.fileno())
                if (final.st_size, final.st_mtime_ns) != (opened.st_size, opened.st_mtime_ns):
                    raise ValueError(f"Evidence file changed during archiving: {item.name}")
    after = evidence_dir.lstat()
    if not os.path.samestat(directory, after) or directory.st_mtime_ns != after.st_mtime_ns:
        raise ValueError("Evidence directory changed during archiving; retry from a quiesced source")

    # Inventory the bytes in the staged archive, including unreferenced regular files.
    manifest_files: dict[str, dict[str, int | str]] = {}
    with tarfile.open(tar_gz_path, "r|gz") as tar:
        for member in tar:
            if not member.isfile() or not EVIDENCE_FILE_RE.fullmatch(member.name) or member.name in manifest_files:
                raise ValueError("Invalid or duplicate evidence tar member")
            with tar.extractfile(member) as archived:
                manifest_files[member.name] = {"sha256": sha256_stream(archived), "sizeBytes": member.size}
    return manifest_files


def write_evidence_references(mysql_bin: str, cnf_path: Path, database: str, destination: Path) -> None:
    # Evidence is a plaintext aggregate today. Select only its identity and integrity fields.
    query = """SELECT JSON_ARRAY(aggregate_id, JSON_EXTRACT(payload, '$.id'),
                JSON_EXTRACT(payload, '$.storageKey'), JSON_EXTRACT(payload, '$.sizeBytes'),
                JSON_EXTRACT(payload, '$.sha256'), JSON_CONTAINS_PATH(payload, 'one', '$._enc'))
               FROM aggregate_snapshot WHERE aggregate_type = 'Evidence' ORDER BY aggregate_id"""
    with destination.open("wb") as rows:
        subprocess.run([mysql_bin, f"--defaults-extra-file={cnf_path}", "--batch", "--raw", "--quick",
                        "--skip-column-names", database, "-e", query], stdout=rows, check=True)


def verify_evidence_references(references: Path, inventory: dict[str, dict[str, int | str]]) -> int:
    count = 0
    with references.open(encoding="utf-8") as rows:
        for line in rows:
            row_id, payload_id, key, size, digest, encrypted = json.loads(line)
            if (encrypted != 0 or row_id != payload_id or not isinstance(key, str)
                    or not EVIDENCE_FILE_RE.fullmatch(key) or type(size) is not int or size < 0
                    or not isinstance(digest, str) or not HEX_256_RE.fullmatch(digest)):
                raise ValueError("Unsupported or malformed Evidence snapshot")
            archived = inventory.get(key)
            if archived is None:
                raise ValueError(f"Missing archived Evidence: {key}")
            if archived["sizeBytes"] != size:
                raise ValueError(f"Evidence size mismatch: {key}")
            if archived["sha256"] != digest.lower():
                raise ValueError(f"Evidence SHA-256 mismatch: {key}")
            count += 1
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description="Create AES-256-GCM encrypted MySQL + private-evidence backup bundle")
    parser.add_argument("--jdbc-url", default=os.environ.get("JDBC_URL") or os.environ.get("MYSQL_TEST_URL"))
    parser.add_argument("--host", default=os.environ.get("MYSQL_HOST"))
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--database", default=os.environ.get("DB_NAME"))
    parser.add_argument("--user", default=os.environ.get("DB_USER") or os.environ.get("MYSQL_TEST_USER") or "root")
    parser.add_argument("--password-env", default="DB_PASSWORD")
    parser.add_argument("--data-dir", default=os.environ.get("DATA_DIR", str(ROOT / "runtime-data")))
    parser.add_argument("--out", required=True, help="Destination encrypted backup file (.enc)")
    parser.add_argument("--aad", default=None, help="Optional AAD filename override (defaults to --out basename)")
    parser.add_argument("--mysql-bin", default=None, help="Directory containing mysqldump binary")
    args = parser.parse_args()

    backup_key = os.environ.get("BACKUP_ENCRYPTION_KEY", "").strip()
    if not backup_key:
        raise SystemExit("Missing BACKUP_ENCRYPTION_KEY environment variable")
    enforce_backup_key_separation(backup_key, dict(os.environ))

    host = args.host
    port = args.port
    database = args.database
    if args.jdbc_url:
        parsed_host, parsed_port, parsed_db = parse_jdbc_url(args.jdbc_url)
        host = host or parsed_host
        port = port or parsed_port
        database = database or parsed_db
    host = host or "127.0.0.1"
    port = port or 3306
    if not database or not re.fullmatch(r"[A-Za-z0-9_]+", database):
        raise SystemExit(f"Invalid or missing target database name: {database!r}")

    password = os.environ.get(args.password_env)
    if password is None:
        if args.password_env == "DB_PASSWORD" and "MYSQL_TEST_PASSWORD" in os.environ:
            password = os.environ["MYSQL_TEST_PASSWORD"]
        else:
            password = ""

    raw_data_dir = Path(args.data_dir)
    if raw_data_dir.is_symlink():
        raise SystemExit(f"Symlink data directory rejected: {raw_data_dir}")
    if not raw_data_dir.exists() or not raw_data_dir.is_dir():
        raise SystemExit(f"Data directory does not exist or is not a directory: {raw_data_dir}")

    mysqldump_bin = resolve_mysql_tool("mysqldump", args.mysql_bin)
    mysql_bin = resolve_mysql_tool("mysql", args.mysql_bin)
    java_bin = resolve_java_binary()
    cipher_cp = resolve_cipher_classpath()

    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    aad_name = args.aad or out_path.name
    evidence_dir = raw_data_dir.resolve() / "private-evidence"

    stage_dir = Path(tempfile.mkdtemp(prefix="yifulu-backup-stage-"))
    try:
        cnf_path = stage_dir / "client.cnf"
        write_mysql_defaults_file(cnf_path, host, port, args.user, password)
        # Published Evidence rows are immutable. Bracket the dump and filesystem copy
        # to reject additions while taking a backup of the quiesced source.
        before_refs = stage_dir / "evidence-before.jsonl"
        write_evidence_references(mysql_bin, cnf_path, database, before_refs)

        sql_dump_path = stage_dir / "database.sql"
        dump_cmd = [
            mysqldump_bin,
            f"--defaults-extra-file={cnf_path}",
            "--single-transaction",
            "--quick",
            "--hex-blob",
            "--no-tablespaces",
            "--set-gtid-purged=OFF",
            "--routines",
            "--triggers",
            "--comments",
            "--dump-date",
            f"--result-file={sql_dump_path}",
            database,
        ]
        dump_res = subprocess.run(dump_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=False)
        if dump_res.returncode != 0:
            err_msg = dump_res.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"mysqldump failed (exit={dump_res.returncode}): {err_msg}")
        verify_dump_footer(sql_dump_path, len(dump_res.stderr))

        evidence_tar_path = stage_dir / "private-evidence.tar.gz"
        evidence_inventory = archive_private_evidence(evidence_dir, evidence_tar_path)

        after_refs = stage_dir / "evidence-after.jsonl"
        write_evidence_references(mysql_bin, cnf_path, database, after_refs)
        if sha256_file(before_refs) != sha256_file(after_refs):
            raise RuntimeError("Evidence references changed during backup; retry from a quiesced source")
        db_evidence_count = verify_evidence_references(before_refs, evidence_inventory)

        manifest = {
            "formatVersion": 1,
            "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "sourceDatabase": database,
            "cipher": "AES-256-GCM",
            "aad": aad_name,
            "files": {
                "database.sql": {
                    "sha256": sha256_file(sql_dump_path),
                    "sizeBytes": sql_dump_path.stat().st_size,
                },
                "private-evidence.tar.gz": {
                    "sha256": sha256_file(evidence_tar_path),
                    "sizeBytes": evidence_tar_path.stat().st_size,
                },
            },
            "evidenceBlobCount": len(evidence_inventory),
            "evidenceFiles": evidence_inventory,
        }
        manifest_path = stage_dir / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        bundle_path = stage_dir / "bundle.zip"
        with zipfile.ZipFile(bundle_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(manifest_path, arcname="manifest.json")
            zf.write(sql_dump_path, arcname="database.sql")
            zf.write(evidence_tar_path, arcname="private-evidence.tar.gz")

        enc_cmd = [
            java_bin,
            "-Dfile.encoding=UTF-8",
            "-cp",
            cipher_cp,
            "com.yifulu.market.infrastructure.security.BackupArchiveCipher",
            "encrypt",
            "--in",
            str(bundle_path),
            "--out",
            str(out_path),
            "--aad",
            aad_name,
        ]
        enc_res = subprocess.run(
            enc_cmd,
            cwd=ROOT,
            env={**os.environ, "BACKUP_ENCRYPTION_KEY": backup_key},
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if enc_res.returncode != 0:
            raise RuntimeError(f"BackupArchiveCipher encrypt failed: {enc_res.stderr.strip() or enc_res.stdout.strip()}")

        summary = {
            "status": "ENCRYPTED_BACKUP_READY",
            "output": str(out_path),
            "encryptedSizeBytes": out_path.stat().st_size,
            "encryptedSha256": sha256_file(out_path),
            "aad": aad_name,
            "sourceDatabase": database,
            "dbEvidenceCount": db_evidence_count,
            "evidenceBlobCount": len(evidence_inventory),
            "sqlSha256": manifest["files"]["database.sql"]["sha256"],
            "evidenceArchiveSha256": manifest["files"]["private-evidence.tar.gz"]["sha256"],
        }
        print(json.dumps(summary, ensure_ascii=False))
        return 0
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
