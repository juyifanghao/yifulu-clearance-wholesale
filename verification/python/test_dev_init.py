from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import dev_init  # noqa: E402


class DevInitTest(unittest.TestCase):
    def test_generates_env_and_local_yml_with_matching_secrets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".env.example").write_text(
                "\n".join(
                    [
                        "MYSQL_ROOT_PASSWORD=replace-with-long-random-password",
                        "MYSQL_PASSWORD=replace-with-long-random-password",
                        "MYSQL_PORT=3307",
                        "PICKUP_SECRET=replace-with-at-least-32-random-characters",
                        "BOOTSTRAP_ADMIN_LOGIN=market_admin",
                        "BOOTSTRAP_ADMIN_PASSWORD=replace-with-long-random-password",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            env_values, changed = dev_init.ensure_env_file(root)
            self.assertTrue(changed)
            for key in dev_init.SECRET_KEYS:
                self.assertFalse(env_values[key].startswith("replace-with-"))

            yml_path, status = dev_init.ensure_local_yml(env_values, root=root)
            self.assertEqual(status, "created")
            content = yml_path.read_text(encoding="utf-8")
            self.assertIn("127.0.0.1:3307/yifulu_market_test", content)
            self.assertIn(f'DB_PASSWORD: "{env_values["MYSQL_PASSWORD"]}"', content)
            self.assertIn("enabled: true", content)

            # Second run must preserve both files idempotently.
            env_values_2, changed_2 = dev_init.ensure_env_file(root)
            self.assertFalse(changed_2)
            self.assertEqual(env_values, env_values_2)
            _, status_2 = dev_init.ensure_local_yml(env_values_2, root=root)
            self.assertEqual(status_2, "preserved")

    def test_detects_port_mismatch_and_overwrites_on_force(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "market-app" / "src" / "main" / "resources" / "application-local.yml"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(
                'JDBC_URL: "jdbc:mysql://127.0.0.1:3306/yifulu_market_test"\n',
                encoding="utf-8",
            )
            env_values = {
                "MYSQL_PORT": "3307",
                "MYSQL_PASSWORD": "pw-value-123456",
                "PICKUP_SECRET": "s" * 40,
                "BOOTSTRAP_ADMIN_LOGIN": "market_admin",
                "BOOTSTRAP_ADMIN_PASSWORD": "Dev-Admin-Password",
            }
            _, status = dev_init.ensure_local_yml(env_values, root=root, force=False)
            self.assertEqual(status, "preserved-port-mismatch:3306->3307")

            _, force_status = dev_init.ensure_local_yml(env_values, root=root, force=True)
            self.assertEqual(force_status, "overwritten")
            self.assertIn("127.0.0.1:3307/yifulu_market_test", target.read_text(encoding="utf-8"))

    def test_yaml_quote_escapes_backslash_and_quotes(self) -> None:
        self.assertEqual(dev_init.yaml_quote('a\\b"c'), '"a\\\\b\\"c"')


if __name__ == "__main__":
    unittest.main()
