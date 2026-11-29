"""Exercise both revision-owned operators, then replay on an independent import of the same archive."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

PROBE = "com.yifulu.market.verification.ModelMigrationProbe"
CIPHER = "com.yifulu.market.infrastructure.security.BackupArchiveCipher"
VERIFIER = "com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier"


def report(command, env):
    output = subprocess.check_output(command, env=env, encoding="utf-8")
    return json.loads(output.strip().splitlines()[-1])


def main():
    directory, writer, reader, driver = map(Path, sys.argv[1:5])
    bins = sys.argv[5:]
    bin_flag = ["--mysql-bin", *bins] if bins else []
    sys.path.insert(0, str(reader.parent / "tools"))
    import restore_verify as restore

    source = os.environ["MYSQL_TEST_URL"]
    prefix, host, port, source_db, query = restore.parse_jdbc_target(source)
    if os.environ.get("ALLOW_TEST_DATABASE") != "true" or not source_db.endswith("_test"):
        raise ValueError("Recovery needs disposable MySQL schemas")
    # Do not inherit deployment credentials, alternate hosts, keyrings or database defaults.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "PATH", "SYSTEMROOT", "JAVA_HOME", "TEMP", "TMP", "TMPDIR", "HOME", "WINDIR", "USERPROFILE",
        "MYSQL_TEST_USER", "MYSQL_TEST_PASSWORD", "RESTORE_VERIFY_USER", "RESTORE_VERIFY_PASSWORD",
        "PII_KEYS", "PII_ACTIVE_KEY_ID"}}
    env.update(BACKUP_ENCRYPTION_KEY=secrets.token_hex(32), PII_ALLOW_PLAINTEXT_READ="false",
               JDBC_URL=source, JAVA_CLASSPATH=os.pathsep.join(map(str, [writer, driver])))
    archive = directory / "market.enc"
    backup = report([sys.executable, writer.parent / "tools/backup_market.py", "--jdbc-url", source,
                     "--data-dir", directory, "--out", archive, *bin_flag], env)
    if (backup["status"] != "ENCRYPTED_BACKUP_READY" or backup["sourceDatabase"] != source_db
            or backup["dbEvidenceCount"] <= 0 or backup["dbEvidenceCount"] != backup["evidenceBlobCount"]):
        raise ValueError("Writer backup did not include every fixture evidence file")
    env["JAVA_CLASSPATH"] = os.pathsep.join(map(str, [reader, driver]))
    schema = os.environ.get("MODEL_RECOVERY_SCHEMA") or f"yifulu_rv_{secrets.token_hex(8)}_restore_verify_test"
    if not restore.TEMP_SCHEMA_RE.fullmatch(schema) or schema.lower() == source_db.lower():
        raise ValueError("Invalid dedicated recovery schema")
    restored = report([sys.executable, reader.parent / "tools/restore_verify.py", "--backup", archive,
                       "--restore-jdbc-url", source, "--temp-schema", schema, *bin_flag], env)
    if (restored["status"] != "RESTORE_VERIFIED" or restored["sourceDatabase"] != source_db
            or restored["manifestChecksumsVerified"] is not True or restored["encryptedRows"] <= 0
            or restored["decodedAggregates"] != restored["totalSnapshotRows"]
            or restored["verifiedEvidenceBlobs"] != backup["dbEvidenceCount"]):
        raise ValueError("Reader restore failed aggregate or evidence verification")
    print(f"archive sha256={backup['encryptedSha256']} rows={restored['decodedAggregates']} "
          f"encrypted={restored['encryptedRows']} evidence={restored['verifiedEvidenceBlobs']}", flush=True)

    # The operator deliberately drops its drill schema. Import the identical verified artifact again
    # under the same restricted grant so that business commands and rotation can run after restore.
    work = directory / "business-restore"
    work.mkdir()
    java = [restore.resolve_java_binary(), "-ea", "-Xmx160m", "-XX:+UseSerialGC", "-cp", env["JAVA_CLASSPATH"]]
    bundle = work / "bundle.zip"
    subprocess.run([*java, CIPHER, "decrypt", "--in", archive, "--out", bundle, "--aad", archive.name],
                   env=env, check=True)
    manifest, sql, evidence = restore.extract_and_verify_bundle(bundle, work)
    if manifest["sourceDatabase"] != source_db or restore.sha256_file(sql) != backup["sqlSha256"]:
        raise ValueError("Business restore received a different dump")
    user = env["RESTORE_VERIFY_USER"]
    password = env["RESTORE_VERIFY_PASSWORD"]
    cnf = work / "restore.cnf"
    restore.write_mysql_defaults_file(cnf, host, port, user, password)
    client = restore.resolve_mysql_tool("mysql", bins[0] if bins else None)
    restore.verify_mysql_least_privilege(client, cnf, {source_db}, False)
    mysql = [client, f"--defaults-extra-file={cnf}"]
    subprocess.run([*mysql, "-e", f"CREATE DATABASE `{schema}` CHARACTER SET utf8mb4"], check=True)
    try:
        with sql.open("rb") as stream:
            subprocess.run([*mysql, "--binary-mode", schema], stdin=stream, check=True)
        url = prefix + schema + query
        env.update(MYSQL_TEST_URL=url, MYSQL_TEST_USER=user, MYSQL_TEST_PASSWORD=password,
                   MODEL_BLOB_DIR=str(evidence))
        del env["BACKUP_ENCRYPTION_KEY"], env["JDBC_URL"]
        verify = [*java, VERIFIER, "--jdbc-url", url, "--user", user, "--password-env",
                  "MYSQL_TEST_PASSWORD", "--evidence-dir", evidence]
        def verify_import():
            status = report(verify, env)
            for field in ("totalSnapshotRows", "encryptedRows", "decodedAggregates", "verifiedEvidenceBlobs"):
                if status[field] != restored[field]:
                    raise ValueError(f"Business restore changed {field}")
        verify_import()
        replay = [*java, PROBE, "replay", directory, "--mysql"]
        subprocess.run(replay, env=env, check=True)
        new_key = "rotated:" + secrets.token_hex(32)
        old_key = env["PII_KEYS"]
        env.update(PII_KEYS=old_key + "," + new_key, PII_ACTIVE_KEY_ID="rotated")
        subprocess.run([*java, PROBE, "rotate", directory, "--mysql"], env=env, check=True)
        before, claims = json.loads((directory / "encrypted-snapshots.json").read_text())
        after, new_claims = json.loads((directory / "rotated-snapshots.json").read_text())
        if before.keys() != after.keys() or claims != new_claims:
            raise ValueError("Rotation changed row identities or unique claims")
        differences = 0
        for key, value in before.items():
            version, digest = value.split(":")
            rotated_version, rotated_digest = after[key].split(":")
            if version != rotated_version:
                raise ValueError("Rotation changed an aggregate version")
            differences += digest != rotated_digest
        if differences != restored["encryptedRows"]:
            raise ValueError("Rotation did not replace exactly the encrypted payloads")
        old_only = subprocess.run(verify, env={**env, "PII_KEYS": old_key, "PII_ACTIVE_KEY_ID": "interop"},
                                  capture_output=True)
        if old_only.returncode == 0 or b"PII_DECRYPTION_FAILED" not in old_only.stderr:
            raise ValueError("Retired-key-only verifier did not reject rotated payloads as expected")
        print("retired-key-only verifier rejected rotated ciphertext: PII_DECRYPTION_FAILED", flush=True)
        env["PII_KEYS"] = new_key
        verify_import()
        subprocess.run(replay, env=env, check=True)
        print("restored receipts replayed before and after rotation in separate JVMs; final keyring=rotated", flush=True)
    finally:
        subprocess.run([*mysql, "-e", f"DROP DATABASE `{schema}`"], check=True)


if __name__ == "__main__":
    main()
