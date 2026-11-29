"""Run the migration recovery probe on a fresh local MySQL 8 instance with synthetic credentials."""
import argparse
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--mysql-home", type=Path, required=True)
    parser.add_argument("--mysql-driver", type=Path, required=True)
    args = parser.parse_args()
    home = args.mysql_home.resolve()
    bins = home / "bin"
    suffix = ".exe" if os.name == "nt" else ""
    server = bins / ("mysqld" + suffix)
    client = bins / ("mysql" + suffix)
    admin = bins / ("mysqladmin" + suffix)
    driver = args.mysql_driver.resolve(strict=True)
    revisions = [subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
                                         cwd=ROOT, text=True).strip() for ref in (args.before, args.after)]
    if revisions[0] == revisions[1]:
        parser.error("Select two different revisions")
    with tempfile.TemporaryDirectory(prefix="model-mysql-") as tmp:
        work = Path(tmp)
        common = [server, "--no-defaults", f"--basedir={home}", f"--datadir={work / 'data'}",
                  "--innodb-buffer-pool-size=64M"]
        subprocess.run([*common, "--initialize-insecure"], cwd=work, check=True, timeout=120)
        password = secrets.token_hex(32)
        init = work / "init.sql"
        init.write_text(f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{password}';\n", encoding="ascii")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = {k: v for k, v in os.environ.items() if k.upper() in {
            "PATH", "SYSTEMROOT", "JAVA_HOME", "TEMP", "TMP", "TMPDIR", "HOME", "WINDIR", "USERPROFILE",
            "LANG", "LC_ALL", "PATHEXT", "COMSPEC", "SYSTEMDRIVE"}}
        root_env = {**env, "MYSQL_PWD": password}
        cli = ["--no-defaults", "--protocol=TCP", "-h127.0.0.1", f"-P{port}", "-uroot"]
        mysql = [client, *cli, "--default-character-set=utf8mb4"]
        process = subprocess.Popen([*common, "--bind-address=127.0.0.1", f"--port={port}", "--mysqlx=OFF",
                                    "--partial-revokes=ON", "--max-connections=32", f"--init-file={init}"],
                                   cwd=work, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            for _ in range(120):
                if process.poll() is not None:
                    raise RuntimeError("Disposable MySQL failed to start")
                ping = subprocess.run([*mysql, "-N", "-e", "SELECT VERSION()"], env=root_env,
                                      capture_output=True, text=True)
                if ping.returncode == 0:
                    break
                time.sleep(0.25)
            else:
                raise RuntimeError("Disposable MySQL startup timed out")
            init.unlink()
            restore_user = "model_restore"
            restore_pass = secrets.token_hex(32)
            schema = f"yifulu_rv_{secrets.token_hex(8)}_restore_verify_test"
            # With partial_revokes enabled, underscores in this exact database grant are literal.
            account = f"'{restore_user}'@'localhost'"
            grants = (f"CREATE USER {account} IDENTIFIED BY '{restore_pass}'; "
                      f"GRANT ALL PRIVILEGES ON `{schema}`.* TO {account};")
            subprocess.run(mysql, input=grants, text=True, env=root_env, check=True)
            env.update(ALLOW_TEST_DATABASE="true", MYSQL_TEST_USER="root", MYSQL_TEST_PASSWORD=password,
                       RESTORE_VERIFY_USER=restore_user, RESTORE_VERIFY_PASSWORD=restore_pass,
                       MODEL_RECOVERY_SCHEMA=schema)
            print(f"MySQL {ping.stdout.strip()} on disposable loopback instance; restore grant=one schema", flush=True)
            for revision, var in zip(revisions, ("MYSQL_TEST_URL", "MYSQL_REVERSE_TEST_URL")):
                source = "model_" + secrets.token_hex(8) + "_test"
                subprocess.run([*mysql, "-e", f"CREATE DATABASE {source} CHARACTER SET utf8mb4"],
                               env=root_env, check=True)
                paths = subprocess.check_output(["git", "ls-tree", "-r", "--name-only", revision, "db/migration"],
                                                cwd=ROOT, text=True).splitlines()
                migrations = [p for p in paths if Path(p).name.startswith("V") and p.endswith(".sql")]
                for p in sorted(migrations, key=lambda p: int(Path(p).name.split("__")[0][1:])):
                    sql = subprocess.check_output(["git", "show", f"{revision}:{p}"], cwd=ROOT)
                    subprocess.run([*mysql, source], input=sql, env=root_env, check=True)
                env[var] = (f"jdbc:mysql://127.0.0.1:{port}/{source}"
                            "?allowPublicKeyRetrieval=true&useSSL=false&serverTimezone=UTC")
            subprocess.run([sys.executable, ROOT / "verification/probes/model_migration.py", *revisions,
                            "--audit-moves", "--mysql-driver", driver, "--recovery", "--mysql-bin", bins],
                           env=env, cwd=ROOT, check=True)
        finally:
            if process.poll() is None:
                try:
                    subprocess.run([admin, *cli, "shutdown"], env=root_env, capture_output=True, timeout=20)
                    process.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=20)


if __name__ == "__main__":
    main()
