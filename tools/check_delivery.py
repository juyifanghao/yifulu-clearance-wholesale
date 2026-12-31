#!/usr/bin/env python3
"""离线静态、契约同步与可选运行态结果校验（显式 UTF-8，零并行分支冲突；非 Spring/MySQL/WXML 编译器）。"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, ast, datetime, json, os, re, shutil, subprocess, sys, xml.etree.ElementTree as ET

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
EXCLUDED_DIRS = {'.git', '.build', '__pycache__', 'target', 'runtime-data', 'node_modules', 'miniprogram_npm', 'dist', 'console'}
EXCLUDED_FILES = {'project.private.config.json', 'FILE_MANIFEST.json'}
results = []


def check(name, fn):
    try:
        fn()
        results.append({'name': name, 'result': 'PASS'})
    except Exception as e:
        results.append({'name': name, 'result': 'FAIL', 'error': str(e)})


def files(ext):
    return sorted(
        p for p in R.rglob('*' + ext)
        if not any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts)
        and p.relative_to(R).parts[:2] != ('verification', 'results')
        and p.name not in EXCLUDED_FILES
    )


def assert_no_xml_entities_in_wxml_mustache(text: str, rel: str) -> None:
    for match in re.finditer(r'\{\{(.*?)\}\}', text, flags=re.S):
        inner = match.group(1)
        if re.search(r'&(?:amp|lt|gt);', inner):
            raise ValueError(f'XML entity inside WXML mustache expression in {rel}: {{{{{inner}}}}}')


def normalize_wxml_for_xml_check(text: str, rel: str = '') -> str:
    assert_no_xml_entities_in_wxml_mustache(text, rel)

    def escape_mustache(match: re.Match) -> str:
        inner = match.group(1)
        inner = re.sub(r'&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)', '&amp;', inner)
        inner = inner.replace('<', '&lt;').replace('>', '&gt;')
        return '{{' + inner + '}}'

    return re.sub(r'\{\{(.*?)\}\}', escape_mustache, text, flags=re.S)


def pom_version(pom_path):
    ns = {'m': 'http://maven.apache.org/POM/4.0.0'}
    root = ET.fromstring(pom_path.read_text(encoding='utf-8'))
    ver = root.findtext('m:version', namespaces=ns) or root.findtext('m:parent/m:version', namespaces=ns)
    art = root.findtext('m:artifactId', namespaces=ns)
    assert ver and art, f'Missing version/artifactId in {pom_path}'
    return art.strip(), ver.strip()


def check_brand_config_sync():
    subprocess.run(
        [sys.executable, str(R / 'tools/sync_brand_config.py'), '--check'],
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
    )


def check_shared_client_domain_sync():
    subprocess.run(
        [sys.executable, str(R / 'tools/sync_shared_client_domain.py'), '--check'],
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
    )


def check_contracts_sync():
    api = json.loads((R / 'docs/api/openapi.json').read_text(encoding='utf-8'))
    reg = json.loads((R / 'docs/api/command-registry.json').read_text(encoding='utf-8'))
    assert api.get('openapi'), 'docs/api/openapi.json missing openapi version field'
    assert isinstance(api.get('paths'), dict) and api['paths'], 'docs/api/openapi.json missing paths'
    assert isinstance((api.get('components') or {}).get('schemas'), dict), 'docs/api/openapi.json missing components.schemas'
    cmd_paths = [p for p in api['paths'] if p.startswith('/api/commands/')]
    assert len(reg) >= 1 and len(cmd_paths) == len(reg), f'Command registry mismatch: reg={len(reg)}, cmd_paths={len(cmd_paths)}'
    for cmd in reg:
        assert '/api/commands/' + cmd in api['paths'], f'Missing command path {cmd}'
    subprocess.run(
        [sys.executable, str(R / 'tools/generate_client_contracts.py'), '--check'],
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
    )


check_contracts_and_sdd = check_contracts_sync


def check_dockerfile_version():
    _, root_ver = pom_version(R / 'pom.xml')
    app_art, app_ver = pom_version(R / 'market-app/pom.xml')
    assert root_ver == app_ver, f'POM version mismatch: {root_ver} vs {app_ver}'
    expected_jar = f'/src/market-app/target/{app_art}-{app_ver}.jar'
    dockerfile = (R / 'Dockerfile').read_text(encoding='utf-8')
    assert f'test -s {expected_jar}' in dockerfile, f'Dockerfile missing build existence check: test -s {expected_jar}'
    assert f'COPY --from=build {expected_jar} /app/market.jar' in dockerfile, f'Dockerfile missing exact jar copy: {expected_jar}'
    assert 'command -v curl >/dev/null' in dockerfile, 'Dockerfile runtime stage must verify curl availability for readiness healthcheck'
    assert '-XX:MaxRAMPercentage=70.0' in dockerfile, 'Dockerfile must configure container-aware JVM MaxRAMPercentage'
    assert '-XX:+ExitOnOutOfMemoryError' in dockerfile, 'Dockerfile must configure -XX:+ExitOnOutOfMemoryError fail-fast'
    assert 'STORE_BACKEND=mysql-v2' in dockerfile, 'Dockerfile must default STORE_BACKEND to mysql-v2'
    assert not re.search(r'STORE_BACKEND=mysql(?![-\w])', dockerfile), 'Dockerfile must not drift back to retired STORE_BACKEND=mysql (v1)'
    assert 'HEALTHCHECK' in dockerfile and '/actuator/health/readiness' in dockerfile, 'Dockerfile must declare HEALTHCHECK probing /actuator/health/readiness'
    assert not (R / 'deploy/Dockerfile').exists(), 'Retired deploy/Dockerfile must remain deleted (root Dockerfile is the single source of truth)'
    assert not (R / 'db/migration').exists(), 'Retired v1 db/migration/ directory must remain deleted (only db/migration-v2/ is active)'
    assert '2.0.0-candidate' not in dockerfile, 'Stale 2.0.0-candidate reference in Dockerfile'


def check_secret_ignore_hygiene():
    gitignore_path = R / '.gitignore'
    dockerignore_path = R / '.dockerignore'
    assert gitignore_path.is_file(), 'Missing .gitignore'
    assert dockerignore_path.is_file(), 'Missing .dockerignore'

    ordered_ignore_rules = [
        '.env',
        '.env.*',
        '!.env.example',
        '!.env.prod.example',
        '!.env.backup.example',
        '**/.env',
        '**/.env.*',
        '!**/.env.example',
        '!**/.env.prod.example',
        '!**/.env.backup.example',
    ]
    for ignore_path in (gitignore_path, dockerignore_path):
        lines = [
            line.strip()
            for line in ignore_path.read_text(encoding='utf-8').splitlines()
            if line.strip() and not line.strip().startswith('#')
        ]
        last_idx = -1
        for req in ordered_ignore_rules:
            assert req in lines, f'{ignore_path.name} missing required secret ignore rule: {req}'
            idx = lines.index(req)
            assert idx > last_idx, (
                f'{ignore_path.name} rule order violation for {req!r} (negation rules must follow wildcard ignores)'
            )
            last_idx = idx

    must_ignore = (
        '.env',
        '.env.prod',
        '.env.backup',
        '.env.local',
        'config/.env.prod',
        'clients/admin-web/.env.local',
    )
    must_keep = (
        '.env.example',
        '.env.prod.example',
        '.env.backup.example',
        'clients/admin-web/.env.example',
    )

    res_index = subprocess.run(
        ['git', 'check-ignore', '-z', '--stdin'],
        cwd=R,
        input=('\0'.join(must_ignore) + '\0').encode('utf-8'),
        capture_output=True,
        check=False,
    )
    ignored_index = {p for p in res_index.stdout.decode('utf-8', errors='replace').split('\0') if p}
    missing_index = [p for p in must_ignore if p not in ignored_index]
    assert not missing_index, f'git check-ignore [] must ignore secret file paths: {missing_index}'

    res_no_index = subprocess.run(
        ['git', 'check-ignore', '-z', '--no-index', '--stdin'],
        cwd=R,
        input=('\0'.join((*must_ignore, *must_keep)) + '\0').encode('utf-8'),
        capture_output=True,
        check=False,
    )
    ignored_no_index = {p for p in res_no_index.stdout.decode('utf-8', errors='replace').split('\0') if p}
    missing_no_index = [p for p in must_ignore if p not in ignored_no_index]
    assert not missing_no_index, f"git check-ignore ['--no-index'] must ignore secret file paths: {missing_no_index}"
    badly_ignored = [p for p in must_keep if p in ignored_no_index]
    assert not badly_ignored, f'git check-ignore --no-index must NOT ignore template files: {badly_ignored}'

    tracked = subprocess.run(
        ['git', '-c', 'core.quotepath=false', 'ls-files'],
        cwd=R,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
        check=True,
    ).stdout.splitlines()
    forbidden_secret_files = [
        p for p in tracked
        if p.lower().endswith(('.pem', '.key', '.p12', '.pfx'))
        or Path(p).name in ('.env', '.env.prod', '.env.backup', '.env.local')
    ]
    assert not forbidden_secret_files, f'Tracked secret/private-key files are forbidden: {forbidden_secret_files}'


def check_prod_compose_hygiene():
    dev_compose_path = R / 'compose.yaml'
    prod_compose_path = R / 'compose.prod.yaml'
    prod_env_example_path = R / '.env.prod.example'
    backup_env_example_path = R / '.env.backup.example'
    assert dev_compose_path.is_file(), 'Missing compose.yaml'
    assert prod_compose_path.is_file(), 'Missing compose.prod.yaml'
    assert prod_env_example_path.is_file(), 'Missing .env.prod.example'
    assert backup_env_example_path.is_file(), 'Missing .env.backup.example'
    assert (R / 'tools/check_prod_env.py').is_file(), 'Missing tools/check_prod_env.py'

    dev_text = dev_compose_path.read_text(encoding='utf-8')
    assert 'LIVE_MODE=false' in dev_text and 'LIVE_MODE: "false"' in dev_text, (
        'compose.yaml must remain local/demo only (LIVE_MODE=false)'
    )
    assert 'STORE_BACKEND: mysql-v2' in dev_text, (
        'compose.yaml must use STORE_BACKEND: mysql-v2'
    )

    prod_text = prod_compose_path.read_text(encoding='utf-8')
    required_literals = [
        'LIVE_MODE: "true"',
        'STORE_BACKEND: "mysql-v2"',
        'TEST_PAYMENTS_ENABLED: "false"',
        'WECHAT_PAY_SIMULATOR_ENABLED: "false"',
        'WECHAT_SHIPPING_SIMULATOR_ENABLED: "false"',
        'PII_ALLOW_PLAINTEXT_READ: "${PII_ALLOW_PLAINTEXT_READ:-false}"',
        'BOOTSTRAP_ADMIN_LOGIN: "${BOOTSTRAP_ADMIN_LOGIN-market_admin}"',
        'BOOTSTRAP_ADMIN_PASSWORD: "${BOOTSTRAP_ADMIN_PASSWORD:-}"',
        'ENABLED_SCENES: "${ENABLED_SCENES:-WHOLESALE}"',
        'ALLOWED_SELLER_TYPES: "${ALLOWED_SELLER_TYPES:-SELF_OPERATED}"',
        'PC_STOREFRONT_ENABLED: "${PC_STOREFRONT_ENABLED:-false}"',
        'BANK_ACCOUNT_NAME: "${BANK_ACCOUNT_NAME:-}"',
        'BANK_OPEN_BRANCH: "${BANK_OPEN_BRANCH:-}"',
        'BANK_ACCOUNT_NO: "${BANK_ACCOUNT_NO:-}"',
        'LOGISTICS_TRACKING_ENDPOINT: "${LOGISTICS_TRACKING_ENDPOINT:-}"',
        'LOGISTICS_TRACKING_API_KEY: "${LOGISTICS_TRACKING_API_KEY:-}"',
        'WAYBILL_ENDPOINT: "${WAYBILL_ENDPOINT:-}"',
        'WAYBILL_API_KEY: "${WAYBILL_API_KEY:-}"',
        'WX_MERCHANT_API_V3_KEY: "${WX_MERCHANT_API_V3_KEY:-}"',
        'WECHAT_API_V3_KEY: "${WECHAT_API_V3_KEY:-}"',
        'read_only: true',
        'pids_limit: 256',
        'JAVA_TOOL_OPTIONS: "${JAVA_TOOL_OPTIONS:--XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Xss512k -XX:+UseG1GC -XX:MaxGCPauseMillis=100}"',
        '/actuator/health/readiness',
        '127.0.0.1:${APP_PORT:-8080}:8080',
        '/app/runtime-data',
    ]
    for expected in required_literals:
        assert expected in prod_text, f'compose.prod.yaml missing required setting: {expected}'

    assert re.search(r'^\s*cap_drop:\s*(?:\[\s*ALL\s*\]|\r?\n\s*-\s*ALL\b)', prod_text, flags=re.M), (
        'compose.prod.yaml must drop all Linux capabilities via cap_drop: [ALL]'
    )

    assert not re.search(r'^\s*BACKUP_ENCRYPTION_KEY\s*:', prod_text, flags=re.M), (
        'compose.prod.yaml must NOT inject BACKUP_ENCRYPTION_KEY into online app container environment'
    )

    required_fail_fast_vars = [
        'JDBC_URL',
        'DB_USER',
        'DB_PASSWORD',
        'PICKUP_SECRET',
        'PII_KEYS',
        'PII_ACTIVE_KEY_ID',
        'PII_BLIND_INDEX_KEY',
        'TRUSTED_PROXY_CIDRS',
        'FUNDS_APPROVAL_REF',
        'CATEGORY_APPROVAL_REF',
    ]
    for var_name in required_fail_fast_vars:
        pattern = rf'{var_name}:\s*"\$\{{{var_name}:\?[^}}]+\}}"'
        assert re.search(pattern, prod_text), (
            f'compose.prod.yaml must enforce fail-fast placeholder ${{{var_name}:?...}}'
        )

    prod_env_text = prod_env_example_path.read_text(encoding='utf-8')
    for var_name in (
        *required_fail_fast_vars,
        'BOOTSTRAP_ADMIN_LOGIN',
        'BOOTSTRAP_ADMIN_PASSWORD',
        'PII_ALLOW_PLAINTEXT_READ',
        'BANK_ACCOUNT_NAME',
        'BANK_OPEN_BRANCH',
        'BANK_ACCOUNT_NO',
        'LOGISTICS_TRACKING_ENDPOINT',
        'LOGISTICS_TRACKING_API_KEY',
        'WAYBILL_ENDPOINT',
        'WAYBILL_API_KEY',
        'WX_MERCHANT_API_V3_KEY',
        'WECHAT_API_V3_KEY',
    ):
        assert re.search(rf'^{var_name}=', prod_env_text, flags=re.M), (
            f'.env.prod.example missing documented key: {var_name}='
        )
    assert not re.search(r'^BACKUP_ENCRYPTION_KEY=', prod_env_text, flags=re.M), (
        '.env.prod.example must keep BACKUP_ENCRYPTION_KEY separated in .env.backup.example'
    )

    backup_env_text = backup_env_example_path.read_text(encoding='utf-8')
    for var_name in (
        'BACKUP_ENCRYPTION_KEY',
        'RESTORE_VERIFY_JDBC_URL',
        'RESTORE_VERIFY_USER',
        'RESTORE_VERIFY_PASSWORD',
    ):
        assert re.search(rf'^{var_name}=', backup_env_text, flags=re.M), (
            f'.env.backup.example missing documented key: {var_name}='
        )


def check_web_package_hygiene():
    pkg = json.loads((R / 'clients/admin-web/package.json').read_text(encoding='utf-8'))
    for section in ('dependencies', 'devDependencies'):
        for dep, spec in (pkg.get(section) or {}).items():
            assert spec not in ('latest', '*', 'next'), f'Floating version forbidden in package.json ({section}.{dep}={spec})'
    assert 'lint' in (pkg.get('scripts') or {}), 'clients/admin-web/package.json must define a lint script'
    web_dir = R / 'clients/admin-web'
    oxlint_bin = web_dir / 'node_modules' / '.bin' / ('oxlint.cmd' if sys.platform == 'win32' else 'oxlint')
    if oxlint_bin.exists():
        npm = shutil.which('npm')
        assert npm, 'npm not found'
        subprocess.run(
            [npm, 'run', 'lint'],
            cwd=web_dir,
            check=True,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
        )


JAVA_COMMENT_OR_LITERAL_RE = re.compile(
    r'"""(?:\\[\s\S]|"(?!"")|[^"\\])*"""'
    r'|"(?:\\.|[^"\\\r\n])*"'
    r"|'(?:\\.|[^'\\\r\n])*'"
    r'|/\*[\s\S]*?\*/'
    r'|//[^\r\n]*'
)
JAVA_WILDCARD_IMPORT_RE = re.compile(
    r'\bimport\s+(?:static\s+)?(?:[A-Za-z_$][\w$]*\s*\.\s*)+\*\s*;'
)


def strip_java_comments_and_literals(source: str) -> str:
    return JAVA_COMMENT_OR_LITERAL_RE.sub(
        lambda m: re.sub(r'[^\n]', ' ', m.group(0)),
        source,
    )


def check_production_java_wildcard_imports(root: Path = R) -> None:
    java_files = sorted(root.glob('market-*/src/main/java/**/*.java'))
    assert java_files, f'No production Java source files found under {root}/market-*/src/main/java'
    violations: list[str] = []
    for path in java_files:
        raw = path.read_text(encoding='utf-8')
        clean = strip_java_comments_and_literals(raw)
        for match in JAVA_WILDCARD_IMPORT_RE.finditer(clean):
            line_no = clean.count('\n', 0, match.start()) + 1
            snippet = ' '.join(raw[match.start():match.end()].split())
            violations.append(f'{path.relative_to(root).as_posix()}:{line_no}: {snippet}')
    assert not violations, (
        'Wildcard imports are forbidden in production Java sources (market-*/src/main/java): '
        + '; '.join(violations)
    )


JS_COMMENT_RE = re.compile(r'/\*[\s\S]*?\*/|//[^\r\n]*')
MP_RAW_UTC_SLICE_RE = re.compile(
    r'(?:\.replace\s*\(\s*(?:[\'"]T[\'"]|/T/g?)\s*,\s*[\'"] [\'"]\s*\)\s*\.(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:10|16|19)\s*\))'
    r'|(?:\.toISOString\s*\(\s*\)\s*\.(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:10|16|19)\s*\))'
    r'|(?:\.toISOString\s*\(\s*\)\s*\.split\s*\(\s*[\'"]T[\'"]\s*\))'
    r'|(?:\b(?:createdAt|updatedAt|paidAt|expiresAt|occurredAt|submittedAt|shippedAt|receivedAt|reviewedAt|refundedAt|verifiedAt|confirmedAt|deadlineAt|timestamp)\s*\.(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:10|16|19)\s*\))'
)


def check_mini_program_utc_slice_hygiene(root: Path = R) -> None:
    mp_root = root / 'clients/mini-program'
    assert mp_root.is_dir(), f'Missing mini-program directory: {mp_root}'
    js_files = sorted(mp_root.rglob('*.js'))
    assert js_files, f'No JS files found under {mp_root}'
    violations: list[str] = []
    for path in js_files:
        rel = path.relative_to(root).as_posix()
        if rel == 'clients/mini-program/utils/format.js' or '/generated/' in rel or '/node_modules/' in rel:
            continue
        raw = path.read_text(encoding='utf-8')
        clean = JS_COMMENT_RE.sub(lambda m: re.sub(r'[^\n]', ' ', m.group(0)), raw)
        for match in MP_RAW_UTC_SLICE_RE.finditer(clean):
            line_no = clean.count('\n', 0, match.start()) + 1
            snippet = ' '.join(raw[match.start():match.end()].split())
            violations.append(f'{rel}:{line_no}: {snippet}')
    assert not violations, (
        'Raw UTC timestamp slicing is forbidden in mini-program JS (use utils/format.js Shanghai helpers): '
        + '; '.join(violations)
    )


AGENTS_MD_FORBIDDEN_SYMBOLS = (
    ('BuyerRef', re.compile(r'\bBuyerRef\b')),
    ('WMS', re.compile(r'\bWMS\b')),
    ('openapi-p0-vnext', re.compile(r'openapi-p0-vnext')),
)
ACTIVE_NAV_MARKDOWN_DOCS = (
    'AGENTS.md',
    'README.md',
    'docs/README.md',
    'clients/mini-program/README.md',
    'docs/arch-governance/00-index.md',
)
MD_LINK_RE = re.compile(r'(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)')


def check_agent_doc_hygiene(root: Path = R) -> None:
    agents_md = root / 'AGENTS.md'
    assert agents_md.is_file(), f'Missing root AGENTS.md: {agents_md}'
    agents_text = agents_md.read_text(encoding='utf-8')
    phantom_hits = [
        label for label, pat in AGENTS_MD_FORBIDDEN_SYMBOLS if pat.search(agents_text)
    ]
    assert not phantom_hits, (
        'AGENTS.md references archived/non-existent symbols: ' + ', '.join(phantom_hits)
    )

    broken_links: list[str] = []
    for rel_doc in ACTIVE_NAV_MARKDOWN_DOCS:
        doc_path = root / rel_doc
        if not doc_path.is_file():
            continue
        text = doc_path.read_text(encoding='utf-8')
        for match in MD_LINK_RE.finditer(text):
            raw_target = match.group(1).strip()
            if (
                not raw_target
                or raw_target.startswith(('#', 'http://', 'https://', 'mailto:', 'file://'))
                or '*' in raw_target
            ):
                continue
            target_no_anchor = raw_target.split('#', 1)[0].split('?', 1)[0]
            if not target_no_anchor or target_no_anchor.startswith('verification/results'):
                continue
            resolved = (doc_path.parent / target_no_anchor).resolve()
            if not resolved.exists():
                line_no = text.count('\n', 0, match.start()) + 1
                broken_links.append(f'{rel_doc}:{line_no} -> {raw_target}')
    assert not broken_links, (
        'Broken local Markdown links in active navigation docs: ' + '; '.join(broken_links)
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        '--allow-stale',
        action='store_true',
        help='兼容历史 CLI 参数（静态安全门禁无需运行态 summary）',
    )
    parser.parse_args()

    for p in files('.json'):
        check('JSON ' + str(p.relative_to(R)), lambda p=p: json.loads(p.read_text(encoding='utf-8')))

    for p in sorted(R.glob('**/pom.xml')):
        if any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts):
            continue
        check('XML ' + str(p.relative_to(R)), lambda p=p: ET.fromstring(p.read_text(encoding='utf-8')))

    js_files = sorted(files('.js') + files('.cjs'))
    def _check_js_file(p):
        try:
            subprocess.run(
                ['node', '--check', str(p)],
                check=True,
                capture_output=True,
                text=True,
                encoding='utf-8',
                errors='replace',
            )
            return {'name': 'JS ' + str(p.relative_to(R)), 'result': 'PASS'}
        except Exception as e:
            return {'name': 'JS ' + str(p.relative_to(R)), 'result': 'FAIL', 'error': str(e)}
    with ThreadPoolExecutor(max_workers=min(8, max(1, os.cpu_count() or 4))) as pool:
        results.extend(pool.map(_check_js_file, js_files))

    for p in files('.py'):
        check('Python ' + str(p.relative_to(R)), lambda p=p: ast.parse(p.read_text(encoding='utf-8')))

    for p in files('.wxml'):
        check(
            'WXML XML-shape ' + str(p.relative_to(R)),
            lambda p=p: ET.fromstring(
                '<root xmlns:wx="urn:wx">' + normalize_wxml_for_xml_check(p.read_text(encoding='utf-8'), str(p.relative_to(R))) + '</root>'
            ),
        )

    check('Production Java sources contain zero wildcard imports', check_production_java_wildcard_imports)
    check('Mini-program JS contains zero raw UTC timestamp slices', check_mini_program_utc_slice_hygiene)
    check('Agent instruction phantom symbols and active doc links', check_agent_doc_hygiene)
    check('Brand config / Web / Mini-program sync', check_brand_config_sync)
    check('Shared client domain / Mini-program sync', check_shared_client_domain_sync)
    check('OpenAPI commands / paths / client contract sync', check_contracts_sync)
    check('Dockerfile jar matches POM version', check_dockerfile_version)
    check('Git and Docker secret .env.* ignore rules and tracked key guard', check_secret_ignore_hygiene)
    check('Production compose.prod.yaml security & secret gates', check_prod_compose_hygiene)
    check('Admin-web pinned versions and oxlint gate', check_web_package_hygiene)

    fail = sum(x['result'] == 'FAIL' for x in results)
    print(json.dumps({'passed': len(results) - fail, 'failed': fail}, ensure_ascii=False))
    for item in results:
        if item['result'] == 'FAIL':
            print(item)
    return 1 if fail else 0


if __name__ == '__main__':
    sys.exit(main())
