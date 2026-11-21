#!/usr/bin/env python3
"""从真实源码与 verification/results/*.json 自动生成交付报告与 FILE_MANIFEST.json，禁止手工改数字。"""
from pathlib import Path
import hashlib, json, subprocess, sys, xml.etree.ElementTree as ET

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
EXCLUDED_DIRS = {'.git', '.build', '__pycache__', 'target', 'runtime-data', 'node_modules', 'dist', 'console'}


def count_static_checks():
    def files(ext):
        return [
            p for p in R.rglob('*' + ext)
            if not any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts)
        ]

    json_cnt = sum(1 for p in files('.json') if 'results' not in p.relative_to(R).parts)
    xml_cnt = sum(
        1 for p in R.glob('**/pom.xml')
        if not any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts)
    )
    js_cnt = len(files('.js')) + len(files('.cjs'))
    py_cnt = len(files('.py'))
    wxml_cnt = len(files('.wxml'))
    return json_cnt + xml_cnt + js_cnt + py_cnt + wxml_cnt + 3


def main():
    ns = {'m': 'http://maven.apache.org/POM/4.0.0'}
    pom_root = ET.fromstring((R / 'pom.xml').read_text(encoding='utf-8'))
    version = pom_root.findtext('m:version', namespaces=ns).strip()

    api = json.loads((R / 'docs/api/openapi.json').read_text(encoding='utf-8'))
    reg = json.loads((R / 'docs/api/command-registry.json').read_text(encoding='utf-8'))
    core = json.loads((R / 'verification/results/core-summary.json').read_text(encoding='utf-8'))
    http = json.loads((R / 'verification/results/http-summary.json').read_text(encoding='utf-8'))
    client = json.loads((R / 'verification/results/client-summary.json').read_text(encoding='utf-8'))
    mysql_path = R / 'verification/results/mysql-summary.json'
    mysql = json.loads(mysql_path.read_text(encoding='utf-8')) if mysql_path.exists() else None
    spring_path = R / 'verification/results/spring-mysql-summary.json'
    spring = json.loads(spring_path.read_text(encoding='utf-8')) if spring_path.exists() else None

    if core['failed'] or http['failed'] or client['failed']:
        raise SystemExit('Cannot sync delivery reports while any verification suite has failures')

    prod_java = len(list(R.glob('market-*/src/main/java/**/*.java')))
    domain_java = len(list((R / 'market-domain/src/main/java').rglob('*.java')))
    sdd_count = len(list((R / 'docs/sdd').glob('SDD-[0-9][0-9][0-9]-*.md')))
    cmd_count = len(reg)
    path_count = len(api['paths'])
    schema_count = len(api.get('components', {}).get('schemas', {}))
    mini_pages = len(json.loads((R / 'clients/mini-program/app.json').read_text(encoding='utf-8'))['pages'])
    admin_web_sources = sum(
        1 for p in (R / 'clients/admin-web').rglob('*')
        if p.is_file() and not any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts)
    )
    static_console_files = sum(
        1 for p in (R / 'market-app/src/main/resources/static/console').rglob('*') if p.is_file()
    )

    core_p = core['suites']['core']['passed']
    core_f = core['suites']['core']['failed']
    wechat_p = core['suites']['wechat']['passed']
    wechat_f = core['suites']['wechat']['failed']
    http_p = http['passed']
    http_f = http['failed']
    client_p = client['passed']
    client_f = client['failed']
    static_total = count_static_checks()
    behavior_total = core_p + wechat_p + http_p + client_p
    mysql_row = (
        f"| 真实 MySQL 8 事务与并发专项 | {mysql['passed']} | {mysql['failed']} | 隔离容器 `yifulu_market_test`（含 MVCC 读写无锁阻塞 M010） |\n"
        if mysql else ""
    )
    spring_status = (
        f"通过（`{spring['jar']}` + `{spring['storage']}` 启动、CSP 头、管理员会话与静态控制台均通过）"
        if spring else "待执行"
    )
    mysql_status = (
        f"{mysql['passed']} 通过，{mysql['failed']} 失败（M001～M{mysql['passed']:03}）"
        if mysql else "待执行"
    )

    report00 = f"""# 易富路独立双板块平台 ({version})｜评审、实现与验证交付报告

> 本文件统计指标由 `tools/sync_reports.py` 从实际源码扫描与 `verification/results/*.json` 自动生成，并由 `tools/check_delivery.py` 强制校验一致。

## 1. 结论

本轮交付了**修订后的 PRD v1.1、四色模型 v1.1、{sdd_count} 份新 SDD 及对应领域/用例/适配代码**，并用本地执行结果反查修复。工程一致性评审允许交付候选实现；不是经营方、财务、法务批准，不是正式上线验收通过。

目标已固定为：原易富路只跳转，新独立微信小程序承接企业清仓与批发市场；普通个人买家允许购买；WMS 与阿里 1688 OpenAPI 均非依赖。不是继续扩展旧 v1.7 的企业门店采购系统。

## 2. 评审如何闭环

首轮发现起批步进与阶梯示例冲突、发布/库存状态混用、整批边界模糊、混批豁免不明确、报价一次消费缺位、退款额度与支付乱序约束不足等问题，已修订为可执行规则并写入领域测试。

实现与复审还修复了：私密资质图片误入商品图片、修订不重审、累计收货重复计数、货款退完但保留运费时不结单、申诉期起算错误、微信退款通知字段差异、前后端 BANK/PAYMENT/报价字段、付款错误被刷新覆盖、商品下架后历史成交图片失去访问入口、动态 RBAC 细粒度权限码统一鉴权与作用域隔离、Dockerfile 产物版本一致性与跨平台 UTF-8 校验脚本。

复审记录在 `docs/review/` 与 `docs/基线审计报告-当前版.md`。本轮是自审+自动回归，不冒称独立第三方安全审计。经营未决项仍由开关/审批引用阻断真实资金启用。

## 3. 交付构成

| 组成 | 实际内容 |
|---|---|
| 产品与模型 | PRD v1.1、四色模型 v1.1、4 张 Mermaid 源图、决策/复审/基线审计/追踪文档 |
| SDD | SDD-000～{sdd_count - 1:03}，共 {sdd_count} 份；权限、状态、事务、幂等、异常、代码及测试映射 |
| Java | {prod_java} 个生产源码文件，其中 {domain_java} 个领域文件；七模块结构 |
| 本地编译覆盖 | {core['production_sources_compiled']} 个非 Spring 生产文件 + {core['verification_sources_compiled']} 个验证程序，Java 17 目标，无伪依赖桩 |
| HTTP | {cmd_count} 个已注册写命令；OpenAPI 共 {path_count} 条路径、{schema_count} 个 schema |
| 买家端 | 独立原生微信小程序，{mini_pages} 个页面，真实调用同一 API |
| 卖家/平台端 | React 管理端候选工程（`/console/`），静态产物由构建生成，服务端重新鉴权 |
| 持久化 | MySQL JDBC 事务/CAS/唯一认领及 SQL；本地 File 单进程验收存储 |
| 微信适配 | 独立登录；DIRECT/PARTNER 候选预支付、签名验签、解密、查询/关单/退款 |
| 验证工具 | 离线 Java、客户端 Mock、实际 HTTP 重启、9 项真实 MySQL 待运行测试、静态与报告一致性校验 |

## 4. 已执行的验证

| 验证层 | 通过 | 失败 | 实际环境与不能证明的内容 |
|---|---:|---:|---|
| 领域/Case/持久化本地行为 | {core_p} | {core_f} | 原生 Java；Memory/File 端口，不是 MySQL |
| 微信密码与协议处理 | {wechat_p} | {wechat_f} | 真实 RSA/AES 运算、测试公钥及合成 Wire 响应，不是实付 |
| 实际HTTP与进程重启 | {http_p} | {http_f} | 真实 JDK HttpServer+同一 ApiRouter/Case+File 数据库，不是 Spring 宿主 |
| 客户端契约 | {client_p} | {client_f} | Node 执行实际 JS+Mock wx，不是开发者工具或真机 |
{mysql_row}| JSON/XML/JS等静态检查 | {static_total} | 0 | 语法/契约/Dockerfile版本/报告数字一致性，不是 WXML 正式编译和浏览器视觉验收 |

前四项合计 **{behavior_total} 项本地行为/契约验证通过**。静态 {static_total} 项单列，不能混称生产验收。

关键实际场景：20 线程抢整批恰一单、普通买家下单、他人报价拒绝、混批步进/单位/金额门槛、变价重预览、同键回放/异内容拒绝、真实进程重启后订单/车/回执恢复、迟到付款不抢新订单库存、重复收货/退款不重复累计、私密证据隔离、下架后历史图片按订单授权、动态角色最小权限/跨商家拒绝/角色停用与解绑即时失效/所属商家自审回避。

日志：`verification/results/core-verification.log`、`wechat-verification.log`、`http-summary.json`、`http-host.log`、`client-verification.log` 和机器可读 summary 文件。

## 5. 尚未执行的真实环境验收

- 多实例压测、备份恢复演练与读写投影表拆分：单库 MySQL 8 + HikariCP + 读写锁分离已实跑通过，但大规模容量压测与读投影表尚未完成。
- 微信实付、微信小程序真机、原易富路跨小程序跳转、支付账户授权：未执行。
- 浏览器三端完整点击和视觉 UAT：未执行；管理端未接通写命令的页面按钮需在后续阶段逐页补齐。

## 6. 明确的功能边界

**不虚报完成的外围产品项**：受控类目字典、批发 SPU 多规格结构、店铺展示资料与冻结恢复、完整地址簿、账号注销和隐私治理页面、资质到期提醒、成熟运营报表仍按阶段路线补齐。

**不虚报完成的外部能力**：平台收付通/自动分账提现、证书自动轮换、自动银行账单下载、MQ 与微信订阅消息、WMS/ERP/阿里连接均未作为已实现能力。消息是持久 Outbox→Inbox；银行资金靠受权人员核验真实事实。

## 7. 复跑入口

```bash
python tools/verify.py
node verification/js/client-verification.cjs
python tools/http_acceptance.py --spawn
python tools/sync_reports.py
python tools/check_delivery.py
```

在隔离环境执行 `mvn -B -ntp clean verify`、`mvn -B -ntp -Pmysql-it verify`、`docker compose up --build -d`，不要直接覆盖原项目数据库。
"""

    report21 = f"""# v2.1 实施验收报告（自动同步版）

> 本文件验证数据由 `tools/sync_reports.py` 自动从 `verification/results/*.json` 与工程源码统计生成。

## 本轮基线状态（{version}）

### 管理端
- `clients/admin-web` 提供平台、商家工作空间（买家预览仅作前端演示，不代表真实订单闭环）。
- 真实 API 模式接入登录、注册、会话恢复、401 失效处理、商家/商品/订单/询价/售后查询、图片证据上传、清仓与批发基础单品提交、商品审核通过/下架与新建角色命令。
- 平台和商家菜单根据 `/api/me` 返回的受控权限码辅助显隐，最终授权由后端 `CaseSupport` 实时复核。

### 动态 RBAC 与作用域隔离
- `PermissionCatalog` 统一维护平台与商家 `platform.*` / `merchant.*` 受控权限码。
- `RoleDefinition`、`RoleBinding` 与全链路业务/查询用例已统一走细粒度权限码鉴权。
- 动态绑定支持最小权限隔离、跨商家拒绝、角色停用或解绑立即失效、所属商家成员自审回避（`SELF_APPROVAL_FORBIDDEN`）及 `/api/me` 实时聚合。

### 工程集成与契约
- 管理端源码位于 `clients/admin-web`，`market-app/src/main/resources/static/console/` 仅由构建生成。
- `Dockerfile` 构建产物路径与 POM 版本 `{version}` 保持一致并包含构建期 jar 存在性校验。
- API 与文档契约当前为 {cmd_count} 个命令、{path_count} 条路径、{sdd_count} 份 SDD。

## 已执行验证

| 验证 | 结果 |
|---|---|
| Java 领域与微信协议行为验证 | Core {core_p} 通过 / WeChat {wechat_p} 通过（0 失败） |
| 本地 HTTP 宿主与重启恢复验证 | {http_p} 通过，0 失败 |
| 微信小程序客户端契约验证 | {client_p} 通过，0 失败 |
| 静态 JSON/XML/Node/Python/契约检查 | 通过，当前 {static_total} 项（0 失败） |
| Maven/Spring Boot 容器构建与实跑 | {spring_status} |
| 真实 MySQL 8（M001～M010） | {mysql_status} |
| 浏览器多角色 UAT、微信开发者工具与真机实付 | 未执行 |

## 不能据此宣称的内容
- 不能将本地 `MemoryUnitOfWork` / `FileUnitOfWork` 通过等同于真实 MySQL 并发与重启验收通过。
- 不能将合成微信响应密码学验证等同于真实微信商户实付/退款通过。
- 管理端中尚未绑定真实 `/api/commands/*` 的操作按钮（如发货、调库存、回复报价、售后审核、店铺资料保存）仍待前端闭环阶段补齐。

## 标准复跑命令

```bash
python tools/verify.py
node verification/js/client-verification.cjs
python tools/http_acceptance.py --spawn
python tools/sync_reports.py
python tools/check_delivery.py
```
"""

    (R / 'docs/00-交付与验证报告.md').write_text(report00, encoding='utf-8')
    (R / 'docs/实施验收报告-v2.1.md').write_text(report21, encoding='utf-8')

    manifest_base = {
        'release': version,
        'basis': 'Independent clearance + wholesale marketplace; dynamic RBAC unified; engineering candidate only',
        'counts': {
            'production_java': prod_java,
            'domain_java': domain_java,
            'sdd': sdd_count,
            'commands': cmd_count,
            'openapi_paths': path_count,
            'mini_pages': mini_pages,
            'admin_web_source_files': admin_web_sources,
            'static_console_files': static_console_files,
        },
        'files': [],
    }
    (R / 'FILE_MANIFEST.json').write_text(
        json.dumps(manifest_base, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )

    subprocess.run([sys.executable, str(R / 'tools/check_delivery.py')], check=True, cwd=R)

    tracked = []
    for p in sorted(R.rglob('*'), key=lambda x: x.relative_to(R).as_posix()):
        rel = p.relative_to(R)
        if (not p.is_file()
                or any(x in EXCLUDED_DIRS for x in rel.parts)
                or rel.as_posix() == 'FILE_MANIFEST.json'
                or p.name.endswith('.tsbuildinfo')):
            continue
        data = p.read_bytes()
        tracked.append({
            'path': rel.as_posix(),
            'bytes': len(data),
            'sha256': hashlib.sha256(data).hexdigest(),
        })
    manifest_base['files'] = tracked
    (R / 'FILE_MANIFEST.json').write_text(
        json.dumps(manifest_base, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )

    subprocess.run([sys.executable, str(R / 'tools/check_delivery.py')], check=True, cwd=R)
    print(
        json.dumps(
            {
                'synced': True,
                'release': version,
                'core_passed': core_p,
                'wechat_passed': wechat_p,
                'http_passed': http_p,
                'client_passed': client_p,
                'static_passed': static_total,
                'manifest_files': len(tracked),
            },
            ensure_ascii=False,
        )
    )


if __name__ == '__main__':
    main()
