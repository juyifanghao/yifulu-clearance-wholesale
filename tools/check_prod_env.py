#!/usr/bin/env python3
"""生产部署前配置与挂载自检工具（零外部依赖，严禁在 stdout/stderr 回显任何配置原值或密钥片段）。"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import os
import re
import stat
import sys
from pathlib import Path
from urllib.parse import urlsplit

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

REPO_ROOT = Path(__file__).resolve().parents[1]
DEV_HMAC_CONTEXT = b"market-pii-envelope-v1"
DEFAULT_TEST_SECRET = b"default-dev-pickup-secret-seed-00000000"
S3_MAX_OBJECT_BYTES_LIMIT = 10 * 1024 * 1024
S3_REGION_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
S3_BUCKET_RE = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")


def parse_env_file(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    for lineno, raw in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise ValueError(f"{path.name}:{lineno} invalid line (missing '=')")
        key, val = line.split("=", 1)
        key = key.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise ValueError(f"{path.name}:{lineno} invalid variable name syntax")
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        env[key] = val
    return env


def decode_key_32b(raw: str, label: str) -> bytes:
    cleaned = raw.strip()
    if re.fullmatch(r"[0-9a-fA-F]{64}", cleaned):
        raw_bytes = bytes.fromhex(cleaned)
    else:
        if "+" in cleaned or "/" in cleaned:
            if not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", cleaned):
                raise ValueError(f"{label} contains invalid standard Base64 characters")
            padded = cleaned + "=" * ((4 - len(cleaned) % 4) % 4)
            try:
                raw_bytes = base64.b64decode(padded, validate=True)
            except Exception as exc:
                raise ValueError(f"{label} is not valid standard Base64") from exc
        else:
            if not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", cleaned):
                raise ValueError(f"{label} is neither 64-char hex nor valid Base64URL")
            padded = cleaned + "=" * ((4 - len(cleaned) % 4) % 4)
            try:
                raw_bytes = base64.urlsafe_b64decode(padded)
            except Exception as exc:
                raise ValueError(f"{label} is not valid Base64URL") from exc
    if len(raw_bytes) != 32:
        raise ValueError(f"{label} must decode to 32 bytes, got {len(raw_bytes)}")
    if len(set(raw_bytes)) == 1:
        raise ValueError(f"{label} must not be trivial constant-byte material")
    return raw_bytes


def derive_dev_key(secret: bytes) -> bytes:
    return hmac.new(secret, DEV_HMAC_CONTEXT, hashlib.sha256).digest()


def check_file_outside_repo_and_mode(
    path: Path,
    errors: list[str],
    warnings: list[str],
    repo_root: Path = REPO_ROOT,
) -> None:
    resolved = path.resolve()
    try:
        resolved.relative_to(repo_root.resolve())
        warnings.append(
            f"{path.name}: located inside repository directory ({repo_root}); recommended location is /etc/yifulu/ outside repo & Docker build context"
        )
    except ValueError:
        pass
    if os.name != "nt":
        mode = stat.S_IMODE(resolved.stat().st_mode)
        if mode & 0o077:
            errors.append(f"{path.name}: insecure file permissions {oct(mode)} (must be chmod 600)")


def _is_placeholder_or_local_host(host: str) -> str | None:
    lowered = host.lower()
    if lowered == "example.com" or lowered.endswith(".example.com"):
        return "example.com"
    if lowered == "localhost" or lowered.endswith(".localhost"):
        return "localhost"
    if lowered in ("127.0.0.1", "::1"):
        return lowered
    return None


def _parse_https_url(
    raw_url: str,
    label: str,
    *,
    forbid_placeholder: bool = False,
) -> tuple[str | None, str | None]:
    trimmed = raw_url.strip()
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F or ch in ";'\"*," for ch in trimmed):
        return None, f"{label} contains forbidden whitespace, control, or unsafe characters"
    try:
        parsed = urlsplit(trimmed)
    except ValueError:
        return None, f"{label} is not a valid HTTPS URL"
    if parsed.scheme.lower() != "https":
        return None, f"{label} must use https:// in production"
    if parsed.username is not None or parsed.password is not None:
        return None, f"{label} must not embed credentials in URL"
    if parsed.query or parsed.fragment:
        return None, f"{label} must not include query string or fragment"
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return None, f"{label} must specify a valid hostname"
    try:
        port = parsed.port
    except ValueError:
        return None, f"{label} has an invalid port"
    if port is not None and (port < 1 or port > 65535):
        return None, f"{label} has an out-of-range port"
    if forbid_placeholder:
        if "replace_with_" in trimmed.lower():
            return None, f"{label} uses a placeholder domain"
        matched_host = _is_placeholder_or_local_host(host)
        if matched_host is not None:
            return None, f"{label} must not use placeholder/local domain ({matched_host})"
    origin = f"https://{host}" if port in (None, 443) else f"https://{host}:{port}"
    return origin, None


def check_mini_program_config(
    warnings: list[str],
    repo_root: Path = REPO_ROOT,
    errors: list[str] | None = None,
    strict: bool = False,
) -> None:
    target = errors if (strict and errors is not None) else warnings
    mp_config_path = repo_root / "clients" / "mini-program" / "config.js"
    if not mp_config_path.is_file():
        return
    try:
        raw = mp_config_path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        target.append(f"clients/mini-program/config.js could not be read: {exc}")
        return

    # Strip JS comments while keeping quoted string literals (such as "https://...") intact.
    stripped = re.sub(
        r"""("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')|/\*[\s\S]*?\*/|//[^\r\n]*""",
        lambda m: m.group(1) if m.group(1) is not None else "",
        raw,
    )
    match = re.search(
        r"""(?:^|[{,\s])(?:apiBase|["']apiBase["'])\s*:\s*(["'])(.*?)\1""",
        stripped,
    )
    if not match:
        return

    api_base = match.group(2).strip()
    if not api_base:
        target.append("clients/mini-program/config.js apiBase is empty; configure a production HTTPS domain")
        return

    parsed = urlsplit(api_base if "://" in api_base else f"https://{api_base}")
    if "://" in api_base and parsed.scheme.lower() != "https":
        target.append("clients/mini-program/config.js apiBase must use https:// in production")
        return

    host = (parsed.hostname or "").lower()
    lowered = api_base.lower()

    matched_reason: str | None = None
    if "replace_with_your_api_domain" in lowered:
        matched_reason = "REPLACE_WITH_YOUR_API_DOMAIN"
    else:
        matched_reason = _is_placeholder_or_local_host(host)

    if matched_reason is not None:
        target.append(
            f"clients/mini-program/config.js apiBase uses placeholder/local domain ({matched_reason}); "
            "set a valid production HTTPS domain before releasing the mini-program"
        )


