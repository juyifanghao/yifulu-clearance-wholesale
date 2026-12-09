"""阶段 0 聚合状态机与业务不变量目录（spec/invariants）机械校验测试。

校验内容：
1. 覆盖 AggregateTypes.ALL 中的全部聚合（动态解析 Java 源码，不硬编码）；
2. 校验 sensitive 字段与 AggregateEnvelopeCipher.SENSITIVE_TYPES 严格一致；
3. 校验每个聚合的 states 与对应 Java 状态/状态码枚举常量集合完全一致，自动探测次级状态枚举，
   并校验 market-domain 中全部 *State/*Status 枚举 100% 覆盖且 states[].source 命中真实枚举常量；
4. 校验 terminal 严格不超出 Java isTerminal() 终态集，且终态对外迁出必须显式标注 terminal_exception；
5. 校验 transitions 引用的全部命令名都存在于 CommandId.java 且覆盖全部 83 个 CommandId，
   非 command 触发器必须满足 ClassName.methodName 且对应 Java 类与方法声明真实存在，
   source 兼容无行号路径与历史行号标注并执行全文件/方法闭包语义符号锚定校验；
6. 校验每个非终态在 success / failure / timeout / abandon 四个维度都有出口条目，
   所有必填文本字段严格为非空字符串（拒绝 None/非字符串），
   所有 MISSING_EXIT 与 spec/invariants/known-gaps.yaml 严格双向一致；
7. 校验 spec/invariants/conservation.yaml 覆盖金额、库存、权限、履约守恒并引用合法聚合与源码位置。

仅依赖 Python 标准库（可在未安装 PyYAML 的 CI 环境中稳定运行）；若本地安装了 PyYAML，
同时交叉验证所有 YAML 文件与 yaml.safe_load 解析结果完全一致。
"""

from __future__ import annotations

import bisect
import copy
import pathlib
import re
import unittest
from typing import Any

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
SPEC_DIR = REPO_ROOT / "spec" / "invariants"
AGGREGATES_DIR = SPEC_DIR / "aggregates"
CONSERVATION_PATH = SPEC_DIR / "conservation.yaml"
KNOWN_GAPS_PATH = SPEC_DIR / "known-gaps.yaml"
README_PATH = SPEC_DIR / "README.md"

AGGREGATE_TYPES_JAVA = (
    REPO_ROOT
    / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/AggregateTypes.java"
)
ENVELOPE_CIPHER_JAVA = (
    REPO_ROOT
    / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.java"
)
COMMAND_ID_JAVA = (
    REPO_ROOT / "market-case/src/main/java/com/yifulu/market/cases/CommandId.java"
)
JDBC_REPOSITORY_JAVA = (
    REPO_ROOT
    / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure/mybatis/payment/UniqueClaimMapper.java"
)
DOMAIN_SRC_ROOT = REPO_ROOT / "market-domain/src/main/java"

VALID_TRIGGER_TYPES = frozenset({"command", "job", "endpoint", "channel", "internal"})
AUTO_TIMEOUT_TRIGGER_TYPES = frozenset({"job", "internal"})
ALLOWED_TRIGGER_MODULES = ("market-case", "market-infrastructure", "market-trigger")
READONLY_CLASS_SUFFIXES = ("QueryService", "Hydrator", "View", "Projector")
READONLY_JAVA_FILE_SUFFIXES = tuple(f"{suffix}.java" for suffix in READONLY_CLASS_SUFFIXES)
GENERIC_COLLAB_METHOD_NAMES = frozenset(
    {
        "of", "valueOf", "from", "copyOf", "empty", "get", "set", "find", "findForUpdate",
        "getForUpdate", "save", "query", "claim", "emit", "write", "equals", "hashCode",
        "toString", "name", "ordinal", "values", "stream", "size", "isEmpty", "contains",
        "add", "put", "remove", "apply", "accept", "run",
    }
)
REQUIRED_EXIT_KINDS = ("success", "failure", "timeout", "abandon")
ALLOWED_STAY_MODES_BY_EXIT: dict[str, frozenset[str]] = {
    "success": frozenset({"ongoing"}),
    "failure": frozenset({"rollback", "quiescent_archive"}),
    "timeout": frozenset({"no_timeout_semantics", "quiescent_archive"}),
    "abandon": frozenset({"quiescent_archive"}),
}
TIMEOUT_SEMANTIC_TOKEN_RE = re.compile(
    r"\b(?:expiresAt|expired|expire\w*|windowExpired|Overdue|Deadline\w*"
    r"|nextAttempt\w*|attempts|nextAttempts|leasedUntil|isHeldAt|MAX_ATTEMPTS"
    r"|backoff|delaySeconds)\b",
    re.IGNORECASE,
)
PERSISTENCE_WRITE_SIGNAL_RE = re.compile(
    r"\.\s*(?:save|transact|claim|releaseClaim|delete|insert|update|tryRunWithLease)\s*\("
)
INTERACTIVE_AUTH_CALL_RE = re.compile(
    r"\b(?:authorization\.(?:platform|merchant|lockActiveUser|owner|require\w*)|lockActiveUser)\s*\("
)
EXPIRY_GUARD_TOKEN_RE = re.compile(r"\b(?:expiresAt|isExpired)\b")
QUIESCENT_NON_LIVE_STATES = frozenset(
    {"REJECTED", "SUSPENDED", "DISABLED", "DEAD", "SKIPPED_NOT_CONFIGURED", "EXPIRED"}
)
IN_FLIGHT_STATE_NAME_RE = re.compile(
    r"(?:^|_)(?:PENDING|APPLIED|SUBMITTED|REQUESTED|DISPUTED|EXECUTING|UNKNOWN|CLOSING"
    r"|REQUIRED|TRANSIT|FAILED|RESERVED|REVIEW|ABNORMAL|EXCEPTION|REFUNDING|SHIPPED"
    r"|READY|PARTIALLY|NEW)(?:_|$)|Pending$"
)
ABANDON_TRIGGER_TOKEN_RE = re.compile(
    r"cancel|withdraw|refund|close|revoke|release|logout|delete|suspend"
    r"|void|expire|abandon|abnormal_resolve",
    re.IGNORECASE,
)
ABANDON_TRIGGER_TOKEN_NO_REFUND_RE = re.compile(
    r"cancel|withdraw|close|revoke|release|logout|delete|suspend"
    r"|void|expire|abandon|abnormal_resolve",
    re.IGNORECASE,
)
DEAD_OR_ABNORMAL_DEGRADATION_STATES = frozenset({"DEAD", "ABNORMAL"})
PURE_NEGATIVE_EXIT_STATES = frozenset({"CANCELLED", "CLOSED", "DECLINED", "REJECTED", "WITHDRAWN", "DEAD", "ABNORMAL"})
PURE_ABANDON_ONLY_TRIGGER_RE = re.compile(r"cancel|withdraw|delete", re.IGNORECASE)
CONSERVATION_FORMULA_STOPWORDS = frozenset(
    {
        "and", "or", "not", "for", "in", "implies", "forall", "sum", "count", "distinct",
        "where", "unique", "absent", "true", "false", "null", "hash", "upper", "strip",
        "next", "prev", "line", "order", "item", "lot", "quote", "payment", "refund",
        "invoice", "dispatch", "shipment", "actor", "voucher", "session", "delta",
        "unchanged", "subset_of", "forbid", "else", "if", "this", "that", "with", "from",
        "into", "state", "id", "merchant", "user", "supplier", "buyer", "seller",
        "active", "enabled", "disabled", "deleted", "owner", "merchantid", "ownerid",
    }
)
CONSERVATION_GENERIC_SCOPE_FIELDS = frozenset({"id", "state", "merchantId", "ownerId"})
FORMULA_OPERATOR_RE = re.compile(
    r"==|!=|<=|>=|<|>|\band\b|\bor\b|\bimplies\b|\bsubset_of\b|\bnot\b|\bin\b"
)
REQUIRED_CONSERVATION_CATEGORIES = frozenset({"money", "inventory", "permission", "fulfillment"})
JAVA_KEYWORDS = frozenset(
    {
        "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class",
        "const", "continue", "default", "do", "double", "else", "enum", "extends", "false",
        "final", "finally", "float", "for", "goto", "if", "implements", "import", "instanceof",
        "int", "interface", "long", "native", "new", "null", "package", "private", "protected",
        "public", "record", "return", "short", "static", "strictfp", "super", "switch",
        "synchronized", "this", "throw", "throws", "transient", "true", "try", "var", "void",
        "volatile", "while", "yield", "sealed", "permits", "non-sealed",
    }
)


# ---------------------------------------------------------------------------
# 零依赖纯标准库 YAML 1.2 子集解析器（支持块映射、块序列、空集合、标量与注释）
# ---------------------------------------------------------------------------


def _strip_yaml_comment(line: str) -> str:
    """移除非引号内的行尾 # 注释。"""
    in_single = False
    in_double = False
    escaped = False
    for idx, ch in enumerate(line):
        if escaped:
            escaped = False
            continue
        if in_double and ch == "\\":
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            if idx == 0 or line[idx - 1].isspace():
                return line[:idx]
    return line


def _parse_scalar(raw: str, lineno: int) -> Any:
    """解析 YAML 标量值或内联空集合（[] / {}）。"""
    text = raw.strip()
    if text == "[]":
        return []
    if text == "{}":
        return {}
    if len(text) >= 2 and text[0] == '"' and text[-1] == '"':
        inner = text[1:-1]
        out: list[str] = []
        i = 0
        while i < len(inner):
            ch = inner[i]
            if ch == "\\" and i + 1 < len(inner):
                nxt = inner[i + 1]
                escapes = {"n": "\n", "t": "\t", "r": "\r", '"': '"', "\\": "\\"}
                out.append(escapes.get(nxt, nxt))
                i += 2
            else:
                out.append(ch)
                i += 1
        return "".join(out)
    if len(text) >= 2 and text[0] == "'" and text[-1] == "'":
        return text[1:-1].replace("''", "'")
    lower = text.lower()
    if lower in ("null", "~", ""):
        return None
    if lower == "true":
        return True
    if lower == "false":
        return False
    if re.fullmatch(r"-?(0|[1-9][0-9]*)", text):
        return int(text)
    if text.startswith("[") or text.startswith("{"):
        raise ValueError(f"第 {lineno} 行使用了不受支持的非空内联集合语法: {text}")
    return text


def _split_mapping_entry(content: str, lineno: int) -> tuple[str, str]:
    """切分 YAML 映射行的 key 与 value（兼容带引号的 key 及值内含冒号）。"""
    in_single = False
    in_double = False
    escaped = False
    for idx, ch in enumerate(content):
        if escaped:
            escaped = False
            continue
        if in_double and ch == "\\":
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == ":" and not in_single and not in_double:
            if idx + 1 == len(content) or content[idx + 1].isspace():
                raw_key = content[:idx].strip()
                key = _parse_scalar(raw_key, lineno)
                if not isinstance(key, str) or not key:
                    raise ValueError(f"第 {lineno} 行映射键无效: {content}")
                return key, content[idx + 1 :].strip()
    raise ValueError(f"第 {lineno} 行缺少键值分隔符 ':': {content}")


def parse_yaml_text(text: str, source_name: str = "<string>") -> Any:
    """使用纯 Python 标准库解析规范块式 YAML 文档。"""
    tokens: list[tuple[int, int, str]] = []
    for lineno, raw_line in enumerate(text.splitlines(), start=1):
        if "\t" in raw_line[: len(raw_line) - len(raw_line.lstrip(" \t"))]:
            raise ValueError(f"{source_name}:{lineno} 禁止使用 Tab 缩进")
        cleaned = _strip_yaml_comment(raw_line).rstrip()
        if not cleaned.strip():
            continue
        indent = len(cleaned) - len(cleaned.lstrip(" "))
        tokens.append((lineno, indent, cleaned[indent:]))

    if not tokens:
        return {}

    pos = 0

    def parse_node(expected_indent: int) -> Any:
        nonlocal pos
        lineno, indent, content = tokens[pos]
        if indent != expected_indent:
            raise ValueError(f"{source_name}:{lineno} 缩进不一致，期望 {expected_indent}，实际 {indent}")
        if content == "-" or content.startswith("- "):
            return parse_seq(expected_indent)
        return parse_map(expected_indent)

    def parse_seq(seq_indent: int) -> list[Any]:
        nonlocal pos
        items: list[Any] = []
        while pos < len(tokens):
            lineno, indent, content = tokens[pos]
            if indent < seq_indent:
                break
            if indent > seq_indent:
                raise ValueError(f"{source_name}:{lineno} 列表项缩进异常: {indent} > {seq_indent}")
            if not (content == "-" or content.startswith("- ")):
                break
            rest = content[1:].lstrip(" ") if len(content) > 1 else ""
            pos += 1
            if not rest:
                if pos < len(tokens) and tokens[pos][1] > seq_indent:
                    items.append(parse_node(tokens[pos][1]))
                else:
                    items.append(None)
                continue
            # 检查列表项是否直接以映射键值起始（例如 "- id: foo"）
            if _looks_like_mapping(rest):
                item_indent = indent + 2
                key, val_str = _split_mapping_entry(rest, lineno)
                entry: dict[str, Any] = {}
                if val_str:
                    entry[key] = _parse_scalar(val_str, lineno)
                elif pos < len(tokens) and tokens[pos][1] > item_indent:
                    entry[key] = parse_node(tokens[pos][1])
                else:
                    entry[key] = None
                if pos < len(tokens) and tokens[pos][1] == item_indent:
                    extra = parse_map(item_indent)
                    for k, v in extra.items():
                        if k in entry:
                            raise ValueError(f"{source_name}:{lineno} 重复键: {k}")
                        entry[k] = v
                items.append(entry)
            else:
                items.append(_parse_scalar(rest, lineno))
        return items

    def _looks_like_mapping(segment: str) -> bool:
        if segment.startswith('"') or segment.startswith("'"):
            try:
                _split_mapping_entry(segment, 0)
                return True
            except ValueError:
                return False
        return bool(re.match(r"^[A-Za-z0-9_.-]+:(?:\s|$)", segment))

    def parse_map(map_indent: int) -> dict[str, Any]:
        nonlocal pos
        mapping: dict[str, Any] = {}
        while pos < len(tokens):
            lineno, indent, content = tokens[pos]
            if indent < map_indent:
                break
            if indent > map_indent:
                raise ValueError(f"{source_name}:{lineno} 映射缩进异常: {indent} > {map_indent}")
            if content == "-" or content.startswith("- "):
                break
            key, val_str = _split_mapping_entry(content, lineno)
            if key in mapping:
                raise ValueError(f"{source_name}:{lineno} 发现重复键 '{key}'")
            pos += 1
            if val_str:
                mapping[key] = _parse_scalar(val_str, lineno)
            else:
                if pos < len(tokens) and tokens[pos][1] > map_indent:
                    mapping[key] = parse_node(tokens[pos][1])
                elif (
                    pos < len(tokens)
                    and tokens[pos][1] == map_indent
                    and (tokens[pos][2] == "-" or tokens[pos][2].startswith("- "))
                ):
                    mapping[key] = parse_seq(map_indent)
                else:
                    mapping[key] = None
        return mapping

    result = parse_node(tokens[0][1])
    if pos != len(tokens):
        lineno = tokens[pos][0]
        raise ValueError(f"{source_name}:{lineno} 存在未消费的尾随内容")
    return result


def load_yaml_file(path: pathlib.Path) -> Any:
    return parse_yaml_text(path.read_text(encoding="utf-8"), source_name=str(path.relative_to(REPO_ROOT)))


# ---------------------------------------------------------------------------
# Java 源码动态解析器（零硬编码）
# ---------------------------------------------------------------------------


def _strip_java_comments(java_text: str) -> str:
    """移除 Java 源码中的块注释与行注释（保留字符串字面量）。"""
    out: list[str] = []
    i = 0
    n = len(java_text)
    in_string = False
    in_char = False
    while i < n:
        ch = java_text[i]
        nxt = java_text[i + 1] if i + 1 < n else ""
        if in_string:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == '"':
                in_string = False
            i += 1
        elif in_char:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == "'":
                in_char = False
            i += 1
        else:
            if ch == '"':
                in_string = True
                out.append(ch)
                i += 1
            elif ch == "'":
                in_char = True
                out.append(ch)
                i += 1
            elif ch == "/" and nxt == "/":
                i += 2
                while i < n and java_text[i] != "\n":
                    i += 1
            elif ch == "/" and nxt == "*":
                i += 2
                while i + 1 < n and not (java_text[i] == "*" and java_text[i + 1] == "/"):
                    if java_text[i] == "\n":
                        out.append("\n")
                    i += 1
                i += 2
            else:
                out.append(ch)
                i += 1
    return "".join(out)


def parse_aggregate_types() -> dict[str, dict[str, Any]]:
    """动态解析 AggregateTypes.ALL 获取全部聚合代码、子域和源码路径。"""
    text = _strip_java_comments(AGGREGATE_TYPES_JAVA.read_text(encoding="utf-8"))
    imports: dict[str, str] = {}
    for match in re.finditer(r"import\s+([\w.]+)\.([A-Z]\w*)\s*;", text):
        imports[match.group(2)] = f"{match.group(1)}.{match.group(2)}"

    all_match = re.search(r"ALL\s*=\s*List\.of\((.*?)\);", text, re.S)
    if not all_match:
        raise AssertionError("无法在 AggregateTypes.java 中解析 ALL = List.of(...)")

    class_names = re.findall(r"([A-Z]\w*)\.class", all_match.group(1))
    aggregates: dict[str, dict[str, Any]] = {}
    for cls_name in class_names:
        fqcn = imports.get(cls_name)
        if not fqcn:
            raise AssertionError(f"AggregateTypes.java 中缺少 {cls_name} 的显式 import")
        rel_java = pathlib.Path("market-domain/src/main/java") / (fqcn.replace(".", "/") + ".java")
        abs_java = REPO_ROOT / rel_java
        if not abs_java.is_file():
            raise AssertionError(f"聚合源码文件不存在: {rel_java}")
        java_src = _strip_java_comments(abs_java.read_text(encoding="utf-8"))
        code_match = re.search(r'@AggregateCode\(\s*"([^"]+)"\s*\)', java_src)
        if not code_match:
            raise AssertionError(f"{rel_java} 缺少 @AggregateCode 注解")
        code = code_match.group(1)
        pkg_match = re.search(r"com\.yifulu\.market\.domain\.([a-z0-9_]+)\.model\.aggregate\.", fqcn)
        if not pkg_match:
            raise AssertionError(f"无法从包名推导子域: {fqcn}")
        context = pkg_match.group(1)
        aggregates[code] = {
            "class_name": cls_name,
            "fqcn": fqcn,
            "context": context,
            "source_rel": rel_java.as_posix(),
            "source_abs": abs_java,
        }
    return aggregates


def parse_sensitive_types() -> set[str]:
    """动态解析 AggregateEnvelopeCipher.SENSITIVE_TYPES。"""
    text = _strip_java_comments(ENVELOPE_CIPHER_JAVA.read_text(encoding="utf-8"))
    match = re.search(r"SENSITIVE_TYPES\s*=\s*Set\.of\((.*?)\);", text, re.S)
    if not match:
        raise AssertionError("无法在 AggregateEnvelopeCipher.java 中解析 SENSITIVE_TYPES")
    return set(re.findall(r'"([^"]+)"', match.group(1)))


def parse_java_enum_constants(enum_path: pathlib.Path) -> list[str]:
    """动态解析任意 Java enum 的全部枚举常量名。"""
    text = _strip_java_comments(enum_path.read_text(encoding="utf-8"))
    header = re.search(r"\benum\s+[A-Z]\w*[^{]*\{", text)
    if not header:
        raise AssertionError(f"无法在 {enum_path} 中找到 enum 声明")
    body = text[header.end() :]
    # 扫描至顶层分号或结束大括号（跳过构造参数括号、匿名类体和字符串字面量）
    constants_section: list[str] = []
    paren_depth = 0
    brace_depth = 0
    in_string = False
    i = 0
    while i < len(body):
        ch = body[i]
        if in_string:
            if ch == "\\" and i + 1 < len(body):
                i += 2
                continue
            if ch == '"':
                in_string = False
            i += 1
            continue
        if ch == '"':
            in_string = True
            i += 1
            continue
        if ch == "(":
            paren_depth += 1
            i += 1
            continue
        if ch == ")":
            paren_depth -= 1
            i += 1
            continue
        if ch == "{":
            brace_depth += 1
            i += 1
            continue
        if ch == "}":
            if brace_depth == 0:
                break
            brace_depth -= 1
            i += 1
            continue
        if ch == ";" and paren_depth == 0 and brace_depth == 0:
            break
        if paren_depth == 0 and brace_depth == 0:
            constants_section.append(ch)
        i += 1

    raw_section = "".join(constants_section)
    # 去掉注解（若有）再按逗号切分
    raw_section = re.sub(r"@\w+(?:\([^)]*\))?", "", raw_section)
    names: list[str] = []
    for part in raw_section.split(","):
        token = part.strip()
        if not token:
            continue
        m = re.match(r"^([A-Z][A-Z0-9_]*)$", token)
        if not m:
            raise AssertionError(f"解析 {enum_path} 枚举常量失败，异常片段: {token!r}")
        names.append(m.group(1))
    if not names:
        raise AssertionError(f"{enum_path} 未解析出任何枚举常量")
    return names


