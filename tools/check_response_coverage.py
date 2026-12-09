"""Check the reviewed HTTP coverage ledger against the checkout and optional Surefire evidence."""
import argparse
import csv
import json
import re
import subprocess
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIMENSIONS = ("first", "replay", "cross_role", "cross_merchant", "revoked")
QUERY = "/api/query"
DETAIL = "/api/resources/{view}/{id}"


def require(condition, message):
    if not condition:
        raise ValueError(message)


# Reviewed exceptions are scoped to the operation and dimension. A new operation defaults to needing evidence.
PUBLIC = {"/api/catalog", "/api/catalog/{listingId}", "/api/categories", "/api/health",
          "/api/media/{listingId}/{evidenceId}", "/api/shops/{merchantId}", "/api/shops/{merchantId}/logo"}
ISSUE_SESSION = {"/api/auth/login", "/api/auth/register", "/api/auth/wechat"}
PROVIDER = {"/api/supplier-api/shipments", "/api/wechat/notify/{accountKey}"}
DELETE_ACCOUNT = "/api/commands/identity.deleteAccount"
# 已退役历史兼容命令一律 422 闭环拒绝且不落命令回执，不存在重放语义
RETIRED_LEGACY_NO_RECEIPT = "Retired legacy command fails closed with 422 and creates no command receipt."
POST_WITHOUT_REPLAY = {
    "/api/admin/reencrypt-pii": "Each batch selects current pending records and has no receipt.",
    "/api/admin/run-jobs": "Each invocation runs the currently eligible jobs.",
    "/api/auth/login": "Each successful login creates a new session.",
    "/api/auth/logout": "Logout consumes the current session; reuse requires authentication and returns 401.",
    "/api/auth/register": "Creates a new account and session; there is no command receipt.",
    "/api/auth/wechat": "Code exchange issues a session and has no keyed result.",
    "/api/commands/aftersales.attributeRefundSource": RETIRED_LEGACY_NO_RECEIPT,
    "/api/commands/inventory.recordLegacyStocktake": RETIRED_LEGACY_NO_RECEIPT,
    "/api/commands/inventory.verifyLegacyFulfillment": RETIRED_LEGACY_NO_RECEIPT,
    "/api/commands/inventory.verifyLegacyRestockUnit": RETIRED_LEGACY_NO_RECEIPT,
    "/api/commands/shipment.attributeHistoricalRefund": RETIRED_LEGACY_NO_RECEIPT,
    "/api/pickup-code/lookup": "Lookup previews an eligible shipment; no redemption or command receipt.",
    "/api/suppliers/{supplierId}/api-key": "Issuance rotates the current supplier credential.",
    "/api/wechat/close": "Requires current CLOSING state and verifies current provider state; no original result receipt.",
    "/api/wechat/prepay": "Provider prepay parameters are requested anew; no stored HTTP command receipt.",
    "/api/wechat/query": "Fetches and applies current provider facts; no stored original HTTP result.",
    "/api/wechat/refund": "Terminal state can be returned on repeat; no idempotency-key or command receipt on this operation.",
    "/api/wechat/simulator/pay": "Duplicate simulated outcome is tested as a provider fact; no keyed application receipt.",
    DELETE_ACCOUNT: "successful deletion revokes all owner sessions; original HTTP request repeated and denied 401",
}
GLOBAL_CATEGORY = "Catalog categories are shared platform codes with no merchant owner."
PERSONAL_PROFILE = "An invoice profile belongs to a user account independently of merchant membership."
ACCOUNT_TARGET = "The platform command acts on a user account across the platform."
WITHOUT_MERCHANT = {
    "/api/admin/pii-encryption-status": "Reports installation-wide encryption state.",
    "/api/admin/reencrypt-pii": "The platform maintenance batch scans installation-wide records.",
    "/api/admin/run-jobs": "The platform operator runs installation-wide jobs.",
    **{path: "Session issuance authenticates an account independently of merchant membership." for path in ISSUE_SESSION},
    "/api/auth/logout": "Logout targets the authenticated session.",
    "/api/categories": GLOBAL_CATEGORY,
    "/api/health": "Installation health is public and has no tenant scope.",
    "/api/commands/category.save": GLOBAL_CATEGORY,
    DELETE_ACCOUNT: "Self-deletion targets the authenticated account; merchant or supplier affiliation can prevent deletion.",
    "/api/commands/invoice.profileDelete": PERSONAL_PROFILE,
    "/api/commands/invoice.profileSave": PERSONAL_PROFILE,
    "/api/commands/platform.roles": ACCOUNT_TARGET,
    "/api/commands/platform.userStatus": ACCOUNT_TARGET,
}


