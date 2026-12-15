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


def check_file_outside_repo_and_mode(path: Path, errors: list[str], warnings: list[str]) -> None:
    resolved = path.resolve()
    try:
        resolved.relative_to(REPO_ROOT.resolve())
        warnings.append(
            f"{path.name}: located inside repository directory ({REPO_ROOT}); recommended location is /etc/yifulu/ outside repo & Docker build context"
        )
    except ValueError:
        pass
    if os.name != "nt":
        mode = stat.S_IMODE(resolved.stat().st_mode)
        if mode & 0o077:
            errors.append(f"{path.name}: insecure file permissions {oct(mode)} (must be chmod 600)")


def check_mini_program_config(warnings: list[str], repo_root: Path = REPO_ROOT) -> None:
    mp_config_path = repo_root / "clients" / "mini-program" / "config.js"
    if not mp_config_path.is_file():
        return
    try:
        raw = mp_config_path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        warnings.append(f"clients/mini-program/config.js could not be read: {exc}")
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
        warnings.append("clients/mini-program/config.js apiBase is empty; configure a production HTTPS domain")
        return

    parsed = urlsplit(api_base if "://" in api_base else f"https://{api_base}")
    host = (parsed.hostname or "").lower()
    lowered = api_base.lower()

    matched_reason: str | None = None
    if "replace_with_your_api_domain" in lowered:
        matched_reason = "REPLACE_WITH_YOUR_API_DOMAIN"
    elif host == "example.com" or host.endswith(".example.com"):
        matched_reason = "example.com"
    elif host == "localhost" or host.endswith(".localhost"):
        matched_reason = "localhost"
    elif host == "127.0.0.1":
        matched_reason = "127.0.0.1"

    if matched_reason is not None:
        warnings.append(
            f"clients/mini-program/config.js apiBase uses placeholder/local domain ({matched_reason}); "
            "set a valid production HTTPS domain before releasing the mini-program"
        )


def validate(
    app_env_path: Path,
    backup_env_path: Path | None,
    allow_loopback_proxy: bool = False,
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []

    if not app_env_path.is_file():
        return [f"App env file not found: {app_env_path}"], warnings
    check_file_outside_repo_and_mode(app_env_path, errors, warnings)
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

    if app.get("LIVE_MODE", "true").lower() != "true":
        errors.append("LIVE_MODE must be 'true' in production")
    store_backend = app.get("STORE_BACKEND", "mysql-v2").strip()
    if store_backend != "mysql-v2":
        errors.append("STORE_BACKEND must be 'mysql-v2' in production")
    if app.get("TEST_PAYMENTS_ENABLED", "false").lower() != "false":
        errors.append("TEST_PAYMENTS_ENABLED must be 'false' in production")
    if app.get("WECHAT_PAY_SIMULATOR_ENABLED", "false").lower() != "false":
        errors.append("WECHAT_PAY_SIMULATOR_ENABLED must be 'false' in production")
    if app.get("BACKUP_ENCRYPTION_KEY", "").strip():
        errors.append("BACKUP_ENCRYPTION_KEY must NOT be present in online app env (store only in separate backup env)")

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

    if app.get("PII_ALLOW_PLAINTEXT_READ", "false").lower() != "false":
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

    if app.get("WECHAT_PAY_ENABLED", "false").lower() == "true":
        if not app.get("WECHAT_PAY_ACCOUNTS_FILE", "").strip():
            errors.append("WECHAT_PAY_ACCOUNTS_FILE must be set when WECHAT_PAY_ENABLED=true")
        if not (app.get("WX_MERCHANT_API_V3_KEY", "").strip() or app.get("WECHAT_API_V3_KEY", "").strip()):
            errors.append("WX_MERCHANT_API_V3_KEY or WECHAT_API_V3_KEY must be set when WECHAT_PAY_ENABLED=true")

    if backup_env_path is not None:
        if not backup_env_path.is_file():
            errors.append(f"Backup env file not found: {backup_env_path}")
        else:
            if backup_env_path.resolve() == app_env_path.resolve():
                errors.append("--backup-env must be a physically separate file from --app-env")
            check_file_outside_repo_and_mode(backup_env_path, errors, warnings)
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
            if benv.get("PII_ALLOW_PLAINTEXT_READ", "false").lower() != "false":
                warnings.append("backup env PII_ALLOW_PLAINTEXT_READ is not 'false'")

    check_mini_program_config(warnings)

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
    args = parser.parse_args()

    errors, warnings = validate(args.app_env, args.backup_env, allow_loopback_proxy=args.allow_loopback_proxy)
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
