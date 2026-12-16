"""Comprehensive unit tests for `tools/backup_market.py` and `tools/restore_verify.py` (mysql-v2 DR)."""
from __future__ import annotations

import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock
import zipfile

ROOT = Path(__file__).resolve().parents[2]
TOOLS_DIR = ROOT / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import backup_market  # noqa: E402
import restore_verify  # noqa: E402

BACKUP_KEY_HEX = "abcdef0123456789abcdef01234567890123456789abcdef0123456789abcdef"
PII_KEY_1_HEX = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
PII_BIDX_HEX = "111122223333444455556666777788889999aaaabbbbccccddddeeeeffff0000"


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class BackupMarketUnitTests(unittest.TestCase):
    def test_write_evidence_references_queries_mysql_v2_evidence_table_only(self) -> None:
        captured: dict[str, object] = {}

        def fake_run(cmd, stdout=None, check=False, **_kwargs):  # type: ignore[no-untyped-def]
            captured["cmd"] = cmd
            if stdout is not None:
                stdout.write(b'["ev_1","public/media/ev_1.jpg",5,"' + b"a" * 64 + b'","PRODUCT","image/jpeg"]\n')
            return subprocess.CompletedProcess(cmd, 0)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            cnf = tmp_path / "client.cnf"
            cnf.write_text("[client]\n", encoding="utf-8")
            dest = tmp_path / "refs.jsonl"
            with mock.patch.object(backup_market.subprocess, "run", side_effect=fake_run):
                backup_market.write_evidence_references("mysql", cnf, "yifulu_v2", dest)

        cmd = captured["cmd"]
        assert isinstance(cmd, list)
        sql = cmd[cmd.index("-e") + 1]
        self.assertIn("FROM evidence", sql)
        self.assertIn("storage_key", sql)
        self.assertIn("size_bytes", sql)
        self.assertNotIn("aggregate_snapshot", sql)
        self.assertNotIn("$.storageKey", sql)

    def test_query_flyway_schema_version_returns_version_or_none(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cnf = Path(tmp) / "client.cnf"
            cnf.write_text("[client]\n", encoding="utf-8")
            with mock.patch.object(
                backup_market.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(["mysql"], 0, stdout="7\n", stderr=""),
            ):
                self.assertEqual(backup_market.query_flyway_schema_version("mysql", cnf, "yifulu_v2"), "7")

            with mock.patch.object(
                backup_market.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(["mysql"], 0, stdout="\n", stderr=""),
            ):
                self.assertIsNone(backup_market.query_flyway_schema_version("mysql", cnf, "yifulu_v2"))

    def test_archive_private_evidence_supports_nested_public_private_and_legacy_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            ev_dir = tmp_path / "private-evidence"
            (ev_dir / "public" / "media" / "2026").mkdir(parents=True)
            (ev_dir / "private" / "sensitive").mkdir(parents=True)

            jpg_bytes = b"\xff\xd8\xff\xe0test-jpg"
            webp_bytes = b"RIFF1234WEBPVP8 "
            pdf_bytes = b"%PDF-1.4\n%%EOF\n"
            legacy_name = "file_0123456789abcdef0123456789abcdef.bin"
            legacy_bytes = b"\x01\x02\x03\x04"

            (ev_dir / "public" / "media" / "2026" / "ev_1.jpg").write_bytes(jpg_bytes)
            (ev_dir / "public" / "media" / "ev_2.webp").write_bytes(webp_bytes)
            (ev_dir / "private" / "sensitive" / "ev_3.pdf").write_bytes(pdf_bytes)
            (ev_dir / legacy_name).write_bytes(legacy_bytes)
            # Interrupted .part temp files must be ignored, not archived.
            (ev_dir / "public" / "media" / "ev_inflight.jpg.part").write_bytes(b"partial")
            (ev_dir / "file_fedcba9876543210fedcba9876543210.part").write_bytes(b"partial")

            tar_path = tmp_path / "private-evidence.tar.gz"
            inventory = backup_market.archive_private_evidence(ev_dir, tar_path)

            expected_keys = {
                "public/media/2026/ev_1.jpg": jpg_bytes,
                "public/media/ev_2.webp": webp_bytes,
                "private/sensitive/ev_3.pdf": pdf_bytes,
                legacy_name: legacy_bytes,
            }
            self.assertEqual(set(inventory.keys()), set(expected_keys.keys()))
            for key, raw in expected_keys.items():
                self.assertEqual(inventory[key]["sizeBytes"], len(raw))
                self.assertEqual(inventory[key]["sha256"], _sha256_bytes(raw))

            with tarfile.open(tar_path, "r:gz") as tar:
                members = {m.name: tar.extractfile(m).read() for m in tar.getmembers()}
                self.assertEqual(members, expected_keys)

    def test_archive_and_key_validation_reject_symlinks_and_path_traversal(self) -> None:
        bad_keys = [
            "",
            "   ",
            "../etc/passwd.jpg",
            "public/media/../secret.jpg",
            "public/media/a..b.jpg",
            "/public/media/ev_1.jpg",
            "public\\media\\ev_1.jpg",
            "public/media/ev\x00.jpg",
            "public/media/ev 1.jpg",
            "public/media/ev_1.jpg.part",
            "public/media/payload.sh",
            "other/dir/ev_1.jpg",
            "ev_1.jpg",
        ]
        for bad in bad_keys:
            with self.subTest(bad_key=bad):
                with self.assertRaises(ValueError):
                    backup_market.validate_evidence_storage_key(bad)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            ev_dir = tmp_path / "private-evidence"
            (ev_dir / "public" / "media").mkdir(parents=True)
            (ev_dir / "public" / "media" / "bad..name.jpg").write_bytes(b"abc")
            with self.assertRaises(ValueError):
                backup_market.archive_private_evidence(ev_dir, tmp_path / "out.tar.gz")

            # Symlink rejection (best-effort if OS privilege permits creating symlinks)
            sym_root = tmp_path / "sym-ev"
            (sym_root / "public" / "media").mkdir(parents=True)
            outside = tmp_path / "outside.jpg"
            outside.write_bytes(b"secret")
            link = sym_root / "public" / "media" / "link.jpg"
            try:
                link.symlink_to(outside)
            except (OSError, NotImplementedError):
                pass
            else:
                with self.assertRaises(ValueError):
                    backup_market.archive_private_evidence(sym_root, tmp_path / "sym.tar.gz")

            # Simulated symlink via is_symlink on root and on a child entry in cross-platform environments
            with mock.patch("pathlib.Path.is_symlink", return_value=True):
                with self.assertRaisesRegex(ValueError, "Symlink"):
                    backup_market.archive_private_evidence(ev_dir, tmp_path / "mock-sym.tar.gz")

            child_sym_dir = tmp_path / "child-sym-ev"
            (child_sym_dir / "public" / "media").mkdir(parents=True)
            child_target = child_sym_dir / "public" / "media" / "ev_child.jpg"
            child_target.write_bytes(b"child")
            orig_is_symlink = Path.is_symlink
            with mock.patch.object(
                Path,
                "is_symlink",
                autospec=True,
                side_effect=lambda self_p: True if self_p == child_target else orig_is_symlink(self_p),
            ):
                with self.assertRaisesRegex(ValueError, "Symlink"):
                    backup_market.archive_private_evidence(child_sym_dir, tmp_path / "mock-child-sym.tar.gz")

    def test_verify_evidence_references_validates_happy_path_and_failures(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            refs = tmp_path / "refs.jsonl"
            data_a = b"alpha-image"
            data_b = b"%PDF-1.4\nbeta"
            inventory = {
                "public/media/ev_a.jpg": {"sizeBytes": len(data_a), "sha256": _sha256_bytes(data_a)},
                "private/sensitive/ev_b.pdf": {"sizeBytes": len(data_b), "sha256": _sha256_bytes(data_b)},
            }
            refs.write_text(
                json.dumps(["ev_1", "public/media/ev_a.jpg", len(data_a), _sha256_bytes(data_a).upper(), "PRODUCT", "image/jpeg"])
                + "\n"
                + json.dumps(["ev_2", "private/sensitive/ev_b.pdf", len(data_b), _sha256_bytes(data_b), "INVOICE", "application/pdf"])
                + "\n",
                encoding="utf-8",
            )
            self.assertEqual(backup_market.verify_evidence_references(refs, inventory), 2)

            # Missing file
            refs_missing = tmp_path / "refs_missing.jsonl"
            refs_missing.write_text(
                json.dumps(["ev_9", "private/sensitive/missing.pdf", 5, "a" * 64, "PAYMENT", "application/pdf"]) + "\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "Missing archived Evidence"):
                backup_market.verify_evidence_references(refs_missing, inventory)

            # Size mismatch
            refs_size = tmp_path / "refs_size.jsonl"
            refs_size.write_text(
                json.dumps(["ev_1", "public/media/ev_a.jpg", len(data_a) + 1, _sha256_bytes(data_a), "PRODUCT", "image/jpeg"])
                + "\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "size mismatch"):
                backup_market.verify_evidence_references(refs_size, inventory)

            # SHA-256 mismatch
            refs_sha = tmp_path / "refs_sha.jsonl"
            refs_sha.write_text(
                json.dumps(["ev_1", "public/media/ev_a.jpg", len(data_a), "0" * 64, "PRODUCT", "image/jpeg"]) + "\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                backup_market.verify_evidence_references(refs_sha, inventory)

    def test_s3_mode_manifest_and_catalog_digest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            refs = tmp_path / "refs.jsonl"
            rows = [
                ["ev_2", "private/sensitive/voucher.pdf", 120, "b" * 64, "PAYMENT", "application/pdf"],
                ["ev_1", "public/media/prod.jpg", 64, "a" * 64, "PRODUCT", "image/jpeg"],
            ]
            refs.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")

            self.assertEqual(backup_market.verify_evidence_references(refs, None, storage_backend="s3"), 2)
            catalog_rows, catalog_sha = backup_market.build_evidence_catalog(refs)
            self.assertEqual([r["id"] for r in catalog_rows], ["ev_1", "ev_2"])

            sql_dump = tmp_path / "database.sql"
            sql_dump.write_text("-- Dump completed on 2026-12-16 00:00:00\n", encoding="utf-8")
            manifest = backup_market.build_backup_manifest(
                database="yifulu_prod",
                schema_version="7",
                storage_backend="s3",
                aad_name="backup.enc",
                sql_dump_path=sql_dump,
                evidence_tar_path=None,
                evidence_inventory={},
                catalog_rows=catalog_rows,
                catalog_sha256=catalog_sha,
            )
            self.assertEqual(manifest["schemaVersion"], "7")
            self.assertEqual(manifest["storageBackend"], "s3")
            self.assertEqual(manifest["evidenceStorageMode"], "s3")
            self.assertEqual(list(manifest["files"].keys()), ["database.sql"])
            self.assertEqual(manifest["evidenceCatalog"]["count"], 2)
            self.assertEqual(manifest["evidenceCatalog"]["sha256"], catalog_sha)
            self.assertEqual(manifest["s3ObjectProtection"]["remoteStorage"], True)
            self.assertIn("versioning", manifest["s3ObjectProtection"]["protectionGuarantee"])

        with mock.patch.dict(os.environ, {"STORAGE_BACKEND": "s3"}, clear=False):
            self.assertEqual(backup_market.resolve_storage_backend(None), "s3")
            self.assertEqual(backup_market.resolve_storage_backend("local"), "local")
        with mock.patch.dict(os.environ, {"STORAGE_BACKEND": "oss"}, clear=False):
            with self.assertRaises(SystemExit):
                backup_market.resolve_storage_backend(None)

    def test_key_separation_enforcement(self) -> None:
        backup_market.enforce_backup_key_separation(
            BACKUP_KEY_HEX,
            {"LIVE_MODE": "true", "PII_KEYS": f"k1:{PII_KEY_1_HEX}", "PII_BLIND_INDEX_KEY": PII_BIDX_HEX},
        )
        with self.assertRaisesRegex(ValueError, "PII_KEYS"):
            backup_market.enforce_backup_key_separation(
                PII_KEY_1_HEX, {"LIVE_MODE": "true", "PII_KEYS": f"k1:{PII_KEY_1_HEX}"}
            )
        with self.assertRaisesRegex(ValueError, "PII_BLIND_INDEX_KEY"):
            backup_market.enforce_backup_key_separation(
                PII_BIDX_HEX, {"LIVE_MODE": "true", "PII_BLIND_INDEX_KEY": PII_BIDX_HEX}
            )
        secret = "dev-pickup-secret-at-least-32-chars-long"
        v2_derived = hashlib.sha256(f"yfl-v2-field-aes:{secret}".encode("utf-8")).hexdigest()
        with self.assertRaisesRegex(ValueError, "derived PII"):
            backup_market.enforce_backup_key_separation(v2_derived, {"PICKUP_SECRET": secret})
        with self.assertRaisesRegex(ValueError, "constant-byte"):
            backup_market.enforce_backup_key_separation("aa" * 32, {"LIVE_MODE": "true"})


class RestoreVerifyUnitTests(unittest.TestCase):
    def _build_local_bundle(
        self,
        tmp_path: Path,
        blobs: dict[str, bytes],
        *,
        tar_members_override: list[tuple[tarfile.TarInfo, bytes | None]] | None = None,
        extra_catalog_rows: list[dict[str, object]] | None = None,
    ) -> Path:
        sql_path = tmp_path / "database.sql"
        sql_path.write_text(
            "CREATE TABLE t (id VARCHAR(32) PRIMARY KEY);\n-- Dump completed on 2026-12-16 00:00:00\n",
            encoding="utf-8",
        )
        tar_path = tmp_path / "private-evidence.tar.gz"
        evidence_files: dict[str, dict[str, int | str]] = {}
        with tarfile.open(tar_path, "w:gz") as tar:
            if tar_members_override is not None:
                for info, payload in tar_members_override:
                    tar.addfile(info, io.BytesIO(payload) if payload is not None else None)
            else:
                for key, raw in sorted(blobs.items()):
                    info = tarfile.TarInfo(key)
                    info.size = len(raw)
                    tar.addfile(info, io.BytesIO(raw))
                    evidence_files[key] = {"sha256": _sha256_bytes(raw), "sizeBytes": len(raw)}
        if tar_members_override is not None:
            for key, raw in sorted(blobs.items()):
                evidence_files[key] = {"sha256": _sha256_bytes(raw), "sizeBytes": len(raw)}

        catalog_rows = extra_catalog_rows if extra_catalog_rows is not None else [
            {
                "id": f"ev_{idx}",
                "mediaType": "application/pdf" if key.endswith(".pdf") else "image/jpeg",
                "purpose": "INVOICE" if key.endswith(".pdf") else "PRODUCT",
                "sha256": _sha256_bytes(raw),
                "sizeBytes": len(raw),
                "storageKey": key,
            }
            for idx, (key, raw) in enumerate(sorted(blobs.items()), start=1)
        ]
        manifest = backup_market.build_backup_manifest(
            database="yifulu_v2_prod",
            schema_version="7",
            storage_backend="local",
            aad_name="test.enc",
            sql_dump_path=sql_path,
            evidence_tar_path=tar_path,
            evidence_inventory=evidence_files,
            catalog_rows=catalog_rows,
            catalog_sha256=backup_market.compute_evidence_catalog_sha256(catalog_rows),
        )
        manifest_path = tmp_path / "manifest.json"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        bundle_zip = tmp_path / "bundle.zip"
        with zipfile.ZipFile(bundle_zip, "w") as zf:
            zf.write(manifest_path, arcname="manifest.json")
            zf.write(sql_path, arcname="database.sql")
            zf.write(tar_path, arcname="private-evidence.tar.gz")
        return bundle_zip

    def test_extract_and_verify_bundle_local_nested_and_legacy(self) -> None:
        blobs = {
            "public/media/ev_prod.jpg": b"\xff\xd8\xff\xe0jpeg",
            "private/sensitive/2026/ev_inv.pdf": b"%PDF-1.4\n%%EOF",
            "file_0123456789abcdef0123456789abcdef.bin": b"\x01\x02\x03",
        }
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            bundle = self._build_local_bundle(tmp_path, blobs)
            work_dir = tmp_path / "work"
            work_dir.mkdir()
            manifest, sql_out, ev_dir = restore_verify.extract_and_verify_bundle(bundle, work_dir)
            self.assertEqual(manifest["evidenceStorageMode"], "local")
            self.assertTrue(sql_out.is_file())
            assert ev_dir is not None
            for key, raw in blobs.items():
                self.assertEqual((ev_dir / key).read_bytes(), raw)

    def test_extract_and_verify_bundle_rejects_tar_symlink_traversal_and_bad_extensions(self) -> None:
        sym = tarfile.TarInfo("public/media/sym.jpg")
        sym.type = tarfile.SYMTYPE
        sym.linkname = "/etc/passwd"

        trav = tarfile.TarInfo("public/media/../escape.jpg")
        trav.size = 3

        bad_ext = tarfile.TarInfo("private/sensitive/script.sh")
        bad_ext.size = 3

        part_file = tarfile.TarInfo("public/media/ev_1.jpg.part")
        part_file.size = 3

        for label, members, blobs in [
            ("symlink", [(sym, None)], {"public/media/sym.jpg": b"abc"}),
            ("traversal", [(trav, b"abc")], {"public/media/../escape.jpg": b"abc"}),
            ("bad_ext", [(bad_ext, b"abc")], {"private/sensitive/script.sh": b"abc"}),
            ("part_file", [(part_file, b"abc")], {"public/media/ev_1.jpg.part": b"abc"}),
        ]:
            with self.subTest(case=label):
                with tempfile.TemporaryDirectory() as tmp:
                    tmp_path = Path(tmp)
                    bundle = self._build_local_bundle(tmp_path, blobs, tar_members_override=members)
                    work_dir = tmp_path / "work"
                    work_dir.mkdir()
                    with self.assertRaises(ValueError):
                        restore_verify.extract_and_verify_bundle(bundle, work_dir)

    def test_extract_and_verify_bundle_s3_mode_happy_and_tampered_catalog(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            sql_path = tmp_path / "database.sql"
            sql_path.write_text("SELECT 1;\n", encoding="utf-8")
            rows = [
                {
                    "id": "ev_1",
                    "mediaType": "image/webp",
                    "purpose": "PRODUCT",
                    "sha256": "a" * 64,
                    "sizeBytes": 128,
                    "storageKey": "public/media/item.webp",
                }
            ]
            cat_sha = backup_market.compute_evidence_catalog_sha256(rows)
            manifest = backup_market.build_backup_manifest(
                database="yifulu_v2_prod",
                schema_version="7",
                storage_backend="s3",
                aad_name="s3.enc",
                sql_dump_path=sql_path,
                evidence_tar_path=None,
                evidence_inventory={},
                catalog_rows=rows,
                catalog_sha256=cat_sha,
            )
            manifest_path = tmp_path / "manifest.json"
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            bundle = tmp_path / "s3-bundle.zip"
            with zipfile.ZipFile(bundle, "w") as zf:
                zf.write(manifest_path, arcname="manifest.json")
                zf.write(sql_path, arcname="database.sql")

            work_ok = tmp_path / "work_ok"
            work_ok.mkdir()
            parsed, _, ev_dir = restore_verify.extract_and_verify_bundle(bundle, work_ok)
            self.assertEqual(parsed["evidenceStorageMode"], "s3")
            self.assertIsNone(ev_dir)

            # Tamper catalog digest
            manifest["evidenceCatalog"]["sha256"] = "0" * 64
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            bad_bundle = tmp_path / "s3-bad.zip"
            with zipfile.ZipFile(bad_bundle, "w") as zf:
                zf.write(manifest_path, arcname="manifest.json")
                zf.write(sql_path, arcname="database.sql")
            work_bad = tmp_path / "work_bad"
            work_bad.mkdir()
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                restore_verify.extract_and_verify_bundle(bad_bundle, work_bad)

    def test_sql_dump_safety_accepts_v2_migrations_and_rejects_dangerous_sql(self) -> None:
        for migration in sorted((ROOT / "db" / "migration-v2").glob("V*.sql")):
            with self.subTest(migration=migration.name):
                restore_verify.validate_sql_dump_safety(migration)

        dangerous_snippets = [
            "USE mysql;\n",
            "CREATE DATABASE evil;\n",
            "SELECT * INTO OUTFILE '/tmp/pwn' FROM user_account;\n",
            "LOAD DATA INFILE '/etc/passwd' INTO TABLE user_account;\n",
            "PREPARE s FROM 'DROP TABLE user_account';\n",
            "SELECT * FROM mysql.user;\n",
            "SET GLOBAL SQL_MODE='ANSI_QUOTES';\n",
            "SET SESSION SQL_MODE='ANSI_QUOTES';\n",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            for idx, snippet in enumerate(dangerous_snippets):
                bad_sql = tmp_path / f"bad_{idx}.sql"
                bad_sql.write_text(snippet, encoding="utf-8")
                with self.subTest(snippet=snippet.strip()):
                    with self.assertRaises(ValueError):
                        restore_verify.validate_sql_dump_safety(bad_sql)

    def test_verify_mysql_least_privilege(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cnf = Path(tmp) / "client.cnf"
            cnf.write_text("[client]\n", encoding="utf-8")

            least_priv = [
                "GRANT USAGE ON *.* TO `yifulu_restore_drill`@`%`",
                "GRANT ALL PRIVILEGES ON `yifulu\\_rv\\_%`.* TO `yifulu_restore_drill`@`%`",
            ]
            with mock.patch.object(restore_verify, "query_mysql_grant_lines", return_value=least_priv):
                grants = restore_verify.verify_mysql_least_privilege("mysql", cnf, {"yifulu_prod"}, False)
                self.assertEqual(len(grants), 2)

            for bad_grants in (
                ["GRANT ALL PRIVILEGES ON *.* TO `root`@`%`"],
                ["GRANT ALL PRIVILEGES ON `yifulu\\_rv\\_%`.* TO `u`@`%` WITH GRANT OPTION"],
                ["GRANT ALL PRIVILEGES ON `yifulu_prod`.* TO `u`@`%`"],
            ):
                with mock.patch.object(restore_verify, "query_mysql_grant_lines", return_value=bad_grants):
                    with self.assertRaises(RuntimeError):
                        restore_verify.verify_mysql_least_privilege("mysql", cnf, {"yifulu_prod"}, False)

    def test_java_cipher_and_verifier_standalone_compilation_and_roundtrip(self) -> None:
        # Ensure pure-JDK standalone javac compilation works even without Maven target/classes.
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("JAVA_CLASSPATH", None)
            cipher_cp = backup_market.resolve_cipher_classpath()
            java_bin = backup_market.resolve_java_binary()

            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = Path(tmp)
                plain_bundle = self._build_local_bundle(
                    tmp_path, {"public/media/ev_roundtrip.jpg": b"\xff\xd8\xffroundtrip"}
                )
                enc_out = tmp_path / "roundtrip.enc"
                dec_out = tmp_path / "roundtrip.zip"

                enc_res = subprocess.run(
                    [
                        java_bin,
                        "-cp",
                        cipher_cp,
                        "com.yifulu.market.infrastructure.security.BackupArchiveCipher",
                        "encrypt",
                        "--in",
                        str(plain_bundle),
                        "--out",
                        str(enc_out),
                        "--aad",
                        "roundtrip.enc",
                    ],
                    env={**os.environ, "BACKUP_ENCRYPTION_KEY": BACKUP_KEY_HEX},
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(enc_res.returncode, 0, enc_res.stderr)

                # Wrong AAD must fail closed.
                bad_aad = subprocess.run(
                    [
                        java_bin,
                        "-cp",
                        cipher_cp,
                        "com.yifulu.market.infrastructure.security.BackupArchiveCipher",
                        "decrypt",
                        "--in",
                        str(enc_out),
                        "--out",
                        str(dec_out),
                        "--aad",
                        "wrong.enc",
                    ],
                    env={**os.environ, "BACKUP_ENCRYPTION_KEY": BACKUP_KEY_HEX},
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertNotEqual(bad_aad.returncode, 0)

                dec_res = subprocess.run(
                    [
                        java_bin,
                        "-cp",
                        cipher_cp,
                        "com.yifulu.market.infrastructure.security.BackupArchiveCipher",
                        "decrypt",
                        "--in",
                        str(enc_out),
                        "--out",
                        str(dec_out),
                        "--aad",
                        "roundtrip.enc",
                    ],
                    env={**os.environ, "BACKUP_ENCRYPTION_KEY": BACKUP_KEY_HEX},
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(dec_res.returncode, 0, dec_res.stderr)

                verify_work = tmp_path / "verify_work"
                verify_work.mkdir()
                manifest, _, ev_dir = restore_verify.extract_and_verify_bundle(dec_out, verify_work)
                self.assertEqual(manifest["aad"], "test.enc")
                assert ev_dir is not None
                self.assertEqual(
                    (ev_dir / "public/media/ev_roundtrip.jpg").read_bytes(),
                    b"\xff\xd8\xffroundtrip",
                )

                # Also verify RestoreIntegrityVerifier standalone classpath compiles cleanly and enforces *_test guard.
                has_driver = True
                try:
                    restore_verify.find_mysql_driver_jar(verify_work)
                except FileNotFoundError:
                    has_driver = False
                if has_driver:
                    verifier_cp = restore_verify.resolve_verifier_classpath(verify_work)
                    cli_res = subprocess.run(
                        [
                            java_bin,
                            "-cp",
                            verifier_cp,
                            "com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier",
                            "--jdbc-url",
                            "jdbc:mysql://127.0.0.1:3306/prod_db",
                            "--user",
                            "drill",
                            "--storage-backend",
                            "s3",
                        ],
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertNotEqual(cli_res.returncode, 0)
                    self.assertIn("*_test", cli_res.stderr + cli_res.stdout)


if __name__ == "__main__":
    unittest.main()
