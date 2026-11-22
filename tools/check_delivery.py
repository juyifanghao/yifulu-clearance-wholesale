#!/usr/bin/env python3
"""离线静态与交付一致性校验（显式 UTF-8，跨平台可执行；非 Spring/MySQL/WXML 编译器）。"""
from pathlib import Path
import ast, hashlib, json, re, subprocess, sys, xml.etree.ElementTree as ET

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
EXCLUDED_DIRS = {'.git', '.build', '__pycache__', 'target', 'runtime-data', 'node_modules', 'dist', 'console'}
EXCLUDED_FILES = {'project.private.config.json'}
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
        if not any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts) and p.name not in EXCLUDED_FILES
    )


for p in files('.json'):
    if 'results' in p.relative_to(R).parts:
        continue
    check('JSON ' + str(p.relative_to(R)), lambda p=p: json.loads(p.read_text(encoding='utf-8')))

for p in sorted(R.glob('**/pom.xml')):
    if any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts):
        continue
    check('XML ' + str(p.relative_to(R)), lambda p=p: ET.fromstring(p.read_text(encoding='utf-8')))

for p in sorted(files('.js') + files('.cjs')):
    check(
        'JS ' + str(p.relative_to(R)),
        lambda p=p: subprocess.run(
            ['node', '--check', str(p)],
            check=True,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
        ),
    )

for p in files('.py'):
    check('Python ' + str(p.relative_to(R)), lambda p=p: ast.parse(p.read_text(encoding='utf-8')))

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


for p in files('.wxml'):
    check(
        'WXML XML-shape ' + str(p.relative_to(R)),
        lambda p=p: ET.fromstring('<root xmlns:wx="urn:wx">' + normalize_wxml_for_xml_check(p.read_text(encoding='utf-8'), str(p.relative_to(R))) + '</root>'),
    )


def pom_version(pom_path):
    ns = {'m': 'http://maven.apache.org/POM/4.0.0'}
    root = ET.fromstring(pom_path.read_text(encoding='utf-8'))
    ver = root.findtext('m:version', namespaces=ns) or root.findtext('m:parent/m:version', namespaces=ns)
    art = root.findtext('m:artifactId', namespaces=ns)
    assert ver and art, f'Missing version/artifactId in {pom_path}'
    return art.strip(), ver.strip()


def check_contracts_and_sdd():
    api = json.loads((R / 'docs/api/openapi.json').read_text(encoding='utf-8'))
    reg = json.loads((R / 'docs/api/command-registry.json').read_text(encoding='utf-8'))
    sdds = sorted((R / 'docs/sdd').glob('SDD-[0-9][0-9][0-9]-*.md'))
    cmd_paths = [p for p in api['paths'] if p.startswith('/api/commands/')]
    non_cmd_paths = [p for p in api['paths'] if not p.startswith('/api/commands/')]
    assert len(reg) >= 48 and len(cmd_paths) == len(reg), f'Command registry mismatch: reg={len(reg)}, cmd_paths={len(cmd_paths)}'
    assert len(non_cmd_paths) >= 21, f'Expected >=21 non-command paths, got {len(non_cmd_paths)}'
    for cmd in reg:
        assert '/api/commands/' + cmd in api['paths'], f'Missing command path {cmd}'
    assert 'get' in api['paths']['/api/order-media/{orderId}/{evidenceId}']
    assert len(sdds) >= 15, f'Expected >=15 SDDs, got {len(sdds)}'
    for sid in range(len(sdds)):
        assert len(list((R / 'docs/sdd').glob(f'SDD-{sid:03}-*.md'))) == 1
    subprocess.run(
        [sys.executable, str(R / 'tools/generate_client_contracts.py'), '--check'],
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
    )


def check_dockerfile_version():
    _, root_ver = pom_version(R / 'pom.xml')
    app_art, app_ver = pom_version(R / 'market-app/pom.xml')
    assert root_ver == app_ver, f'POM version mismatch: {root_ver} vs {app_ver}'
    expected_jar = f'/src/market-app/target/{app_art}-{app_ver}.jar'
    dockerfile = (R / 'Dockerfile').read_text(encoding='utf-8')
    assert f'test -s {expected_jar}' in dockerfile, f'Dockerfile missing build existence check: test -s {expected_jar}'
    assert f'COPY --from=build {expected_jar} /app/market.jar' in dockerfile, f'Dockerfile missing exact jar copy: {expected_jar}'
    assert '2.0.0-candidate' not in dockerfile, 'Stale 2.0.0-candidate reference in Dockerfile'


