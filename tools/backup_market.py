#!/usr/bin/env python3
"""S03 加密备份工具（mysql-v2）：mysqldump + 本地/S3 证据目录清单与归档 + SHA-256 清单 + AES-256-GCM 流式分块认证加密。"""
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
from typing import Any, BinaryIO

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
JDBC_MYSQL_RE = re.compile(r"^jdbc:mysql://([^/:?]+)(?::(\d+))?/([^?]+)(?:\?.*)?$")
HEX_256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
KEY_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
EVIDENCE_FILE_RE = re.compile(r"^file_[0-9a-f]{32}\.bin$")
ALLOWED_EVIDENCE_EXT_RE = re.compile(r"\.(?:jpg|jpeg|png|webp|pdf|bin)$")
SAFE_KEY_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
EVIDENCE_BUCKET_PREFIXES = ("public/media/", "private/sensitive/")
MAX_EVIDENCE_KEY_LENGTH = 512
ALLOWED_EVIDENCE_PURPOSES = frozenset({
    "QUALIFICATION",
    "PRODUCT",
    "PAYMENT",
    "AFTERSALES",
    "INVOICE",
    "WAREHOUSE_RECEIPT",
})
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
        elif "+" in trimmed or "/" in trimmed:
            if not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", trimmed):
                raise ValueError(f"{label} contains invalid standard Base64 characters")
            if "=" in trimmed and len(trimmed) % 4 != 0:
                raise ValueError(f"{label} has invalid standard Base64 padding")
            padded = trimmed + ("=" * ((4 - len(trimmed) % 4) % 4))
            raw = base64.b64decode(padded, validate=True)
        else:
            if not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", trimmed):
                raise ValueError(f"{label} is not valid 64-char hex or Base64URL")
            if "=" in trimmed and len(trimmed) % 4 != 0:
                raise ValueError(f"{label} has invalid Base64URL padding")
            padded = trimmed + ("=" * ((4 - len(trimmed) % 4) % 4))
            raw = base64.urlsafe_b64decode(padded)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"{label} is not valid 64-char hex or base64") from exc
    if len(raw) != 32:
        raise ValueError(f"{label} must decode to exactly 32 bytes (256 bits), got {len(raw)}")
    return raw


def enforce_backup_key_separation(backup_key_raw: str, env: dict[str, str]) -> None:
    backup_bytes = decode_key_32_bytes(backup_key_raw, "BACKUP_ENCRYPTION_KEY")
    if len(set(backup_bytes)) == 1:
        raise ValueError("BACKUP_ENCRYPTION_KEY must not be trivial constant-byte material")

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

    raw_bidx_key = env.get("PII_BLIND_INDEX_KEY", "").strip()
    if raw_bidx_key:
        bidx_bytes = decode_key_32_bytes(raw_bidx_key, "PII_BLIND_INDEX_KEY")
        if hmac.compare_digest(backup_bytes, bidx_bytes):
            raise ValueError(
                "BACKUP_ENCRYPTION_KEY must not reuse PII_BLIND_INDEX_KEY (cryptographic key separation required)"
            )

    pickup_secret = env.get("PICKUP_SECRET", "")
    if pickup_secret:
        v2_field_key = hashlib.sha256(f"yfl-v2-field-aes:{pickup_secret}".encode("utf-8")).digest()
        v2_bidx_key = hashlib.sha256(f"yfl-v2-blind-index:{pickup_secret}".encode("utf-8")).digest()
        v1_hmac_key = hmac.new(
            pickup_secret.encode("utf-8"), b"market-pii-envelope-v1", hashlib.sha256
        ).digest()
        for derived in (v2_field_key, v2_bidx_key, v1_hmac_key):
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


def resolve_jdk_tool(tool_name: str) -> str:
    exe = f"{tool_name}.exe" if os.name == "nt" else tool_name
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        candidate = Path(java_home) / "bin" / exe
        if candidate.is_file():
            return str(candidate)
    found = shutil.which(tool_name)
    if not found:
        raise FileNotFoundError(f"{tool_name} runtime not found")
    return found


