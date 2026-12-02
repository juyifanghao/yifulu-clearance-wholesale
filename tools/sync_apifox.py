#!/usr/bin/env python3
"""Sync docs/api/openapi.json to Apifox via the official Apifox Open API (2024-03-28).

Uses Python standard library only so CI sync runs in seconds without extra dependencies.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OPENAPI = ROOT / "docs/api/openapi.json"
DEFAULT_API_BASE = "https://api.apifox.com"
DEFAULT_API_VERSION = "2024-03-28"
HTTP_METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}
PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def redact(text: str, secret: str) -> str:
    if not secret:
        return text
    return text.replace(secret, "***REDACTED***")


def assert_no_ref_siblings(node: Any, where: str = "openapi") -> None:
    if isinstance(node, dict):
        if "$ref" in node and set(node.keys()) != {"$ref"}:
            siblings = sorted(k for k in node.keys() if k != "$ref")
            raise ValueError(f"{where}: OpenAPI 3.0.3 $ref must not have sibling keys {siblings}")
        for k, v in node.items():
            assert_no_ref_siblings(v, f"{where}.{k}")
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            assert_no_ref_siblings(item, f"{where}[{idx}]")


def load_and_validate_spec(spec_path: Path) -> tuple[str, dict[str, int]]:
    if not spec_path.is_file():
        raise ValueError(f"OpenAPI spec not found: {spec_path}")
    raw_text = spec_path.read_text(encoding="utf-8")
    try:
        doc = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ValueError(f"OpenAPI spec is not valid JSON: {exc}") from exc
    if not isinstance(doc, dict):
        raise ValueError("OpenAPI spec root must be a JSON object")

    version = str(doc.get("openapi", ""))
    if not version.startswith("3.0."):
        raise ValueError(f"Expected OpenAPI 3.0.x spec, got {version!r}")

    paths = doc.get("paths")
    if not isinstance(paths, dict) or not paths:
        raise ValueError("OpenAPI spec has no paths")

    op_count = 0
    folders: set[str] = set()
    for path_key, path_item in paths.items():
        if not isinstance(path_item, dict):
            continue
        for method, op in path_item.items():
            if method.lower() not in HTTP_METHODS or not isinstance(op, dict):
                continue
            op_count += 1
            summary = str(op.get("summary") or "").strip()
            folder = str(op.get("x-apifox-folder") or "").strip()
            if not summary:
                raise ValueError(f"{method.upper()} {path_key}: missing non-empty summary")
            if not folder:
                raise ValueError(f"{method.upper()} {path_key}: missing non-empty x-apifox-folder")
            folders.add(folder)

    if op_count == 0:
        raise ValueError("OpenAPI spec contains zero HTTP operations")

    assert_no_ref_siblings(doc)
    schemas = doc.get("components", {}).get("schemas", {})
    schema_count = len(schemas) if isinstance(schemas, dict) else 0
    return raw_text, {
        "paths": len(paths),
        "operations": op_count,
        "folders": len(folders),
        "schemas": schema_count,
    }


def validate_api_base(api_base: str) -> str:
    cleaned = api_base.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme == "https" and parsed.netloc:
        return cleaned
    if parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost"}:
        return cleaned
    raise ValueError(
        f"APIFOX_API_BASE must use https:// (got {api_base!r}); plain http:// is only allowed for localhost/127.0.0.1"
    )


def validate_project_id(project_id: str) -> str:
    cleaned = project_id.strip()
    if not PROJECT_ID_RE.fullmatch(cleaned):
        raise ValueError(
            "APIFOX_PROJECT_ID must contain only 1-64 alphanumeric, '_' or '-' characters"
        )
    return cleaned


def build_payload(raw_spec: str, delete_unmatched: bool = False) -> dict[str, Any]:
    return {
        "input": raw_spec,
        "options": {
            "endpointOverwriteBehavior": "OVERWRITE_EXISTING",
            "schemaOverwriteBehavior": "OVERWRITE_EXISTING",
            "updateFolderOfChangedEndpoint": True,
            "prependBasePath": False,
            "deleteUnmatchedResources": bool(delete_unmatched),
        },
    }


def append_step_summary(summary_file: str | None, markdown: str) -> None:
    if not summary_file:
        return
    p = Path(summary_file)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8", newline="\n") as fh:
        fh.write(markdown.rstrip() + "\n\n")


def extract_counters(resp_json: Any) -> dict[str, Any]:
    if not isinstance(resp_json, dict):
        return {}
    data = resp_json.get("data")
    if isinstance(data, dict) and isinstance(data.get("counters"), dict):
        return data["counters"]
    if isinstance(resp_json.get("counters"), dict):
        return resp_json["counters"]
    return {}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Push docs/api/openapi.json to Apifox Open API.")
    parser.add_argument("--spec", default=str(DEFAULT_OPENAPI), help="Path to openapi.json")
    parser.add_argument("--dry-run", action="store_true", help="Validate spec & payload without calling Apifox API")
    parser.add_argument(
        "--delete-unmatched",
        action="store_true",
        help="Set options.deleteUnmatchedResources=true (off by default to protect manual team docs)",
    )
    parser.add_argument(
        "--allow-missing-credentials",
        action="store_true",
        help="Exit 0 with clear setup notice when APIFOX_ACCESS_TOKEN/APIFOX_PROJECT_ID are not set yet (for push CI)",
    )
    parser.add_argument("--timeout", type=int, default=60, help="HTTP request timeout in seconds")
    parser.add_argument("--summary-file", default=os.environ.get("GITHUB_STEP_SUMMARY", ""), help="Optional Markdown summary output file")
    args = parser.parse_args(argv)

    try:
        raw_spec, stats = load_and_validate_spec(Path(args.spec))
        api_base = validate_api_base(os.environ.get("APIFOX_API_BASE") or DEFAULT_API_BASE)
    except ValueError as exc:
        print(f"APIFOX_SYNC_ERROR: {exc}", file=sys.stderr)
        return 1

    api_version = (os.environ.get("APIFOX_API_VERSION") or DEFAULT_API_VERSION).strip()
    token = (os.environ.get("APIFOX_ACCESS_TOKEN") or "").strip()
    project_id_raw = (os.environ.get("APIFOX_PROJECT_ID") or "").strip()
    payload = build_payload(raw_spec, delete_unmatched=args.delete_unmatched)

    if args.dry_run:
        target = f"{api_base}/v1/projects/{project_id_raw or '<APIFOX_PROJECT_ID>'}/import-openapi?locale=zh-CN"
        out = {
            "mode": "dry-run",
            "target": target,
            "apiVersion": api_version,
            "specStats": stats,
            "options": payload["options"],
            "payloadBytes": len(json.dumps(payload, ensure_ascii=False).encode("utf-8")),
        }
        print("APIFOX_SYNC_DRY_RUN " + json.dumps(out, ensure_ascii=False))
        append_step_summary(
            args.summary_file,
            "### Apifox OpenAPI Sync (Dry Run)\n\n"
            f"- Spec validated: **{stats['operations']}** operations / **{stats['folders']}** folders / **{stats['schemas']}** schemas\n"
            f"- Target: `{target}` (`X-Apifox-Api-Version: {api_version}`)\n"
            f"- `deleteUnmatchedResources`: `{payload['options']['deleteUnmatchedResources']}`",
        )
        return 0

    missing = [
        name
        for name, val in (
            ("APIFOX_ACCESS_TOKEN", token),
            ("APIFOX_PROJECT_ID", project_id_raw),
        )
        if not val
    ]
    if missing:
        if args.allow_missing_credentials and len(missing) == 2:
            print("APIFOX_SYNC_SKIPPED " + json.dumps({"missing": missing, "specStats": stats}, ensure_ascii=False))
            append_step_summary(
                args.summary_file,
                "### Apifox OpenAPI Sync (Skipped — Secrets Not Configured)\n\n"
                f"- OpenAPI spec passed structural check (**{stats['operations']}** ops, **{stats['folders']}** folders, **{stats['schemas']}** schemas).\n"
                f"- Missing Secrets: `{'`, `'.join(missing)}`.\n"
                "- Configure both under **Repository Settings → Secrets and variables → Actions**, then click **Run workflow** once to trigger the initial sync.",
            )
            return 0
        if len(missing) == 1:
            msg = (
                f"Partially configured Apifox credentials (missing {', '.join(missing)}). "
                "Configure both APIFOX_ACCESS_TOKEN and APIFOX_PROJECT_ID, or remove both to keep auto-sync disabled."
            )
        else:
            msg = (
                f"Missing required GitHub Secrets / env vars: {', '.join(missing)}. "
                "Configure them under Settings -> Secrets and variables -> Actions to enable live Apifox auto-sync."
            )
        print(f"APIFOX_SYNC_ERROR: {msg}", file=sys.stderr)
        return 2

    try:
        project_id = validate_project_id(project_id_raw)
    except ValueError as exc:
        print(f"APIFOX_SYNC_ERROR: {exc}", file=sys.stderr)
        return 2

    url = f"{api_base}/v1/projects/{project_id}/import-openapi?locale=zh-CN"
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = Request(
        url,
        data=body_bytes,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Apifox-Api-Version": api_version,
            "Content-Type": "application/json",
            "User-Agent": "yifulu-apifox-sync/1.0",
        },
    )

    try:
        with urlopen(req, timeout=args.timeout) as resp:
            status_code = resp.status
            resp_text = resp.read().decode("utf-8", errors="replace")
    except HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:1000]
        except Exception:
            pass
        print(
            f"APIFOX_SYNC_ERROR: HTTP {exc.code} from Apifox API: {redact(err_body, token)}",
            file=sys.stderr,
        )
        return 1
    except URLError as exc:
        print(f"APIFOX_SYNC_ERROR: network error calling Apifox API: {redact(str(exc.reason), token)}", file=sys.stderr)
        return 1

    if status_code < 200 or status_code >= 300:
        print(
            f"APIFOX_SYNC_ERROR: unexpected HTTP {status_code}: {redact(resp_text[:1000], token)}",
            file=sys.stderr,
        )
        return 1

    try:
        resp_json = json.loads(resp_text) if resp_text.strip() else {}
    except json.JSONDecodeError as exc:
        print(
            f"APIFOX_SYNC_ERROR: Apifox API returned non-JSON response: {exc} ({redact(resp_text[:300], token)})",
            file=sys.stderr,
        )
        return 1

    errors = resp_json.get("errors") if isinstance(resp_json, dict) else None
    data_errors = resp_json.get("data", {}).get("errors") if isinstance(resp_json, dict) and isinstance(resp_json.get("data"), dict) else None
    all_errors = [e for e in ((errors or []) + (data_errors or [])) if e]
    counters = extract_counters(resp_json)
    failed_counts = {
        k: int(counters.get(k) or 0)
        for k in ("endpointFailed", "endpointFolderFailed", "schemaFailed", "securitySchemeFailed")
        if int(counters.get(k) or 0) > 0
    }
    if all_errors or failed_counts:
        detail = redact(json.dumps({"counters": counters, "errors": all_errors}, ensure_ascii=False), token)
        print(f"APIFOX_SYNC_ERROR: Apifox reported import failures: {detail}", file=sys.stderr)
        return 1

    result = {
        "status": status_code,
        "projectId": project_id,
        "apiBase": api_base,
        "apiVersion": api_version,
        "specStats": stats,
        "options": payload["options"],
        "counters": counters,
    }
    print("APIFOX_SYNC_OK " + json.dumps(result, ensure_ascii=False))
    append_step_summary(
        args.summary_file,
        "### Apifox OpenAPI Sync Succeeded\n\n"
        f"- Project ID: `{project_id}` (`{api_base}`)\n"
        f"- Spec pushed: **{stats['operations']}** operations / **{stats['folders']}** folders / **{stats['schemas']}** schemas\n"
        f"- Apifox counters: `{json.dumps(counters, ensure_ascii=False)}`",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