def check_summaries_and_reports():
    core = json.loads((R / 'verification/results/core-summary.json').read_text(encoding='utf-8'))
    http = json.loads((R / 'verification/results/http-summary.json').read_text(encoding='utf-8'))
    client = json.loads((R / 'verification/results/client-summary.json').read_text(encoding='utf-8'))
    assert core['failed'] == 0 and core['exit_code'] == 0, f'Core/WeChat suite has failures: {core}'
    assert http['failed'] == 0, f'HTTP suite has failures: {http}'
    assert client['failed'] == 0, f'Client suite has failures: {client}'

    _, ver = pom_version(R / 'pom.xml')
    api = json.loads((R / 'docs/api/openapi.json').read_text(encoding='utf-8'))
    reg = json.loads((R / 'docs/api/command-registry.json').read_text(encoding='utf-8'))
    manifest = json.loads((R / 'FILE_MANIFEST.json').read_text(encoding='utf-8'))
    prod_java = len(list(R.glob('market-*/src/main/java/**/*.java')))
    domain_java = len(list((R / 'market-domain/src/main/java').rglob('*.java')))
    sdd_count = len(list((R / 'docs/sdd').glob('SDD-[0-9][0-9][0-9]-*.md')))
    mini_pages = len(json.loads((R / 'clients/mini-program/app.json').read_text(encoding='utf-8'))['pages'])
    expected_static = len(results) + 1

    assert manifest['release'] == ver, f'Manifest release {manifest["release"]} != {ver}'
    counts = manifest['counts']
    assert counts['production_java'] == prod_java
    assert counts['domain_java'] == domain_java
    assert counts['sdd'] == sdd_count
    assert counts['commands'] == len(reg)
    assert counts['openapi_paths'] == len(api['paths'])
    assert counts['mini_pages'] == mini_pages

    expected_paths = set()
    for path in R.rglob('*'):
        rel = path.relative_to(R)
        if (
            not path.is_file()
            or any(part in EXCLUDED_DIRS for part in rel.parts)
            or rel.as_posix() == 'FILE_MANIFEST.json'
            or rel.parts[:2] == ('verification', 'results')
            or path.name.endswith('.tsbuildinfo')
            or path.name in EXCLUDED_FILES
        ):
            continue
        expected_paths.add(rel.as_posix())
    manifest_entries = {entry['path']: entry for entry in manifest.get('files', [])}
    assert set(manifest_entries) == expected_paths, 'FILE_MANIFEST file set is stale'
    for rel_text, entry in manifest_entries.items():
        path = R / rel_text
        data = path.read_bytes()
        assert entry['bytes'] == len(data), f'FILE_MANIFEST byte count stale: {rel_text}'
        assert entry['sha256'] == hashlib.sha256(data).hexdigest(), f'FILE_MANIFEST hash stale: {rel_text}'

    core_p = core['suites']['core']['passed']
    wechat_p = core['suites']['wechat']['passed']
    http_p = http['passed']
    client_p = client['passed']
    schema_count = len(api.get('components', {}).get('schemas', {}))
    behavior_total = core_p + wechat_p + http_p + client_p

    report00 = (R / 'docs/00-交付与验证报告.md').read_text(encoding='utf-8')
    for token in [
        f'SDD-000～{sdd_count - 1:03}，共 {sdd_count} 份',
        f'{prod_java} 个生产源码文件，其中 {domain_java} 个领域文件',
        f'{core["production_sources_compiled"]} 个非 Spring 生产文件 + {core["verification_sources_compiled"]} 个验证程序',
        f'{len(reg)} 个已注册写命令；OpenAPI 共 {len(api["paths"])} 条路径、{schema_count} 个 schema',
        f'| 领域/Case/持久化本地行为 | {core_p} | 0 |',
        f'| 微信密码与协议处理 | {wechat_p} | 0 |',
        f'| 实际HTTP与进程重启 | {http_p} | 0 |',
        f'| 客户端契约 | {client_p} | 0 |',
        f'| JSON/XML/JS等静态检查 | {expected_static} | 0 |',
        f'前四项合计 **{behavior_total} 项本地行为/契约验证通过**',
    ]:
        assert token in report00, f'docs/00-交付与验证报告.md out of sync, missing: {token}'

    report21 = (R / 'docs/实施验收报告-v2.1.md').read_text(encoding='utf-8')
    for token in [
        f'{len(reg)} 个命令、{len(api["paths"])} 条路径、{sdd_count} 份 SDD',
        f'| 静态 JSON/XML/Node/Python/契约检查 | 通过，当前 {expected_static} 项（0 失败） |',
        f'| 微信小程序客户端契约验证 | {client_p} 通过，0 失败 |',
        f'| Java 领域与微信协议行为验证 | Core {core_p} 通过 / WeChat {wechat_p} 通过（0 失败） |',
        f'| 本地 HTTP 宿主与重启恢复验证 | {http_p} 通过，0 失败 |',
    ]:
        assert token in report21, f'docs/实施验收报告-v2.1.md out of sync, missing: {token}'


check('OpenAPI commands / paths / SDD registry sync', check_contracts_and_sdd)
check('Dockerfile jar matches POM version', check_dockerfile_version)
check('Reports and manifest match live verification results', check_summaries_and_reports)

fail = sum(x['result'] == 'FAIL' for x in results)
result = {
    'checks': results,
    'passed': len(results) - fail,
    'failed': fail,
    'limits': 'JSON/XML/Node syntax, Dockerfile version, and report-to-result consistency only. NOT actual WXML compiler or Maven/Spring/MySQL.',
}
(R / 'verification/results/static-summary.json').write_text(
    json.dumps(result, ensure_ascii=False, indent=2),
    encoding='utf-8',
)
print(json.dumps({'passed': result['passed'], 'failed': fail}, ensure_ascii=False))
for item in results:
    if item['result'] == 'FAIL':
        print(item)
sys.exit(1 if fail else 0)