def _extract_imported_domain_state_enums(java_text: str) -> dict[str, pathlib.Path]:
    """提取源码中显式导入的 market-domain *State/*Status 枚举路径映射。"""
    imported_enums: dict[str, pathlib.Path] = {}
    for match in re.finditer(
        r"import\s+(com\.yifulu\.market\.domain\.[\w.]+\.([A-Z]\w*(?:State|Status)))\s*;",
        java_text,
    ):
        fqcn, simple = match.group(1), match.group(2)
        candidate = DOMAIN_SRC_ROOT / (fqcn.replace(".", "/") + ".java")
        if candidate.is_file():
            imported_enums[simple] = candidate
    return imported_enums


def detect_primary_state_enum(aggregate_java: pathlib.Path) -> pathlib.Path | None:
    """从聚合根源码中自动探测其主状态/状态码枚举（如 *State / *Status）。"""
    text = _strip_java_comments(aggregate_java.read_text(encoding="utf-8"))
    imported_enums = _extract_imported_domain_state_enums(text)
    if not imported_enums:
        return None
    # 检查主状态方法 stateEnum() / statusEnum() 返回类型，优先匹配
    method_match = re.search(r"public\s+([A-Z]\w*(?:State|Status))\s+(?:stateEnum|statusEnum)\s*\(", text)
    if method_match and method_match.group(1) in imported_enums:
        return imported_enums[method_match.group(1)]
    return None


def detect_secondary_state_enums(
    aggregate_java: pathlib.Path,
    primary_enum: pathlib.Path | None,
) -> dict[str, tuple[pathlib.Path, str, str]]:
    """从聚合根源码中自动探测除主状态枚举外的次级 *State/*Status 枚举，返回 enum_simple -> (enum_path, getter_name, getter_body)。"""
    text = _strip_java_comments(aggregate_java.read_text(encoding="utf-8"))
    imported_enums = _extract_imported_domain_state_enums(text)
    if not imported_enums:
        return {}
    secondary: dict[str, tuple[pathlib.Path, str, str]] = {}
    for match in re.finditer(r"public\s+([A-Z]\w*(?:State|Status))\s+([a-z]\w*)\s*\(\s*\)\s*\{", text):
        enum_simple, method_name = match.group(1), match.group(2)
        if method_name in ("stateEnum", "statusEnum"):
            continue
        enum_path = imported_enums.get(enum_simple)
        if enum_path is not None and enum_path != primary_enum:
            lb = match.end() - 1
            rb = _find_matching_delim(text, lb, "{", "}")
            getter_body = text[lb + 1 : rb] if rb != -1 else ""
            secondary[enum_simple] = (enum_path, method_name, getter_body)
    return secondary


def discover_all_domain_state_enums() -> set[str]:
    """动态扫描 market-domain 中全部 public enum *State / *Status 的仓库相对路径。"""
    discovered: set[str] = set()
    for path in sorted(DOMAIN_SRC_ROOT.glob("**/*.java")):
        if not (path.stem.endswith("State") or path.stem.endswith("Status")):
            continue
        src = _strip_java_comments(path.read_text(encoding="utf-8"))
        if re.search(rf"\bpublic\s+enum\s+{re.escape(path.stem)}\b", src):
            discovered.add(path.relative_to(REPO_ROOT).as_posix())
    return discovered


def _tokenize_java_bool_expr(expr: str) -> list[tuple[str, str]]:
    """将 Java 枚举简单布尔表达式切分为词法单元（不依赖 eval）。"""
    token_spec = re.compile(
        r"\s*(?:(\|\||&&|==|!=|[!()])|([A-Za-z_]\w*)\s*\(\s*\)|([A-Za-z_]\w*)|(\S))"
    )
    tokens: list[tuple[str, str]] = []
    pos = 0
    while pos < len(expr):
        m = token_spec.match(expr, pos)
        if not m:
            break
        pos = m.end()
        op, call_name, ident, unknown = m.groups()
        if unknown is not None:
            raise AssertionError(f"无法解析 Java 布尔表达式中的非法字符 {unknown!r}: {expr!r}")
        if op is not None:
            tokens.append(("OP", op))
        elif call_name is not None:
            tokens.append(("CALL", call_name))
        elif ident is not None:
            tokens.append(("IDENT", ident))
    return tokens


def _eval_java_enum_bool_method(
    method_name: str,
    const_name: str,
    methods: dict[str, str],
    visited: frozenset[str] = frozenset(),
) -> bool:
    """递归下降求值 Java 枚举中的无参 boolean isXxx() 表达式。"""
    if method_name in visited:
        raise AssertionError(f"Java 枚举布尔方法存在循环调用: {method_name}()")
    if method_name not in methods:
        raise AssertionError(f"Java 枚举缺少被调用的布尔辅助方法: {method_name}()")
    tokens = _tokenize_java_bool_expr(methods[method_name])
    idx = 0

    def peek() -> tuple[str, str] | None:
        return tokens[idx] if idx < len(tokens) else None

    def consume() -> tuple[str, str]:
        nonlocal idx
        tok = tokens[idx]
        idx += 1
        return tok

    def parse_or() -> bool:
        val = parse_and()
        while peek() == ("OP", "||"):
            consume()
            rhs = parse_and()
            val = val or rhs
        return val

    def parse_and() -> bool:
        val = parse_not()
        while peek() == ("OP", "&&"):
            consume()
            rhs = parse_not()
            val = val and rhs
        return val

    def parse_not() -> bool:
        if peek() == ("OP", "!"):
            consume()
            return not parse_not()
        return parse_primary()

    def parse_primary() -> bool:
        tok = peek()
        if tok is None:
            raise AssertionError(f"Java 布尔表达式意外结束: {methods[method_name]!r}")
        if tok == ("OP", "("):
            consume()
            val = parse_or()
            if peek() != ("OP", ")"):
                raise AssertionError(f"Java 布尔表达式缺少右括号: {methods[method_name]!r}")
            consume()
            return val
        if tok[0] == "CALL":
            _, fn = consume()
            return _eval_java_enum_bool_method(fn, const_name, methods, visited | {method_name})
        if tok[0] == "IDENT":
            _, lhs = consume()
            if lhs == "true":
                return True
            if lhs == "false":
                return False
            op_tok = peek()
            if op_tok not in (("OP", "=="), ("OP", "!=")):
                raise AssertionError(f"不支持的布尔表达式原子项 {lhs!r}: {methods[method_name]!r}")
            _, op = consume()
            rhs_tok = consume()
            if rhs_tok[0] != "IDENT":
                raise AssertionError(f"比较右侧必须为标识符: {methods[method_name]!r}")
            rhs = rhs_tok[1]
            if lhs == "this":
                eq = const_name == rhs
            elif rhs == "this":
                eq = const_name == lhs
            else:
                raise AssertionError(f"比较表达式未涉及 this: {lhs} {op} {rhs}")
            return eq if op == "==" else not eq
        raise AssertionError(f"无法识别的布尔表达式词元 {tok!r}: {methods[method_name]!r}")

    result = parse_or()
    if idx != len(tokens):
        raise AssertionError(f"Java 布尔表达式存在未消费尾部 {tokens[idx:]!r}: {methods[method_name]!r}")
    return result


def parse_java_enum_bool_predicates(enum_path: pathlib.Path, constants: list[str]) -> dict[str, set[str]]:
    """动态求值 Java 枚举中全部无参 public boolean <pred>() 谓词返回 true 的常量集合。"""
    src = _strip_java_comments(enum_path.read_text(encoding="utf-8"))
    methods = dict(
        re.findall(
            r"public\s+boolean\s+([a-z]\w*)\s*\(\s*\)\s*\{\s*return\s+([^;]+);\s*\}",
            src,
            re.S,
        )
    )
    predicates: dict[str, set[str]] = {}
    for mname in methods:
        try:
            predicates[mname] = {c for c in constants if _eval_java_enum_bool_method(mname, c, methods)}
        except AssertionError:
            if mname == "isTerminal":
                raise
    return predicates


def parse_java_enum_terminal_states(enum_path: pathlib.Path, constants: list[str]) -> set[str] | None:
    """若 Java 枚举声明了 public boolean isTerminal()，动态求出其终态集合；否则返回 None。"""
    src = _strip_java_comments(enum_path.read_text(encoding="utf-8"))
    methods = dict(
        re.findall(
            r"public\s+boolean\s+(is[A-Z]\w*)\s*\(\s*\)\s*\{\s*return\s+([^;]+);\s*\}",
            src,
            re.S,
        )
    )
    if "isTerminal" not in methods:
        if re.search(r"\bboolean\s+isTerminal\s*\(", src):
            raise AssertionError(f"{enum_path} 声明了 isTerminal() 但方法体无法解析，请扩展校验器")
        return None
    return {c for c in constants if _eval_java_enum_bool_method("isTerminal", c, methods)}


def index_production_java_sources() -> dict[str, list[pathlib.Path]]:
    """建立运行时写入口模块（排除 market-domain、market-types 及纯只读 *QueryService/*Hydrator/*View/*Projector）全部 Java 源码的类名索引。"""
    index: dict[str, list[pathlib.Path]] = {}
    for module in ALLOWED_TRIGGER_MODULES:
        src_root = REPO_ROOT / module / "src" / "main" / "java"
        if not src_root.is_dir():
            continue
        for path in sorted(src_root.glob("**/*.java")):
            if path.name.endswith(READONLY_JAVA_FILE_SUFFIXES):
                continue
            index.setdefault(path.stem, []).append(path)
    return index


def _is_readonly_observer_method(
    method_entry: tuple[str, int, int, str],
    all_methods: list[tuple[str, int, int, str]],
) -> bool:
    """判断方法（含其同文件传递闭包）是否为纯 readOnly 只读查询/统计告警方法（含 readOnly( 且闭包内无持久化写或写回调执行调用）。"""
    if not re.search(r"\breadOnly\s*\(", method_entry[3]):
        return False
    sub_closure = _expand_same_file_method_closure(
        [method_entry], all_methods, stop_at_other_commands=True, skip_readonly_helpers=False
    )
    combined = "\n".join(m[3] for m in sub_closure)
    return not bool(PERSISTENCE_WRITE_SIGNAL_RE.search(combined)) and not bool(
        re.search(r"\.(?:accept|apply|run)\s*\(", combined)
    )


def _iter_java_depth_one_blocks(stripped_text: str) -> list[tuple[str, int, int, str]]:
    """解析 Java 顶层类型体（花括号深度 1）内的全部代码块，返回 (header, start_line, end_line, block_text)。"""
    line_starts = [0]
    for idx, ch in enumerate(stripped_text):
        if ch == "\n":
            line_starts.append(idx + 1)

    def offset_to_line(off: int) -> int:
        return bisect.bisect_right(line_starts, off)

    depth_one_braces: list[int] = []
    depth = 0
    in_str = False
    in_chr = False
    i = 0
    n = len(stripped_text)
    while i < n:
        ch = stripped_text[i]
        if in_str:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_str = False
        elif in_chr:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_chr = False
        else:
            if ch == '"':
                in_str = True
            elif ch == "'":
                in_chr = True
            elif ch == "{":
                if depth == 1:
                    depth_one_braces.append(i)
                depth += 1
            elif ch == "}":
                depth -= 1
        i += 1

    blocks: list[tuple[str, int, int, str]] = []
    for pos in depth_one_braces:
        rb = _find_matching_delim(stripped_text, pos, "{", "}")
        if rb == -1:
            continue
        hdr_start = pos - 1
        while hdr_start >= 0 and stripped_text[hdr_start] not in ";{}":
            hdr_start -= 1
        raw_header = stripped_text[hdr_start + 1 : pos]
        header = raw_header.strip()
        if not header or re.search(r"\b(?:class|interface|enum|record)\b", header):
            continue
        lead_ws = len(raw_header) - len(raw_header.lstrip())
        s_ln = offset_to_line(hdr_start + 1 + lead_ws)
        e_ln = offset_to_line(rb)
        blocks.append((header, s_ln, e_ln, stripped_text[hdr_start + 1 : rb + 1]))
    return blocks


def _extract_java_constructors(stripped_text: str, class_name: str) -> list[tuple[int, int]]:
    """解析 Java 顶层类型体内的全部构造器行区间 (start_line, end_line)。"""
    ctor_re = re.compile(rf"\b{re.escape(class_name)}\s*\(")
    return [
        (s_ln, e_ln)
        for header, s_ln, e_ln, _ in _iter_java_depth_one_blocks(stripped_text)
        if ctor_re.search(header)
    ]


def _extract_identifier_subtokens(text: str) -> set[str]:
    """提取文本中全部标识符及其 CamelCase / snake_case 子词元（长度 >= 4，小写）。"""
    subs: set[str] = set()
    for ident in re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", text):
        subs.add(ident)
        for seg in ident.split("_"):
            for part in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?=[A-Z][a-z]|$)", seg):
                if len(part) >= 4:
                    subs.add(part.lower())
    return subs


def _parse_java_top_level_methods(stripped_text: str) -> list[tuple[str, int, int, str]]:
    """解析 Java 顶层类型体（花括号深度 1）内的全部方法，返回 (method_name, start_line, end_line, method_text)。"""
    methods: list[tuple[str, int, int, str]] = []
    for header, s_ln, e_ln, block_text in _iter_java_depth_one_blocks(stripped_text):
        m = re.search(r"\b([a-z]\w*)\s*\(", header)
        if not m or m.group(1) in JAVA_KEYWORDS:
            continue
        methods.append((m.group(1), s_ln, e_ln, block_text))
    return methods


def _expand_same_file_method_closure(
    seed_methods: list[tuple[str, int, int, str]],
    all_methods: list[tuple[str, int, int, str]],
    *,
    stop_at_other_commands: bool = True,
    skip_readonly_helpers: bool = False,
) -> list[tuple[str, int, int, str]]:
    """沿同文件方法调用与 this::method 引用展开传递闭包（默认不跨入其他 CommandId 处理方法；可选跳过纯 readOnly 统计/告警辅助方法）。"""
    by_name: dict[str, list[tuple[str, int, int, str]]] = {}
    for m in all_methods:
        by_name.setdefault(m[0], []).append(m)
    closure: list[tuple[str, int, int, str]] = []
    visited: set[tuple[str, int, int]] = set()
    queue: list[str] = []
    for sm in seed_methods:
        key = (sm[0], sm[1], sm[2])
        if key not in visited:
            visited.add(key)
            closure.append(sm)
            queue.append(sm[3])
    while queue:
        cur = queue.pop(0)
        called = (
            {cm.group(1) for cm in re.finditer(r"\b([a-z]\w*)\s*\(", cur)}
            | {cm.group(1) for cm in re.finditer(r"\bthis::([a-z]\w*)\b", cur)}
        ) - JAVA_KEYWORDS
        for cname in called:
            for hm in by_name.get(cname, []):
                key = (hm[0], hm[1], hm[2])
                if key in visited:
                    continue
                if stop_at_other_commands and re.search(r"\bCommandId\.[A-Z0-9_]+\b", hm[3]):
                    continue
                if skip_readonly_helpers and _is_readonly_observer_method(hm, all_methods):
                    continue
                visited.add(key)
                closure.append(hm)
                queue.append(hm[3])
    return closure


def index_command_handlers() -> tuple[
    dict[str, list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]]],
    dict[pathlib.Path, list[tuple[str, int, int, str]]],
]:
    """动态解析 market-case 中每个 CommandId 对应的方法级处理闭包（含同文件私有辅助方法闭包）。"""
    handlers: dict[str, list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]]] = {}
    file_methods: dict[pathlib.Path, list[tuple[str, int, int, str]]] = {}
    case_root = REPO_ROOT / "market-case" / "src" / "main" / "java"
    for path in sorted(case_root.glob("**/*.java")):
        if path.name in ("CommandId.java", "CommandReceiptQueryService.java"):
            continue
        stripped = _strip_java_comments(path.read_text(encoding="utf-8"))
        if "CommandId." not in stripped:
            continue
        methods = _parse_java_top_level_methods(stripped)
        file_methods[path] = methods
        for m in methods:
            found_cmds = sorted(set(re.findall(r"\bCommandId\.([A-Z0-9_]+)\b", m[3])))
            if not found_cmds:
                continue
            closure = _expand_same_file_method_closure([m], methods, stop_at_other_commands=True)
            for cmd in found_cmds:
                handlers.setdefault(cmd, []).append((path, closure))
    return handlers, file_methods


_SOURCE_REF_RE = re.compile(r"([^:]+)(?::(\d+)(?:-(\d+))?)?")


def split_source_ref(ref: str) -> tuple[str, tuple[int, int] | None]:
    """解析 source 引用路径与可选历史行号区间（兼容 path/Foo.java、path/Foo.java:12 与 path/Foo.java:12-34）。"""
    m = _SOURCE_REF_RE.fullmatch(ref.strip())
    if m is None:
        raise ValueError(f"非法 source 引用格式: {ref!r}")
    rel_path, start_s, end_s = m.group(1), m.group(2), m.group(3)
    if start_s is None:
        return rel_path, None
    start_ln = int(start_s)
    end_ln = int(end_s) if end_s is not None else start_ln
    return rel_path, (start_ln, end_ln)


_METHOD_DECL_GENERIC_RE = re.compile(
    r"(?:(?:public|protected|private|static|final|synchronized|default)\b"
    r"|(?!return\b|throw\b|yield\b|case\b|else\b|new\b|assert\b)[A-Za-z_]\w*(?:<[^>{};]+>)?(?:\[\])*)"
    r"\s+([a-z]\w*)\s*\("
)


def index_method_decl_files() -> dict[str, set[pathlib.Path]]:
    """索引 market-case / market-infrastructure / market-domain 中各方法声明名对应的 Java 源文件集合。"""
    index: dict[str, set[pathlib.Path]] = {}
    for module in ("market-case", "market-infrastructure", "market-domain"):
        src_root = REPO_ROOT / module / "src" / "main" / "java"
        if not src_root.is_dir():
            continue
        for path in sorted(src_root.glob("**/*.java")):
            stripped = _strip_java_comments(path.read_text(encoding="utf-8"))
            for m in _METHOD_DECL_GENERIC_RE.finditer(stripped):
                mname = m.group(1)
                if mname not in JAVA_KEYWORDS:
                    index.setdefault(mname, set()).add(path)
    return index


def _split_top_level(text: str, sep: str = ",") -> list[str]:
    parts: list[str] = []
    buf: list[str] = []
    angle = paren = bracket = 0
    for ch in text:
        if ch == "<":
            angle += 1
        elif ch == ">":
            angle = max(0, angle - 1)
        elif ch == "(":
            paren += 1
        elif ch == ")":
            paren = max(0, paren - 1)
        elif ch == "[":
            bracket += 1
        elif ch == "]":
            bracket = max(0, bracket - 1)
        if ch == sep and angle == 0 and paren == 0 and bracket == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def _find_matching_delim(text: str, start: int, open_ch: str, close_ch: str) -> int:
    depth = 0
    in_str = False
    in_chr = False
    i = start
    n = len(text)
    while i < n:
        ch = text[i]
        if in_str:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_str = False
        elif in_chr:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_chr = False
        else:
            if ch == '"':
                in_str = True
            elif ch == "'":
                in_chr = True
            elif ch == open_ch:
                depth += 1
            elif ch == close_ch:
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    return -1


def _extract_type_body_depth1(body: str) -> str:
    """提取类型体顶层成员声明，跳过方法体与嵌套类体，避免命中局部变量。"""
    out: list[str] = []
    depth = 0
    in_str = False
    in_chr = False
    i = 0
    n = len(body)
    while i < n:
        ch = body[i]
        if in_str:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_str = False
            i += 1
            continue
        if in_chr:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_chr = False
            i += 1
            continue
        if ch == '"':
            in_str = True
            i += 1
            continue
        if ch == "'":
            in_chr = True
            i += 1
            continue
        if ch == "{":
            if depth == 0:
                out.append(";")
            depth += 1
        elif ch == "}":
            depth = max(0, depth - 1)
        elif depth == 0:
            out.append(ch)
        i += 1
    return "".join(out)


_JAVA_TYPE_DECL_RE = re.compile(r"\b(record|class|enum|interface)\s+([A-Z]\w*)\b")
_JAVA_MEMBER_MODS = (
    r"(?:(?:public|protected|private|static|final|abstract|synchronized|transient|volatile|default|native|strictfp|sealed|non-sealed)\s+"
    r"|@[\w.]+(?:\([^)]*\))?\s+)*"
)
_JAVA_TYPE_EXPR = r"([A-Za-z_][\w.$]*(?:<[^;={}]+>)?(?:\[\])*)"
_JAVA_ZERO_ARG_METHOD_RE = re.compile(rf"^\s*{_JAVA_MEMBER_MODS}{_JAVA_TYPE_EXPR}\s+([a-z]\w*)\s*\(\s*\)\s*$")
_JAVA_FIELD_DECL_RE = re.compile(rf"^\s*{_JAVA_MEMBER_MODS}{_JAVA_TYPE_EXPR}\s+([a-z]\w*)(?:\s*=.*)?$")


