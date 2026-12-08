"""黄金场景裁判核心模块离线单元测试（归一化、JSON 差分、断言引擎、knownBug 隔离与外部回放守卫）。"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from verification.oracle.runner.__main__ import main as cli_main
from verification.oracle.runner.diff import diff_json
from verification.oracle.runner.engine import _check_assertions, compare_golden_documents
from verification.oracle.runner.normalization import ScenarioNormalizer


class OracleRunnerUnitTest(unittest.TestCase):
    def test_normalizer_preserves_cross_step_id_references_and_embedded_json(self) -> None:
        norm = ScenarioNormalizer()
        order_id = "ord_" + "a" * 32
        offer_id = "off_" + "b" * 32
        as_id = "as_" + "c" * 32
        inbox_hash = "d" * 64
        file_sha256 = "e" * 64

        step1 = norm.normalize(
            {
                "requestId": "req-uuid-12345678",
                "data": {
                    "id": order_id,
                    "createdAt": "2026-12-05T02:10:00.123456Z",
                    "quantities": {offer_id: 10},
                    "deliveryMethods": ["SHIP", "PICKUP"],
                    "sha256": file_sha256,
                    "disclosureSnapshot": json.dumps(
                        {"id": offer_id, "deliveryMethods": ["SHIP", "PICKUP"]},
                        ensure_ascii=False,
                    ),
                },
            }
        )
        step2 = norm.normalize(
            {
                "requestId": "req-uuid-87654321",
                "data": {
                    "id": f"inv_{order_id}",
                    "paymentId": f"pay_{order_id}",
                    "inboxId": inbox_hash,
                    "redFlushReason": f"订单退款触发待红冲:refund_{as_id}",
                    "code": "12345678",
                },
            }
        )
        step3 = norm.normalize(
            {
                "requestId": "req-uuid-99999999",
                "code": "INVALID_PICKUP_CODE",
            }
        )

        self.assertEqual(step1["requestId"], "<REQUEST_ID>")
        self.assertEqual(step1["data"]["id"], "<ORD_1>")
        self.assertEqual(step1["data"]["createdAt"], "<TIMESTAMP>")
        self.assertEqual(step1["data"]["quantities"], {"<OFF_1>": 10})
        self.assertEqual(step1["data"]["deliveryMethods"], ["PICKUP", "SHIP"])
        # 确定性文件摘要原样保留，不被擦除为 <HASH64_*>
        self.assertEqual(step1["data"]["sha256"], file_sha256)
        self.assertEqual(
            step1["data"]["disclosureSnapshot"],
            '{"deliveryMethods":["PICKUP","SHIP"],"id":"<OFF_1>"}',
        )
        # 跨步骤保持同一引用占位符
        self.assertEqual(step2["data"]["id"], "inv_<ORD_1>")
        self.assertEqual(step2["data"]["paymentId"], "pay_<ORD_1>")
        self.assertEqual(step2["data"]["inboxId"], "<HASH64_1>")
        self.assertEqual(step2["data"]["redFlushReason"], "订单退款触发待红冲:refund_<AS_1>")
        self.assertEqual(step2["data"]["code"], "<PICKUP_CODE_1>")
        # 错误码不被 8 位数字提货码规则误伤
        self.assertEqual(step3["code"], "INVALID_PICKUP_CODE")

    def test_normalizer_does_not_mask_empty_protocol_fields_or_wrong_sha256(self) -> None:
        norm_ok = ScenarioNormalizer()
        norm_bad = ScenarioNormalizer()
        good = norm_ok.normalize(
            {
                "requestId": "0e93617c-4a6b-4c45-9a6e-9f6c5974bf3e",
                "data": {
                    "nonceStr": "abcdef0123456789abcdef0123456789",
                    "sha256": "1" * 64,
                },
            }
        )
        bad = norm_bad.normalize(
            {
                "requestId": "",
                "data": {
                    "nonceStr": "",
                    "sha256": "0" * 64,
                },
            }
        )
        diffs = {d.path: d.kind for d in diff_json(good, bad)}
        self.assertEqual(diffs["$.requestId"], "VALUE_MISMATCH")
        self.assertEqual(diffs["$.data.nonceStr"], "VALUE_MISMATCH")
        self.assertEqual(diffs["$.data.sha256"], "VALUE_MISMATCH")

    def test_normalizer_preserves_items_order_by_default(self) -> None:
        id1 = "off_" + "1" * 32
        id2 = "off_" + "2" * 32
        n1 = ScenarioNormalizer()
        n1.register_id(id1)
        n1.register_id(id2)
        forward = n1.normalize({"items": [{"id": id1}, {"id": id2}]})

        n2 = ScenarioNormalizer()
        n2.register_id(id1)
        n2.register_id(id2)
        reversed_items = n2.normalize({"items": [{"id": id2}, {"id": id1}]})

        self.assertTrue(len(diff_json(forward, reversed_items)) > 0)

    def test_diff_json_reports_exact_paths_and_types(self) -> None:
        expected = {"data": {"totalCents": 20800, "replayed": False, "items": [1, 2]}}
        actual = {"data": {"totalCents": 20801, "replayed": 0, "items": [1], "extra": True}}
        diffs = diff_json(expected, actual)
        by_path = {d.path: d.kind for d in diffs}
        self.assertEqual(by_path["$.data.totalCents"], "VALUE_MISMATCH")
        self.assertEqual(by_path["$.data.replayed"], "TYPE_MISMATCH")
        self.assertEqual(by_path["$.data.items.length"], "LIST_LENGTH_MISMATCH")
        self.assertEqual(by_path["$.data.extra"], "EXTRA_KEY")

    def test_assertions_reject_unknown_operator_combined_exists_and_bool_numeric(self) -> None:
        # 1. 拼写错误的操作符（如 eq）必须抛错，不得静默放行
        with self.assertRaises(ValueError):
            _check_assertions("s1", [{"path": "data.state", "eq": "WRONG"}], {"data": {"state": "OK"}}, {})

        # 2. exists=true 与 equals 组合时，equals 必须继续生效
        errs = _check_assertions(
            "s2",
            [{"path": "data.state", "exists": True, "equals": "WRONG"}],
            {"data": {"state": "OK"}},
            {},
        )
        self.assertEqual(len(errs), 1)

        # 3. 布尔值 True 不得通过 gte/gt 数值比较
        bool_errs = _check_assertions(
            "s3",
            [{"path": "data.flag", "gte": 1}],
            {"data": {"flag": True}},
            {},
        )
        self.assertEqual(len(bool_errs), 1)

    def test_known_bug_steps_allow_fix_but_still_require_step_id_alignment(self) -> None:
        golden = {
            "steps": [
                {
                    "stepId": "normal_step",
                    "status": 200,
                    "response": {"data": {"totalCents": 1000}},
                },
                {
                    "stepId": "buggy_step",
                    "normative": False,
                    "knownBug": "BUG-EXAMPLE-001",
                    "observedStatus": 500,
                    "observedResponse": {"code": "INTERNAL"},
                },
            ]
        }
        actual_fixed = {
            "steps": [
                {
                    "stepId": "normal_step",
                    "status": 200,
                    "response": {"data": {"totalCents": 1000}},
                },
                {
                    "stepId": "buggy_step",
                    "normative": False,
                    "knownBug": "BUG-EXAMPLE-001",
                    "observedStatus": 422,
                    "observedResponse": {"code": "INVALID_AMOUNT"},
                },
            ]
        }
        self.assertEqual(compare_golden_documents(golden, actual_fixed), [])

        actual_misaligned = {
            "steps": [
                actual_fixed["steps"][0],
                {**actual_fixed["steps"][1], "stepId": "different_step_id"},
            ]
        }
        misaligned_msgs = compare_golden_documents(golden, actual_misaligned)
        self.assertEqual(len(misaligned_msgs), 1)
        self.assertIn("stepId", misaligned_msgs[0])

    def test_external_base_url_rejects_multi_scenario_without_reset_cmd(self) -> None:
        code = cli_main(
            [
                "replay",
                "--base-url",
                "http://127.0.0.1:18083",
                "--admin-login",
                "oracle_admin",
                "--admin-password",
                "DummyPass!123456",
                "--scenario",
                "01-merchant-and-wholesale-listing",
                "--scenario",
                "02-buyer-wechat-sandbox-fulfillment",
            ]
        )
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
