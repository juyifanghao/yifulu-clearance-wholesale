"""声明式黄金场景执行引擎（支持 record 录制与 replay 差分比对）。"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from .diff import DiffEntry, diff_json
from .fixtures import build_builtin_context
from .normalization import ScenarioNormalizer
from .server import DEFAULT_HOST, DEFAULT_PORT, IsolatedLocalServer, repo_root

TEMPLATE_VAR_RE = re.compile(r"\$\{([A-Za-z0-9_.\-]+)\}")
SEGMENT_INDEX_RE = re.compile(r"^([^\[\]]+)\[(\d+)\]$")

ALLOWED_ASSERT_OPERATORS: frozenset[str] = frozenset(
    {"exists", "equals", "notEquals", "contains", "startsWith", "gt", "gte", "in"}
)
ALLOWED_ASSERT_KEYS: frozenset[str] = ALLOWED_ASSERT_OPERATORS | {"path"}


@dataclass
class ScenarioResult:
    """单个场景执行结果汇总。"""

    scenario_id: str
    title: str
    mode: str  # record | replay
    status: str  # PASS | FAIL | SKIPPED_NEEDS_CLOCK
    steps_executed: int = 0
    known_bug_steps: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    golden_path: Path | None = None


def oracle_root(root: Path | None = None) -> Path:
    return (root or repo_root()) / "verification" / "oracle"


def load_known_bugs(root: Path | None = None) -> dict[str, dict[str, Any]]:
    """加载 verification/oracle/known-bugs.yaml 中登记的已知疑似缺陷。"""
    path = oracle_root(root) / "known-bugs.yaml"
    if not path.is_file():
        return {}
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    bugs = raw.get("bugs") or []
    result: dict[str, dict[str, Any]] = {}
    for entry in bugs:
        if isinstance(entry, dict) and entry.get("id"):
            result[str(entry["id"])] = entry
    return result


def discover_scenarios(
    scenarios_dir: Path, selected_ids: list[str] | None = None
) -> list[Path]:
    """按文件名排序扫描声明式 YAML 场景文件，可按场景 ID 过滤。"""
    all_files = sorted(scenarios_dir.glob("*.yaml"))
    if not selected_ids:
        return all_files
    wanted = set(selected_ids)
    matched: list[Path] = []
    for path in all_files:
        if path.stem in wanted or path.name in wanted:
            matched.append(path)
    missing = wanted - {p.stem for p in matched} - {p.name for p in matched}
    if missing:
        raise ValueError(f"未找到指定场景：{sorted(missing)}")
    return matched


def _lookup_context(expr: str, ctx: dict[str, Any]) -> Any:
    current: Any = ctx
    for part in expr.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        else:
            raise KeyError(f"变量模板引用不存在：${{{expr}}}")
    return current


def render_template(value: Any, ctx: dict[str, Any]) -> Any:
    """递归渲染字符串、列表与字典（同时渲染字典键，支持 ${lineId} 作为 quantities 键）。"""
    if isinstance(value, dict):
        return {
            str(render_template(k, ctx)): render_template(v, ctx)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [render_template(item, ctx) for item in value]
    if isinstance(value, str):
        full_match = TEMPLATE_VAR_RE.fullmatch(value)
        if full_match:
            return _lookup_context(full_match.group(1), ctx)
        return TEMPLATE_VAR_RE.sub(lambda m: str(_lookup_context(m.group(1), ctx)), value)
    return value


def extract_path(doc: Any, expr: str) -> tuple[bool, Any]:
    """轻量 JSON 路径提取，支持点分字段、数组下标 [0] 与 .length。"""
    current = doc
    for raw_part in expr.split("."):
        if raw_part == "length":
            if isinstance(current, (list, dict, str)):
                current = len(current)
                continue
            return False, None
        idx_match = SEGMENT_INDEX_RE.match(raw_part)
        if idx_match:
            key_name, idx_str = idx_match.group(1), idx_match.group(2)
            if not isinstance(current, dict) or key_name not in current:
                return False, None
            arr = current[key_name]
            idx = int(idx_str)
            if not isinstance(arr, list) or idx >= len(arr):
                return False, None
            current = arr[idx]
        else:
            if isinstance(current, dict) and raw_part in current:
                current = current[raw_part]
            else:
                return False, None
    return True, current


def _http_call(
    base_url: str,
    method: str,
    path: str,
    *,
    query: dict[str, Any] | None = None,
    body: Any = None,
    token: str | None = None,
    idempotency_key: str | None = None,
    extra_headers: dict[str, str] | None = None,
    binary: bool = False,
    timeout: float = 15.0,
) -> tuple[int, Any, dict[str, str]]:
    """发起真实黑盒 HTTP 请求，返回 (状态码, 解码响应体, 响应头)。"""
    url = base_url.rstrip("/") + path
    if query:
        encoded = urllib.parse.urlencode({k: str(v) for k, v in query.items()})
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}{encoded}"

    headers: dict[str, str] = {"Accept": "*/*" if binary else "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    if extra_headers:
        for k, v in extra_headers.items():
            headers[str(k)] = str(v)

    raw_body: bytes | None = None
    if body is not None:
        headers.setdefault("Content-Type", "application/json")
        raw_body = json.dumps(body, ensure_ascii=False).encode("utf-8")

    req = urllib.request.Request(url, data=raw_body, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status
            resp_bytes = resp.read()
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
    except urllib.error.HTTPError as err:
        status = err.code
        resp_bytes = err.read()
        resp_headers = {k.lower(): v for k, v in err.headers.items()}

    if binary and 200 <= status < 300:
        content_type = resp_headers.get("content-type", "")
        magic = resp_bytes[:8].decode("latin-1", errors="replace")
        # 记录完整响应字节流 SHA-256 摘要（不被归一化擦除），防止正文篡改或损坏假绿
        return (
            status,
            {
                "binary": True,
                "contentType": content_type,
                "sizeBytes": len(resp_bytes),
                "magicPrefix": magic,
                "sha256": hashlib.sha256(resp_bytes).hexdigest(),
            },
            resp_headers,
        )

    if not resp_bytes:
        return status, None, resp_headers
    try:
        return status, json.loads(resp_bytes.decode("utf-8")), resp_headers
    except Exception:
        return status, resp_bytes.decode("utf-8", errors="replace"), resp_headers


def _check_assertions(
    step_id: str, assertions: list[dict[str, Any]], response_doc: Any, ctx: dict[str, Any]
) -> list[str]:
    failures: list[str] = []
    for idx, rule in enumerate(assertions):
        if not isinstance(rule, dict) or "path" not in rule:
            raise ValueError(f"步骤 {step_id} 断言#{idx + 1} 缺少必填字段 path：{rule!r}")
        unknown_keys = set(rule.keys()) - ALLOWED_ASSERT_KEYS
        if unknown_keys:
            raise ValueError(
                f"步骤 {step_id} 断言#{idx + 1} 包含未知断言操作符 {sorted(unknown_keys)}，"
                f"仅允许：{sorted(ALLOWED_ASSERT_OPERATORS)}"
            )
        op_keys = set(rule.keys()) & ALLOWED_ASSERT_OPERATORS
        if not op_keys:
            raise ValueError(
                f"步骤 {step_id} 断言#{idx + 1} 未声明任何断言操作符（仅有 path）：{rule!r}"
            )

        raw_path = str(render_template(rule["path"], ctx))
        found, actual = extract_path(response_doc, raw_path)
        prefix = f"步骤 {step_id} 断言#{idx + 1} ({raw_path})"
        if "exists" in rule:
            want_exists = bool(rule["exists"])
            if found != want_exists:
                failures.append(f"{prefix}: 期望 exists={want_exists}，实际 found={found}")
                continue
            if not want_exists:
                continue
            # exists=true 通过后继续校验同一规则中的其他操作符（如 equals/contains 等）
            if op_keys == {"exists"}:
                continue
        if not found:
            failures.append(f"{prefix}: 路径不存在，响应={response_doc!r}")
            continue
        if "equals" in rule:
            expected = render_template(rule["equals"], ctx)
            if actual != expected or type(actual) is not type(expected):
                failures.append(f"{prefix}: 期望等于 {expected!r}，实际 {actual!r}")
        if "notEquals" in rule:
            forbidden = render_template(rule["notEquals"], ctx)
            if actual == forbidden and type(actual) is type(forbidden):
                failures.append(f"{prefix}: 期望不等于 {forbidden!r}，实际相等")
        if "contains" in rule:
            needle = str(render_template(rule["contains"], ctx))
            if isinstance(actual, list):
                if needle not in [str(x) for x in actual]:
                    failures.append(f"{prefix}: 列表 {actual!r} 不包含 {needle!r}")
            elif needle not in str(actual):
                failures.append(f"{prefix}: 值 {actual!r} 不包含子串 {needle!r}")
        if "startsWith" in rule:
            expected_prefix = str(render_template(rule["startsWith"], ctx))
            if not str(actual).startswith(expected_prefix):
                failures.append(f"{prefix}: 值 {actual!r} 未以 {expected_prefix!r} 开头")
        if "gt" in rule:
            threshold = render_template(rule["gt"], ctx)
            if isinstance(actual, bool) or not isinstance(actual, (int, float)) or not (actual > threshold):
                failures.append(f"{prefix}: 期望数值 > {threshold!r}，实际 {actual!r}")
        if "gte" in rule:
            threshold = render_template(rule["gte"], ctx)
            if isinstance(actual, bool) or not isinstance(actual, (int, float)) or not (actual >= threshold):
                failures.append(f"{prefix}: 期望数值 >= {threshold!r}，实际 {actual!r}")
        if "in" in rule:
            choices = render_template(rule["in"], ctx)
            if actual not in choices:
                failures.append(f"{prefix}: 期望在 {choices!r} 中，实际 {actual!r}")
    return failures


def _bootstrap_actors(
    base_url: str,
    admin_login: str,
    admin_password: str,
    actors_spec: list[dict[str, Any]],
    normalizer: ScenarioNormalizer,
    ctx: dict[str, Any],
) -> dict[str, str]:
    """通过真实 HTTP 登录管理员、注册场景角色并授予平台权限。"""
    tokens: dict[str, str] = {}
    status, login_resp, _ = _http_call(
        base_url,
        "POST",
        "/api/auth/login",
        body={"login": admin_login, "password": admin_password},
    )
    if status != 200 or not isinstance(login_resp, dict):
        raise RuntimeError(f"初始化管理员登录失败: status={status}, resp={login_resp}")
    root_data = login_resp.get("data", login_resp)
    tokens["root"] = str(root_data["token"])
    root_user_id = str(root_data["userId"])
    normalizer.register_id(root_user_id)
    ctx["rootUserId"] = root_user_id

    for actor in actors_spec:
        name = str(actor["name"])
        login = str(actor.get("login") or f"oracle_{name}")
        password = str(actor.get("password") or f"OraclePass!{name}2026")
        reg_status, reg_resp, _ = _http_call(
            base_url,
            "POST",
            "/api/auth/register",
            body={"login": login, "password": password},
        )
        if reg_status != 200 or not isinstance(reg_resp, dict):
            raise RuntimeError(
                f"初始化注册角色 {name}（login={login}）失败: status={reg_status}, resp={reg_resp}。"
                "若使用 --base-url 指向外部服务，请确认目标服务已重置为干净数据（单场景使用 --scenario 或配合 --reset-cmd）"
            )
        reg_data = reg_resp.get("data", reg_resp)
        tokens[name] = str(reg_data["token"])
        user_id = str(reg_data["userId"])
        normalizer.register_id(user_id)
        ctx[f"{name}UserId"] = user_id

        platform_roles = actor.get("platformRoles") or []
        if platform_roles:
            role_status, role_resp, _ = _http_call(
                base_url,
                "POST",
                "/api/commands/platform.roles",
                body={"userId": user_id, "roles": list(platform_roles)},
                token=tokens["root"],
                idempotency_key=f"oracle-setup-roles-{name}",
            )
            if role_status != 200:
                raise RuntimeError(
                    f"初始化授予平台角色 {name}={platform_roles} 失败: status={role_status}, resp={role_resp}"
                )
    return tokens


def _run_external_reset_hook(
    reset_cmd: str, scenario_id: str, base_url: str, root: Path
) -> None:
    """在外部服务模式下，每条场景执行前调用用户提供的清库/重启钩子命令。"""
    env = dict(os.environ)
    env["ORACLE_SCENARIO_ID"] = scenario_id
    env["ORACLE_BASE_URL"] = base_url
    proc = subprocess.run(
        reset_cmd,
        shell=True,
        cwd=root,
        env=env,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"外部服务重置命令执行失败（exit={proc.returncode}，cmd={reset_cmd!r}）：\n"
            f"{proc.stdout[-2000:]}"
        )


def run_scenario(
    scenario_path: Path,
    *,
    mode: str,
    golden_dir: Path,
    known_bugs: dict[str, dict[str, Any]],
    port: int = DEFAULT_PORT,
    host: str = DEFAULT_HOST,
    base_url: str | None = None,
    admin_login: str = "oracle_admin",
    admin_password: str | None = None,
    reset_cmd: str | None = None,
    no_rebuild: bool = False,
    root: Path | None = None,
) -> ScenarioResult:
    """执行单个声明式场景（record 写 golden，replay 逐条与 golden 差分比对）。"""
    spec = yaml.safe_load(scenario_path.read_text(encoding="utf-8"))
    scenario_id = str(spec.get("id") or scenario_path.stem)
    title = str(spec.get("title") or scenario_id)
    scenario_status = str(spec.get("status") or "ACTIVE")
    golden_path = golden_dir / f"{scenario_id}.json"
    effective_root = root or repo_root()

    if scenario_status == "SKIPPED_NEEDS_CLOCK":
        skip_reason = str(spec.get("skipReason") or "需要时钟注入能力，当前后端不支持")
        return ScenarioResult(
            scenario_id=scenario_id,
            title=title,
            mode=mode,
            status="SKIPPED_NEEDS_CLOCK",
            errors=[skip_reason],
            golden_path=golden_path if golden_path.is_file() else None,
        )

    if mode == "replay" and not golden_path.is_file():
        return ScenarioResult(
            scenario_id=scenario_id,
            title=title,
            mode=mode,
            status="FAIL",
            errors=[f"缺少黄金标准答案文件：{golden_path}"],
            golden_path=golden_path,
        )

    extra_env = {str(k): str(v) for k, v in (spec.get("env") or {}).items()}
    if base_url:
        if not admin_password:
            return ScenarioResult(
                scenario_id=scenario_id,
                title=title,
                mode=mode,
                status="FAIL",
                errors=["使用 --base-url 指向外部运行中服务时必须同时提供 --admin-password"],
                golden_path=golden_path,
            )
        try:
            if reset_cmd:
                _run_external_reset_hook(reset_cmd, scenario_id, base_url, effective_root)
            return _execute_against_target(
                spec,
                scenario_id=scenario_id,
                title=title,
                mode=mode,
                golden_path=golden_path,
                known_bugs=known_bugs,
                base_url=base_url,
                admin_login=admin_login,
                admin_password=admin_password,
            )
        except Exception as exc:
            return ScenarioResult(
                scenario_id=scenario_id,
                title=title,
                mode=mode,
                status="FAIL",
                errors=[f"外部服务引导或执行失败：{exc}"],
                golden_path=golden_path,
            )

    try:
        with IsolatedLocalServer(
            scenario_id,
            host=host,
            port=port,
            extra_env=extra_env,
            root=effective_root,
            no_rebuild=no_rebuild,
        ) as server:
            return _execute_against_target(
                spec,
                scenario_id=scenario_id,
                title=title,
                mode=mode,
                golden_path=golden_path,
                known_bugs=known_bugs,
                base_url=server.base_url,
                admin_login=server.admin_login,
                admin_password=server.admin_password,
            )
    except Exception as exc:
        return ScenarioResult(
            scenario_id=scenario_id,
            title=title,
            mode=mode,
            status="FAIL",
            errors=[f"本地隔离服务启动或引导失败：{exc}"],
            golden_path=golden_path,
        )


def _execute_against_target(
    spec: dict[str, Any],
    *,
    scenario_id: str,
    title: str,
    mode: str,
    golden_path: Path,
    known_bugs: dict[str, dict[str, Any]],
    base_url: str,
    admin_login: str,
    admin_password: str,
) -> ScenarioResult:
    normalizer = ScenarioNormalizer()
    ctx: dict[str, Any] = build_builtin_context()
    # 预先装入静态变量（如有）
    for k, v in (spec.get("vars") or {}).items():
        ctx[str(k)] = render_template(v, ctx)

    tokens = _bootstrap_actors(
        base_url, admin_login, admin_password, spec.get("actors") or [], normalizer, ctx
    )

    recorded_steps: list[dict[str, Any]] = []
    errors: list[str] = []
    known_bug_steps: list[str] = []

    steps = spec.get("steps") or []
    for step in steps:
        step_id = str(step["id"])
        description = str(step.get("description") or step_id)
        actor = step.get("actor")
        method = str(step["method"]).upper()
        try:
            rendered_path = str(render_template(step["path"], ctx))
            rendered_query = (
                render_template(step["query"], ctx) if step.get("query") is not None else None
            )
            rendered_body = (
                render_template(step["body"], ctx)
                if "body" in step and step["body"] is not None
                else None
            )
            rendered_headers = (
                render_template(step["headers"], ctx) if step.get("headers") is not None else None
            )
        except KeyError as missing_var:
            errors.append(f"步骤 {step_id} 模板渲染失败（前置步骤可能未成功保存变量）：{missing_var}")
            break

        # 命令接口默认提供确定性幂等键，允许场景显式覆盖（如幂等重放/冲突场景）
        idem_key: str | None = None
        if "idempotencyKey" in step and step["idempotencyKey"] is not None:
            idem_key = str(render_template(step["idempotencyKey"], ctx))
        elif method == "POST" and rendered_path.startswith("/api/commands/"):
            idem_key = f"oracle-{scenario_id}-{step_id}"

        token: str | None = None
        if actor and actor != "anonymous":
            if actor not in tokens:
                raise KeyError(f"步骤 {step_id} 引用了未声明角色：{actor}")
            token = tokens[actor]

        known_bug_id = step.get("knownBug")
        if known_bug_id:
            if str(known_bug_id) not in known_bugs:
                raise ValueError(
                    f"步骤 {step_id} 标注了未在 known-bugs.yaml 登记的缺陷 ID：{known_bug_id}"
                )
            known_bug_steps.append(f"{step_id} -> {known_bug_id}")

        status, raw_response, _ = _http_call(
            base_url,
            method,
            rendered_path,
            query=rendered_query,
            body=rendered_body,
            token=token,
            idempotency_key=idem_key,
            extra_headers=rendered_headers,
            binary=bool(step.get("binary", False)),
        )

        # 对标注了 knownBug 的步骤仅作观测记录，不在 record/replay 中因旧系统错误状态码或断言失败而阻塞
        if not known_bug_id:
            expect_status = step.get("expectStatus")
            if expect_status is not None and status != int(expect_status):
                errors.append(
                    f"步骤 {step_id} ({method} {rendered_path}): 期望 HTTP {expect_status}，实际 {status}，响应={raw_response!r}"
                )

        # 先从原始响应提取变量（保持真实 ID 供后续 HTTP 请求引用）
        for var_name, expr in (step.get("save") or {}).items():
            rendered_expr = str(render_template(expr, ctx))
            found, extracted = extract_path(raw_response, rendered_expr)
            if not found:
                if not known_bug_id:
                    errors.append(
                        f"步骤 {step_id} 保存变量 {var_name} 失败：路径 {rendered_expr} 不存在于 {raw_response!r}"
                    )
            else:
                ctx[str(var_name)] = extracted

        # 执行声明式断言（非 knownBug 步骤严格校验）
        step_asserts = step.get("assert") or []
        if step_asserts and not known_bug_id:
            errors.extend(_check_assertions(step_id, step_asserts, raw_response, ctx))

        preserve_order = bool(step.get("preserveListOrder", False))
        sort_list_fields = tuple(str(f) for f in (step.get("sortListFields") or ()))
        normalized_path = normalizer.normalize(rendered_path)
        normalized_query = normalizer.normalize(rendered_query) if rendered_query is not None else None
        normalized_response = normalizer.normalize(
            raw_response,
            preserve_list_order=preserve_order,
            sort_list_fields=sort_list_fields,
        )

        entry: dict[str, Any] = {
            "stepId": step_id,
            "description": description,
            "actor": actor or "anonymous",
            "method": method,
            "path": normalized_path,
        }
        if normalized_query is not None:
            entry["query"] = normalized_query
        if known_bug_id:
            # 已知疑似 bug 不作为正确答案录入，避免把旧系统缺陷固化为新系统规范
            entry["normative"] = False
            entry["knownBug"] = str(known_bug_id)
            entry["observedStatus"] = status
            entry["observedResponse"] = normalized_response
        else:
            entry["status"] = status
            entry["response"] = normalized_response
        recorded_steps.append(entry)

    actual_doc: dict[str, Any] = {
        "schemaVersion": 1,
        "scenarioId": scenario_id,
        "title": title,
        "steps": recorded_steps,
    }

    if mode == "record":
        if errors:
            return ScenarioResult(
                scenario_id=scenario_id,
                title=title,
                mode=mode,
                status="FAIL",
                steps_executed=len(recorded_steps),
                known_bug_steps=known_bug_steps,
                errors=errors,
                golden_path=golden_path,
            )
        golden_path.parent.mkdir(parents=True, exist_ok=True)
        golden_path.write_text(
            json.dumps(actual_doc, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
            newline="\n",
        )
        return ScenarioResult(
            scenario_id=scenario_id,
            title=title,
            mode=mode,
            status="PASS",
            steps_executed=len(recorded_steps),
            known_bug_steps=known_bug_steps,
            golden_path=golden_path,
        )

    # replay 模式：逐条与 golden 比对并输出 JSON 路径级差异
    golden_doc = json.loads(golden_path.read_text(encoding="utf-8"))
    replay_diffs = compare_golden_documents(golden_doc, actual_doc)
    errors.extend(replay_diffs)
    return ScenarioResult(
        scenario_id=scenario_id,
        title=title,
        mode=mode,
        status="PASS" if not errors else "FAIL",
        steps_executed=len(recorded_steps),
        known_bug_steps=known_bug_steps,
        errors=errors,
        golden_path=golden_path,
    )


def compare_golden_documents(
    golden_doc: dict[str, Any], actual_doc: dict[str, Any]
) -> list[str]:
    """按步骤逐条比对 golden 与 replay 归一化结果，跳过标注为 knownBug 的非规范步骤（但仍校验 stepId 对齐）。"""
    messages: list[str] = []
    golden_steps = golden_doc.get("steps") or []
    actual_steps = actual_doc.get("steps") or []

    if len(golden_steps) != len(actual_steps):
        messages.append(
            f"步骤数量不一致：golden={len(golden_steps)}，replay={len(actual_steps)}"
        )

    for idx in range(min(len(golden_steps), len(actual_steps))):
        g_step = golden_steps[idx]
        a_step = actual_steps[idx]
        g_step_id = g_step.get("stepId", f"step[{idx}]")
        a_step_id = a_step.get("stepId", f"step[{idx}]")
        if g_step_id != a_step_id:
            messages.append(
                f"步骤顺序或标识错位（$.steps[{idx}].stepId）：期望(golden)={g_step_id!r}，实际(replay)={a_step_id!r}"
            )
            continue
        if g_step.get("normative") is False and g_step.get("knownBug"):
            # 已知 bug 步骤在 stepId 对齐前提下不把旧系统错误输出当作标准答案强制报错
            continue
        diffs: list[DiffEntry] = diff_json(g_step, a_step, path=f"$.steps[{idx}]({g_step_id})")
        if diffs:
            block = [f"步骤 {g_step_id} 存在 {len(diffs)} 处差分不一致："]
            block.extend(d.format_line() for d in diffs)
            messages.append("\n".join(block))
    return messages
