#!/usr/bin/env python3
"""真实 Spring Boot fat-jar + HikariCP + MySQL 8 端到端冒烟验证（仅允许连接 *_test 隔离库）。"""
from pathlib import Path
import json, os, secrets, shutil, socket, subprocess, sys, tempfile, time, urllib.request

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
JAR = R / 'market-app/target/market-app-2.1.0-candidate.jar'


def main():
    if not JAR.exists():
        raise SystemExit(f'Missing {JAR}; run mvn clean verify first')
    jdbc_url = os.environ.get('MYSQL_TEST_URL', '')
    if '_test' not in jdbc_url:
        raise SystemExit('MYSQL_TEST_URL must point to an isolated *_test database')
    db_user = os.environ['MYSQL_TEST_USER']
    db_password = os.environ['MYSQL_TEST_PASSWORD']

    sock = socket.socket()
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
    sock.close()

    tmp = Path(tempfile.mkdtemp(prefix='yifulu-spring-smoke-'))
    admin_login = 'spring_smoke_' + secrets.token_hex(4)
    admin_password = secrets.token_urlsafe(20)
    env = {
        **os.environ,
        'PORT': str(port),
        'STORE_BACKEND': 'mysql',
        'JDBC_URL': jdbc_url,
        'DB_USER': db_user,
        'DB_PASSWORD': db_password,
        'PICKUP_SECRET': secrets.token_hex(32),
        'BOOTSTRAP_ADMIN_LOGIN': admin_login,
        'BOOTSTRAP_ADMIN_PASSWORD': admin_password,
        'DATA_DIR': str(tmp / 'data'),
        'LIVE_MODE': 'false',
        'TEST_PAYMENTS_ENABLED': 'true',
    }
    log_path = tmp / 'spring.log'
    with log_path.open('w', encoding='utf-8') as logf:
        proc = subprocess.Popen(
            ['java', '-Dfile.encoding=UTF-8', '-jar', str(JAR)],
            cwd=R,
            env=env,
            stdout=logf,
            stderr=subprocess.STDOUT,
        )
        try:
            base = f'http://127.0.0.1:{port}'
            health = None
            csp = ''
            for _ in range(200):
                if proc.poll() is not None:
                    raise RuntimeError('Spring Boot exited early:\n' + log_path.read_text(encoding='utf-8', errors='replace')[-3000:])
                try:
                    with urllib.request.urlopen(base + '/api/health', timeout=1.5) as resp:
                        health = json.loads(resp.read().decode('utf-8'))
                        csp = resp.headers.get('Content-Security-Policy', '')
                        break
                except Exception:
                    time.sleep(0.15)
            if not health:
                raise RuntimeError('Spring Boot health endpoint did not become ready:\n' + log_path.read_text(encoding='utf-8', errors='replace')[-3000:])

            login_req = urllib.request.Request(
                base + '/api/auth/login',
                data=json.dumps({'login': admin_login, 'password': admin_password}).encode('utf-8'),
                headers={'Content-Type': 'application/json'},
                method='POST',
            )
            token = json.loads(urllib.request.urlopen(login_req, timeout=5).read().decode('utf-8'))['data']['token']
            me_req = urllib.request.Request(base + '/api/me', headers={'Authorization': 'Bearer ' + token})
            me = json.loads(urllib.request.urlopen(me_req, timeout=5).read().decode('utf-8'))['data']
            console_html = urllib.request.urlopen(base + '/console/index.html', timeout=5).read().decode('utf-8')
            logs = log_path.read_text(encoding='utf-8', errors='replace')

            summary = {
                'spring_boot_started': True,
                'hikari_pool_started': 'yifulu-clearance-wholesale-hikari' in logs,
                'health_up': health.get('data', {}).get('status') == 'UP',
                'browser_security_filter_active': 'default-src' in csp,
                'mysql_admin_session_verified': 'ADMIN' in me.get('platformRoles', []),
                'console_static_served': 'id="root"' in console_html,
            }
            assert all(summary.values()), f'Smoke verification failed: {summary}'
            out = {**summary, 'jar': JAR.name, 'storage': 'MySQL 8 + HikariCP'}
            (R / 'verification/results/spring-mysql-summary.json').write_text(
                json.dumps(out, ensure_ascii=False, indent=2) + '\n',
                encoding='utf-8',
            )
            print(json.dumps(out, ensure_ascii=False))
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