def na_basis(row, dimension):
    path = row["path"]
    if dimension == "replay":
        if row["method"] == "GET":
            return "GET has no command receipt"
        return POST_WITHOUT_REPLAY.get(path)
    if dimension == "cross_merchant":
        if row["kind"] in {"list", "detail"}:
            return {"categories": GLOBAL_CATEGORY, "invoiceProfiles": PERSONAL_PROFILE}.get(row["view"])
        return WITHOUT_MERCHANT.get(path)
    if dimension in {"cross_role", "revoked"} and path in PUBLIC:
        return "public route; no caller permission"
    if dimension == "cross_role":
        if path in ISSUE_SESSION:
            return "session issuance has no role selector"
        if path in PROVIDER:
            return "provider/supplier credential is the principal; no user role"
    if dimension == "revoked" and path == "/api/auth/register":
        return "new account registration"
    return None


def check_na(row, dimension):
    basis = na_basis(row, dimension)
    require(basis and row[dimension] == "NA:" + basis,
            f"Unsupported NA at {row['path']} {row['view']} {dimension}")


def executed_ids(directory):
    reports = list(directory.glob("TEST-*.xml"))
    require(reports, f"No Surefire XML in {directory}")
    passed = set()
    for report in reports:
        for case in ET.parse(report).iter("testcase"):
            if any(case.find(tag) is not None for tag in ("error", "failure", "skipped")):
                continue
            name = case.get("classname") + "#" + case.get("name")
            passed.add(name)
            if name == "com.yifulu.market.OfflineVerificationTest#domainCasesAndCrypto":
                passed.update(re.findall(r"^PASS ([^\s]+)$", case.findtext("system-out", ""), re.MULTILINE))
    return passed


DOC_ONLY_KEYS = {"title", "description", "example", "examples", "x-apifox-enum", "x-apifox-orders"}


def structural_shape(node):
    if isinstance(node, dict):
        cleaned = {}
        for k, v in node.items():
            if k in DOC_ONLY_KEYS:
                continue
            if k == "properties" and isinstance(v, dict):
                cleaned[k] = {prop_name: structural_shape(prop_schema) for prop_name, prop_schema in v.items()}
            else:
                cleaned[k] = structural_shape(v)
        if list(cleaned.keys()) == ["allOf"] and isinstance(cleaned["allOf"], list) and len(cleaned["allOf"]) == 1:
            return cleaned["allOf"][0]
        return cleaned
    if isinstance(node, list):
        return [structural_shape(item) for item in node]
    return node


def check_model(row, operation, definitions, inventory):
    models = row["allowed_models"].split("|")
    responses = operation["responses"]
    formats = [status + "=" + ",".join(sorted(value.get("content", {})) or ["empty"])
               for status, value in responses.items()
               if status.startswith("2") or (row["path"] == "/api/health" and status == "503")]
    require(row["success_formats"] == ";".join(formats), f"Media type or status drift at {row['path']}")
    success = next(v for k, v in responses.items() if k.startswith("2"))
    content = success.get("content", {})
    if "application/json" not in content:
        expected = "binary:" + "|".join(sorted(content)) if content else "204:empty"
        require(row["allowed_models"] == expected, f"Wrong protocol on {row['path']}")
        return
    data = content["application/json"]["schema"]["properties"]["data"]
    clean_data = structural_shape(data)
    if row["kind"] in {"list", "detail"}:
        union = clean_data["properties"]["items"]["items"] if row["kind"] == "list" else clean_data
        allowed = {item["$ref"].split("/")[-1] for item in union["anyOf"]}
        require(set(models) <= allowed and set(models) <= definitions.keys(), f"Unknown model for {row['view']}: {models}")
        if inventory is not None:
            # The router can return either wire DTO or an inline enriched map before encoding the envelope.
            actual = [structural_shape(v) for v in inventory["views"][row["view"]][row["kind"]]]
            declared = [structural_shape(definitions[m]) if m.startswith("Enriched") else {"$ref": "#/components/schemas/" + m}
                        for m in models]
            require({json.dumps(v, sort_keys=True) for v in actual} == {json.dumps(v, sort_keys=True) for v in declared},
                    f"Per-view runtime projection mismatch: {row['kind']} {row['view']}")
    elif "$ref" in clean_data or "oneOf" in clean_data:
        refs = clean_data.get("oneOf", [clean_data])
        require(set(models) == {s["$ref"].split("/")[-1] for s in refs}, f"Wrong model for {row['path']}")
    else:
        require(len(models) == 1 and models[0].startswith("inline:") and clean_data.get("type") in {"object", "array"},
                f"Expected inline schema at {row['path']}")

    if inventory is not None and row["kind"] == "special":
        runtime = structural_shape(inventory["special"][row["method"] + " " + row["path"]])
        if row["path"] == "/api/wechat/close":
            # ApiSchemaExporter retains the published oneOf for these two disjoint line models.
            require("oneOf" in clean_data and runtime == {"anyOf": clean_data["oneOf"]}, "Close response variants differ")
        else:
            require(runtime == clean_data, f"Dedicated shape drift: {row['path']}")