def _parse_java_types_in_text(text: str, prefix: str, registry: dict[str, dict[str, Any]]) -> None:
    i = 0
    while True:
        m = _JAVA_TYPE_DECL_RE.search(text, i)
        if not m:
            break
        kind, name = m.group(1), m.group(2)
        qname = f"{prefix}.{name}" if prefix else name
        cursor = m.end()
        members: dict[str, str] = {}
        while cursor < len(text) and text[cursor].isspace():
            cursor += 1
        if cursor < len(text) and text[cursor] == "<":
            end_ang = _find_matching_delim(text, cursor, "<", ">")
            if end_ang != -1:
                cursor = end_ang + 1
        if kind == "record":
            lp = text.find("(", cursor)
            rp = _find_matching_delim(text, lp, "(", ")") if lp != -1 else -1
            if rp != -1:
                for param in _split_top_level(text[lp + 1 : rp], ","):
                    cleaned = re.sub(r"@[\w.]+(?:\([^)]*\))?\s*", "", param).strip()
                    pm = re.match(r"(.+?)\s+([a-z]\w*)$", cleaned, re.DOTALL)
                    if pm:
                        ptype = re.sub(r"\s+", " ", pm.group(1).strip())
                        pname = pm.group(2)
                        if pname not in JAVA_KEYWORDS:
                            members[pname] = ptype
                cursor = rp + 1
        lb = text.find("{", cursor)
        if lb == -1:
            i = m.end()
            continue
        rb = _find_matching_delim(text, lb, "{", "}")
        if rb == -1:
            break
        body = text[lb + 1 : rb]
        for stmt in _extract_type_body_depth1(body).split(";"):
            s = stmt.strip()
            if not s:
                continue
            mm = _JAVA_ZERO_ARG_METHOD_RE.match(s)
            if mm:
                rtype, mname = mm.group(1).strip(), mm.group(2)
                raw_rtype_simple = re.sub(r"<.*>$", "", rtype).strip().rsplit(".", 1)[-1]
                is_static_method = bool(re.search(r"\bstatic\b", s[: mm.start(1)]))
                if (
                    mname not in JAVA_KEYWORDS
                    and mname != name
                    and not is_static_method
                    and rtype != "void"
                    and raw_rtype_simple != name
                ):
                    members.setdefault(mname, rtype)
                continue
            fm = _JAVA_FIELD_DECL_RE.match(s)
            if fm:
                ftype, fname = fm.group(1).strip(), fm.group(2)
                if fname not in JAVA_KEYWORDS:
                    members.setdefault(fname, ftype)
        registry[qname] = {"name": name, "qname": qname, "members": members}
        _parse_java_types_in_text(body, qname, registry)
        i = rb + 1


def index_domain_java_types() -> dict[str, dict[str, Any]]:
    """动态解析 market-domain 全部 record/class/enum 的顶层成员声明与返回类型（零硬编码）。"""
    registry: dict[str, dict[str, Any]] = {}
    for path in sorted(DOMAIN_SRC_ROOT.glob("**/*.java")):
        stripped = _strip_java_comments(path.read_text(encoding="utf-8"))
        _parse_java_types_in_text(stripped, "", registry)
    return registry


def _unwrap_member_type(raw_type: str, is_seq: bool) -> tuple[bool, str]:
    """按是否带 [] 下标解析成员目标类型；[] 仅允许用于集合或数组类型。"""
    cleaned = raw_type.strip()
    seq_match = re.match(r"(?:List|Set|Collection|Iterable|Queue|Deque)<(.+)>$", cleaned)
    if is_seq:
        if cleaned.endswith("[]"):
            elem = cleaned[:-2].strip()
        elif seq_match:
            elem = seq_match.group(1).strip()
        else:
            return False, cleaned
        return True, re.sub(r"<.*>$", "", elem).strip()
    if cleaned.endswith("[]") or seq_match:
        return False, cleaned
    return True, re.sub(r"<.*>$", "", cleaned).strip()


def _resolve_domain_type(
    type_name: str,
    enclosing: dict[str, Any] | None,
    registry: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    if enclosing is not None:
        nested = f"{enclosing['qname']}.{type_name}"
        if nested in registry:
            return registry[nested]
        if "." in enclosing["qname"]:
            sibling = f"{enclosing['qname'].rsplit('.', 1)[0]}.{type_name}"
            if sibling in registry:
                return registry[sibling]
    if type_name in registry:
        return registry[type_name]
    simple = type_name.rsplit(".", 1)[-1]
    return registry.get(simple)


def parse_unique_claim_columns() -> set[str]:
    """动态解析 JdbcRepository.java 中 unique_claim 表的合法列名（零硬编码）。"""
    text = _strip_java_comments(JDBC_REPOSITORY_JAVA.read_text(encoding="utf-8"))
    m = re.search(r"INSERT\s+INTO\s+unique_claim\s*\(([^)]+)\)", text, re.IGNORECASE)
    if not m:
        raise AssertionError(f"无法在 {JDBC_REPOSITORY_JAVA} 中解析 unique_claim 列定义")
    return {col.strip() for col in m.group(1).split(",") if col.strip()}


def _extract_file_claim_const_map(stripped_text: str) -> dict[str, str]:
    """提取 Java 文件中的 static final String 常量映射，用于解析 unique_claim 命名空间常量引用。"""
    return {
        cm.group(1): cm.group(2)
        for cm in re.finditer(r'\bstatic\s+final\s+String\s+([A-Z0-9_]+)\s*=\s*"([^"]+)"', stripped_text)
    }


def _extract_claim_call_namespaces(text: str, const_map: dict[str, str]) -> set[str]:
    """提取代码片段中 .claim/.claimOwner/.releaseClaim 调用传入的真实命名空间集合。"""
    found: set[str] = set()
    for m in re.finditer(
        r'\.(?:claim|claimOwner|releaseClaim)\s*\(\s*(?:"([^"]+)"|([A-Z][A-Z0-9_]*))',
        text,
    ):
        if m.group(1) is not None:
            found.add(m.group(1))
        elif m.group(2) in const_map:
            found.add(const_map[m.group(2)])
    return found


def _text_hits_claim_namespaces(
    text: str, namespaces: list[str], const_map: dict[str, str]
) -> bool:
    """判断源码文本/切片是否真实引用了指定 unique_claim 命名空间列表中的至少一项（含常量映射）。"""
    for ns in namespaces:
        if f'"{ns}"' in text or f"'{ns}'" in text or re.search(rf"\b{re.escape(ns)}\b", text):
            return True
        for cname, cval in const_map.items():
            if cval == ns and re.search(rf"\b{re.escape(cname)}\b", text):
                return True
    return False


def _strip_outer_parens(expr: str) -> str:
    s = expr.strip()
    while s.startswith("(") and s.endswith(")"):
        if _find_matching_delim(s, 0, "(", ")") == len(s) - 1:
            s = s[1:-1].strip()
        else:
            break
    return s


def _has_reflexive_comparison(formula: str) -> str | None:
    """检测公式中是否存在诸如 X == X / X <= X / X >= X 的平凡同构比较子句。"""
    for raw_clause in re.split(r"\b(?:and|or|implies)\b", formula):
        clause = _strip_outer_parens(raw_clause)
        if not clause:
            continue
        parts = re.split(r"==|!=|<=|>=|<|>", clause)
        if len(parts) < 2:
            continue
        norm_parts = [re.sub(r"\s+", "", _strip_outer_parens(p)) for p in parts]
        for idx in range(len(norm_parts) - 1):
            if norm_parts[idx] and norm_parts[idx] == norm_parts[idx + 1]:
                return clause
    return None


def _split_top_level_logic(expr: str, keyword: str) -> list[str]:
    """按不在括号或引号内的顶层逻辑关键字（and / or / implies）切分表达式。"""
    parts: list[str] = []
    paren = bracket = brace = 0
    in_single = in_double = False
    kw_len = len(keyword)
    n = len(expr)
    start = 0
    i = 0
    while i < n:
        ch = expr[i]
        if in_single:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_single = False
        elif in_double:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_double = False
        else:
            if ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == "(":
                paren += 1
            elif ch == ")":
                paren = max(0, paren - 1)
            elif ch == "[":
                bracket += 1
            elif ch == "]":
                bracket = max(0, bracket - 1)
            elif ch == "{":
                brace += 1
            elif ch == "}":
                brace = max(0, brace - 1)
            elif (
                paren == 0
                and bracket == 0
                and brace == 0
                and expr[i : i + kw_len] == keyword
                and (i == 0 or not (expr[i - 1].isalnum() or expr[i - 1] == "_"))
                and (i + kw_len == n or not (expr[i + kw_len].isalnum() or expr[i + kw_len] == "_"))
            ):
                seg = expr[start:i].strip()
                if seg:
                    parts.append(seg)
                i += kw_len
                start = i
                continue
        i += 1
    tail = expr[start:].strip()
    if tail:
        parts.append(tail)
    return parts


def _collect_or_chains(expr: str, out: list[list[str]]) -> None:
    """递归收集表达式及其括号子表达式中的全部顶层 or 析取链。"""
    cleaned = _strip_outer_parens(expr)
    if not cleaned:
        return
    imp_parts = _split_top_level_logic(cleaned, "implies")
    if len(imp_parts) > 1:
        for p in imp_parts:
            _collect_or_chains(p, out)
        return
    and_parts = _split_top_level_logic(cleaned, "and")
    if len(and_parts) > 1:
        for p in and_parts:
            _collect_or_chains(p, out)
        return
    or_parts = _split_top_level_logic(cleaned, "or")
    if len(or_parts) > 1:
        out.append(or_parts)
        for p in or_parts:
            _collect_or_chains(p, out)
        return
    # 扫描内部括号子表达式（如三元条件 if (...) 内嵌套的析取式）
    idx = 0
    while idx < len(cleaned):
        if cleaned[idx] == "(":
            rb = _find_matching_delim(cleaned, idx, "(", ")")
            if rb != -1:
                inner = cleaned[idx + 1 : rb].strip()
                if re.search(r"\bor\b", inner):
                    _collect_or_chains(inner, out)
                idx = rb + 1
                continue
        idx += 1


_FLIP_COMPARISON_OP: dict[str, str] = {
    "==": "==",
    "!=": "!=",
    "<": ">",
    "<=": ">=",
    ">": "<",
    ">=": "<=",
}
_COMPLEMENTARY_OP_PAIRS = frozenset(
    {
        ("==", "!="),
        ("!=", "=="),
        (">=", "<"),
        ("<", ">="),
        (">", "<="),
        ("<=", ">"),
        (">=", "<="),
        ("<=", ">="),
    }
)
_SIMPLE_CMP_RE = re.compile(r"^(.+?)\s*(==|!=|<=|>=|<|>)\s*(.+)$")
_NUMERIC_LITERAL_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d+)?)$")


def _try_parse_number(token: str) -> float | None:
    if _NUMERIC_LITERAL_RE.fullmatch(token):
        return float(token)
    return None


_QUOTED_STR_LITERAL_RE = re.compile(r"""^(?:'[^']*'|"[^"]*")$""")


def _eval_const_cmp(lhs: str, op: str, rhs: str) -> bool | None:
    """对双常量比较（数值字面量或引号字符串字面量）求布尔值；非常量比较返回 None。"""
    lv = _try_parse_number(lhs)
    rv = _try_parse_number(rhs)
    if lv is not None and rv is not None:
        if op == "==":
            return lv == rv
        if op == "!=":
            return lv != rv
        if op == "<":
            return lv < rv
        if op == "<=":
            return lv <= rv
        if op == ">":
            return lv > rv
        if op == ">=":
            return lv >= rv
        return None
    if _QUOTED_STR_LITERAL_RE.fullmatch(lhs) and _QUOTED_STR_LITERAL_RE.fullmatch(rhs):
        ls = lhs[1:-1]
        rs = rhs[1:-1]
        if op == "==":
            return ls == rs
        if op == "!=":
            return ls != rs
    return None


def _is_numeric_tautology_pair(op1: str, v1: float, op2: str, v2: float) -> bool:
    """判断对同一数值变量的两个比较析取（X op1 v1 or X op2 v2）是否恒真。"""
    for a_op, a_v, b_op, b_v in ((op1, v1, op2, v2), (op2, v2, op1, v1)):
        if a_op == ">=" and b_op in ("<=", "<") and a_v <= b_v:
            return True
        if a_op == ">" and b_op == "<=" and a_v <= b_v:
            return True
        if a_op == ">" and b_op == "<" and a_v < b_v:
            return True
        if a_op == "!=" and b_op == "!=" and a_v != b_v:
            return True
        if a_op == "==" and b_op == "!=" and a_v == b_v:
            return True
        if a_op == ">=" and b_op == "!=" and a_v <= b_v:
            return True
        if a_op == ">" and b_op == "!=" and a_v < b_v:
            return True
        if a_op == "<=" and b_op == "!=" and a_v >= b_v:
            return True
        if a_op == "<" and b_op == "!=" and a_v > b_v:
            return True
    return False


def _has_complementary_disjunction(formula: str) -> str | None:
    """检测公式 or 链中是否存在字面恒真项、常量真比较或互补/重叠恒真析取。"""
    chains: list[list[str]] = []
    _collect_or_chains(formula, chains)
    for chain in chains:
        positives: set[str] = set()
        negatives: set[str] = set()
        cmp_forms: list[tuple[str, list[tuple[str, str, str]]]] = []
        for raw_d in chain:
            d = _strip_outer_parens(raw_d)
            if not d:
                continue
            if d.lower() == "true":
                return f"字面恒真析取项 {d!r}"
            neg_m = re.fullmatch(r"not\s+(.+)", d)
            if neg_m:
                neg_raw = _strip_outer_parens(neg_m.group(1))
                if neg_raw.lower() == "false":
                    return f"字面恒真析取项 {d!r}"
                if not re.search(r"\b(?:and|or|implies)\b", neg_raw) and len(re.findall(r"==|!=|<=|>=|<|>", neg_raw)) == 1:
                    ncm = _SIMPLE_CMP_RE.fullmatch(neg_raw)
                    if ncm:
                        nlhs = re.sub(r"\s+", "", _strip_outer_parens(ncm.group(1)))
                        nrhs = re.sub(r"\s+", "", _strip_outer_parens(ncm.group(3)))
                        if _eval_const_cmp(nlhs, ncm.group(2), nrhs) is False:
                            return f"恒真否定常量比较 {d!r}"
                inner = re.sub(r"\s+", "", neg_raw)
                if inner in positives:
                    return f"{inner} or not {inner}"
                negatives.add(inner)
            else:
                norm_d = re.sub(r"\s+", "", d)
                if norm_d in negatives:
                    return f"{norm_d} or not {norm_d}"
                positives.add(norm_d)
            if re.search(r"\b(?:and|or|implies)\b", d):
                continue
            ops_found = re.findall(r"==|!=|<=|>=|<|>", d)
            if len(ops_found) != 1:
                continue
            cm = _SIMPLE_CMP_RE.fullmatch(d)
            if not cm:
                continue
            lhs = re.sub(r"\s+", "", _strip_outer_parens(cm.group(1)))
            op = cm.group(2)
            rhs = re.sub(r"\s+", "", _strip_outer_parens(cm.group(3)))
            if not lhs or not rhs:
                continue
            if _eval_const_cmp(lhs, op, rhs) is True:
                return f"恒真常量比较 {d!r}"
            forms = [(lhs, op, rhs), (rhs, _FLIP_COMPARISON_OP[op], lhs)]
            for prev_raw, prev_forms in cmp_forms:
                for a1, o1, b1 in prev_forms:
                    for a2, o2, b2 in forms:
                        if a1 != a2:
                            continue
                        if b1 == b2 and (o1, o2) in _COMPLEMENTARY_OP_PAIRS:
                            return f"{prev_raw} or {d}"
                        v1 = _try_parse_number(b1)
                        v2 = _try_parse_number(b2)
                        if v1 is not None and v2 is not None and _is_numeric_tautology_pair(o1, v1, o2, v2):
                            return f"{prev_raw} or {d}"
            cmp_forms.append((d, forms))
    return None


def parse_unique_claim_namespaces() -> set[str]:
    """动态解析 market-case 与 market-infrastructure 中全部真实 unique_claim 命名空间（兼容字面量与同文件常量）。"""
    namespaces: set[str] = set()
    for module in ("market-case", "market-infrastructure"):
        src_root = REPO_ROOT / module / "src" / "main" / "java"
        if not src_root.is_dir():
            continue
        for path in sorted(src_root.glob("**/*.java")):
            stripped = _strip_java_comments(path.read_text(encoding="utf-8"))
            if "claim" not in stripped:
                continue
            consts = _extract_file_claim_const_map(stripped)
            namespaces.update(_extract_claim_call_namespaces(stripped, consts))
    if not namespaces:
        raise AssertionError("未能在 market-case / market-infrastructure 中解析到任何 unique_claim 命名空间")
    return namespaces


_SOURCE_LINES_CACHE: dict[pathlib.Path, tuple[list[str], list[str]]] = {}


def _load_source_lines(target: pathlib.Path) -> tuple[list[str], list[str]]:
    cached = _SOURCE_LINES_CACHE.get(target)
    if cached is not None:
        return cached
    raw = target.read_text(encoding="utf-8")
    raw_lines = raw.splitlines()
    if target.suffix == ".java":
        stripped_lines = _strip_java_comments(raw).splitlines()
        while len(stripped_lines) < len(raw_lines):
            stripped_lines.append("")
    else:
        stripped_lines = raw_lines
    cached = (raw_lines, stripped_lines)
    _SOURCE_LINES_CACHE[target] = cached
    return cached


def validate_java_type_declared(
    stripped_text: str,
    expected_stem: str,
    test_case: unittest.TestCase,
    context_label: str,
) -> None:
    """校验去注释后的 Java 源码真实声明了与文件名同名的顶层 class / record / enum / interface。"""
    test_case.assertIsNotNone(
        re.search(rf"\b(?:class|record|enum|interface)\s+{re.escape(expected_stem)}\b", stripped_text),
        f"{context_label} 引用的 Java 源码未声明顶层类型 {expected_stem} (class/record/enum/interface)",
    )


def validate_source_ref(ref: Any, test_case: unittest.TestCase, context_label: str) -> tuple[str, str]:
    """校验生产 Java 源码引用有效且声明真实 Java 类型（兼容无行号 path/File.java 与历史 path/File.java:10(-20) 语法，不依赖脆弱行号切片）。"""
    test_case.assertIsInstance(ref, str, f"{context_label} 的 source 必须为字符串")
    m = _SOURCE_REF_RE.fullmatch(ref.strip())
    test_case.assertIsNotNone(
        m,
        f"{context_label} 的 source 格式非法（应为 path/File.java 或兼容历史 path/File.java:line(-end)）: {ref}",
    )
    rel_path, start_s, end_s = m.group(1), m.group(2), m.group(3)
    if start_s is not None:
        start_line = int(start_s)
        end_line = int(end_s) if end_s else start_line
        test_case.assertGreaterEqual(start_line, 1, f"{context_label} 行号须 >= 1: {ref}")
        test_case.assertLessEqual(start_line, end_line, f"{context_label} 起始行大于结束行: {ref}")
    test_case.assertNotIn("\\", rel_path, f"{context_label} 的 source 必须使用 POSIX 斜杠路径: {rel_path}")
    test_case.assertNotIn("..", rel_path.split("/"), f"{context_label} 的 source 禁止包含路径穿越 '..': {rel_path}")
    test_case.assertRegex(
        rel_path,
        r"^market-[a-z]+/src/main/java/.+\.java$",
        f"{context_label} 的 source 必须指向生产 Java 源码 (market-*/src/main/java/**/*.java): {rel_path}",
    )
    repo_resolved = REPO_ROOT.resolve()
    target = (REPO_ROOT / rel_path).resolve()
    try:
        resolved_rel = target.relative_to(repo_resolved).as_posix()
    except ValueError:
        test_case.fail(f"{context_label} 的 source 越出仓库根目录: {rel_path}")
    test_case.assertEqual(
        resolved_rel,
        rel_path,
        f"{context_label} 的 source 路径规范化后不一致: {rel_path} -> {resolved_rel}",
    )
    test_case.assertTrue(target.is_file(), f"{context_label} 引用的源码文件不存在: {rel_path}")
    _, stripped_lines = _load_source_lines(target)
    meaningful_lines = [
        ln.strip()
        for ln in stripped_lines
        if ln.strip() and not ln.strip().startswith(("package ", "import "))
    ]
    test_case.assertGreater(
        len(meaningful_lines),
        0,
        f"{context_label} 引用的源码文件不能仅为空白或 package/import/注释行: {ref}",
    )
    stripped_text = "\n".join(stripped_lines)
    validate_java_type_declared(stripped_text, target.stem, test_case, f"{context_label}({rel_path})")
    return rel_path, stripped_text


# ---------------------------------------------------------------------------
# 单元测试套件
# ---------------------------------------------------------------------------


class InvariantCatalogTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.java_aggregates = parse_aggregate_types()
        cls.sensitive_types = parse_sensitive_types()
        cls.command_ids = set(parse_java_enum_constants(COMMAND_ID_JAVA))
        cls.unique_claim_columns = parse_unique_claim_columns()
        cls.unique_claim_namespaces = parse_unique_claim_namespaces()
        cls.all_domain_state_enums = discover_all_domain_state_enums()
        cls.java_source_index = index_production_java_sources()
        cls.command_handler_closures, cls.file_methods_cache = index_command_handlers()
        cls.job_source_files = [
            p
            for p in sorted((REPO_ROOT / "market-case" / "src" / "main" / "java").glob("**/*.java"))
            if "Job" in p.stem
        ]
        cls.method_decl_files = index_method_decl_files()
        cls.domain_type_registry = index_domain_java_types()
        cls.java_source_cache: dict[pathlib.Path, str] = {}
        cls.parsed_methods_cache: dict[pathlib.Path, list[tuple[str, int, int, str]]] = dict(
            cls.file_methods_cache
        )
        cls.parsed_constructors_cache: dict[pathlib.Path, list[tuple[int, int]]] = {}
        cls._non_domain_collab_cache: dict[
            tuple[tuple[str, tuple[tuple[str, int, int], ...]], ...],
            list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]],
        ] = {}
        cls._file_target_names_cache: dict[pathlib.Path, set[str]] = {}
        cls.yaml_files = sorted(AGGREGATES_DIR.glob("*.yaml"))
        cls.aggregate_specs = {p.stem: load_yaml_file(p) for p in cls.yaml_files}
        cls.java_terminal_states: dict[str, set[str]] = {}
        cls.java_enum_predicates: dict[str, tuple[str, dict[str, set[str]]]] = {}
        for code, meta in cls.java_aggregates.items():
            enum_path = detect_primary_state_enum(meta["source_abs"])
            if enum_path is not None:
                consts = parse_java_enum_constants(enum_path)
                cls.java_enum_predicates[code] = (
                    enum_path.stem,
                    parse_java_enum_bool_predicates(enum_path, consts),
                )
                terms = parse_java_enum_terminal_states(enum_path, consts)
                if terms is not None:
                    cls.java_terminal_states[code] = terms
        cls.aggregates_with_java_is_terminal: set[str] = set(cls.java_terminal_states.keys())
        cls.known_gaps_doc = load_yaml_file(KNOWN_GAPS_PATH)
        cls.conservation_doc = load_yaml_file(CONSERVATION_PATH)

    def _assert_non_empty_str(self, value: Any, msg: str) -> str:
        """严格校验字段必须为非空字符串（拒绝 None、布尔、数字及纯空白）。"""
        self.assertIsInstance(value, str, msg)
        self.assertTrue(value.strip(), msg)
        return value

    def _read_stripped_java(self, path: pathlib.Path) -> str:
        cached = self.java_source_cache.get(path)
        if cached is None:
            cached = _strip_java_comments(path.read_text(encoding="utf-8"))
            self.java_source_cache[path] = cached
        return cached

    def _get_top_level_methods(self, path: pathlib.Path) -> list[tuple[str, int, int, str]]:
        cached = self.parsed_methods_cache.get(path)
        if cached is None:
            cached = _parse_java_top_level_methods(self._read_stripped_java(path))
            self.parsed_methods_cache[path] = cached
        return cached

    def _get_constructor_ranges(self, path: pathlib.Path) -> list[tuple[int, int]]:
        cached = self.parsed_constructors_cache.get(path)
        if cached is None:
            cached = _extract_java_constructors(self._read_stripped_java(path), path.stem)
            self.parsed_constructors_cache[path] = cached
        return cached

    def _read_business_java_body(self, path: pathlib.Path) -> str:
        """读取用于语义符号锚定的去注释 Java 源码（对非 market-domain 服务类剥离 DI 构造器与 package/import 头，防止仅靠构造器注入字段伪造业务逻辑耦合）。"""
        stripped_full = self._read_stripped_java(path)
        module_name = path.relative_to(REPO_ROOT).parts[0]
        if module_name == "market-domain":
            return stripped_full
        _, stripped_lines = _load_source_lines(path)
        ctor_ranges = self._get_constructor_ranges(path)
        kept_lines: list[str] = []
        for lineno, ln in enumerate(stripped_lines, start=1):
            s = ln.strip()
            if s.startswith(("package ", "import ")):
                continue
            if any(cs <= lineno <= ce for cs, ce in ctor_ranges):
                continue
            kept_lines.append(ln)
        return "\n".join(kept_lines)

    def _get_non_command_method_closure(
        self,
        path: pathlib.Path,
        method_name: str,
        *,
        expand_job_callbacks_deep: bool = True,
        skip_readonly_helpers: bool = True,
    ) -> tuple[list[tuple[str, int, int, str]], list[tuple[str, int, int, str]]]:
        """提取非 command 触发方法在同文件内的种子方法及调用闭包（仅对实际引用 *Job* 回调字段的方法展开 this:: 回调，默认跳过纯 readOnly 统计告警辅助方法）。"""
        stripped = self._read_stripped_java(path)
        methods = self._get_top_level_methods(path)
        seeds = [m for m in methods if m[0] == method_name]
        if not seeds:
            return [], []
        closure = _expand_same_file_method_closure(
            seeds,
            methods,
            stop_at_other_commands=True,
            skip_readonly_helpers=skip_readonly_helpers,
        )
        # 仅当当前方法闭包确实引用了绑定 this:: 回调的 *Job* 调度字段（如 WechatPaymentCases.sweep -> compensationSweep）时，
        # 才纳入对应的 this:: 回调方法，避免 applyRefund 等普通方法误吸纳同文件 Job 回调。
        if any(re.search(rf"\b{re.escape(jp.stem)}\b", stripped) for jp in self.job_source_files):
            field_to_cbs: dict[str, set[str]] = {}
            for stmt in stripped.split(";"):
                if "this::" not in stmt:
                    continue
                lhs = re.search(r"\b(?:this\.)?([a-z]\w*)\s*=", stmt)
                if not lhs:
                    continue
                cbs = {
                    cb for cb in re.findall(r"\bthis::([a-z]\w*)\b", stmt) if cb not in JAVA_KEYWORDS
                }
                if cbs:
                    field_to_cbs.setdefault(lhs.group(1), set()).update(cbs)
            if field_to_cbs:
                closure_blob = "\n".join(m[3] for m in closure)
                wired_cbs: set[str] = set()
                for fname, cbs in field_to_cbs.items():
                    if re.search(rf"\b{re.escape(fname)}\b", closure_blob):
                        wired_cbs.update(cbs)
                if wired_cbs:
                    cb_seeds = [m for m in methods if m[0] in wired_cbs]
                    if expand_job_callbacks_deep:
                        closure = _expand_same_file_method_closure(
                            seeds + cb_seeds,
                            methods,
                            stop_at_other_commands=True,
                            skip_readonly_helpers=skip_readonly_helpers,
                        )
                    else:
                        seen = {(m[0], m[1], m[2]) for m in closure}
                        for cm in cb_seeds:
                            key = (cm[0], cm[1], cm[2])
                            if key not in seen:
                                closure.append(cm)
                                seen.add(key)
        return seeds, closure

    def _check_abandon_transition_supports_state(
        self,
        code: str,
        tr: dict[str, Any],
        state_name: str,
        *,
        refund_only_match: bool = False,
        target_state: str = "",
        is_exception_state: bool = False,
    ) -> tuple[bool, str]:
        """校验在途态 abandon 出口所依赖的迁移边在 Java 域守卫/资格谓词（如 isWithdrawable/cancellable）中真实支持 state_name。"""
        if refund_only_match and target_state == "REJECTED":
            return False, f"仅凭 refund 子串匹配的内部联动边指向被动驳回态 REJECTED，不得冒充 abandon 出口"
        enum_info = self.java_enum_predicates.get(code)
        if not enum_info:
            return True, "no_enum"
        enum_stem, preds = enum_info
        ttype = str(tr.get("trigger_type", ""))
        trig = str(tr.get("trigger", ""))
        caller_entries: list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]] = []
        trig_texts: list[str] = []
        if ttype == "command":
            for hp, cl in self.command_handler_closures.get(trig, []):
                caller_entries.append((hp, cl))
                trig_texts.append("\n".join(m[3] for m in cl))
        elif "." in trig:
            cls_name, mname = trig.split(".", 1)
            for cp in self.java_source_index.get(cls_name, []):
                _, cl = self._get_non_command_method_closure(cp, mname, expand_job_callbacks_deep=True)
                if cl:
                    caller_entries.append((cp, cl))
                    trig_texts.append("\n".join(m[3] for m in cl))
        trig_blob = "\n".join(trig_texts)

        agg_path = self.java_aggregates[code]["source_abs"]
        agg_methods = self._get_top_level_methods(agg_path)
        called_in_trig = {m.group(1) for m in re.finditer(r"\b([a-z]\w*)\s*\(", trig_blob)} - JAVA_KEYWORDS
        raw_src = str(tr.get("source", "")).strip()
        src_rel = split_source_ref(raw_src)[0] if raw_src and _SOURCE_REF_RE.fullmatch(raw_src) else ""
        src_path = (REPO_ROOT / src_rel) if src_rel else None
        if src_path == agg_path and caller_entries:
            for cp, cl in self._expand_non_domain_write_closures(caller_entries):
                cl_text = "\n".join(m[3] for m in cl)
                cp_text = self._read_stripped_java(cp)
                if re.search(rf"\b{re.escape(code)}\b", cl_text) or re.search(
                    rf"\b{re.escape(code)}\b", cp_text
                ):
                    called_in_trig.update(
                        {m.group(1) for m in re.finditer(r"\b([a-z]\w*)\s*\(", cl_text)} - JAVA_KEYWORDS
                    )
        ignored_getters = {"id", "version", "state", "stateEnum", "ownerId", "merchantId", "equals", "toString", "hashCode", "name"}
        called_agg_methods = [
            m for m in agg_methods if m[0] in called_in_trig and m[0] not in ignored_getters
        ]

        if refund_only_match:
            called_names = {m[0] for m in called_agg_methods}
            genuine_refund_close = any(
                re.search(
                    r"(?:cancel|withdraw|close|refundInTransit|reduceOrCancel|syncWithRefunded|applyRefund)",
                    mn,
                    re.IGNORECASE,
                )
                for mn in called_names
            )
            if "reject" in called_names and not genuine_refund_close:
                return False, f"仅凭 refund 子串匹配的联动边调用域方法 {sorted(called_names)}（被动 reject），非主动退避/取消语义"
            if is_exception_state and "exceptionRefunded" in called_names and not genuine_refund_close:
                return False, f"异常态 {state_name} 的 exceptionRefunded 结算边非主动放弃退避出口"

        action_re = re.compile(r"^(?:cancel|withdraw|close|suspend|revoke|release|delete|void)", re.IGNORECASE)
        action_seeds = [m for m in called_agg_methods if action_re.search(m[0])]
        for sm in action_seeds:
            for rm in re.finditer(r"\brequire\s*\(([^;]+)\)", sm[3]):
                cond = rm.group(1).split(",")[0].strip()
                if "||" in cond:
                    continue
                for part in cond.split("&&"):
                    part = part.strip()
                    if part.startswith("!"):
                        continue
                    eq_m = re.fullmatch(
                        rf"(?:stateEnum\(\)\s*==\s*{re.escape(enum_stem)}\.([A-Z0-9_]+)"
                        rf"|{re.escape(enum_stem)}\.([A-Z0-9_]+)\s*==\s*stateEnum\(\))",
                        part,
                    )
                    if eq_m:
                        expected_const = eq_m.group(1) or eq_m.group(2)
                        if state_name != expected_const:
                            return (
                                False,
                                f"{code}.{sm[0]}() 的 require(stateEnum()=={expected_const}) 拒绝源状态 {state_name}",
                            )
                        continue
                    pm = re.fullmatch(r"(?:stateEnum\(\)\.)?([a-z]\w*)\(\)", part)
                    if not pm:
                        continue
                    pname = pm.group(1)
                    if pname in preds:
                        if state_name not in preds[pname]:
                            return (
                                False,
                                f"{code}.{sm[0]}() 的 require({pname}()) 拒绝源状态 {state_name}（允许={sorted(preds[pname])}）",
                            )
                    else:
                        helpers = [hm for hm in agg_methods if hm[0] == pname]
                        if helpers:
                            hbody = helpers[0][3]
                            allowed: set[str] = set()
                            found_any_pred = False
                            for hp in re.findall(r"(?<![!\w])(is[A-Z]\w*)\s*\(\s*\)", hbody):
                                if hp in preds:
                                    found_any_pred = True
                                    allowed.update(preds[hp])
                            for hc in re.findall(rf"\b{re.escape(enum_stem)}\.([A-Z0-9_]+)\b", hbody):
                                found_any_pred = True
                                allowed.add(hc)
                            if found_any_pred and state_name not in allowed:
                                return (
                                    False,
                                    f"{code}.{sm[0]}() 的 require({pname}()) 拒绝源状态 {state_name}（允许={sorted(allowed)}）",
                                )

        if state_name == "UNKNOWN":
            dom_cl = _expand_same_file_method_closure(called_agg_methods, agg_methods, stop_at_other_commands=False)
            combined = trig_blob + "\n" + "\n".join(m[3] for m in dom_cl)
            if not re.search(r"\b(?:UNKNOWN|isUnknown)\b", combined):
                return False, f"UNKNOWN 状态未在退避触发器 {trig} 及其调用的域守卫中得到显式支持"
        return True, "ok"

    def _slice_delegates_to_aggregate(
        self, src_file_path: pathlib.Path, src_full_text: str, src_slice: str, code: str
    ) -> bool:
        """校验命令处理文件内的引用片段是否通过真实引用的领域写协作者/接口的方法闭包委托至目标聚合 code。"""
        code_re = re.compile(rf"\b{re.escape(code)}\b")
        called_names = {m.group(1) for m in re.finditer(r"\b([a-z]\w*)\s*\(", src_slice)} - JAVA_KEYWORDS
        expanded_names = set(called_names)
        for cname in called_names:
            decl_pat = re.compile(
                r"(?:(?:public|protected|private|static|final|synchronized|default)\b"
                r"|(?!return\b|throw\b|yield\b|case\b|else\b|new\b|assert\b)[A-Za-z_]\w*(?:<[^>{};]+>)?(?:\[\])*)"
                r"\s+" + re.escape(cname) + r"\s*\([^)]*\)\s*\{"
            )
            dm = decl_pat.search(src_full_text)
            if dm:
                lb = dm.end() - 1
                rb = _find_matching_delim(src_full_text, lb, "{", "}")
                if rb != -1:
                    helper_body = src_full_text[lb + 1 : rb]
                    expanded_names.update(
                        {m.group(1) for m in re.finditer(r"\b([a-z]\w*)\s*\(", helper_body)} - JAVA_KEYWORDS
                    )
        excluded_files = {
            "AggregateTypes.java",
            "QueryFacade.java",
            "CommandReceiptQueryService.java",
            "ReadRepository.java",
            "Repository.java",
            "JdbcQueries.java",
            "JdbcRepository.java",
            "MemoryUnitOfWork.java",
        }
        generic_methods = {"find", "findForUpdate", "get", "getForUpdate", "save", "query", "claim", "emit", "write"}
        for mname in expanded_names - generic_methods:
            decl_paths = self.method_decl_files.get(mname, set())
            if not decl_paths or len(decl_paths) > 4:
                continue
            shared_iface_present = src_file_path in decl_paths or any(
                ip.name not in excluded_files
                and not ip.name.endswith(READONLY_JAVA_FILE_SUFFIXES)
                and bool(re.search(rf"\b{re.escape(ip.stem)}\b", src_full_text))
                for ip in decl_paths
            )
            if not shared_iface_present:
                continue
            for dp in decl_paths:
                if (
                    dp == src_file_path
                    or dp.name in excluded_files
                    or dp.name.endswith(READONLY_JAVA_FILE_SUFFIXES)
                ):
                    continue
                dp_text = self._read_stripped_java(dp)
                if not code_re.search(dp_text):
                    continue
                dp_methods = self._get_top_level_methods(dp)
                dp_seeds = [m for m in dp_methods if m[0] == mname]
                if dp_seeds:
                    dp_closure_text = "\n".join(
                        m[3]
                        for m in _expand_same_file_method_closure(
                            dp_seeds, dp_methods, stop_at_other_commands=True
                        )
                    )
                    if not code_re.search(dp_closure_text):
                        continue
                if (
                    re.search(rf"\b{re.escape(dp.stem)}\b", src_full_text)
                    or src_file_path in decl_paths
                    or any(
                        ip != dp
                        and ip.name not in excluded_files
                        and not ip.name.endswith(READONLY_JAVA_FILE_SUFFIXES)
                        and re.search(rf"\b{re.escape(ip.stem)}\b", src_full_text)
                        and re.search(rf"\b{re.escape(ip.stem)}\b", dp_text)
                        for ip in decl_paths
                    )
                ):
                    return True
        return False

    def _extract_implemented_interfaces(self, stripped_text: str) -> set[str]:
        """提取 Java 顶层类声明实现的非通用写接口简名集合。"""
        generic_ifaces = {"Serializable", "Comparable", "AutoCloseable", "Closeable", "Runnable", "Cloneable"}
        found: set[str] = set()
        for m in re.finditer(r"\bimplements\s+([^{;]+)", stripped_text):
            for part in _split_top_level(m.group(1), ","):
                simple = re.sub(r"<.*>$", "", part).strip().rsplit(".", 1)[-1]
                if simple and simple[0].isupper() and simple not in generic_ifaces:
                    found.add(simple)
        return found

    def _caller_references_target_file(
        self,
        caller_texts: list[str],
        target_path: pathlib.Path,
        target_text: str,
    ) -> bool:
        """判断调用方源码/闭包是否真实引用了目标类或其实现的非通用写接口。"""
        target_names = {target_path.stem} | self._extract_implemented_interfaces(target_text)
        return any(
            re.search(rf"\b{re.escape(tname)}\b", txt)
            for txt in caller_texts
            for tname in target_names
        )

    def _cross_file_non_domain_source_linked(
        self,
        caller_entries: list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]],
        src_file_path: pathlib.Path,
        src_full_text: str,
        code: str,
        src_state: Any,
        dst_state: Any,
    ) -> tuple[bool, str]:
        """校验跨文件非 market-domain 的 transitions[].source 与触发方法闭包存在真实方法调用耦合且受调方法关联目标聚合（零行号依赖）。"""
        target_methods = self._get_top_level_methods(src_file_path)
        if not target_methods:
            return False, f"跨文件 source {src_file_path.name} 未声明任何顶层业务方法"
        reached_target_methods: list[tuple[str, int, int, str]] = []
        seen_target_keys: set[tuple[str, int, int]] = set()
        for caller_path, cl in caller_entries:
            caller_file_text = self._read_stripped_java(caller_path)
            cl_text = "\n".join(m[3] for m in cl)
            if not self._caller_references_target_file([caller_file_text, cl_text], src_file_path, src_full_text):
                continue
            called = {cm.group(1) for cm in re.finditer(r"\b([a-z]\w*)\s*\(", cl_text)} - JAVA_KEYWORDS - GENERIC_COLLAB_METHOD_NAMES
            seeds = [m for m in target_methods if m[0] in called]
            if not seeds:
                continue
            target_cl = _expand_same_file_method_closure(
                seeds, target_methods, stop_at_other_commands=True, skip_readonly_helpers=True
            )
            for tm in target_cl:
                key = (tm[0], tm[1], tm[2])
                if key not in seen_target_keys:
                    seen_target_keys.add(key)
                    reached_target_methods.append(tm)
        if not reached_target_methods:
            return False, (
                f"触发方法闭包未引用 {src_file_path.stem} 或未调用 {src_file_path.name} 中的任何目标写方法"
            )
        target_cl_blob = "\n".join(m[3] for m in reached_target_methods)
        lower_code = code[0].lower() + code[1:]
        closure_coupled = bool(
            re.search(rf"\b{re.escape(code)}\w*\b", target_cl_blob)
            or re.search(rf"\b{re.escape(lower_code)}\b", target_cl_blob)
            or (src_state is not None and re.search(rf"\b{re.escape(str(src_state))}\b", target_cl_blob))
            or (dst_state is not None and re.search(rf"\b{re.escape(str(dst_state))}\b", target_cl_blob))
        )
        if not closure_coupled:
            agg_methods = {m[0] for m in self._get_top_level_methods(self.java_aggregates[code]["source_abs"])}
            agg_non_generic = agg_methods - GENERIC_COLLAB_METHOD_NAMES - {"id", "version", "state", "stateEnum", "ownerId", "merchantId"}
            closure_called = {cm.group(1) for cm in re.finditer(r"\b([a-z]\w*)\s*\(", target_cl_blob)} - JAVA_KEYWORDS
            closure_coupled = bool(closure_called & agg_non_generic)
        if not closure_coupled:
            return (
                False,
                f"跨文件 source {src_file_path.name} 被调用的方法闭包 {[m[0] for m in reached_target_methods]} 未提及聚合 {code}、其状态常量或域方法",
            )
        return True, "ok"

    def _expand_non_domain_write_closures(
        self,
        caller_entries: list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]],
    ) -> list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]]:
        """沿非只读业务写协作者（最多 2 跳）展开方法调用闭包并按调用入口缓存。"""
        cache_key = tuple(
            (str(cp), tuple((m[0], m[1], m[2]) for m in cl)) for cp, cl in caller_entries
        )
        cached = self._non_domain_collab_cache.get(cache_key)
        if cached is not None:
            return cached
        reached = list(caller_entries)
        visited_keys = {(cp, m[0], m[1], m[2]) for cp, cl in reached for m in cl}
        frontier = list(caller_entries)
        for _hop in range(2):
            next_frontier: list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]] = []
            for cp, cl in frontier:
                caller_file_text = self._read_stripped_java(cp)
                cl_text = "\n".join(m[3] for m in cl)
                called = (
                    {cm.group(1) for cm in re.finditer(r"\b([a-z]\w*)\s*\(", cl_text)}
                    - JAVA_KEYWORDS
                    - GENERIC_COLLAB_METHOD_NAMES
                )
                if not called:
                    continue
                caller_idents = set(re.findall(r"\b[A-Z]\w*\b", caller_file_text)) | set(
                    re.findall(r"\b[A-Z]\w*\b", cl_text)
                )
                for cpaths in self.java_source_index.values():
                    for cpath in cpaths:
                        if cpath == cp:
                            continue
                        tnames = self._file_target_names_cache.get(cpath)
                        if tnames is None:
                            ctext = self._read_stripped_java(cpath)
                            tnames = {cpath.stem} | self._extract_implemented_interfaces(ctext)
                            self._file_target_names_cache[cpath] = tnames
                        if not (tnames & caller_idents):
                            continue
                        cmethods = self._get_top_level_methods(cpath)
                        cseeds = [m for m in cmethods if m[0] in called]
                        if not cseeds:
                            continue
                        ccl = _expand_same_file_method_closure(
                            cseeds, cmethods, stop_at_other_commands=True, skip_readonly_helpers=True
                        )
                        new_ms = [m for m in ccl if (cpath, m[0], m[1], m[2]) not in visited_keys]
                        if not new_ms:
                            continue
                        for m in new_ms:
                            visited_keys.add((cpath, m[0], m[1], m[2]))
                        next_frontier.append((cpath, new_ms))
                        reached.append((cpath, new_ms))
            frontier = next_frontier
            if not frontier:
                break
        self._non_domain_collab_cache[cache_key] = reached
        return reached

    def _cross_file_domain_source_linked(
        self,
        caller_entries: list[tuple[pathlib.Path, list[tuple[str, int, int, str]]]],
        src_file_path: pathlib.Path,
        src_full_text: str,
        code: str,
        src_state: Any,
        dst_state: Any,
    ) -> tuple[bool, str]:
        """校验跨文件指向 market-domain 的 transitions[].source 真实声明并被触发写闭包调用状态变更域方法或创建构造器（零行号依赖）。"""
        domain_methods = self._get_top_level_methods(src_file_path)
        reached = self._expand_non_domain_write_closures(caller_entries)
        stem = src_file_path.stem
        relevant_texts: list[str] = []
        for cp, cl in reached:
            cl_text = "\n".join(m[3] for m in cl)
            file_text = self._read_stripped_java(cp)
            if re.search(rf"\b(?:{re.escape(code)}|{re.escape(stem)})\b", cl_text) or re.search(
                rf"\b(?:{re.escape(code)}|{re.escape(stem)})\b", file_text
            ):
                relevant_texts.append(cl_text)
        relevant_blob = "\n".join(relevant_texts)

        called_on_domain = (
            {cm.group(1) for cm in re.finditer(r"\b([a-z]\w*)\s*\(", relevant_blob)}
            - JAVA_KEYWORDS
            - GENERIC_COLLAB_METHOD_NAMES
        )
        domain_seeds = [m for m in domain_methods if m[0] in called_on_domain]
        reachable_domain = _expand_same_file_method_closure(
            domain_seeds, domain_methods, stop_at_other_commands=False, skip_readonly_helpers=False
        )
        mutating_hit: list[str] = []
        for hm in reachable_domain:
            hm_cl = _expand_same_file_method_closure(
                [hm], domain_methods, stop_at_other_commands=False, skip_readonly_helpers=False
            )
            hm_blob = "\n".join(m[3] for m in hm_cl)
            if re.search(rf"\bnew\s+{re.escape(stem)}\s*\(", hm_blob) or (
                dst_state is not None and re.search(rf"\b{re.escape(str(dst_state))}\b", hm_blob)
            ):
                mutating_hit.append(hm[0])
        if mutating_hit:
            return True, "ok"
        if src_state is None and re.search(rf"\bnew\s+{re.escape(stem)}\s*\(", relevant_blob):
            return True, "ok"
        if not reachable_domain:
            return (
                False,
                f"触发方法写闭包未调用 {src_file_path.name} 的任何域方法"
                + (f"或 new {stem}(...)" if src_state is None else "")
                + f"（域文件方法={[m[0] for m in domain_methods]}）",
            )
        return (
            False,
            f"触发方法写闭包在 {src_file_path.name} 命中的可达域方法 {[m[0] for m in reachable_domain]} "
            f"仅为只读查询/谓词，未构造新 {stem} 实例或产出目标态 {dst_state}",
        )

    def test_formula_tautology_detectors(self) -> None:
        """验证守恒公式恒真退化检测器拦截同构比较、字面/常量真项与单变量互补/重叠析取并放行正常表达式。"""
        for bad in (
            "order.goodsCents == order.goodsCents",
            "order.goodsCents <= order.goodsCents",
            "order.goodsCents >= 0 or order.goodsCents < 0",
            "0 <= order.goodsCents or order.goodsCents < 0",
            "order.goodsCents == 0 or order.goodsCents != 0",
            "order.goodsCents > 5 or order.goodsCents <= 5",
            "order.goodsCents >= 0 or order.goodsCents <= 10",
            "order.goodsCents > 0 or order.goodsCents < 10",
            "order.goodsCents != 0 or order.goodsCents != 1",
            "(order.goodsCents >= 0 or order.goodsCents < 0) and order.totalCents >= 0",
            "flag or not flag",
            "true or (order.goodsCents == order.totalCents)",
            "not false or (order.goodsCents == order.totalCents)",
            "0 < 1 or order.goodsCents == order.totalCents",
            "1 != 0 or order.goodsCents == order.totalCents",
            "2 >= 2 or order.goodsCents == order.totalCents",
            "not (0 > 1) or order.goodsCents == order.totalCents",
            "(order.goodsCents >= 0 or order.goodsCents != 5) and (order.totalCents >= 0 or order.totalCents != 5)",
            "order.goodsCents > 0 or order.goodsCents != 5",
            "order.goodsCents <= 5 or order.goodsCents != 0",
            "order.goodsCents < 5 or order.goodsCents != 0",
        ):
            self.assertTrue(
                bool(_has_reflexive_comparison(bad) or _has_complementary_disjunction(bad)),
                f"恒真退化公式未被检测拦截: {bad!r}",
            )
        for good in (
            "order.goodsCents >= 0 and order.totalCents == order.goodsCents + order.freightCents",
            "effectiveRequester(refund, afterSalesCase) == '' or refundApprover != effectiveRequester(refund, afterSalesCase)",
            "item.conditionReviewPending() or (item.legacyStocktake != null and item.legacyStocktake.requiresRecount())",
            "order.goodsCents < 0 or order.goodsCents > 10",
            "order.goodsCents >= 5 or order.goodsCents != 0",
            "order.goodsCents > 5 or order.goodsCents != 5",
            "order.goodsCents <= 0 or order.goodsCents != 5",
            "order.goodsCents < 5 or order.goodsCents != 5",
        ):
            self.assertIsNone(_has_reflexive_comparison(good), f"合法公式误触发同构检测: {good!r}")
            self.assertIsNone(_has_complementary_disjunction(good), f"合法公式误触发互补析取检测: {good!r}")

    def test_non_empty_str_rejects_none_and_non_strings(self) -> None:
        """防止 str(None).strip() == 'None' 类退化：空值与非字符串必须报错。"""
        for bad in (None, "", "   ", "\t\n", 0, 123, False, True, [], {}):
            with self.assertRaises(AssertionError, msg=f"非法值 {bad!r} 未被 _assert_non_empty_str 拒绝"):
                self._assert_non_empty_str(bad, "必须为非空字符串")
        self.assertEqual(self._assert_non_empty_str("ok", "合法字符串"), "ok")

    def test_readme_exists_and_non_empty(self) -> None:
        self.assertTrue(README_PATH.is_file(), "缺少 spec/invariants/README.md")
        self.assertGreater(len(README_PATH.read_text(encoding="utf-8").strip()), 100)

    def test_yaml_files_match_pyyaml_when_available(self) -> None:
        """若运行环境存在 PyYAML，交叉验证纯标准库解析结果与 yaml.safe_load 100% 一致。"""
        try:
            import yaml  # type: ignore[import-untyped]
        except ImportError:
            self.skipTest("当前环境未安装 PyYAML，仅使用纯标准库解析器")
        all_yaml_paths = [*self.yaml_files, CONSERVATION_PATH, KNOWN_GAPS_PATH]
        for path in all_yaml_paths:
            raw = path.read_text(encoding="utf-8")
            stdlib_obj = parse_yaml_text(raw, source_name=str(path.relative_to(REPO_ROOT)))
            pyyaml_obj = yaml.safe_load(raw)
            self.assertEqual(
                stdlib_obj,
                pyyaml_obj,
                f"YAML 标准库解析与 PyYAML 结果不一致: {path.relative_to(REPO_ROOT)}",
            )

    def test_all_aggregates_covered_with_accurate_metadata(self) -> None:
        expected_codes = set(self.java_aggregates.keys())
        actual_codes = set(self.aggregate_specs.keys())
        missing = sorted(expected_codes - actual_codes)
        extra = sorted(actual_codes - expected_codes)
        self.assertEqual(missing, [], f"spec/invariants/aggregates/ 缺少以下聚合规格: {missing}")
        self.assertEqual(extra, [], f"spec/invariants/aggregates/ 存在未在 AggregateTypes.ALL 登记的文件: {extra}")

        for code, meta in self.java_aggregates.items():
            spec = self.aggregate_specs[code]
            self.assertIsInstance(spec, dict, f"{code}.yaml 顶层必须为映射")
            self.assertEqual(spec.get("code"), code, f"{code}.yaml 的 code 字段不匹配")
            self.assertEqual(spec.get("context"), meta["context"], f"{code}.yaml 的 context 与包名不一致")
            self.assertEqual(
                spec.get("sensitive"),
                code in self.sensitive_types,
                f"{code}.yaml 的 sensitive 与 AggregateEnvelopeCipher.SENSITIVE_TYPES 不一致",
            )
            self.assertEqual(
                spec.get("aggregate_source"),
                meta["source_rel"],
                f"{code}.yaml 的 aggregate_source 路径不正确",
            )
            validate_java_type_declared(
                self._read_stripped_java(meta["source_abs"]),
                code,
                self,
                f"{code}.yaml.aggregate_source",
            )
            self._assert_non_empty_str(spec.get("owner"), f"{code}.yaml 缺少非空 owner 语义说明")
            self._assert_non_empty_str(spec.get("merchant"), f"{code}.yaml 缺少非空 merchant 语义说明")

    def test_states_match_java_enums_exactly(self) -> None:
        covered_domain_enums: set[str] = set()

        for code, meta in self.java_aggregates.items():
            spec = self.aggregate_specs[code]
            raw_states = spec.get("states")
            self.assertIsInstance(raw_states, list, f"{code}.yaml 缺少 states 列表")
            self.assertGreater(len(raw_states), 0, f"{code}.yaml 的 states 不能为空")

            declared_enum = spec.get("state_enum")
            agg_own_stripped = self._read_stripped_java(meta["source_abs"]) if declared_enum is None else ""

            state_names: list[str] = []
            for entry in raw_states:
                self.assertIsInstance(entry, dict, f"{code}.yaml states 元素必须为映射")
                name = self._assert_non_empty_str(entry.get("name"), f"{code}.yaml state 缺少非空 name")
                self._assert_non_empty_str(entry.get("description"), f"{code}.{name} 缺少非空 description")
                rel_path, src_slice = validate_source_ref(entry.get("source"), self, f"{code}.states[{name}]")
                if declared_enum is not None:
                    self.assertEqual(
                        rel_path,
                        declared_enum,
                        f"{code}.states[{name}].source 必须指向声明的 state_enum 文件 {declared_enum}，实际为 {rel_path}",
                    )
                    self.assertRegex(
                        src_slice,
                        rf"\b{re.escape(name)}\b",
                        f"{code}.states[{name}].source 去注释后未包含状态常量 {name}（禁止指向无关行如 package/注释）",
                    )
                else:
                    src_file_path = REPO_ROOT / rel_path
                    src_file_stripped = self._read_stripped_java(src_file_path)
                    self.assertTrue(
                        src_file_path == meta["source_abs"]
                        or bool(re.search(rf"\b{re.escape(code)}\b", src_file_stripped)),
                        f"{code}.states[{name}].source 指向的 {rel_path} 既不是聚合源码也不是引用 {code} 的业务文件（禁止借无关文件绕过校验）",
                    )
                    literal_token = f'"{name}"'
                    if literal_token in agg_own_stripped:
                        self.assertIn(
                            literal_token,
                            src_file_stripped,
                            f"{code}.states[{name}].source 去注释后未命中聚合源码中的状态字面量 {literal_token}（禁止换文件绕过）",
                        )
                state_names.append(name)

            self.assertEqual(
                len(state_names),
                len(set(state_names)),
                f"{code}.yaml states 存在重复状态名: {state_names}",
            )
            state_set = set(state_names)

            detected_enum = detect_primary_state_enum(meta["source_abs"])
            if detected_enum is not None:
                expected_rel = detected_enum.relative_to(REPO_ROOT).as_posix()
                self.assertEqual(
                    declared_enum,
                    expected_rel,
                    f"{code}.yaml 必须声明 state_enum={expected_rel}",
                )

            java_terminal_states: set[str] | None = None
            if declared_enum is not None:
                self._assert_non_empty_str(declared_enum, f"{code}.yaml state_enum 必须为非空字符串")
                enum_path = REPO_ROOT / declared_enum
                self.assertTrue(enum_path.is_file(), f"{code}.yaml 的 state_enum 不存在: {declared_enum}")
                java_enum_list = parse_java_enum_constants(enum_path)
                java_enum_constants = set(java_enum_list)
                self.assertEqual(
                    state_set,
                    java_enum_constants,
                    f"{code}.yaml 的 states 与 {declared_enum} 枚举常量不一致；"
                    f"缺少={sorted(java_enum_constants - state_set)}，多余={sorted(state_set - java_enum_constants)}",
                )
                covered_domain_enums.add(declared_enum)
                java_terminal_states = parse_java_enum_terminal_states(enum_path, java_enum_list)

            # 自动探测并校验次级状态枚举（例如 TradeOrder.paymentState -> OrderPaymentState）
            detected_secondary = detect_secondary_state_enums(meta["source_abs"], detected_enum)
            secondary = spec.get("secondary_state_enums")
            if secondary is None:
                secondary = []
            self.assertIsInstance(secondary, list, f"{code}.yaml secondary_state_enums 必须为列表")
            declared_secondary_paths: set[str] = set()
            agg_type = self.domain_type_registry.get(code)
            if declared_enum is None and agg_type is not None:
                agg_members = agg_type.get("members", {})
                if agg_members.get("enabled") == "boolean":
                    missing_bool_states = sorted({"ACTIVE", "DISABLED"} - state_set)
                    self.assertEqual(
                        missing_bool_states,
                        [],
                        f"{code}.yaml 无状态枚举但 Java 聚合声明了 boolean enabled，"
                        f"states 必须包含 ACTIVE 与 DISABLED（缺少={missing_bool_states}）",
                    )
                if agg_members.get("revoked") == "boolean":
                    self.assertIn(
                        "REVOKED",
                        state_set,
                        f"{code}.yaml 无状态枚举但 Java 聚合声明了 boolean revoked，states 必须包含 REVOKED",
                    )
            for sec in secondary:
                self.assertIsInstance(sec, dict, f"{code}.yaml secondary_state_enums 元素必须为映射")
                sec_field = self._assert_non_empty_str(sec.get("field"), f"{code} 次级状态缺少 field")
                self.assertIsNotNone(agg_type, f"{code} 无法在 market-domain 解析聚合类型")
                self.assertIn(
                    sec_field,
                    agg_type["members"],
                    f"{code}.secondary_state_enums 声明的 field {sec_field!r} 不存在于 {code}.java 真实成员中",
                )
                sec_source = self._assert_non_empty_str(
                    sec.get("enum_source"), f"{code}.{sec_field} 缺少 enum_source"
                )
                sec_enum_path = REPO_ROOT / sec_source
                self.assertTrue(sec_enum_path.is_file(), f"{code} 次级状态枚举不存在: {sec_source}")
                sec_enum_simple = sec_enum_path.stem
                sec_member_type = agg_type["members"][sec_field]
                self.assertIn(
                    sec_member_type,
                    {"String", sec_enum_simple},
                    f"{code}.secondary_state_enums[{sec_field}] 成员类型为 {sec_member_type!r}，必须为 String 或 {sec_enum_simple}",
                )
                self.assertIn(
                    sec_enum_simple,
                    detected_secondary,
                    f"{code}.secondary_state_enums 声明了 {sec_enum_simple}，但 {code}.java 未探测到对应的次级状态枚举 getter",
                )
                _, sec_getter_name, sec_getter_body = detected_secondary[sec_enum_simple]
                self.assertRegex(
                    sec_getter_body,
                    rf"\b{re.escape(sec_field)}\b",
                    f"{code}.secondary_state_enums[{sec_field}] 未被次级枚举 getter {sec_getter_name}() 引用",
                )
                sec_raw_states = sec.get("states")
                self.assertIsInstance(sec_raw_states, list, f"{code}.{sec_field} 缺少 states 列表")
                for st in sec_raw_states:
                    self._assert_non_empty_str(st, f"{code}.{sec_field} states 元素必须为非空字符串")
                self.assertEqual(
                    len(sec_raw_states),
                    len(set(sec_raw_states)),
                    f"{code}.{sec_field} states 存在重复项: {sec_raw_states}",
                )
                sec_java = set(parse_java_enum_constants(sec_enum_path))
                sec_yaml = set(sec_raw_states)
                self.assertEqual(
                    sec_yaml,
                    sec_java,
                    f"{code}.{sec_field} 次级状态与 {sec_source} 不一致",
                )
                declared_secondary_paths.add(sec_source)
                covered_domain_enums.add(sec_source)

            expected_secondary_paths = {
                enum_path.relative_to(REPO_ROOT).as_posix()
                for enum_path, _, _ in detected_secondary.values()
            }
            missing_secondary = sorted(expected_secondary_paths - declared_secondary_paths)
            self.assertEqual(
                missing_secondary,
                [],
                f"{code}.yaml 遗漏了源码中探测到的次级状态枚举 secondary_state_enums: {missing_secondary}",
            )

            # 校验 terminal 必须是 states 的无重复子集，且不得超出 Java isTerminal() 定义的终态
            terminal = spec.get("terminal")
            self.assertIsInstance(terminal, list, f"{code}.yaml 缺少 terminal 列表")
            for t in terminal:
                self._assert_non_empty_str(t, f"{code}.yaml terminal 元素必须为非空字符串")
                self.assertIn(t, state_set, f"{code}.yaml terminal 包含未在 states 声明的状态: {t}")
            self.assertEqual(
                len(terminal),
                len(set(terminal)),
                f"{code}.yaml terminal 存在重复状态: {terminal}",
            )
            if java_terminal_states is not None:
                illegal_terminals = sorted(set(terminal) - java_terminal_states)
                self.assertEqual(
                    illegal_terminals,
                    [],
                    f"{code}.yaml 将 Java isTerminal()==false 的非终态错误标为 terminal: {illegal_terminals}",
                )
            else:
                self.assertNotIn(
                    "ACTIVE",
                    terminal,
                    f"{code}.yaml 无 Java isTerminal()，禁止将业务活跃态 ACTIVE 误标为 terminal",
                )
                self_loop_states = {
                    tr.get("from")
                    for tr in spec.get("transitions", [])
                    if isinstance(tr, dict) and tr.get("from") is not None and tr.get("from") == tr.get("to")
                }
                illegal_self_loop_terminals = sorted(set(terminal) & self_loop_states)
                self.assertEqual(
                    illegal_self_loop_terminals,
                    [],
                    f"{code}.yaml 无 Java isTerminal()，禁止将具备可变自环迁移的状态误标为 terminal: {illegal_self_loop_terminals}",
                )

        # 校验 market-domain 下全部 *State/*Status 枚举 100% 被聚合规格覆盖
        uncovered_enums = sorted(self.all_domain_state_enums - covered_domain_enums)
        self.assertEqual(
            uncovered_enums,
            [],
            f"market-domain 中存在未被任何聚合 state_enum / secondary_state_enums 覆盖的枚举: {uncovered_enums}",
        )

    def test_transitions_reference_valid_commands_states_and_sources(self) -> None:
        observed_command_ids: set[str] = set()

        for code, spec in self.aggregate_specs.items():
            state_set = {s["name"] for s in spec["states"]}
            terminal_set = set(spec["terminal"])
            transitions = spec.get("transitions")
            self.assertIsInstance(transitions, list, f"{code}.yaml 缺少 transitions 列表")
            self.assertGreater(len(transitions), 0, f"{code}.yaml 至少应包含创建迁移")

            for idx, tr in enumerate(transitions):
                label = f"{code}.transitions[{idx}]"
                self.assertIsInstance(tr, dict, f"{label} 必须为映射")
                src_state = tr.get("from")
                dst_state = tr.get("to")
                if src_state is not None:
                    self.assertIn(src_state, state_set, f"{label} 的 from 状态未定义: {src_state}")
                self.assertIn(dst_state, state_set, f"{label} 的 to 状态未定义: {dst_state}")

                # 终态对外迁出：无 Java isTerminal() 背书的聚合严禁任何终态对外迁出；有 isTerminal() 时必须显式声明 terminal_exception
                is_terminal_outgoing = src_state in terminal_set and src_state != dst_state
                if is_terminal_outgoing:
                    self.assertIn(
                        code,
                        self.aggregates_with_java_is_terminal,
                        f"{label} 所属聚合 {code} 无 Java isTerminal() 背书，禁止对终态 {src_state} 声明对外迁出（{src_state} -> {dst_state}）或使用 terminal_exception",
                    )
                    self.assertIs(
                        tr.get("terminal_exception"),
                        True,
                        f"{label} 从终态 {src_state} 迁出至 {dst_state}，必须显式声明 terminal_exception: true（或修正 terminal 集合）",
                    )
                    self._assert_non_empty_str(
                        tr.get("terminal_exception_reason"),
                        f"{label} 声明了终态例外迁出但缺少非空 terminal_exception_reason",
                    )
                else:
                    self.assertFalse(
                        bool(tr.get("terminal_exception")),
                        f"{label} 非终态对外迁出（{src_state} -> {dst_state}）不得标记 terminal_exception",
                    )

                self._assert_non_empty_str(tr.get("guard"), f"{label} 缺少非空 guard 守卫摘要")
                src_rel_path, src_slice = validate_source_ref(tr.get("source"), self, label)
                src_file_path = REPO_ROOT / src_rel_path
                src_module = src_file_path.relative_to(REPO_ROOT).parts[0]
                self.assertNotEqual(
                    src_file_path.name,
                    "CommandId.java",
                    f"{label} 的 source 不得指向命令枚举定义文件 CommandId.java: {src_rel_path}",
                )
                self.assertFalse(
                    src_file_path.name.endswith(READONLY_JAVA_FILE_SUFFIXES),
                    f"{label} 的 source 不得指向纯只读查询/视图/装配/投影类 {READONLY_CLASS_SUFFIXES}: {src_rel_path}",
                )
                self.assertNotEqual(
                    src_module,
                    "market-types",
                    f"{label} 的 source 不得指向纯工具模块 market-types: {src_rel_path}",
                )
                src_stem = src_file_path.stem
                src_full_text = self._read_stripped_java(src_file_path)

                trigger_type = tr.get("trigger_type")
                self.assertIn(trigger_type, VALID_TRIGGER_TYPES, f"{label} 的 trigger_type 非法: {trigger_type}")
                trigger = self._assert_non_empty_str(tr.get("trigger"), f"{label} 缺少非空 trigger")
                raw_timeout_flag = tr.get("timeout_transition")
                if raw_timeout_flag is not None:
                    self.assertIsInstance(
                        raw_timeout_flag,
                        bool,
                        f"{label} 的 timeout_transition 必须为布尔值: {raw_timeout_flag!r}",
                    )
                is_timeout_transition = raw_timeout_flag is True
                candidate_paths: list[pathlib.Path] = []
                matched_non_cmd_entries: list[
                    tuple[pathlib.Path, list[tuple[str, int, int, str]], list[tuple[str, int, int, str]]]
                ] = []
                cls_name = ""
                method_name = ""

                if trigger_type == "command":
                    self.assertIn(
                        trigger,
                        self.command_ids,
                        f"{label} 引用了不存在于 CommandId.java 的命令名: {trigger}",
                    )
                    observed_command_ids.add(trigger)
                    handler_entries = self.command_handler_closures.get(trigger, [])
                    self.assertGreater(
                        len(handler_entries),
                        0,
                        f"{label} 命令 {trigger} 在 market-case 中未找到实际处理方法",
                    )
                    src_mentions_code = bool(re.search(rf"\b{re.escape(code)}\b", src_full_text))
                    same_file_closures = [cl for hp, cl in handler_entries if hp == src_file_path]
                    if same_file_closures:
                        closure_text = "\n".join(mbody for cl in same_file_closures for _, _, _, mbody in cl)
                        if not re.search(rf"\b{re.escape(code)}\b", closure_text):
                            self.assertTrue(
                                self._slice_delegates_to_aggregate(src_file_path, src_full_text, closure_text, code),
                                f"{label} 命令 {trigger} 方法闭包未提及聚合 {code} 且未委托至关联 {code} 的协作者",
                            )
                    else:
                        handler_linked = False
                        for hp, cl in handler_entries:
                            cl_text = "\n".join(mbody for _, _, _, mbody in cl)
                            if (
                                re.search(rf"\b{re.escape(code)}\b", cl_text)
                                or re.search(rf"\b{re.escape(src_stem)}\b", cl_text)
                                or self._slice_delegates_to_aggregate(hp, self._read_stripped_java(hp), cl_text, code)
                            ):
                                handler_linked = True
                                break
                        self.assertTrue(
                            src_mentions_code and handler_linked,
                            f"{label} 命令触发器 {trigger}（处理文件 {[hp.name for hp, _ in handler_entries]}）"
                            f"的方法闭包与跨文件 source {src_rel_path} / 聚合 {code} 缺乏真实调用关联",
                        )
                        if src_module != "market-domain":
                            ok_cross, rsn_cross = self._cross_file_non_domain_source_linked(
                                handler_entries,
                                src_file_path,
                                src_full_text,
                                code,
                                src_state,
                                dst_state,
                            )
                            self.assertTrue(
                                ok_cross,
                                f"{label} 命令触发器 {trigger} 跨文件指向非领域源码 {tr['source']} 校验失败: {rsn_cross}",
                            )
                        else:
                            ok_dom, rsn_dom = self._cross_file_domain_source_linked(
                                handler_entries,
                                src_file_path,
                                src_full_text,
                                code,
                                src_state,
                                dst_state,
                            )
                            self.assertTrue(
                                ok_dom,
                                f"{label} 命令触发器 {trigger} 跨文件指向领域源码 {tr['source']} 校验失败: {rsn_dom}",
                            )
                else:
                    m = re.fullmatch(r"([A-Z]\w*)\.([a-z]\w*)", trigger)
                    self.assertIsNotNone(
                        m,
                        f"{label} 非 command 触发器必须满足 ClassName.methodName 格式: {trigger!r}",
                    )
                    cls_name, method_name = m.group(1), m.group(2)
                    self.assertFalse(
                        cls_name.endswith(READONLY_CLASS_SUFFIXES),
                        f"{label} 的非 command 触发类 {cls_name} 属于纯只读查询/视图/装配/投影类，禁止用于状态迁移",
                    )
                    candidate_paths = self.java_source_index.get(cls_name, [])
                    self.assertGreater(
                        len(candidate_paths),
                        0,
                        f"{label} 的非 command 触发类 {cls_name}.java 不在允许的运行时写入口模块 {ALLOWED_TRIGGER_MODULES} 中"
                        f"（禁止引用 market-domain 被动聚合方法、market-types 工具类或只读 QueryService/Hydrator/View/Projector）",
                    )
                    for cp in candidate_paths:
                        seeds, cl = self._get_non_command_method_closure(
                            cp, method_name, expand_job_callbacks_deep=True, skip_readonly_helpers=True
                        )
                        if seeds:
                            matched_non_cmd_entries.append((cp, seeds, cl))
                    self.assertGreater(
                        len(matched_non_cmd_entries),
                        0,
                        f"{label} 的触发方法 {cls_name}.{method_name}() 在对应 Java 源码顶层方法中未找到声明",
                    )
                    for cp, seeds, _ in matched_non_cmd_entries:
                        cmd_hits = sorted(
                            {
                                cm
                                for sm in seeds
                                for cm in re.findall(r"\bCommandId\.([A-Z0-9_]+)\b", sm[3])
                            }
                        )
                        self.assertEqual(
                            cmd_hits,
                            [],
                            f"{label} 非 command 触发器 {trigger}（位于 {cp.name}）直接处理了命令 {cmd_hits}，"
                            f"禁止将 CommandId 处理方法伪装为 {trigger_type}",
                        )
                    is_passive_expiry = (
                        spec.get("state_enum") is None
                        and dst_state == "EXPIRED"
                        and trigger_type == "internal"
                        and is_timeout_transition
                    )
                    if not is_passive_expiry:
                        has_write_path = False
                        src_business_body = self._read_business_java_body(src_file_path)
                        for cp, seeds, cl in matched_non_cmd_entries:
                            cl_blob = "\n".join(m[3] for m in cl)
                            if PERSISTENCE_WRITE_SIGNAL_RE.search(cl_blob):
                                has_write_path = True
                                break
                            if any(
                                re.search(r"(?<!Read)\bRepository\b", sm[3].split("{", 1)[0])
                                for sm in seeds
                            ) and PERSISTENCE_WRITE_SIGNAL_RE.search(src_business_body):
                                has_write_path = True
                                break
                        self.assertTrue(
                            has_write_path,
                            f"{label} 非 command 触发器 {trigger} 的方法闭包不含真实持久化写信号（.save/.transact/.claim 等），"
                            f"禁止以纯 readOnly 查询/查码方法冒充状态迁移",
                        )
                    src_mentions_code = bool(re.search(rf"\b{re.escape(code)}\b", src_full_text))
                    same_file_closures = [cl for cp, _, cl in matched_non_cmd_entries if cp == src_file_path]
                    if same_file_closures:
                        closure_text = "\n".join(mbody for cl in same_file_closures for _, _, _, mbody in cl)
                        if not re.search(rf"\b{re.escape(code)}\b", closure_text):
                            self.assertTrue(
                                self._slice_delegates_to_aggregate(src_file_path, src_full_text, closure_text, code),
                                f"{label} 非 command 触发器 {trigger} 的方法闭包未提及聚合 {code} 且未委托至关联 {code} 的协作者",
                            )
                    else:
                        handler_linked = False
                        for cp, _, cl in matched_non_cmd_entries:
                            cl_text = "\n".join(mbody for _, _, _, mbody in cl)
                            if (
                                re.search(rf"\b{re.escape(code)}\b", cl_text)
                                or re.search(rf"\b{re.escape(src_stem)}\b", cl_text)
                                or self._slice_delegates_to_aggregate(cp, self._read_stripped_java(cp), cl_text, code)
                            ):
                                handler_linked = True
                                break
                        self.assertTrue(
                            src_mentions_code and handler_linked,
                            f"{label} 非 command 触发器 {trigger} 的方法闭包与跨文件 source {src_rel_path} / 聚合 {code} 缺乏真实调用关联",
                        )
                        non_cmd_caller_entries = [(cp, cl) for cp, _, cl in matched_non_cmd_entries]
                        if src_module != "market-domain":
                            ok_cross, rsn_cross = self._cross_file_non_domain_source_linked(
                                non_cmd_caller_entries,
                                src_file_path,
                                src_full_text,
                                code,
                                src_state,
                                dst_state,
                            )
                            self.assertTrue(
                                ok_cross,
                                f"{label} 非 command 触发器 {trigger} 跨文件指向非领域源码 {tr['source']} 校验失败: {rsn_cross}",
                            )
                        else:
                            ok_dom, rsn_dom = self._cross_file_domain_source_linked(
                                non_cmd_caller_entries,
                                src_file_path,
                                src_full_text,
                                code,
                                src_state,
                                dst_state,
                            )
                            self.assertTrue(
                                ok_dom,
                                f"{label} 非 command 触发器 {trigger} 跨文件指向领域源码 {tr['source']} 校验失败: {rsn_dom}",
                            )

                if is_timeout_transition:
                    self.assertIn(
                        trigger_type,
                        AUTO_TIMEOUT_TRIGGER_TYPES,
                        f"{label} 标记了 timeout_transition: true，但触发类型 {trigger_type!r} 不在自动超时类型 {sorted(AUTO_TIMEOUT_TRIGGER_TYPES)} 中（被动 channel 回调不构成自动超时收敛）",
                    )
                    is_passive_expiry_timeout = (
                        spec.get("state_enum") is None
                        and dst_state == "EXPIRED"
                        and trigger_type == "internal"
                    )
                    if trigger_type == "internal":
                        self.assertTrue(
                            is_passive_expiry_timeout,
                            f"{label} 标记了 timeout_transition: true 且 trigger_type='internal'，"
                            f"仅无状态枚举聚合的被动自然过期边（-> EXPIRED）允许使用 internal，主动超时/重试收敛必须为 job",
                        )
                    if not is_passive_expiry_timeout:
                        for cp, seeds, _ in matched_non_cmd_entries:
                            for sm in seeds:
                                header = sm[3].split("{", 1)[0]
                                self.assertNotRegex(
                                    header,
                                    r"\(\s*[^)]*\bActor\b",
                                    f"{label} 标记了 timeout_transition: true，但触发方法 {cls_name}.{method_name}()（{cp.name}）"
                                    f"接收调用方 Actor 参数，属交互式人工入口而非自动超时迁移",
                                )
                                self.assertNotRegex(
                                    sm[3],
                                    INTERACTIVE_AUTH_CALL_RE,
                                    f"{label} 标记了 timeout_transition: true，但触发方法 {cls_name}.{method_name}()（{cp.name}）"
                                    f"包含交互式人工鉴权调用，不得作为自动超时迁移",
                                )
                    if (
                        src_state == dst_state
                        and code in self.java_terminal_states
                        and src_state not in self.java_terminal_states[code]
                    ):
                        self.fail(
                            f"{label} 属于 Java isTerminal()==false 的在途工作流态 {src_state}，禁止将自环迁移标记为 timeout_transition"
                        )
                    timeout_closure_texts: list[str] = []
                    full_closure_texts: list[str] = []
                    for cp, _, deep_cl in matched_non_cmd_entries:
                        _, shallow_cl = self._get_non_command_method_closure(
                            cp, method_name, expand_job_callbacks_deep=False, skip_readonly_helpers=True
                        )
                        timeout_closure_texts.append("\n".join(m[3] for m in shallow_cl))
                        full_closure_texts.append("\n".join(m[3] for m in deep_cl))
                    job_texts: list[str] = []
                    full_closure_blob = "\n".join(full_closure_texts)
                    for jp in self.job_source_files:
                        if jp.stem == cls_name:
                            continue
                        jp_text = self._read_stripped_java(jp)
                        jp_calls_trigger = bool(
                            re.search(rf"\b{re.escape(cls_name)}\b", jp_text)
                            and re.search(rf"\b{re.escape(method_name)}\s*\(", jp_text)
                        )
                        trig_uses_jp = bool(re.search(rf"\b{re.escape(jp.stem)}\b", full_closure_blob))
                        if not trig_uses_jp:
                            for cp, _, _ in matched_non_cmd_entries:
                                cp_text = self._read_stripped_java(cp)
                                if not re.search(rf"\b{re.escape(jp.stem)}\b", cp_text):
                                    continue
                                jp_fields = set(
                                    re.findall(rf"\b{re.escape(jp.stem)}\s+([a-z]\w*)\b", cp_text)
                                )
                                for stmt in cp_text.split(";"):
                                    if "this::" in stmt:
                                        lhs = re.search(r"\b(?:this\.)?([a-z]\w*)\s*=", stmt)
                                        if lhs:
                                            jp_fields.add(lhs.group(1))
                                if any(
                                    re.search(rf"\b{re.escape(jf)}\b", full_closure_blob)
                                    for jf in jp_fields
                                ):
                                    trig_uses_jp = True
                                    break
                        if jp_calls_trigger or trig_uses_jp:
                            jp_methods = self._get_top_level_methods(jp)
                            active_job_methods = [
                                m[3]
                                for m in jp_methods
                                if not _is_readonly_observer_method(m, jp_methods)
                            ]
                            job_texts.append("\n".join(active_job_methods) if active_job_methods else jp_text)
                    collab_texts: list[str] = []
                    if (
                        src_stem != cls_name
                        and src_module != "market-domain"
                        and not src_file_path.name.endswith(READONLY_JAVA_FILE_SUFFIXES)
                    ):
                        caller_file_texts = [self._read_stripped_java(cp) for cp, _, _ in matched_non_cmd_entries]
                        if self._caller_references_target_file(
                            caller_file_texts + full_closure_texts + job_texts,
                            src_file_path,
                            src_full_text,
                        ):
                            called_in_trig = (
                                {
                                    cm.group(1)
                                    for txt in full_closure_texts + job_texts
                                    for cm in re.finditer(r"\b([a-z]\w*)\s*\(", txt)
                                }
                                - JAVA_KEYWORDS
                                - GENERIC_COLLAB_METHOD_NAMES
                            )
                            src_all_methods = self._get_top_level_methods(src_file_path)
                            for sm in src_all_methods:
                                if sm[0] in called_in_trig:
                                    sm_cl = _expand_same_file_method_closure(
                                        [sm],
                                        src_all_methods,
                                        stop_at_other_commands=True,
                                        skip_readonly_helpers=True,
                                    )
                                    sm_cl_blob = "\n".join(m[3] for m in sm_cl)
                                    if PERSISTENCE_WRITE_SIGNAL_RE.search(sm_cl_blob):
                                        collab_texts.append(sm_cl_blob)

                    token_check_texts: list[str] = list(timeout_closure_texts) + job_texts + collab_texts
                    if src_stem == cls_name:
                        token_check_texts.extend(full_closure_texts)
                        if is_passive_expiry_timeout:
                            token_check_texts.append(src_full_text)
                    has_timeout_token = any(
                        bool(TIMEOUT_SEMANTIC_TOKEN_RE.search(txt)) for txt in token_check_texts
                    ) or (
                        trigger_type == "job"
                        and (cls_name.endswith("Job") or method_name == "sweep")
                        and any(bool(re.search(r"\breconcileRefund\b", txt)) for txt in token_check_texts)
                    )
                    self.assertTrue(
                        has_timeout_token,
                        f"{label} 标记了 timeout_transition: true，但触发方法闭包 {trigger}() / 1 跳 Job / 受调协作者未命中时间/过期/重试上限/租约到期语义词元",
                    )
                    if spec.get("state_enum") is not None and src_state is not None:
                        camel_from = "".join(part.capitalize() for part in str(src_state).split("_"))
                        from_state_patterns = [
                            rf"\b{re.escape(str(src_state))}\b",
                            rf"\bis{camel_from}\b",
                        ]
                        if src_state == "NEW":
                            from_state_patterns.append(r"\bisDeliverable\b")
                        # 禁止将跨文件（尤其是 market-domain 聚合根方法）的源码作为定时任务扫描了 from 状态的证据
                        timeout_check_texts: list[str] = list(timeout_closure_texts) + job_texts + collab_texts
                        if src_stem == cls_name:
                            timeout_check_texts.extend(full_closure_texts)
                        from_state_found = any(
                            re.search(pat, txt)
                            for txt in timeout_check_texts
                            for pat in from_state_patterns
                        )
                        self.assertTrue(
                            from_state_found,
                            f"{label} 标记了 timeout_transition: true，但源状态 {src_state} 未出现在触发方法闭包 {trigger}()、其 1 跳 Job 活跃扫描方法或受调协同写方法中（禁止借跨文件域方法伪造超时边）",
                        )

        # 校验 CommandId.java 中的全部命令常量都被至少一条 command 迁移覆盖
        uncovered_commands = sorted(self.command_ids - observed_command_ids)
        self.assertEqual(
            uncovered_commands,
            [],
            f"CommandId.java 中存在未被任何聚合 transitions(trigger_type=command) 覆盖的命令: {uncovered_commands}",
        )

    def test_non_terminal_exits_and_known_gaps_bidirectional(self) -> None:
        gaps_list = self.known_gaps_doc.get("gaps")
        self.assertIsInstance(gaps_list, list, "known-gaps.yaml 必须包含 gaps 列表")

        registered_gaps: dict[str, dict[str, Any]] = {}
        for idx, gap in enumerate(gaps_list):
            label = f"known-gaps.gaps[{idx}]"
            self.assertIsInstance(gap, dict, f"{label} 必须为映射")
            gap_id = self._assert_non_empty_str(gap.get("id"), f"{label} 缺少非空 id")
            self.assertNotIn(gap_id, registered_gaps, f"known-gaps.yaml 存在重复 gap id: {gap_id}")
            self.assertIn(gap.get("aggregate"), self.aggregate_specs, f"{label} 引用了未知聚合: {gap.get('aggregate')}")
            self._assert_non_empty_str(gap.get("state"), f"{label} 缺少非空 state")
            self.assertIn(gap.get("exit"), REQUIRED_EXIT_KINDS, f"{label} 的 exit 类型非法: {gap.get('exit')}")
            self.assertIn(gap.get("severity"), ("P0", "P1", "P2"), f"{label} 的 severity 非法: {gap.get('severity')}")
            self._assert_non_empty_str(gap.get("summary"), f"{label} 缺少非空 summary")
            gap_src_rel, _ = validate_source_ref(gap.get("source"), self, label)
            gap_src_path = REPO_ROOT / gap_src_rel
            gap_src_mod = gap_src_path.relative_to(REPO_ROOT).parts[0]
            self.assertNotEqual(
                gap_src_path.name,
                "CommandId.java",
                f"{label}({gap_id}) 的 source 不得指向命令枚举定义文件 CommandId.java: {gap_src_rel}",
            )
            self.assertFalse(
                gap_src_path.name.endswith(READONLY_JAVA_FILE_SUFFIXES),
                f"{label}({gap_id}) 的 source 不得指向纯只读查询/视图/装配/投影类 {READONLY_CLASS_SUFFIXES}: {gap_src_rel}",
            )
            self.assertNotEqual(
                gap_src_mod,
                "market-types",
                f"{label}({gap_id}) 的 source 不得指向纯工具模块 market-types: {gap_src_rel}",
            )
            gap_body_text = self._read_business_java_body(gap_src_path)
            gap_agg = gap["aggregate"]
            gap_state = gap["state"]
            self.assertTrue(
                bool(
                    re.search(rf"\b{re.escape(gap_agg)}\b", gap_body_text)
                    or re.search(rf"\b{re.escape(gap_state)}\b", gap_body_text)
                ),
                f"{label}({gap_id}) 的 source 文件 {gap_src_rel} 业务主体既未提及聚合 {gap_agg} 也未提及状态 {gap_state}",
            )
            gap_spec = self.aggregate_specs[gap_agg]
            gap_enum_stem = pathlib.Path(gap_spec["state_enum"]).stem if gap_spec.get("state_enum") else None
            gap_camel_state = "".join(part.capitalize() for part in str(gap_state).split("_"))
            gap_lower_agg = gap_agg[0].lower() + gap_agg[1:]
            gap_summary_ids = set(re.findall(r"\b[A-Za-z][A-Za-z0-9_]{2,}\b", gap["summary"]))
            gap_slice_tokens: set[str] = {gap_state, f"is{gap_camel_state}"} | gap_summary_ids
            if gap_src_path.stem != gap_agg:
                gap_slice_tokens.update({gap_agg, gap_lower_agg})
            if gap_enum_stem:
                gap_slice_tokens.add(gap_enum_stem)
            gap_slice_hit = any(re.search(rf"\b{re.escape(tok)}\b", gap_body_text) for tok in gap_slice_tokens)
            if not gap_slice_hit and gap["exit"] == "timeout":
                gap_slice_hit = bool(TIMEOUT_SEMANTIC_TOKEN_RE.search(gap_body_text))
            self.assertTrue(
                gap_slice_hit,
                f"{label}({gap_id}) 的源码文件 {gap_src_rel} 未命中与缺口 {gap_agg}.{gap_state} 相关的状态/枚举/聚合/方法词元",
            )
            registered_gaps[gap_id] = gap

        registered_gap_ids = set(registered_gaps.keys())
        observed_missing_gap_ids: set[str] = set()

        for code, spec in self.aggregate_specs.items():
            state_set = {s["name"] for s in spec["states"]}
            terminal_set = set(spec["terminal"])
            non_terminal = state_set - terminal_set
            edge_trigger_types: dict[tuple[Any, Any], set[str]] = {}
            edge_triggers: dict[tuple[Any, Any], list[str]] = {}
            edge_transition_objs: dict[tuple[Any, Any], list[dict[str, Any]]] = {}
            timeout_edges: set[tuple[Any, Any]] = set()
            for tr in spec["transitions"]:
                edge = (tr.get("from"), tr.get("to"))
                edge_trigger_types.setdefault(edge, set()).add(str(tr.get("trigger_type")))
                edge_triggers.setdefault(edge, []).append(str(tr.get("trigger", "")))
                edge_transition_objs.setdefault(edge, []).append(tr)
                if tr.get("timeout_transition") is True:
                    timeout_edges.add(edge)
            transition_edges = set(edge_trigger_types.keys())
            reached_states = {tr.get("to") for tr in spec["transitions"]}
            unreachable_terminals = sorted(t for t in terminal_set if t not in reached_states)
            unreachable_states = sorted(s for s in state_set if s not in reached_states)
            exits = spec.get("exits")
            self.assertIsInstance(exits, dict, f"{code}.yaml 缺少 exits 映射")

            self.assertEqual(
                set(exits.keys()),
                non_terminal,
                f"{code}.yaml 的 exits 键集合必须与非终态集合完全一致；"
                f"缺少={sorted(non_terminal - set(exits.keys()))}，多余={sorted(set(exits.keys()) - non_terminal)}",
            )

            for state_name in sorted(non_terminal):
                state_exits = exits[state_name]
                self.assertIsInstance(state_exits, dict, f"{code}.exits[{state_name}] 必须为映射")
                self.assertEqual(
                    set(state_exits.keys()),
                    set(REQUIRED_EXIT_KINDS),
                    f"{code}.exits[{state_name}] 必须包含且仅包含 {REQUIRED_EXIT_KINDS}",
                )
                is_java_workflow_non_terminal = (
                    code in self.java_terminal_states
                    and state_name not in self.java_terminal_states[code]
                )
                is_in_flight = is_java_workflow_non_terminal or (
                    code not in self.java_terminal_states
                    and (
                        (bool(terminal_set) and state_name not in ("ACTIVE", "EXPIRED"))
                        or bool(IN_FLIGHT_STATE_NAME_RE.search(state_name))
                    )
                )
                success_detail = state_exits["success"]
                success_targets: set[str] = set()
                if isinstance(success_detail, dict) and success_detail.get("status") == "DEFINED":
                    raw_s_target = success_detail.get("target")
                    if isinstance(raw_s_target, str):
                        success_targets = {part.strip() for part in raw_s_target.split("|") if part.strip()}
                failure_detail = state_exits["failure"]
                failure_targets: set[str] = set()
                if isinstance(failure_detail, dict) and failure_detail.get("status") == "DEFINED":
                    raw_f_target = failure_detail.get("target")
                    if isinstance(raw_f_target, str):
                        failure_targets = {part.strip() for part in raw_f_target.split("|") if part.strip()}
                abandon_detail = state_exits["abandon"]
                abandon_targets: set[str] = set()
                if isinstance(abandon_detail, dict) and abandon_detail.get("status") == "DEFINED":
                    raw_a_target = abandon_detail.get("target")
                    if isinstance(raw_a_target, str):
                        abandon_targets = {part.strip() for part in raw_a_target.split("|") if part.strip()}
                is_exception_state = "EXCEPTION" in state_name
                enum_info = self.java_enum_predicates.get(code)
                reserves_resource_preds = sorted(
                    pname
                    for pname, pstates in (enum_info[1].items() if enum_info else ())
                    if pname.startswith("reserves") and state_name in pstates
                )
                incoming_expiry_cmds: list[str] = []
                if (
                    spec.get("state_enum") is not None
                    and code not in self.java_terminal_states
                    and state_name not in QUIESCENT_NON_LIVE_STATES
                ):
                    for tr in spec["transitions"]:
                        if (
                            tr.get("to") == state_name
                            and tr.get("from") != state_name
                            and tr.get("trigger_type") == "command"
                        ):
                            cmd_name = str(tr.get("trigger", ""))
                            for _, cl in self.command_handler_closures.get(cmd_name, []):
                                if EXPIRY_GUARD_TOKEN_RE.search("\n".join(m[3] for m in cl)):
                                    incoming_expiry_cmds.append(cmd_name)
                                    break

                for kind in REQUIRED_EXIT_KINDS:
                    detail = state_exits[kind]
                    label = f"{code}.exits[{state_name}].{kind}"
                    self.assertIsInstance(detail, dict, f"{label} 必须为映射")
                    status = detail.get("status")
                    self.assertIn(status, ("DEFINED", "MISSING_EXIT"), f"{label} 的 status 非法: {status}")
                    if status == "DEFINED":
                        target_raw = self._assert_non_empty_str(detail.get("target"), f"{label} 缺少非空 target")
                        self._assert_non_empty_str(detail.get("mechanism"), f"{label} 缺少非空 mechanism")
                        target_states = [part.strip() for part in target_raw.split("|")]
                        self.assertTrue(
                            all(target_states),
                            f"{label} 的 target 存在空状态项: {target_raw!r}",
                        )
                        self.assertEqual(
                            len(target_states),
                            len(set(target_states)),
                            f"{label} 的 target 存在重复状态项: {target_states}",
                        )
                        if kind == "success" and is_in_flight and not is_exception_state:
                            self.assertFalse(
                                all(t in PURE_NEGATIVE_EXIT_STATES for t in target_states),
                                f"{label} 属于正常在途工作流状态 {state_name}，success 出口目标 {target_states} "
                                f"不得全部落入纯取消/拒收/死信/异常态 {sorted(PURE_NEGATIVE_EXIT_STATES)}",
                            )
                        for target_state in target_states:
                            self.assertIn(
                                target_state,
                                state_set,
                                f"{label} 的 target 引用了未在 {code}.states 声明的状态: {target_state}",
                            )
                            if target_state == state_name:
                                if (is_in_flight and kind in ("success", "abandon")) or (
                                    kind == "abandon" and bool(reserves_resource_preds)
                                ):
                                    self.fail(
                                        f"{label} 属于在途工作流态或资源占位态 {state_name}，禁止在 {kind} 出口以自身作为目标（不受自环迁移豁免）"
                                    )
                                if is_java_workflow_non_terminal and kind == "timeout":
                                    self.fail(
                                        f"{label} 属于 Java isTerminal()==false 的在途工作流状态 {state_name}，禁止声明自环 timeout 出口"
                                    )
                            else:
                                self.assertIn(
                                    (state_name, target_state),
                                    transition_edges,
                                    f"{label} 声明了到 {target_state} 的 DEFINED 出口，但 transitions 缺少 ({state_name} -> {target_state}) 迁移边",
                                )
                                if kind == "success" and is_in_flight and not is_exception_state and target_state in abandon_targets:
                                    edge_tr_names = edge_triggers.get((state_name, target_state), [])
                                    self.assertFalse(
                                        edge_tr_names
                                        and all(PURE_ABANDON_ONLY_TRIGGER_RE.search(tn) for tn in edge_tr_names),
                                        f"{label} 属于在途工作流状态 {state_name}，success 出口目标 {target_state} 与 abandon 重合"
                                        f"且全部支撑边 {edge_tr_names} 均属纯退避触发器（cancel/withdraw/delete）",
                                    )
                                elif kind == "timeout":
                                    self.assertIn(
                                        (state_name, target_state),
                                        timeout_edges,
                                        f"{label} 声明了非自环超时出口 ({state_name} -> {target_state})，但对应迁移边未标记 timeout_transition: true（禁止借用普通业务结算边）",
                                    )
                                elif kind == "abandon" and (is_in_flight or bool(reserves_resource_preds)):
                                    if reserves_resource_preds and enum_info is not None and (
                                        state_name in QUIESCENT_NON_LIVE_STATES
                                        or target_state not in QUIESCENT_NON_LIVE_STATES
                                    ):
                                        still_reserved = [
                                            pname
                                            for pname in reserves_resource_preds
                                            if target_state in enum_info[1].get(pname, set())
                                        ]
                                        self.assertEqual(
                                            still_reserved,
                                            [],
                                            f"{label} 源状态 {state_name} 在 Java 枚举谓词 {reserves_resource_preds} 中持有全局资源占位，"
                                            f"目标态 {target_state} 依然满足 {still_reserved}（未释放资源占位且非有效退避降级），不得冒充 abandon 出口",
                                        )
                                    edge_trs = edge_transition_objs.get((state_name, target_state), [])
                                    edge_tr_names = edge_triggers.get((state_name, target_state), [])
                                    use_no_refund_re = (
                                        "refund" in code.lower()
                                        or (is_exception_state and target_state in success_targets)
                                    )
                                    abandon_re = (
                                        ABANDON_TRIGGER_TOKEN_NO_REFUND_RE
                                        if use_no_refund_re
                                        else ABANDON_TRIGGER_TOKEN_RE
                                    )
                                    matching_abandon_trs = [
                                        tr for tr in edge_trs if abandon_re.search(str(tr.get("trigger", "")))
                                    ]
                                    eligible_abandon_reasons: list[str] = []
                                    has_eligible_abandon_trigger = False
                                    for tr in matching_abandon_trs:
                                        refund_only = not bool(
                                            ABANDON_TRIGGER_TOKEN_NO_REFUND_RE.search(str(tr.get("trigger", "")))
                                        )
                                        ok, rsn = self._check_abandon_transition_supports_state(
                                            code,
                                            tr,
                                            state_name,
                                            refund_only_match=refund_only,
                                            target_state=target_state,
                                            is_exception_state=is_exception_state,
                                        )
                                        if ok:
                                            has_eligible_abandon_trigger = True
                                            break
                                        eligible_abandon_reasons.append(f"{tr.get('trigger')}: {rsn}")
                                    is_pure_degradation_exit = (
                                        target_state in DEAD_OR_ABNORMAL_DEGRADATION_STATES
                                        and target_state not in success_targets
                                        and state_name != "UNKNOWN"
                                    )
                                    self.assertTrue(
                                        has_eligible_abandon_trigger or is_pure_degradation_exit,
                                        f"{label} 在途/资源占位态 abandon 出口指向 {target_state}（重合 success={target_state in success_targets} / failure={target_state in failure_targets}），"
                                        f"对应迁移边 {edge_tr_names} 缺少真实支持源状态 {state_name} 的退避语义或被 Java 域守卫拒绝"
                                        f"{'：' + '; '.join(eligible_abandon_reasons) if eligible_abandon_reasons else ''}",
                                    )
                        if kind == "timeout":
                            self_loop_backed = (state_name, state_name) in timeout_edges
                        else:
                            self_loop_backed = (state_name, state_name) in transition_edges
                        has_unbacked_self_stay = state_name in target_states and not self_loop_backed
                        stay_mode = detail.get("stay_mode")
                        if kind == "failure" and state_name in target_states and stay_mode == "rollback":
                            pass
                        elif has_unbacked_self_stay:
                            if is_in_flight:
                                self.assertTrue(
                                    kind == "failure" and stay_mode == "rollback",
                                    f"{label} 属于在途工作流状态 {state_name}，"
                                    f"禁止在 {kind} 上借 stay_mode={stay_mode!r} 规避 MISSING_EXIT（仅 failure 允许 stay_mode='rollback'）",
                                )
                            elif kind == "abandon" and reserves_resource_preds:
                                self.fail(
                                    f"{label} 在 Java 枚举谓词 {reserves_resource_preds} 中仍持有全局唯一资源占位，"
                                    f"禁止在 abandon 上借 stay_mode={stay_mode!r} 静默归档（须提供真实释放迁出边或登记 MISSING_EXIT）"
                                )
                            elif kind == "abandon" and code not in self.java_terminal_states and (unreachable_terminals or unreachable_states):
                                self.fail(
                                    f"{label} 所属无 isTerminal() 聚合 {code} 存在不可达状态/终态 {sorted(set(unreachable_terminals) | set(unreachable_states))}（无迁移边可达），"
                                    f"禁止在 abandon 上借 stay_mode={stay_mode!r} 静默归档（须提供真实停用/退出迁出边或登记 MISSING_EXIT）"
                                )
                            elif kind == "timeout" and incoming_expiry_cmds:
                                self.fail(
                                    f"{label} 的入边命令 {sorted(set(incoming_expiry_cmds))} 强校验关联对象 expiresAt/isExpired 有效期，"
                                    f"禁止在 timeout 上借 stay_mode={stay_mode!r} 声明无超时语义（须提供自动过期迁出边或登记 MISSING_EXIT）"
                                )
                            else:
                                allowed_modes = ALLOWED_STAY_MODES_BY_EXIT[kind]
                                if kind == "success" and state_name in QUIESCENT_NON_LIVE_STATES:
                                    allowed_modes = allowed_modes | {"quiescent_archive"}
                                self.assertIn(
                                    stay_mode,
                                    allowed_modes,
                                    f"{label} 目标包含自身 {state_name} 且无对应支撑迁移边（timeout 仅认 timeout_transition 自环），"
                                    f"必须显式声明合法 stay_mode ({sorted(allowed_modes)})，实际为 {stay_mode!r}",
                                )
                        else:
                            self.assertIsNone(
                                stay_mode,
                                f"{label} 并非无迁移边自环驻留，不得声明 stay_mode: {stay_mode!r}",
                            )
                    else:
                        gap_id = self._assert_non_empty_str(
                            detail.get("gap_id"), f"{label} 标记为 MISSING_EXIT 但缺少非空 gap_id"
                        )
                        self._assert_non_empty_str(detail.get("reason"), f"{label} 缺少非空 reason")
                        self.assertIn(
                            gap_id,
                            registered_gap_ids,
                            f"{label} 的 MISSING_EXIT ({gap_id}) 未登记在 spec/invariants/known-gaps.yaml 中",
                        )
                        reg = registered_gaps[gap_id]
                        self.assertEqual(reg["aggregate"], code, f"{gap_id} 的 aggregate 与 {label} 不匹配")
                        self.assertEqual(reg["state"], state_name, f"{gap_id} 的 state 与 {label} 不匹配")
                        self.assertEqual(reg["exit"], kind, f"{gap_id} 的 exit 类型与 {label} 不匹配")
                        observed_missing_gap_ids.add(gap_id)

        stale_gaps = sorted(registered_gap_ids - observed_missing_gap_ids)
        self.assertEqual(
            stale_gaps,
            [],
            f"known-gaps.yaml 中存在未被任何聚合 MISSING_EXIT 引用的孤儿条目: {stale_gaps}",
        )

    def test_conservation_rules_structure_and_references(self) -> None:
        rules = self.conservation_doc.get("rules")
        self.assertIsInstance(rules, list, "conservation.yaml 必须包含 rules 列表")
        self.assertGreaterEqual(len(rules), 10, "conservation.yaml 守恒规则数量过少")

        seen_ids: set[str] = set()
        seen_categories: set[str] = set()
        valid_aggregates = set(self.java_aggregates.keys())

        for idx, rule in enumerate(rules):
            label = f"conservation.rules[{idx}]"
            self.assertIsInstance(rule, dict, f"{label} 必须为映射")
            rule_id = self._assert_non_empty_str(rule.get("id"), f"{label} 缺少非空 id")
            self.assertNotIn(rule_id, seen_ids, f"conservation.yaml 存在重复规则 id: {rule_id}")
            seen_ids.add(rule_id)

            cat = rule.get("category")
            self.assertIn(cat, REQUIRED_CONSERVATION_CATEGORIES, f"{label} category 非法: {cat}")
            seen_categories.add(cat)

            self._assert_non_empty_str(rule.get("description"), f"{label} 缺少非空 description")
            formula = self._assert_non_empty_str(rule.get("formula"), f"{label} 缺少非空 formula")

            aggs = rule.get("aggregates")
            self.assertIsInstance(aggs, list, f"{label} 缺少 aggregates 列表")
            self.assertGreater(len(aggs), 0, f"{label} aggregates 不能为空")
            self.assertEqual(len(aggs), len(set(aggs)), f"{label}({rule_id}) aggregates 存在重复项: {aggs}")
            for agg in aggs:
                self.assertIn(agg, valid_aggregates, f"{label} 引用了不存在的聚合: {agg}")
            aggs_set = set(aggs)

            fields = rule.get("fields")
            self.assertIsInstance(fields, list, f"{label} 缺少 fields 列表")
            self.assertGreater(len(fields), 0, f"{label} fields 不能为空")
            if len(aggs) >= 2:
                self.assertGreaterEqual(
                    len(fields),
                    2,
                    f"{label}({rule_id}) 属于跨聚合守恒规则（aggregates={aggs}），fields 至少须声明 2 个字段（禁止缩减为单字段）",
                )
            self.assertEqual(len(fields), len(set(fields)), f"{label}({rule_id}) fields 存在重复项: {fields}")
            referenced_types: set[str] = set(aggs)
            formula_field_tokens: set[str] = set()
            has_unique_claim = False
            for fld in fields:
                fld_str = self._assert_non_empty_str(fld, f"{label} fields 元素必须为非空字符串")
                if fld_str.startswith("unique_claim."):
                    has_unique_claim = True
                    col = fld_str.split(".", 1)[1]
                    formula_field_tokens.update({"unique_claim", col})
                    self.assertIn(
                        col,
                        self.unique_claim_columns,
                        f"{label}({rule_id}) 引用了不存在的 unique_claim 列: {fld_str}（合法列={sorted(self.unique_claim_columns)}）",
                    )
                else:
                    fm = re.fullmatch(r"([A-Z]\w*)\.([a-z]\w*(?:\[\])?(?:\.[a-z]\w*(?:\[\])?)*)", fld_str)
                    self.assertIsNotNone(
                        fm,
                        f"{label}({rule_id}) fields 条目必须形如 <Aggregate>.<field>[...] 或 unique_claim.<col>: {fld_str!r}",
                    )
                    agg_name, member_path = fm.group(1), fm.group(2)
                    self.assertIn(
                        agg_name,
                        aggs_set,
                        f"{label}({rule_id}) fields 条目 {fld_str!r} 的聚合 {agg_name} 未声明在本规则 aggregates={aggs} 中",
                    )
                    cur_type = self.domain_type_registry.get(agg_name)
                    self.assertIsNotNone(
                        cur_type,
                        f"{label}({rule_id}) 无法在 market-domain 解析聚合类型 {agg_name}",
                    )
                    segments = member_path.split(".")
                    for seg_idx, seg in enumerate(segments):
                        is_seq = seg.endswith("[]")
                        member_name = seg[:-2] if is_seq else seg
                        formula_field_tokens.add(member_name)
                        self.assertNotIn(
                            member_name,
                            JAVA_KEYWORDS,
                            f"{label}({rule_id}) fields 条目 {fld_str!r} 包含非法 Java 关键字 {member_name!r}",
                        )
                        self.assertIn(
                            member_name,
                            cur_type["members"],
                            f"{label}({rule_id}) fields 条目 {fld_str!r} 的成员 {member_name!r} 未在 {cur_type['qname']} 中声明（真实成员={sorted(cur_type['members'])}）",
                        )
                        raw_member_type = cur_type["members"][member_name]
                        if seg_idx < len(segments) - 1:
                            ok_unwrap, target_type_name = _unwrap_member_type(raw_member_type, is_seq)
                            self.assertTrue(
                                ok_unwrap,
                                f"{label}({rule_id}) fields 条目 {fld_str!r} 的段 {seg!r} 与真实类型 {raw_member_type!r} 的集合/标量形态不匹配",
                            )
                            next_type = _resolve_domain_type(target_type_name, cur_type, self.domain_type_registry)
                            self.assertIsNotNone(
                                next_type,
                                f"{label}({rule_id}) fields 条目 {fld_str!r} 无法解析嵌套类型 {target_type_name!r}（来自 {cur_type['qname']}.{member_name}）",
                            )
                            referenced_types.add(next_type["name"])
                            cur_type = next_type
                        else:
                            if is_seq:
                                ok_unwrap, target_type_name = _unwrap_member_type(raw_member_type, True)
                                self.assertTrue(
                                    ok_unwrap,
                                    f"{label}({rule_id}) fields 条目 {fld_str!r} 的末尾下标 {seg!r} 仅允许用于集合/数组类型，实际为 {raw_member_type!r}",
                                )
                            else:
                                _, target_type_name = _unwrap_member_type(raw_member_type, False)
                            resolved_leaf = _resolve_domain_type(target_type_name, cur_type, self.domain_type_registry)
                            if resolved_leaf is not None:
                                referenced_types.add(resolved_leaf["name"])

            self.assertRegex(
                formula,
                FORMULA_OPERATOR_RE,
                f"{label}({rule_id}) formula 必须包含比较或逻辑运算符（禁止占位文本）: {formula!r}",
            )
            reflexive_clause = _has_reflexive_comparison(formula)
            self.assertIsNone(
                reflexive_clause,
                f"{label}({rule_id}) formula 包含平凡同构恒真/恒假比较 {reflexive_clause!r}（防退化）: {formula!r}",
            )
            complementary_clause = _has_complementary_disjunction(formula)
            self.assertIsNone(
                complementary_clause,
                f"{label}({rule_id}) formula 包含单变量互补/重叠恒真析取 {complementary_clause!r}（防单字段恒真退化）: {formula!r}",
            )
            hit_formula_field_tokens = sorted(
                tok for tok in formula_field_tokens if re.search(rf"\b{re.escape(tok)}\b", formula)
            )
            min_required_field_tokens = (
                2 if (len(aggs) >= 2 or (len(fields) >= 2 and len(formula_field_tokens) >= 2)) else 1
            )
            self.assertGreaterEqual(
                len(hit_formula_field_tokens),
                min_required_field_tokens,
                f"{label}({rule_id}) formula 仅引用了 {len(hit_formula_field_tokens)} 个字段词元 {hit_formula_field_tokens}，"
                f"跨聚合/多字段规则至少须引用 {min_required_field_tokens} 个不同 fields 字段（防单字段退化）: {formula!r}",
            )
            formula_claim_namespaces = re.findall(r"unique_claim\s*\[\s*['\"]([^'\"]+)['\"]", formula)
            for claim_ns in formula_claim_namespaces:
                self.assertIn(
                    claim_ns,
                    self.unique_claim_namespaces,
                    f"{label}({rule_id}) formula 引用了不存在于 Java 源码的 unique_claim 命名空间: {claim_ns!r}"
                    f"（真实命名空间={sorted(self.unique_claim_namespaces)}）",
                )
            top_and_clauses = _split_top_level_logic(formula, "and")
            is_pure_unique_claim_rule = has_unique_claim or (
                bool(formula_claim_namespaces)
                and bool(top_and_clauses)
                and all("unique_claim" in part for part in top_and_clauses)
            )

            lower_aggs = {a[0].lower() + a[1:] for a in aggs_set} | {a.lower() for a in aggs_set}
            raw_formula_idents = {
                ident
                for ident in re.findall(r"\b[A-Za-z_][A-Za-z0-9_]{2,}\b", formula)
                if ident.lower() not in CONSERVATION_FORMULA_STOPWORDS
                and ident not in lower_aggs
                and ident.lower() not in lower_aggs
                and ident not in CONSERVATION_GENERIC_SCOPE_FIELDS
            }
            formula_subtokens = {
                tok
                for ident in raw_formula_idents
                for tok in _extract_identifier_subtokens(ident)
                if tok.lower() not in CONSERVATION_FORMULA_STOPWORDS
                and tok.lower() not in lower_aggs
                and tok not in CONSERVATION_GENERIC_SCOPE_FIELDS
            }
            sources = rule.get("sources")
            self.assertIsInstance(sources, list, f"{label} 缺少 sources 列表")
            self.assertGreater(len(sources), 0, f"{label} sources 不能为空")
            covered_rule_claim_namespaces: set[str] = set()
            for src in sources:
                src_rel, _ = validate_source_ref(src, self, f"{label}({rule_id})")
                src_path = REPO_ROOT / src_rel
                src_mod = src_path.relative_to(REPO_ROOT).parts[0]
                self.assertNotEqual(
                    src_path.name,
                    "CommandId.java",
                    f"{label}({rule_id}) 的 source 不得指向命令枚举定义文件 CommandId.java: {src_rel}",
                )
                self.assertFalse(
                    src_path.name.endswith(READONLY_JAVA_FILE_SUFFIXES),
                    f"{label}({rule_id}) 的 source 不得指向纯只读查询/视图/装配/投影类 {READONLY_CLASS_SUFFIXES}: {src_rel}",
                )
                self.assertNotEqual(
                    src_mod,
                    "market-types",
                    f"{label}({rule_id}) 的 source 不得指向纯工具模块 market-types: {src_rel}",
                )
                src_text = self._read_stripped_java(src_path)
                src_body = self._read_business_java_body(src_path)
                const_map = _extract_file_claim_const_map(src_text)
                is_jdbc_claim_repo = src_path.name == "UniqueClaimMapper.java" and "unique_claim" in src_text
                file_hits_rule_ns = bool(formula_claim_namespaces) and _text_hits_claim_namespaces(
                    src_body, formula_claim_namespaces, const_map
                )
                source_coupled = (
                    any(re.search(rf"\b{re.escape(type_name)}\b", src_body) for type_name in referenced_types)
                    or ((has_unique_claim or bool(formula_claim_namespaces)) and (is_jdbc_claim_repo or file_hits_rule_ns))
                )
                self.assertTrue(
                    source_coupled,
                    f"{label}({rule_id}) 的 source 文件 {src_rel} 与规则涉及聚合/类型 {sorted(referenced_types)}"
                    f" 或声明的 unique_claim 命名空间 {formula_claim_namespaces} 缺乏关联",
                )
                is_own_agg_file = src_path.stem in aggs_set
                file_hit_field = any(
                    re.search(rf"\b{re.escape(tok)}\b", src_body)
                    for tok in formula_field_tokens
                    if tok not in CONSERVATION_GENERIC_SCOPE_FIELDS
                )
                if not file_hit_field and is_own_agg_file:
                    agg_own_fields = {
                        fld.split(".")[1].removesuffix("[]")
                        for fld in fields
                        if isinstance(fld, str) and fld.startswith(src_path.stem + ".")
                    }
                    if agg_own_fields:
                        file_hit_field = any(
                            re.search(rf"\b{re.escape(tok)}\b", src_body) for tok in agg_own_fields
                        )
                hit_ns_in_file = [
                    ns
                    for ns in formula_claim_namespaces
                    if _text_hits_claim_namespaces(src_body, [ns], const_map)
                ]
                covered_rule_claim_namespaces.update(hit_ns_in_file)
                file_hit_ns = is_jdbc_claim_repo or bool(hit_ns_in_file)
                body_subtokens = _extract_identifier_subtokens(src_body)
                file_hit_formula = any(
                    re.search(rf"\b{re.escape(ident)}\b", src_body) for ident in raw_formula_idents
                ) or ((not is_own_agg_file) and bool(formula_subtokens & body_subtokens))
                if formula_claim_namespaces and src_path.name != "UniqueClaimMapper.java":
                    called_ns = _extract_claim_call_namespaces(src_body, const_map)
                    if called_ns and (is_pure_unique_claim_rule or not (file_hit_field or file_hit_formula)):
                        self.assertFalse(
                            called_ns.isdisjoint(formula_claim_namespaces),
                            f"{label}({rule_id}) 的源码文件 {src_rel} 调用了无关的 unique_claim 命名空间 {sorted(called_ns)}，"
                            f"未命中本规则声明的命名空间 {formula_claim_namespaces}",
                        )
                if is_pure_unique_claim_rule:
                    self.assertTrue(
                        file_hit_ns,
                        f"{label}({rule_id}) 属于纯 unique_claim 守恒规则，源码文件 {src_rel} 必须指向 UniqueClaimMapper.java(unique_claim) "
                        f"或真实命中本规则声明的命名空间 {formula_claim_namespaces}（禁止以零 claim 文件借聚合变量名绕过）",
                    )
                else:
                    self.assertTrue(
                        file_hit_field or file_hit_ns or file_hit_formula,
                        f"{label}({rule_id}) 的源码文件 {src_rel} 未命中规则实质字段、本规则命名空间或公式业务词元（禁止借聚合局部变量或泛作用域键指向无关类）",
                    )
            if formula_claim_namespaces:
                uncovered_ns = sorted(set(formula_claim_namespaces) - covered_rule_claim_namespaces)
                self.assertEqual(
                    uncovered_ns,
                    [],
                    f"{label}({rule_id}) 公式声明的 unique_claim 命名空间 {uncovered_ns} 未被本规则任何 source 文件命中",
                )

        self.assertEqual(
            seen_categories,
            REQUIRED_CONSERVATION_CATEGORIES,
            f"conservation.yaml 必须覆盖全部 4 类守恒: 缺少 {sorted(REQUIRED_CONSERVATION_CATEGORIES - seen_categories)}",
        )

    def test_symbol_grounding_tolerates_omitted_or_shifted_lines_and_rejects_missing_symbols(self) -> None:
        """验证无行号/行号漂移的合法引用均通过真实符号锚定校验，而不存在的文件、类型、状态、命令或方法依然严格失败。"""
        trade_order_rel = (
            "market-domain/src/main/java/com/yifulu/market/domain/trade/model/aggregate/TradeOrder.java"
        )
        order_state_rel = str(self.aggregate_specs["TradeOrder"]["state_enum"])
        category_rel = (
            "market-domain/src/main/java/com/yifulu/market/domain/catalog/model/aggregate/Category.java"
        )
        pickup_flow_rel = "market-case/src/main/java/com/yifulu/market/cases/PickupHandoverFlow.java"

        # 1. 无行号路径、单行号、以及因常规重构行号大幅偏移（甚至超出当前文件总行数）的合法引用均可通过并校验真实符号存在
        rel_plain, stripped_plain = validate_source_ref(trade_order_rel, self, "plain_ref")
        rel_single, stripped_single = validate_source_ref(f"{trade_order_rel}:1", self, "single_line_ref")
        rel_shifted, stripped_shifted = validate_source_ref(
            f"{trade_order_rel}:9999-10050", self, "shifted_range_ref"
        )
        self.assertEqual(rel_plain, trade_order_rel)
        self.assertEqual(rel_single, trade_order_rel)
        self.assertEqual(rel_shifted, trade_order_rel)
        self.assertEqual(stripped_plain, stripped_shifted)
        self.assertEqual(stripped_single, stripped_shifted)
        self.assertRegex(stripped_plain, r"\brecord\s+TradeOrder\b")
        self.assertEqual(split_source_ref(trade_order_rel), (trade_order_rel, None))
        self.assertEqual(split_source_ref(f"{trade_order_rel}:120-165"), (trade_order_rel, (120, 165)))

        _, state_stripped = validate_source_ref(order_state_rel, self, "enum_plain_ref")
        order_enum_consts = set(parse_java_enum_constants(REPO_ROOT / order_state_rel))
        self.assertIn("ACTIVE", order_enum_consts)
        self.assertRegex(state_stripped, r"\bACTIVE\b")

        # 真实命令 SHIPMENT_RECEIVE -> TradeOrder 跨文件域符号锚定（无行号依赖）应通过
        shipment_receive_handlers = self.command_handler_closures.get("SHIPMENT_RECEIVE", [])
        self.assertGreater(len(shipment_receive_handlers), 0)
        ok_dom, rsn_dom = self._cross_file_domain_source_linked(
            shipment_receive_handlers,
            REPO_ROOT / trade_order_rel,
            stripped_plain,
            "TradeOrder",
            "ACTIVE",
            "COMPLETED",
        )
        self.assertTrue(ok_dom, f"合法无行号跨文件域方法锚定应通过: {rsn_dom}")

        # 真实命令 SHIPMENT_PICKUP -> PickupHandoverFlow 跨文件协作者符号锚定（无行号依赖）应通过
        pickup_handlers = self.command_handler_closures.get("SHIPMENT_PICKUP", [])
        self.assertGreater(len(pickup_handlers), 0)
        ok_collab, rsn_collab = self._cross_file_non_domain_source_linked(
            pickup_handlers,
            REPO_ROOT / pickup_flow_rel,
            self._read_stripped_java(REPO_ROOT / pickup_flow_rel),
            "TradeOrder",
            "ACTIVE",
            "COMPLETED",
        )
        self.assertTrue(ok_collab, f"合法无行号跨文件协作者方法锚定应通过: {rsn_collab}")

        # 2. 不存在的文件、非法格式、缺失顶层类型声明必须严格失败
        for bad_ref in (
            "market-domain/src/main/java/com/yifulu/market/domain/trade/model/aggregate/NoSuchAggregate.java",
            "market-domain/src/main/java/com/yifulu/market/domain/trade/model/aggregate/NoSuchAggregate.java:10-20",
            f"{trade_order_rel}:0",
            f"{trade_order_rel}:50-10",
            f"{trade_order_rel}:abc",
            "docs/README.md",
            "../TradeOrder.java",
        ):
            with self.assertRaises(AssertionError, msg=f"非法或不存在的 source 引用必须报错: {bad_ref}"):
                validate_source_ref(bad_ref, self, "bad_ref")

        with self.assertRaises(AssertionError, msg="缺失匹配文件名顶层类型声明的 Java 文本必须报错"):
            validate_java_type_declared("package com.yifulu.market;\nclass WrongName {}\n", "TradeOrder", self, "bad_type")

        # 3. 不存在的状态常量、不存在的 CommandId、不存在的触发方法、无关跨文件符号必须严格失败
        self.assertNotIn("NONEXISTENT_GHOST_STATE", order_enum_consts)
        self.assertNotRegex(state_stripped, r"\bNONEXISTENT_GHOST_STATE\b")
        self.assertNotIn("NONEXISTENT_GHOST_COMMAND", self.command_ids)
        rel_jobs_paths = self.java_source_index.get("ReliabilityJobs", [])
        self.assertGreater(len(rel_jobs_paths), 0)
        ghost_seeds, ghost_closure = self._get_non_command_method_closure(
            rel_jobs_paths[0], "nonExistentGhostTriggerMethod"
        )
        self.assertEqual(ghost_seeds, [])
        self.assertEqual(ghost_closure, [])

        bad_dom_ok, _ = self._cross_file_domain_source_linked(
            shipment_receive_handlers,
            REPO_ROOT / category_rel,
            self._read_stripped_java(REPO_ROOT / category_rel),
            "TradeOrder",
            "ACTIVE",
            "COMPLETED",
        )
        self.assertFalse(bad_dom_ok, "指向未声明对应迁移方法的无关领域文件必须失败")

        # 完全无关调用方（未调用目标聚合任何写域方法）指向 TradeOrder.java 必须严格失败
        unrelated_cmd = "CATEGORY_SAVE"
        self.assertIn(unrelated_cmd, self.command_handler_closures)
        unrelated_caller_ok, _ = self._cross_file_domain_source_linked(
            self.command_handler_closures[unrelated_cmd],
            REPO_ROOT / trade_order_rel,
            stripped_plain,
            "TradeOrder",
            "ACTIVE",
            "ACTIVE",
        )
        self.assertFalse(unrelated_caller_ok, "未调用目标聚合域方法的命令触发器必须失败")

        unrelated_collab_ok, _ = self._cross_file_non_domain_source_linked(
            self.command_handler_closures[unrelated_cmd],
            REPO_ROOT / pickup_flow_rel,
            self._read_stripped_java(REPO_ROOT / pickup_flow_rel),
            "TradeOrder",
            "ACTIVE",
            "COMPLETED",
        )
        self.assertFalse(unrelated_collab_ok, "未调用目标协作者方法的命令触发器必须失败")

        # 4. 端到端验证：将全量 38 聚合 + known-gaps + conservation 的全部 source 剥离行号（或整体偏移 +5000 行）后，四大主校验全绿；
        #    注入不存在文件、状态、命令、触发方法或守恒字段则严格失败
        orig_specs = self.aggregate_specs
        orig_gaps = self.known_gaps_doc
        orig_cons = self.conservation_doc
        try:
            stripped_specs = copy.deepcopy(orig_specs)
            for sp in stripped_specs.values():
                for st in sp.get("states", []):
                    st["source"] = split_source_ref(st["source"])[0]
                for tr in sp.get("transitions", []):
                    tr["source"] = split_source_ref(tr["source"])[0]
            stripped_gaps = copy.deepcopy(orig_gaps)
            for gp in stripped_gaps.get("gaps", []):
                gp["source"] = split_source_ref(gp["source"])[0]
            stripped_cons = copy.deepcopy(orig_cons)
            for rl in stripped_cons.get("rules", []):
                rl["sources"] = [split_source_ref(s)[0] for s in rl.get("sources", [])]

            self.aggregate_specs = stripped_specs
            self.known_gaps_doc = stripped_gaps
            self.conservation_doc = stripped_cons
            self.test_states_match_java_enums_exactly()
            self.test_transitions_reference_valid_commands_states_and_sources()
            self.test_non_terminal_exits_and_known_gaps_bidirectional()
            self.test_conservation_rules_structure_and_references()

            # 注入不存在状态 -> 必须失败
            bad_state_specs = copy.deepcopy(stripped_specs)
            bad_state_specs["TradeOrder"]["states"].append(
                {"name": "GHOST_STATE", "description": "不存在状态", "source": order_state_rel}
            )
            self.aggregate_specs = bad_state_specs
            with self.assertRaises(AssertionError):
                self.test_states_match_java_enums_exactly()

            # 注入不存在命令 -> 必须失败
            bad_cmd_specs = copy.deepcopy(stripped_specs)
            bad_cmd_specs["TradeOrder"]["transitions"][0]["trigger"] = "GHOST_COMMAND_ID"
            self.aggregate_specs = bad_cmd_specs
            with self.assertRaises(AssertionError):
                self.test_transitions_reference_valid_commands_states_and_sources()

            # 注入不存在非 command 方法 -> 必须失败
            bad_mth_specs = copy.deepcopy(stripped_specs)
            for tr in bad_mth_specs["TradeOrder"]["transitions"]:
                if tr.get("trigger_type") != "command":
                    tr["trigger"] = "ReliabilityJobs.noSuchMethodInJava"
                    break
            self.aggregate_specs = bad_mth_specs
            with self.assertRaises(AssertionError):
                self.test_transitions_reference_valid_commands_states_and_sources()

            # 注入不存在字段到守恒规则 -> 必须失败
            self.aggregate_specs = stripped_specs
            bad_cons = copy.deepcopy(stripped_cons)
            bad_cons["rules"][0]["fields"].append("TradeOrder.noSuchFieldInRecord")
            self.conservation_doc = bad_cons
            with self.assertRaises(AssertionError):
                self.test_conservation_rules_structure_and_references()
        finally:
            self.aggregate_specs = orig_specs
            self.known_gaps_doc = orig_gaps
            self.conservation_doc = orig_cons


if __name__ == "__main__":
    unittest.main()
