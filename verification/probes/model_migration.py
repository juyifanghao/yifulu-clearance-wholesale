"""Audit package moves and replay checkout and appointment receipts across two Git revisions (JDK 17)."""
from pathlib import Path
import argparse
import os
import subprocess
import secrets
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
PROBE_PATH = "verification/probes/ModelMigrationProbe.java"
MAIN = "com.yifulu.market.verification.ModelMigrationProbe"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def audit_paths(before, after):
    changes = git("diff", "--name-status", "-M", "--diff-filter=DR", before, after,
                  "--", "market-domain/src/main/java").decode().splitlines()
    names = []
    for change in changes:
        if change.startswith("D\t"):
            raise ValueError(f"Unaccounted domain source deletion: {change}")
        _, old, new = change.split("\t")
        if old.endswith(".java") and new.endswith(".java"):
            names.append(old.split("/java/", 1)[1][:-5])
    if not names:
        raise ValueError("Expected domain Java moves between the selected revisions")
    pattern = r"(^|[^[:alnum:]_])(" + "|".join(
        name.replace("/", "[./]") for name in names
    ) + r")([^[:alnum:]_]|$)"
    result = subprocess.run(["git", "grep", "-n", "-E", pattern, after, "--",
                             "*.java", "*.py", "*.ps1", "*.sh", "*.cmd", "*.js", "*.cjs",
                             "*.mjs", "*.xml", ".github/workflows"], cwd=ROOT)
    if result.returncode != 1:
        raise RuntimeError(f"Review stale Java names or paths (git grep returned {result.returncode})")
    frozen = ["db/migration", "market-app/src/test/resources", "docs/api/openapi.json", "docs/api/command-registry.json",
              "clients/admin-web/src/generated", "clients/mini-program/generated", "tools/legacy-operator/contracts.js"]
    subprocess.run(["git", "diff", "--exit-code", before, after, "--", *frozen], cwd=ROOT, check=True)
    print(f"Checked {len(names)} renamed Java paths; test resources and published contracts match", flush=True)


