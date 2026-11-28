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
    if row["kind"] in {"list", "detail"}:
        union = data["properties"]["items"]["items"] if row["kind"] == "list" else data
        allowed = {item["$ref"].split("/")[-1] for item in union["anyOf"]}
        require(set(models) <= allowed and set(models) <= definitions.keys(), f"Unknown model for {row['view']}: {models}")
        if inventory is not None:
            # The router can return either wire DTO or an inline enriched map before encoding the envelope.
            actual = inventory["views"][row["view"]][row["kind"]]
            declared = [definitions[m] if m.startswith("Enriched") else {"$ref": "#/components/schemas/" + m}
                        for m in models]
            require({json.dumps(v, sort_keys=True) for v in actual} == {json.dumps(v, sort_keys=True) for v in declared},
                    f"Per-view runtime projection mismatch: {row['kind']} {row['view']}")
    elif "$ref" in data or "oneOf" in data:
        refs = data.get("oneOf", [data])
        require(set(models) == {s["$ref"].split("/")[-1] for s in refs}, f"Wrong model for {row['path']}")
    else:
        require(len(models) == 1 and models[0].startswith("inline:") and data.get("type") in {"object", "array"},
                f"Expected inline schema at {row['path']}")

    if inventory is not None and row["kind"] == "special":
        runtime = inventory["special"][row["method"] + " " + row["path"]]
        if row["path"] == "/api/wechat/close":
            # ApiSchemaExporter retains the published oneOf for these two disjoint line models.
            require("oneOf" in data and runtime == {"anyOf": data["oneOf"]}, "Close response variants differ")
        else:
            require(runtime == data, f"Dedicated shape drift: {row['path']}")


def check(reports, classes):
    inventory = None
    if classes is not None:
        raw = subprocess.check_output(["java", "-Dfile.encoding=UTF-8", "-cp", str(classes),
                                       "com.yifulu.market.verification.ResponseCoverageInventory"])
        inventory = json.loads(raw.decode("utf-8"))

    api = json.loads((ROOT / "docs/api/openapi.json").read_text(encoding="utf-8"))
    java_dir = ROOT / "market-trigger/src/main/java/com/yifulu/market/trigger"
    commands = {name for source in java_dir.glob("*CommandRegistry.java")
                for name in re.findall(r'CommandSpec\.of\("([^"]+)"', source.read_text(encoding="utf-8"))}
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
            elif cell.startswith("NA:") and cell[3:].strip():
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