def validate(
    app_env_path: Path,
    backup_env_path: Path | None,
    allow_loopback_proxy: bool = False,
    strict_mini_program: bool = False,
    repo_root: Path = REPO_ROOT,
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []

    if not app_env_path.is_file():
        return [f"App env file not found: {app_env_path}"], warnings
    check_file_outside_repo_and_mode(app_env_path, errors, warnings, repo_root=repo_root)
    try:
        app = parse_env_file(app_env_path)
    except ValueError as exc:
        return [str(exc)], warnings

    required_non_empty = [
        "JDBC_URL",
        "DB_USER",
        "DB_PASSWORD",
        "PICKUP_SECRET",
        "PII_KEYS",
        "PII_ACTIVE_KEY_ID",
        "PII_BLIND_INDEX_KEY",
        "TRUSTED_PROXY_CIDRS",
        "FUNDS_APPROVAL_REF",
        "CATEGORY_APPROVAL_REF",
    ]
    for key in required_non_empty:
        if not app.get(key, "").strip():
            errors.append(f"app env missing required non-empty variable: {key}")

    if app.get("LIVE_MODE", "true").strip().lower() != "true":
        errors.append("LIVE_MODE must be 'true' in production")
    store_backend = app.get("STORE_BACKEND", "mysql-v2").strip()
    if store_backend != "mysql-v2":
        errors.append("STORE_BACKEND must be 'mysql-v2' in production")
    if (app.get("TEST_PAYMENTS_ENABLED", "false").strip() or "false").lower() != "false":
        errors.append("TEST_PAYMENTS_ENABLED must be 'false' in production")
    if (app.get("WECHAT_PAY_SIMULATOR_ENABLED", "false").strip() or "false").lower() != "false":
        errors.append("WECHAT_PAY_SIMULATOR_ENABLED must be 'false' in production")
    if (app.get("WECHAT_SHIPPING_SIMULATOR_ENABLED", "false").strip() or "false").lower() != "false":
        errors.append("WECHAT_SHIPPING_SIMULATOR_ENABLED must be 'false' in production")
    if (app.get("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED", "false").strip() or "false").lower() != "false":
        errors.append("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED must be 'false' in production")
    if (app.get("LOGISTICS_TRACKING_PROVIDER", "NONE").strip() or "NONE").upper() == "SIMULATOR":
        errors.append("LOGISTICS_TRACKING_PROVIDER must NOT be 'SIMULATOR' in production")
    if (app.get("WAYBILL_PROVIDER", "NONE").strip() or "NONE").upper() == "SIMULATOR":
        errors.append("WAYBILL_PROVIDER must NOT be 'SIMULATOR' in production")
    if app.get("BACKUP_ENCRYPTION_KEY", "").strip():
        errors.append("BACKUP_ENCRYPTION_KEY must NOT be present in online app env (store only in separate backup env)")

    storage_backend = (app.get("STORAGE_BACKEND", "local").strip() or "local").lower()
    if storage_backend not in ("local", "s3"):
        errors.append("STORAGE_BACKEND must be 'local' or 's3'")
    elif storage_backend == "s3":
        for skey in (
            "S3_ENDPOINT",
            "S3_REGION",
            "S3_ACCESS_KEY_ID",
            "S3_SECRET_ACCESS_KEY",
            "S3_PUBLIC_BUCKET",
            "S3_PRIVATE_BUCKET",
        ):
            if not app.get(skey, "").strip():
                errors.append(f"app env missing required S3 variable when STORAGE_BACKEND=s3: {skey}")
        s3_endpoint = app.get("S3_ENDPOINT", "").strip()
        if s3_endpoint:
            _, endpoint_err = _parse_https_url(s3_endpoint, "S3_ENDPOINT", forbid_placeholder=True)
            if endpoint_err:
                errors.append(endpoint_err)
        s3_region = app.get("S3_REGION", "").strip()
        if s3_region and not S3_REGION_RE.fullmatch(s3_region):
            errors.append("S3_REGION has invalid format (expected lowercase alphanumeric/hyphen region id)")
        pub_bucket = app.get("S3_PUBLIC_BUCKET", "").strip()
        priv_bucket = app.get("S3_PRIVATE_BUCKET", "").strip()
        if pub_bucket and (not S3_BUCKET_RE.fullmatch(pub_bucket) or ".." in pub_bucket):
            errors.append("S3_PUBLIC_BUCKET does not meet S3 bucket naming rules")
        if priv_bucket and (not S3_BUCKET_RE.fullmatch(priv_bucket) or ".." in priv_bucket):
            errors.append("S3_PRIVATE_BUCKET does not meet S3 bucket naming rules")
        if pub_bucket and priv_bucket and pub_bucket.lower() == priv_bucket.lower():
            errors.append("S3_PUBLIC_BUCKET and S3_PRIVATE_BUCKET must be distinct buckets")

    raw_presign_ttl = app.get("S3_MAX_PRESIGN_TTL_SECONDS", "").strip()
    if raw_presign_ttl:
        try:
            presign_ttl = int(raw_presign_ttl)
        except ValueError:
            errors.append("S3_MAX_PRESIGN_TTL_SECONDS must be an integer between 1 and 60")
        else:
            if presign_ttl < 1 or presign_ttl > 60:
                errors.append("S3_MAX_PRESIGN_TTL_SECONDS must be between 1 and 60")

    raw_max_bytes = app.get("S3_MAX_OBJECT_BYTES", "").strip()
    if raw_max_bytes:
        try:
            max_object_bytes = int(raw_max_bytes)
        except ValueError:
            errors.append("S3_MAX_OBJECT_BYTES must be a positive integer <= 10485760")
        else:
            if max_object_bytes <= 0 or max_object_bytes > S3_MAX_OBJECT_BYTES_LIMIT:
                errors.append("S3_MAX_OBJECT_BYTES must be a positive integer <= 10485760")

    raw_path_style = app.get("S3_PATH_STYLE_ACCESS", "").strip()
    if raw_path_style and raw_path_style.lower() not in ("true", "false"):
        errors.append("S3_PATH_STYLE_ACCESS must be 'true' or 'false'")

    raw_webp_query = app.get("S3_WEBP_TRANSFORM_QUERY", "").strip()
    if raw_webp_query:
        if raw_webp_query.startswith(("?", "#")):
            errors.append("S3_WEBP_TRANSFORM_QUERY must not start with '?' or '#'")
        elif any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F for ch in raw_webp_query):
            errors.append("S3_WEBP_TRANSFORM_QUERY must not contain whitespace or control characters")

    cdn_origins: dict[str, str] = {}
    for cdn_key in ("S3_PUBLIC_CDN_BASE_URL", "CDN_PUBLIC_ORIGIN", "S3_PUBLIC_BASE_URL"):
        raw_cdn = app.get(cdn_key, "").strip()
        if raw_cdn:
            cdn_origin, cdn_err = _parse_https_url(raw_cdn, cdn_key, forbid_placeholder=True)
            if cdn_err:
                errors.append(cdn_err)
            elif cdn_origin is not None:
                cdn_origins[cdn_key] = cdn_origin
    if (
        "S3_PUBLIC_CDN_BASE_URL" in cdn_origins
        and "CDN_PUBLIC_ORIGIN" in cdn_origins
        and cdn_origins["S3_PUBLIC_CDN_BASE_URL"] != cdn_origins["CDN_PUBLIC_ORIGIN"]
    ):
        warnings.append(
            "S3_PUBLIC_CDN_BASE_URL and CDN_PUBLIC_ORIGIN resolve to different origins; "
            "BrowserSecurityFilter adds both to CSP img-src while RelationalEngineFactory prefers S3_PUBLIC_CDN_BASE_URL"
        )

    pickup_secret = app.get("PICKUP_SECRET", "")
    if len(pickup_secret) < 32:
        errors.append("PICKUP_SECRET must be >= 32 characters")

    # Match compose.prod.yaml ${BOOTSTRAP_ADMIN_LOGIN-market_admin} (omitted defaults to market_admin; explicit empty disables)
    boot_login = app.get("BOOTSTRAP_ADMIN_LOGIN", "market_admin").strip()
    boot_pwd = app.get("BOOTSTRAP_ADMIN_PASSWORD", "")
    if boot_login and len(boot_pwd) < 12:
        errors.append(
            "BOOTSTRAP_ADMIN_PASSWORD must be >= 12 chars when BOOTSTRAP_ADMIN_LOGIN is enabled (set BOOTSTRAP_ADMIN_LOGIN= empty to disable post-bootstrap)"
        )

    forbidden_dev_keys = {derive_dev_key(DEFAULT_TEST_SECRET)}
    if pickup_secret:
        forbidden_dev_keys.add(derive_dev_key(pickup_secret.encode("utf-8")))

    pii_decoded: dict[str, bytes] = {}
    raw_pii = app.get("PII_KEYS", "").strip()
    if raw_pii:
        for idx, entry in enumerate(raw_pii.split(","), start=1):
            item = entry.strip()
            if ":" not in item:
                errors.append(f"PII_KEYS entry #{idx} malformed (expected <kid>:<key>)")
                continue
            kid, kmat = item.split(":", 1)
            kid = kid.strip()
            if kid == "dev-derived" or not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", kid):
                errors.append(
                    f"PII_KEYS entry #{idx} has invalid key id (must match [A-Za-z0-9._-]{{1,64}} and must not be 'dev-derived')"
                )
                continue
            if kid in pii_decoded:
                errors.append(f"PII_KEYS contains duplicate key id at entry #{idx}")
                continue
            try:
                decoded = decode_key_32b(kmat, f"PII_KEYS entry #{idx}")
                if decoded in forbidden_dev_keys:
                    errors.append(f"PII_KEYS entry #{idx} matches dev-derived HMAC key material (forbidden in LIVE_MODE)")
                    continue
                pii_decoded[kid] = decoded
            except ValueError as exc:
                errors.append(str(exc))
        active_kid = app.get("PII_ACTIVE_KEY_ID", "").strip()
        if active_kid:
            if active_kid == "dev-derived" or not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", active_kid):
                errors.append("PII_ACTIVE_KEY_ID has invalid format (expected key id matching [A-Za-z0-9._-]{1,64}, not raw key)")
            elif active_kid not in pii_decoded:
                errors.append("PII_ACTIVE_KEY_ID does not match any key id configured in PII_KEYS")

    blind_index_key: bytes | None = None
    raw_bidx = app.get("PII_BLIND_INDEX_KEY", "").strip()
    if raw_bidx:
        try:
            bidx_decoded = decode_key_32b(raw_bidx, "PII_BLIND_INDEX_KEY")
            v2_dev_bidx = hashlib.sha256(f"yfl-v2-blind-index:{pickup_secret}".encode("utf-8")).digest()
            if bidx_decoded in forbidden_dev_keys or (pickup_secret and bidx_decoded == v2_dev_bidx):
                errors.append("PII_BLIND_INDEX_KEY matches dev-derived key material (forbidden in LIVE_MODE)")
            elif any(bidx_decoded == pkey for pkey in pii_decoded.values()):
                errors.append("PII_BLIND_INDEX_KEY must not reuse any key in PII_KEYS")
            else:
                blind_index_key = bidx_decoded
        except ValueError as exc:
            errors.append(str(exc))

    if (app.get("PII_ALLOW_PLAINTEXT_READ", "false").strip() or "false").lower() != "false":
        warnings.append(
            "PII_ALLOW_PLAINTEXT_READ is not 'false'; ensure legacy rows are rotated via /api/admin/reencrypt-pii and flip back to 'false' before opening traffic"
        )

    proxy_cidrs = app.get("TRUSTED_PROXY_CIDRS", "").strip()
    loopback_tokens = {"127.0.0.1", "127.0.0.1/32", "::1", "::1/128"}
    cidr_items = [c.strip() for c in proxy_cidrs.split(",") if c.strip()]
    if cidr_items and all(c in loopback_tokens for c in cidr_items):
        loopback_msg = (
            "TRUSTED_PROXY_CIDRS is loopback-only, which breaks client IP resolution under compose.prod.yaml "
            "Docker bridge NAT (gateway 172.30.0.1/32); set 172.30.0.1/32 (or proxy container CIDR), "
            "or pass --allow-loopback-proxy when running with network_mode: host / bare-metal"
        )
        if allow_loopback_proxy:
            warnings.append(loopback_msg)
        else:
            errors.append(loopback_msg)

    if app.get("BANK_TRANSFER_ENABLED", "false").lower() == "true":
        for bkey in ("BANK_ACCOUNT_NAME", "BANK_OPEN_BRANCH", "BANK_ACCOUNT_NO"):
            if not app.get(bkey, "").strip():
                errors.append(f"{bkey} must be set when BANK_TRANSFER_ENABLED=true")

    wechat_accounts_file = app.get("WECHAT_PAY_ACCOUNTS_FILE", "").strip()
    if app.get("WECHAT_PAY_ENABLED", "false").strip().lower() == "true":
        if not app.get("WECHAT_APP_ID", "").strip():
            errors.append("WECHAT_APP_ID must be set when WECHAT_PAY_ENABLED=true")
        if not wechat_accounts_file:
            errors.append("WECHAT_PAY_ACCOUNTS_FILE must be set when WECHAT_PAY_ENABLED=true")
        if not (app.get("WX_MERCHANT_API_V3_KEY", "").strip() or app.get("WECHAT_API_V3_KEY", "").strip()):
            errors.append("WX_MERCHANT_API_V3_KEY or WECHAT_API_V3_KEY must be set when WECHAT_PAY_ENABLED=true")
    if wechat_accounts_file:
        warnings.append(
            "WECHAT_PAY_ACCOUNTS_FILE is configured; ensure the host secrets directory is mounted read-only "
            "as /run/secrets:ro in compose.prod.yaml"
        )

    redis_enabled_raw = (app.get("REDIS_ENABLED", "false").strip() or "false").lower()
    if redis_enabled_raw not in ("true", "false"):
        errors.append("REDIS_ENABLED must be 'true' or 'false'")
    elif redis_enabled_raw == "true":
        redis_host = app.get("REDIS_HOST", "").strip()
        if not redis_host:
            errors.append("REDIS_HOST must be set when REDIS_ENABLED=true")
        else:
            if not re.fullmatch(r"[A-Za-z0-9._:\[\]-]{1,255}", redis_host):
                errors.append("REDIS_HOST contains invalid characters")
            else:
                local_hit = _is_placeholder_or_local_host(redis_host.strip("[]"))
                if local_hit is not None:
                    errors.append(
                        f"REDIS_HOST must not point to local or placeholder host ({local_hit}) in production"
                    )
        if not app.get("REDIS_PASSWORD", "").strip():
            errors.append("REDIS_PASSWORD must be set when REDIS_ENABLED=true in production")
        redis_port_raw = app.get("REDIS_PORT", "6379").strip() or "6379"
        if not redis_port_raw.isdigit() or not (1 <= int(redis_port_raw) <= 65535):
            errors.append("REDIS_PORT must be an integer between 1 and 65535")
        redis_db_raw = app.get("REDIS_DATABASE", "0").strip() or "0"
        if not redis_db_raw.isdigit() or not (0 <= int(redis_db_raw) <= 15):
            errors.append("REDIS_DATABASE must be an integer between 0 and 15")
        redis_timeout_raw = app.get("REDIS_TIMEOUT_MS", "300").strip() or "300"
        if not redis_timeout_raw.isdigit() or not (50 <= int(redis_timeout_raw) <= 10000):
            errors.append("REDIS_TIMEOUT_MS must be an integer between 50 and 10000")
        redis_pool_raw = app.get("REDIS_POOL_MAX", "16").strip() or "16"
        if not redis_pool_raw.isdigit() or not (2 <= int(redis_pool_raw) <= 256):
            errors.append("REDIS_POOL_MAX must be an integer between 2 and 256")
        redis_prefix = app.get("REDIS_KEY_PREFIX", "yifulu:prod:").strip() or "yifulu:prod:"
        if not re.fullmatch(r"[A-Za-z0-9._:-]{1,64}", redis_prefix):
            errors.append("REDIS_KEY_PREFIX must match [A-Za-z0-9._:-]{1,64}")
        redis_ssl_raw = (app.get("REDIS_SSL", "true").strip() or "true").lower()
        if redis_ssl_raw not in ("true", "false"):
            errors.append("REDIS_SSL must be 'true' or 'false'")
        elif redis_ssl_raw != "true":
            warnings.append(
                "REDIS_SSL is not 'true'; enable TLS when connecting to managed cloud Redis across networks"
            )

    if backup_env_path is not None:
        if not backup_env_path.is_file():
            errors.append(f"Backup env file not found: {backup_env_path}")
        else:
            if backup_env_path.resolve() == app_env_path.resolve():
                errors.append("--backup-env must be a physically separate file from --app-env")
            check_file_outside_repo_and_mode(backup_env_path, errors, warnings, repo_root=repo_root)
            try:
                benv = parse_env_file(backup_env_path)
            except ValueError as exc:
                errors.append(str(exc))
                return errors, warnings
            bkey_raw = benv.get("BACKUP_ENCRYPTION_KEY", "").strip()
            if not bkey_raw:
                errors.append("backup env missing BACKUP_ENCRYPTION_KEY")
            else:
                try:
                    bkey = decode_key_32b(bkey_raw, "BACKUP_ENCRYPTION_KEY")
                    if bkey in forbidden_dev_keys:
                        errors.append("BACKUP_ENCRYPTION_KEY matches dev-derived HMAC key material")
                    for pkey in pii_decoded.values():
                        if bkey == pkey:
                            errors.append("BACKUP_ENCRYPTION_KEY must not reuse any key in PII_KEYS")
                            break
                    if blind_index_key is not None and bkey == blind_index_key:
                        errors.append("BACKUP_ENCRYPTION_KEY must not reuse PII_BLIND_INDEX_KEY")
                except ValueError as exc:
                    errors.append(str(exc))
            for rkey in ("RESTORE_VERIFY_JDBC_URL", "RESTORE_VERIFY_USER", "RESTORE_VERIFY_PASSWORD"):
                if not benv.get(rkey, "").strip():
                    errors.append(f"backup env missing {rkey}")
            if not benv.get("DATA_DIR", "").strip():
                warnings.append("backup env missing DATA_DIR (set to match compose.prod.yaml RUNTIME_DATA_DIR)")
            if (benv.get("PII_ALLOW_PLAINTEXT_READ", "false").strip() or "false").lower() != "false":
                warnings.append("backup env PII_ALLOW_PLAINTEXT_READ is not 'false'")

    check_mini_program_config(warnings, repo_root=repo_root, errors=errors, strict=strict_mini_program)

    return errors, warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate production app & backup env files without printing secrets")
    parser.add_argument("--app-env", required=True, type=Path, help="Path to production app env file (e.g. /etc/yifulu/app.env)")
    parser.add_argument("--backup-env", default=None, type=Path, help="Optional path to separate off-host backup env file (e.g. /etc/yifulu/backup.env)")
    parser.add_argument(
        "--allow-loopback-proxy",
        action="store_true",
        help="Explicitly acknowledge host-network / bare-metal reverse proxy when TRUSTED_PROXY_CIDRS is 127.0.0.1/32",
    )
    parser.add_argument(
        "--strict-mini-program",
        action="store_true",
        help="Fail with error instead of warning if clients/mini-program/config.js apiBase is empty, local, or placeholder",
    )
    args = parser.parse_args()

    errors, warnings = validate(
        args.app_env,
        args.backup_env,
        allow_loopback_proxy=args.allow_loopback_proxy,
        strict_mini_program=args.strict_mini_program,
    )
    for w in warnings:
        print(f"[WARN] {w}")
    for err in errors:
        print(f"[FAIL] {err}", file=sys.stderr)
    if errors:
        return 1
    print(f"[PASS] Production configuration validated (warnings={len(warnings)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
