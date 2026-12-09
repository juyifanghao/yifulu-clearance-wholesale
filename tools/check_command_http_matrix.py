"""Compare reviewed per-actor command observations to a successful local Surefire run."""
import argparse
import csv
import json
import xml.etree.ElementTree as ET
from pathlib import Path

from check_response_coverage import check_na

ROOT = Path(__file__).resolve().parents[1]
LEDGER = ROOT / "docs/api/command-http-matrix.csv"
SUITE = "com.yifulu.market.verification.CommandActorMatrixTest"
COLUMNS = ("command", "test_id", "scenario", "subject", "phase", "http_status", "outcome", "assertions")
ERRORS = {"UNAUTHORIZED": 401, "NOT_FOUND": 404, "FORBIDDEN": 403, "ACCOUNT_DISABLED": 403,
          "MAKER_CHECKER_REQUIRED": 403, "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE": 409,
          "HISTORICAL_REFUND_QUANTITY_EXCEEDED": 422, "NO_LEGACY_STOCK_REVIEW": 422,
          "NO_PENDING_LEGACY_FULFILLMENT": 422, "NOT_LEGACY_RESTOCK_SOURCE": 422}
# 已退役历史兼容命令：保留鉴权路由但业务层一律 422 闭环拒绝，禁止伪造 200 或回执重放
RETIRED_COMMANDS = frozenset({
    "aftersales.attributeRefundSource",
    "inventory.recordLegacyStocktake",
    "inventory.verifyLegacyFulfillment",
    "inventory.verifyLegacyRestockUnit",
    "shipment.attributeHistoricalRefund",
})
PREFIX = "COMMAND_HTTP "


def validate_observations(rows, expected):
    """校验命令 HTTP 观测矩阵覆盖完整性，强制已退役命令 422 闭环拒绝且无重放。"""
    if not RETIRED_COMMANDS <= expected:
        raise ValueError(f"Retired commands missing from OpenAPI: {RETIRED_COMMANDS - expected}")
    for phase in ("first", "revoked"):
        actual = {r[0] for r in rows if r[4] == phase}
        if expected != actual:
            raise ValueError(f"{phase}: missing {expected - actual}, extra {actual - expected}")
    expected_replay = expected - RETIRED_COMMANDS
    actual_replay = {r[0] for r in rows if r[4] == "replay"}
    if expected_replay != actual_replay:
        raise ValueError(f"replay: missing {expected_replay - actual_replay}, extra {actual_replay - expected_replay}")
    for command in sorted(RETIRED_COMMANDS):
        first_rows = [r for r in rows if r[0] == command and r[4] == "first"]
        if not first_rows or any(r[5] != "422" for r in first_rows):
            raise ValueError(f"Retired command {command} must fail closed with 422 on first: {first_rows}")
        replay_rows = [r for r in rows if r[0] == command and r[4] in {"replay", "replay-after-workflow"}]
        if replay_rows:
            raise ValueError(f"Retired command {command} must have no replay observations: {replay_rows}")
        for denial_phase in ("different-role-first", "different-role", "other-merchant-first", "other-merchant"):
            if not any(r[0] == command and r[4] == denial_phase and r[5] == "403" for r in rows):
                raise ValueError(f"Retired command {command} missing 403 {denial_phase} denial")
    first = {r[:4] for r in rows if r[4:6] == ("first", "200")}
    replay = {r[:4] for r in rows if r[4] == "replay"}
    if first != replay:
        raise ValueError(f"First response/retry mismatch by command, scenario and actor: {first ^ replay}")
    for command in expected:
        if not any(r[0] == command and r[5] != "200" and r[4] not in {"first", "replay", "revoked"} for r in rows):
            raise ValueError(f"No independent denial for {command}")
    return sorted(rows)


def observations(reports):
    root = ET.parse(reports / f"TEST-{SUITE}.xml").getroot()
    rows = set()
    for case in root.findall("testcase"):
        if case.get("classname") != SUITE or any(case.find(tag) is not None for tag in ("failure", "error", "skipped")):
            raise ValueError(f"Expected passing {SUITE} case, got {case.attrib}")
        test_id = SUITE + "#" + case.attrib["name"]
        lines = [line[len(PREFIX):] for line in case.findtext("system-out", "").splitlines()
                 if line.startswith(PREFIX)]
        if not lines:
            raise ValueError(f"No observed command assertions in {test_id}")
        for line in lines:
            command, scenario, actor, phase, outcome, assertions = json.loads(line)
            status = 200 if outcome == "200" else ERRORS[outcome]
            rows.add((command, test_id, scenario, actor, phase, str(status), outcome, assertions))

    api = json.loads((ROOT / "docs/api/openapi.json").read_text(encoding="utf8"))
    expected = {p.split("/")[-1] for p in api["paths"] if p.startswith("/api/commands/")}
    return validate_observations(rows, expected)


def check_route_references(rows):
    phases = {"first": "first", "replay": "replay", "cross_role": "different-role",
              "cross_merchant": "other-merchant", "revoked": "revoked"}
    with (ROOT / "docs/api/response-coverage.csv").open(encoding="utf8", newline="") as stream:
        for route in csv.DictReader(stream):
            if route["kind"] != "command":
                continue
            command = route["path"].split("/")[-1]
            for column, phase in phases.items():
                cell = route[column]
                if cell.startswith("NA:"):
                    check_na(route, column)
                    continue
                executed = {r[1] for r in rows if r[0] == command and r[4] == phase
                            and (phase != "replay" or r[5] == "200")}
                cited = {v.removeprefix("PASS:") for v in cell.split("|") if v.startswith("PASS:" + SUITE + "#")}
                if executed != cited:
                    raise ValueError(f"Wrong HTTP witness at {command} {column}: {executed ^ cited}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reports", required=True, type=Path)
    parser.add_argument("--write", action="store_true", help="Refresh the ledger for review")
    args = parser.parse_args()
    rows = observations(args.reports)
    if args.write:
        with LEDGER.open("w", encoding="utf8", newline="") as stream:
            writer = csv.writer(stream, lineterminator="\n")
            writer.writerow(COLUMNS)
            writer.writerows(rows)
    with LEDGER.open(encoding="utf8", newline="") as stream:
        reader = csv.reader(stream)
        if tuple(next(reader)) != COLUMNS or [tuple(row) for row in reader] != rows:
            raise ValueError("Checked-in actor matrix differs from executed assertions")
    check_route_references(rows)
    for phase in ("first", "replay", "replay-after-workflow", "revoked"):
        observed = [r for r in rows if r[4] == phase]
        print(phase, "commands", len({r[0] for r in observed}), "200", len({r[0] for r in observed if r[5] == "200"}),
              "denied", len({r[0] for r in observed if r[5] != "200"}))
    print("observations", len(rows), "scenarios", len({r[:3] for r in rows}))


if __name__ == "__main__":
    main()