def check(reports, classes):
    inventory = None
    if classes is not None:
        raw = subprocess.check_output(["java", "-Dfile.encoding=UTF-8", "-cp", str(classes),
                                       "com.yifulu.market.verification.ResponseCoverageInventory"])
        inventory = json.loads(raw.decode("utf-8"))

    api = json.loads((ROOT / "docs/api/openapi.json").read_text(encoding="utf-8"))
    java_dir = ROOT / "market-trigger/src/main/java/com/yifulu/market/trigger"
    cmd_id_http_map = {}
    cmd_id_file = ROOT / "market-case/src/main/java/com/yifulu/market/cases/CommandId.java"
    if cmd_id_file.is_file():
        for c_name, http_name in re.findall(r'\b([A-Z][A-Z0-9_]+)\s*\(\s*"([^"]+)"\s*,', cmd_id_file.read_text(encoding="utf-8")):
            cmd_id_http_map[c_name] = http_name
    commands = set()
    for source in java_dir.glob("*CommandRegistry.java"):
        src_txt = source.read_text(encoding="utf-8")
        commands.update(re.findall(r'CommandSpec\.of\(\s*"([^"]+)"', src_txt))
        for const_name in re.findall(r"CommandSpec\.of\(\s*CommandId\.([A-Z0-9_]+)", src_txt):
            if const_name in cmd_id_http_map:
                commands.add(cmd_id_http_map[const_name])
    view_source = next((ROOT / "market-case").rglob("ReadView.java")).read_text(encoding="utf-8")
    views = set(re.findall(r'"(\w+)"\s*,\s*\w+\.class', view_source))
    expected = set()
    for path, operations in api["paths"].items():
        for method in operations:
            if path in {QUERY, DETAIL}:
                kind = "list" if path == QUERY else "detail"
                expected.update((kind, method.upper(), path, view) for view in views)
            else:
                kind = "command" if path.startswith("/api/commands/") else "special"
                expected.add((kind, method.upper(), path, ""))
    registered = {"/api/commands/" + name for name in commands}
    require(registered == {path for kind, _, path, _ in expected if kind == "command"}, "Registry/OpenAPI mismatch")
    passed = executed_ids(reports) if reports is not None else None
    with (ROOT / "docs/api/response-coverage.csv").open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    summary = defaultdict(Counter)
    seen = set()
    for row in rows:
        key = tuple(row[k] for k in ("kind", "method", "path", "view"))
        require(key in expected and key not in seen, f"Extra or duplicate row: {key}")
        seen.add(key)
        require(all(row[k] for k in ("subject", "authority_source", "allowed_models", "sensitive_branches")),
                f"Missing contract: {key}")
        operation = api["paths"][row["path"]][row["method"].lower()]
        check_model(row, operation, api["components"]["schemas"], inventory)
        if passed is not None and row["case_witness"]:
            require(set(row["case_witness"].split("|")) <= passed, f"Missing case witness at {key}")
        for dimension in DIMENSIONS:
            cell = row[dimension]
            if cell == "GAP":
                status = "GAP"
            elif cell.startswith("NA:"):
                check_na(row, dimension)
                status = "NA"
            else:
                states = set()
                for witness in cell.split("|"):
                    state, sep, name = witness.partition(":")
                    require(sep and state in {"PASS", "STATUS"} and name and row["observed_scope"],
                            f"Invalid evidence at {key} {dimension}")
                    if passed is not None:
                        require(name in passed, f"Missing passing execution for {key} {dimension}: {name}")
                    states.add(state)
                status = "PASS" if "PASS" in states else "STATUS"
            require(status in {"PASS", "NA"}, f"Incomplete {dimension} contract at {key}: {cell}")
            summary[(row["kind"], dimension)][status] += 1
    require(expected == seen, f"Missing rows: {expected - seen}")
    print("rows", dict(Counter(row["kind"] for row in rows)))
    for (kind, dim), counts in sorted(summary.items()):
        print(kind, dim, dict(sorted(counts.items())))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reports", type=Path, help="Require passing XML witnesses from the local Maven test run")
    parser.add_argument("--classes", type=Path, help="Compare every view and dedicated JSON model with compiled projections")
    args = parser.parse_args()
    check(args.reports, args.classes)