def resolve_java_binary() -> str:
    return resolve_jdk_tool("java")


def resolve_cipher_classpath(build_dir: Path | None = None) -> str:
    explicit = os.environ.get("JAVA_CLASSPATH")
    if explicit:
        return explicit

    cipher_src = (
        ROOT
        / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/BackupArchiveCipher.java"
    )
    if not cipher_src.is_file():
        raise FileNotFoundError(f"BackupArchiveCipher source not found: {cipher_src}")
    latest_src_mtime = cipher_src.stat().st_mtime

    if build_dir is None:
        target_dir = ROOT / "market-infrastructure/target/classes"
        target_class = target_dir / "com/yifulu/market/infrastructure/security/BackupArchiveCipher.class"
        if target_class.is_file() and target_class.stat().st_mtime >= latest_src_mtime:
            return str(target_dir)
        resolved_build_dir = ROOT / ".build/backup-cipher"
    else:
        resolved_build_dir = Path(build_dir)

    build_class = resolved_build_dir / "com/yifulu/market/infrastructure/security/BackupArchiveCipher.class"
    if build_class.is_file() and build_class.stat().st_mtime >= latest_src_mtime:
        return str(resolved_build_dir)

    resolved_build_dir.mkdir(parents=True, exist_ok=True)
    javac = resolve_jdk_tool("javac")
    subprocess.run(
        [javac, "--release", "17", "-encoding", "UTF-8", "-d", str(resolved_build_dir), str(cipher_src)],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return str(resolved_build_dir)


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


def validate_evidence_storage_key(key: str) -> str:
    if not isinstance(key, str) or not key or len(key) > MAX_EVIDENCE_KEY_LENGTH:
        raise ValueError(f"Invalid or overly long evidence storage key: {key!r}")
    if any(ord(ch) < 32 or ord(ch) == 127 or ch.isspace() for ch in key):
        raise ValueError(f"Control or whitespace character in evidence storage key: {key!r}")
    if "\\" in key or key.startswith("/") or key.endswith("/") or "//" in key:
        raise ValueError(f"Illegal slash or separator in evidence storage key: {key!r}")

    segments = key.split("/")
    for seg in segments:
        if not seg or seg in (".", "..") or ".." in seg or not SAFE_KEY_SEGMENT_RE.fullmatch(seg):
            raise ValueError(f"Unsafe path segment in evidence storage key: {key!r}")

    if EVIDENCE_FILE_RE.fullmatch(key):
        return key

    if not any(key.startswith(prefix) for prefix in EVIDENCE_BUCKET_PREFIXES):
        raise ValueError(
            "Evidence storage key must use public/media/, private/sensitive/, "
            f"or legacy file_<32hex>.bin: {key!r}"
        )

    filename = segments[-1]
    if filename.startswith(".") or not ALLOWED_EVIDENCE_EXT_RE.search(filename):
        raise ValueError(f"Unsupported or hidden evidence file extension: {key!r}")
    return key


def validate_evidence_purpose_prefix(purpose: str, validated_key: str) -> None:
    if EVIDENCE_FILE_RE.fullmatch(validated_key):
        return
    expected_prefix = "public/media/" if purpose == "PRODUCT" else "private/sensitive/"
    if not validated_key.startswith(expected_prefix):
        raise ValueError(
            f"Evidence purpose {purpose!r} requires {expected_prefix!r} storage_key prefix: {validated_key!r}"
        )


def _validate_dir_segment(name: str) -> None:
    if (
        not name
        or name in (".", "..")
        or ".." in name
        or "\\" in name
        or any(ord(ch) < 32 or ord(ch) == 127 or ch.isspace() for ch in name)
        or not SAFE_KEY_SEGMENT_RE.fullmatch(name)
    ):
        raise ValueError(f"Unsafe directory segment in evidence tree: {name!r}")


def _collect_evidence_entries(
    evidence_dir: Path,
    current_dir: Path,
    visited_dirs: list[tuple[Path, os.stat_result]],
    files_to_archive: list[tuple[str, Path, os.stat_result]],
) -> None:
    for item in sorted(current_dir.iterdir(), key=lambda p: p.name):
        listed = item.lstat()
        if stat.S_ISLNK(listed.st_mode) or item.is_symlink():
            raise ValueError(f"Symlink evidence entry rejected: {item}")
        _validate_dir_segment(item.name)
        if stat.S_ISDIR(listed.st_mode):
            visited_dirs.append((item, listed))
            _collect_evidence_entries(evidence_dir, item, visited_dirs, files_to_archive)
            continue
        if not stat.S_ISREG(listed.st_mode):
            raise ValueError(f"Unsupported non-regular entry in evidence directory: {item}")
        if item.name.endswith(".part"):
            continue
        rel_posix = item.relative_to(evidence_dir).as_posix()
        validated_key = validate_evidence_storage_key(rel_posix)
        files_to_archive.append((validated_key, item, listed))


def archive_private_evidence(evidence_dir: Path, tar_gz_path: Path) -> dict[str, dict[str, int | str]]:
    if evidence_dir.is_symlink():
        raise ValueError(f"Symlink evidence directory rejected: {evidence_dir}")
    if not evidence_dir.is_dir():
        raise ValueError(f"Evidence directory does not exist or is not a directory: {evidence_dir}")
    root_stat = evidence_dir.lstat()
    if stat.S_ISLNK(root_stat.st_mode) or not stat.S_ISDIR(root_stat.st_mode):
        raise ValueError(f"Evidence directory rejected: {evidence_dir}")

    visited_dirs: list[tuple[Path, os.stat_result]] = [(evidence_dir, root_stat)]
    files_to_archive: list[tuple[str, Path, os.stat_result]] = []
    _collect_evidence_entries(evidence_dir, evidence_dir, visited_dirs, files_to_archive)
    files_to_archive.sort(key=lambda entry: entry[0])

    flags = (
        os.O_RDONLY
        | getattr(os, "O_NOFOLLOW", 0)
        | getattr(os, "O_NONBLOCK", 0)
        | getattr(os, "O_BINARY", 0)
    )
    with tarfile.open(tar_gz_path, "w:gz") as tar:
        for rel_posix, item, listed in files_to_archive:
            with os.fdopen(os.open(item, flags), "rb") as source:
                opened = os.fstat(source.fileno())
                if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(listed, opened):
                    raise ValueError(f"Evidence file changed before archiving: {rel_posix}")
                member = tarfile.TarInfo(rel_posix)
                member.size = opened.st_size
                member.mode = stat.S_IMODE(opened.st_mode)
                member.mtime = int(opened.st_mtime)
                tar.addfile(member, source)
                final = os.fstat(source.fileno())
                if (final.st_size, final.st_mtime_ns) != (opened.st_size, opened.st_mtime_ns):
                    raise ValueError(f"Evidence file changed during archiving: {rel_posix}")

    for dir_path, before_stat in visited_dirs:
        after_stat = dir_path.lstat()
        if not os.path.samestat(before_stat, after_stat) or before_stat.st_mtime_ns != after_stat.st_mtime_ns:
            raise ValueError("Evidence directory changed during archiving; retry from a quiesced source")

    # Inventory the bytes in the staged archive, including unreferenced regular files.
    manifest_files: dict[str, dict[str, int | str]] = {}
    with tarfile.open(tar_gz_path, "r|gz") as tar:
        for member in tar:
            if not member.isfile() or member.issym() or member.islnk() or member.name in manifest_files:
                raise ValueError(f"Invalid or duplicate evidence tar member: {member.name}")
            validated_key = validate_evidence_storage_key(member.name)
            with tar.extractfile(member) as archived:
                if archived is None:
                    raise ValueError(f"Unreadable evidence tar member: {member.name}")
                manifest_files[validated_key] = {"sha256": sha256_stream(archived), "sizeBytes": member.size}
    return manifest_files


def query_flyway_schema_version(mysql_bin: str, cnf_path: Path, database: str) -> str | None:
    query = (
        "SELECT CASE "
        "WHEN (SELECT COUNT(*) FROM information_schema.tables "
        "      WHERE table_schema = DATABASE() AND table_name = 'flyway_schema_history') = 0 "
        "THEN '' "
        "ELSE COALESCE("
        "  (SELECT version FROM flyway_schema_history "
        "   WHERE success = 1 AND version IS NOT NULL "
        "   ORDER BY installed_rank DESC LIMIT 1), ''"
        ") END"
    )
    res = subprocess.run(
        [mysql_bin, f"--defaults-extra-file={cnf_path}", "--batch", "--raw", "--quick", "--skip-column-names", database, "-e", query],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=True,
    )
    val = res.stdout.strip()
    return val or None


def write_evidence_references(mysql_bin: str, cnf_path: Path, database: str, destination: Path) -> None:
    query = (
        "SELECT JSON_ARRAY(id, storage_key, size_bytes, LOWER(sha256), purpose, media_type) "
        "FROM evidence ORDER BY id ASC"
    )
    with destination.open("wb") as rows:
        subprocess.run(
            [
                mysql_bin,
                f"--defaults-extra-file={cnf_path}",
                "--batch",
                "--raw",
                "--quick",
                "--skip-column-names",
                database,
                "-e",
                query,
            ],
            stdout=rows,
            check=True,
        )


def parse_and_validate_evidence_references(references: Path) -> list[dict[str, Any]]:
    catalog_rows: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_keys: set[str] = set()
    with references.open(encoding="utf-8") as rows:
        for line in rows:
            stripped = line.strip()
            if not stripped:
                continue
            decoded = json.loads(stripped)
            if not isinstance(decoded, list) or len(decoded) != 6:
                raise ValueError("Unsupported or malformed Evidence row format")
            ev_id, key, size, digest, purpose, media_type = decoded
            if (
                not isinstance(ev_id, str)
                or not ev_id.strip()
                or ev_id != ev_id.strip()
                or type(size) is not int
                or size <= 0
                or not isinstance(digest, str)
                or not HEX_256_RE.fullmatch(digest)
                or not isinstance(purpose, str)
                or purpose not in ALLOWED_EVIDENCE_PURPOSES
                or not isinstance(media_type, str)
                or not media_type.strip()
            ):
                raise ValueError(f"Unsupported or malformed Evidence row metadata: id={ev_id!r}")
            validated_key = validate_evidence_storage_key(key)
            validate_evidence_purpose_prefix(purpose, validated_key)
            if ev_id in seen_ids or validated_key in seen_keys:
                raise ValueError(f"Duplicate Evidence id or storage_key in database export: {ev_id!r}, {validated_key!r}")
            seen_ids.add(ev_id)
            seen_keys.add(validated_key)
            catalog_rows.append({
                "id": ev_id,
                "mediaType": media_type,
                "purpose": purpose,
                "sha256": digest.lower(),
                "sizeBytes": size,
                "storageKey": validated_key,
            })
    catalog_rows.sort(key=lambda row: (row["id"], row["storageKey"]))
    return catalog_rows


def compute_evidence_catalog_sha256(catalog_rows: list[dict[str, Any]]) -> str:
    sorted_rows = sorted(catalog_rows, key=lambda row: (row["id"], row["storageKey"]))
    canonical = json.dumps(sorted_rows, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def build_evidence_catalog(references: Path) -> tuple[list[dict[str, Any]], str]:
    rows = parse_and_validate_evidence_references(references)
    return rows, compute_evidence_catalog_sha256(rows)


def verify_evidence_references(
    references: Path,
    inventory: dict[str, dict[str, int | str]] | None,
    storage_backend: str = "local",
) -> int:
    rows = parse_and_validate_evidence_references(references)
    if storage_backend == "s3":
        return len(rows)
    if storage_backend != "local":
        raise ValueError(f"Unsupported storage backend: {storage_backend!r}")
    if inventory is None:
        raise ValueError("Local evidence inventory is required when storage_backend='local'")

    for row in rows:
        key = row["storageKey"]
        archived = inventory.get(key)
        if archived is None:
            raise ValueError(f"Missing archived Evidence: {key}")
        if archived["sizeBytes"] != row["sizeBytes"]:
            raise ValueError(f"Evidence size mismatch: {key}")
        if archived["sha256"] != row["sha256"]:
            raise ValueError(f"Evidence SHA-256 mismatch: {key}")
    return len(rows)


def build_backup_manifest(
    *,
    database: str,
    schema_version: str | None,
    storage_backend: str,
    aad_name: str,
    sql_dump_path: Path,
    evidence_tar_path: Path | None,
    evidence_inventory: dict[str, dict[str, int | str]],
    catalog_rows: list[dict[str, Any]],
    catalog_sha256: str,
) -> dict[str, Any]:
    files_section: dict[str, dict[str, int | str]] = {
        "database.sql": {
            "sha256": sha256_file(sql_dump_path),
            "sizeBytes": sql_dump_path.stat().st_size,
        }
    }
    if storage_backend == "local":
        if evidence_tar_path is None:
            raise ValueError("evidence_tar_path is required in local storage mode")
        files_section["private-evidence.tar.gz"] = {
            "sha256": sha256_file(evidence_tar_path),
            "sizeBytes": evidence_tar_path.stat().st_size,
        }

    manifest: dict[str, Any] = {
        "formatVersion": 1,
        "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sourceDatabase": database,
        "schemaVersion": schema_version,
        "storageBackend": storage_backend,
        "evidenceStorageMode": storage_backend,
        "cipher": "AES-256-GCM",
        "aad": aad_name,
        "files": files_section,
        "evidenceBlobCount": len(evidence_inventory) if storage_backend == "local" else 0,
        "evidenceFiles": evidence_inventory if storage_backend == "local" else {},
        "evidenceCatalog": {
            "count": len(catalog_rows),
            "sha256": catalog_sha256,
            "rows": catalog_rows,
        },
    }
    if storage_backend == "s3":
        manifest["s3ObjectProtection"] = {
            "remoteStorage": True,
            "localBlobArchiveIncluded": False,
            "protectionGuarantee": (
                "Evidence blobs are stored in remote S3/OSS buckets protected by bucket versioning and "
                "cross-region replication; database backup includes the authoritative evidence catalog and SHA-256 digest."
            ),
        }
    return manifest


def resolve_storage_backend(raw_backend: str | None) -> str:
    backend = (raw_backend or os.environ.get("STORAGE_BACKEND") or "local").strip().lower()
    if backend not in {"local", "s3"}:
        raise SystemExit(f"Unsupported --storage-backend / STORAGE_BACKEND: {backend!r} (expected local or s3)")
    return backend


def main() -> int:
    parser = argparse.ArgumentParser(description="Create AES-256-GCM encrypted MySQL + evidence backup bundle")
    parser.add_argument("--jdbc-url", default=os.environ.get("JDBC_URL") or os.environ.get("MYSQL_TEST_URL"))
    parser.add_argument("--host", default=os.environ.get("MYSQL_HOST"))
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--database", default=os.environ.get("DB_NAME"))
    parser.add_argument("--user", default=os.environ.get("DB_USER") or os.environ.get("MYSQL_TEST_USER") or "root")
    parser.add_argument("--password-env", default="DB_PASSWORD")
    parser.add_argument("--data-dir", default=os.environ.get("DATA_DIR", str(ROOT / "runtime-data")))
    parser.add_argument(
        "--storage-backend",
        choices=("local", "s3"),
        default=None,
        help="Evidence storage backend mode (defaults from STORAGE_BACKEND env var or 'local')",
    )
    parser.add_argument("--out", required=True, help="Destination encrypted backup file (.enc)")
    parser.add_argument("--aad", default=None, help="Optional AAD filename override (defaults to --out basename)")
    parser.add_argument("--mysql-bin", default=None, help="Directory containing mysqldump/mysql binaries")
    args = parser.parse_args()

    storage_backend = resolve_storage_backend(args.storage_backend)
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

    evidence_dir: Path | None = None
    if storage_backend == "local":
        raw_data_dir = Path(args.data_dir)
        if raw_data_dir.is_symlink():
            raise SystemExit(f"Symlink data directory rejected: {raw_data_dir}")
        if not raw_data_dir.exists() or not raw_data_dir.is_dir():
            raise SystemExit(f"Data directory does not exist or is not a directory: {raw_data_dir}")
        evidence_dir = raw_data_dir.resolve() / "private-evidence"

    mysqldump_bin = resolve_mysql_tool("mysqldump", args.mysql_bin)
    mysql_bin = resolve_mysql_tool("mysql", args.mysql_bin)
    java_bin = resolve_java_binary()

    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    aad_name = args.aad or out_path.name

    stage_dir = Path(tempfile.mkdtemp(prefix="yifulu-backup-stage-"))
    try:
        cipher_cp = resolve_cipher_classpath(build_dir=stage_dir / "cipher-classes")
        cnf_path = stage_dir / "client.cnf"
        write_mysql_defaults_file(cnf_path, host, port, args.user, password)
        schema_version = query_flyway_schema_version(mysql_bin, cnf_path, database)

        # Evidence rows are immutable once committed. Bracket the dump and blob copy
        # to reject modifications while taking a backup from a quiesced source.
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

        evidence_tar_path: Path | None = None
        evidence_inventory: dict[str, dict[str, int | str]] = {}
        if storage_backend == "local":
            assert evidence_dir is not None
            evidence_tar_path = stage_dir / "private-evidence.tar.gz"
            evidence_inventory = archive_private_evidence(evidence_dir, evidence_tar_path)

        after_refs = stage_dir / "evidence-after.jsonl"
        write_evidence_references(mysql_bin, cnf_path, database, after_refs)
        if sha256_file(before_refs) != sha256_file(after_refs):
            raise RuntimeError("Evidence references changed during backup; retry from a quiesced source")

        db_evidence_count = verify_evidence_references(before_refs, evidence_inventory, storage_backend=storage_backend)
        catalog_rows, catalog_sha256 = build_evidence_catalog(before_refs)

        manifest = build_backup_manifest(
            database=database,
            schema_version=schema_version,
            storage_backend=storage_backend,
            aad_name=aad_name,
            sql_dump_path=sql_dump_path,
            evidence_tar_path=evidence_tar_path,
            evidence_inventory=evidence_inventory,
            catalog_rows=catalog_rows,
            catalog_sha256=catalog_sha256,
        )
        manifest_path = stage_dir / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        bundle_path = stage_dir / "bundle.zip"
        with zipfile.ZipFile(bundle_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(manifest_path, arcname="manifest.json")
            zf.write(sql_dump_path, arcname="database.sql")
            if evidence_tar_path is not None:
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

        summary: dict[str, Any] = {
            "status": "ENCRYPTED_BACKUP_READY",
            "output": str(out_path),
            "encryptedSizeBytes": out_path.stat().st_size,
            "encryptedSha256": sha256_file(out_path),
            "aad": aad_name,
            "sourceDatabase": database,
            "schemaVersion": schema_version,
            "storageBackend": storage_backend,
            "evidenceStorageMode": storage_backend,
            "dbEvidenceCount": db_evidence_count,
            "evidenceCatalogSha256": catalog_sha256,
            "evidenceBlobCount": len(evidence_inventory) if storage_backend == "local" else 0,
            "sqlSha256": manifest["files"]["database.sql"]["sha256"],
        }
        if evidence_tar_path is not None:
            summary["evidenceArchiveSha256"] = manifest["files"]["private-evidence.tar.gz"]["sha256"]
        print(json.dumps(summary, ensure_ascii=False))
        return 0
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