def compile_revision(revision, directory, probe, recovery):
    directory.mkdir()
    archive = directory / "sources.zip"
    subprocess.run(
        ["git", "archive", "--format=zip", "-o", archive, revision, ":(glob)market-*/src/main/java/**",
         "verification/java", "tools/backup_market.py", "tools/restore_verify.py"], cwd=ROOT, check=True
    )
    with ZipFile(archive) as sources:
        sources.extractall(directory)
    extra = []
    if recovery:
        # Only replace the test fixture's in-memory blob adapter in the temporary source export.
        # Both production trees, including EvidenceCases and LocalBlobStore, compile verbatim.
        fixture = directory / "verification/java/com/yifulu/market/verification/CoreVerification.java"
        source = fixture.read_text(encoding="utf-8")
        anchor = "new EvidenceCases(s, new BlobPort() {"
        if source.count(anchor) != 1:
            raise ValueError(f"Review evidence fixture wiring at {revision}")
        source = source.replace(anchor, "new EvidenceCases(s, System.getenv(\"MODEL_BLOB_DIR\") != null ? "
                                "new com.yifulu.market.infrastructure.storage.LocalBlobStore("
                                "java.nio.file.Path.of(System.getenv(\"MODEL_BLOB_DIR\"))) : new BlobPort() {")
        fixture.write_text(source, encoding="utf-8")
        infra = directory / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure"
        extra = [infra / "security/BackupArchiveCipher.java", infra / "persistence/RestoreIntegrityVerifier.java"]
    scalar_requests = directory / "market-api/src/main/java/com/yifulu/market/api/dto/ScalarRequests.java"
    if not scalar_requests.is_file():
        # Before #89 the same request records belonged to Commands. Adapt only the historical export.
        source = probe.read_text(encoding="utf-8")
        current_import = "import com.yifulu.market.api.dto.ScalarRequests.*;"
        if source.count(current_import) != 1:
            raise ValueError("Review historical command bindings in ModelMigrationProbe")
        probe = directory / probe.name
        probe.write_text(source.replace(current_import, "import com.yifulu.market.cases.Commands.*;"), encoding="utf-8")
    roots = sorted(directory.glob("market-*/src/main/java")) + [directory / "verification/java"]
    classes = directory / "classes"
    classes.mkdir()
    subprocess.run(
        ["javac", "-J-Xmx256m", "--release", "17", "-encoding", "UTF-8", "-sourcepath",
         os.pathsep.join(map(str, roots)), "-classpath", str(classes), "-d", classes, probe, *extra], check=True
    )
    print(f"Compiled {revision}", flush=True)
    return classes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--mysql-driver", type=Path, help="Run on two empty migrated MySQL test schemas using this JDBC jar")
    parser.add_argument("--audit-moves", action="store_true", help="Compare paths and frozen artifacts against the immediate pre-move tree")
    parser.add_argument("--recovery", action="store_true",
                        help="Also back up, restore, rotate and replay using dedicated RESTORE_VERIFY_USER/PASSWORD")
    parser.add_argument("--mysql-bin", type=Path, help="Directory containing mysql and mysqldump clients")
    args = parser.parse_args()
    if args.recovery and (not args.mysql_driver or not all(os.environ.get(k) for k in
                             ("RESTORE_VERIFY_USER", "RESTORE_VERIFY_PASSWORD"))):
        parser.error("--recovery needs --mysql-driver and dedicated RESTORE_VERIFY_USER/PASSWORD")
    before_ref, after_ref = [git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()
                             for ref in (args.before, args.after)]
    probe_ref = git("rev-parse", "HEAD").decode().strip()
    runner_path = Path(__file__).resolve().relative_to(ROOT).as_posix()
    subprocess.run(["git", "diff", "--exit-code", probe_ref, "--", runner_path], cwd=ROOT, check=True)
    helper = "verification/probes/model_recovery.py"
    subprocess.run(["git", "diff", "--exit-code", probe_ref, "--", helper], cwd=ROOT, check=True)
    if args.audit_moves:
        audit_paths(before_ref, after_ref)
    mysql_urls = [os.environ.get("MYSQL_TEST_URL"), os.environ.get("MYSQL_REVERSE_TEST_URL")]
    if args.mysql_driver:
        if not args.mysql_driver.is_file() or not all(mysql_urls) or mysql_urls[0] == mysql_urls[1]:
            parser.error("Provide a JDBC jar and different MYSQL_TEST_URL and MYSQL_REVERSE_TEST_URL")
        if os.environ.get("ALLOW_TEST_DATABASE") != "true":
            parser.error("Set ALLOW_TEST_DATABASE=true for disposable test schemas")
    with tempfile.TemporaryDirectory(prefix="model-compat-") as workspace:
        root = Path(workspace)
        probe = root / Path(PROBE_PATH).name
        probe.write_bytes(git("show", f"{probe_ref}:{PROBE_PATH}"))
        storage = "encrypted-mysql" if args.mysql_driver else "file"
        print(f"Probe {probe_ref}; storage={storage}", flush=True)
        classes_by_ref = {before_ref: compile_revision(before_ref, root / "before", probe, args.recovery),
                          after_ref: compile_revision(after_ref, root / "after", probe, args.recovery)}
        for name, writer, reader in [("forward", before_ref, after_ref), ("reverse", after_ref, before_ref)]:
            database = root / name
            database.mkdir()
            env = dict(os.environ)
            option = []
            if args.mysql_driver:
                env.update(PII_KEYS="interop:" + secrets.token_hex(32), PII_ACTIVE_KEY_ID="interop",
                           MYSQL_TEST_URL=mysql_urls[0 if name == "forward" else 1])
                if args.recovery:
                    env["MODEL_BLOB_DIR"] = str(database / "private-evidence")
                option = ["--mysql"]
            for mode, revision in [("write", writer), ("replay", reader)]:
                classpath = str(classes_by_ref[revision])
                if args.mysql_driver:
                    classpath += os.pathsep + str(args.mysql_driver.resolve())
                subprocess.run(
                    ["java", "-ea", "-Xmx160m", "-XX:+UseSerialGC", "-cp", classpath, MAIN, mode, database, *option],
                    check=True, env=env
                )
            if args.recovery:
                subprocess.run([sys.executable, ROOT / helper, database, classes_by_ref[writer],
                                classes_by_ref[reader], args.mysql_driver.resolve(),
                                *([str(args.mysql_bin.resolve())] if args.mysql_bin else [])], check=True, env=env)
            print(f"PASS {name} recovery={args.recovery} storage={storage} writer={writer} reader={reader} probe={probe_ref}", flush=True)


if __name__ == "__main__":
    main()
