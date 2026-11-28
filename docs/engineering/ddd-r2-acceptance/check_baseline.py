"""Regenerate or check the committed indexes from a pinned Git tree and its compiled domain."""
import argparse
from collections import Counter
from hashlib import sha1
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile

BASE = "e25b22db841f3b9d7fcb2e2736f1b14893163ca0"
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BLOB = f"https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/{BASE}/"


def link(label, path, line):
    return f"[{label}]({BLOB}{path}#L{line})"


def source_indexes(snapshot):
    paths = sorted(p for p in snapshot.namelist() if re.fullmatch(r"market-[^/]+/src/main/java/.+\.java", p))
    by_name = {Path(p).stem: p for p in paths}
    sources = ["# 固定源码清单", "", f"Git 树 `{BASE}`。每行记录一个正式源文件及其 Git blob；行数含注释和空行。", "",
               "| 模块 | 源文件与声明 | 行数 | Git blob |", "|---|---|---:|---|"]
    for p in paths:
        data = snapshot.read(p)
        lines = data.decode().splitlines()
        name = Path(p).stem
        line = next(i for i, t in enumerate(lines, 1) if re.search(r"\b(?:class|enum|record|interface)\s+" + name + r"\b", t))
        oid = sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
        sources.append(f"| {p.split('/')[0]} | {link(p.split('/src/main/java/')[1], p, line)} | {len(lines)} | `{oid}` |")
    spec = re.compile(r'new CommandSpec<>\(\s*"([^"]+)",\s*(Commands\.\w+)\.class,\s*(\w+)::(\w+)\)')
    registry = json.loads(snapshot.read("docs/api/command-registry.json"))
    old = dict(re.findall(r"^\| ([\w.]+) \| Commands\.[^\n]+ \| (\w+) \|$", snapshot.read(
        "docs/engineering/ddd-pr00/commands.md").decode(), re.M))
    rows = {}
    types = Counter()
    for p in paths:
        if not p.endswith("CommandRegistry.java"):
            continue
        text = snapshot.read(p).decode()
        bindings = dict((var, cls) for cls, var in re.findall(r"\b(\w+Cases)\s+(\w+)", text))
        for m in spec.finditer(text):
            key, request, var, method = m.groups()
            case = by_name[bindings[var]]
            case_text = snapshot.read(case).decode()
            hits = list(re.finditer(r"\bpublic\s+(\w+)\s+" + method + r"\s*\(\s*Actor\s+\w+,\s*String\s+\w+,\s*"
                                    + re.escape(request) + r"\s+\w+\s*\)", case_text))
            if len(hits) != 1 or key in rows:
                raise ValueError(f"Unresolved or ambiguous command {key}")
            hit = hits[0]
            ret = hit[1]
            if registry[key]["javaType"].split("$")[-1] != request.split(".")[1] or old.get(key) != ret:
                raise ValueError(f"Request or result differs for {key}")
            loc = link(bindings[var] + "." + method, case, case_text.count("\n", 0, hit.start()) + 1)
            entry = link(key, p, text.count("\n", 0, m.start()) + 1)
            rows[key] = f"| {entry} | {request} | {loc} | {ret} |"
            types[ret] += 1
    if len(paths) != 155 or set(rows) != set(registry) or set(rows) != set(old) or len(types) != 28 or len(rows) != 73:
        raise ValueError("Inventory differs from the pinned scope")
    commands = ["# 写命令与返回声明", "", "逐行比对固定版注册表 JSON、Java 注册点和 Case 方法签名。返回类型与 PR-00 历史表逐行比对。HTTP 投影、特殊路由和角色测试见验收矩阵。", "",
                "| 注册点 | 请求 | Case 入口 | 内部返回声明 |", "|---|---|---|---|",
                *(rows[k] for k in sorted(rows)), "", "| 返回类型 | 命令数 |", "|---|---:|",
                *(f"| {k} | {v} |" for k, v in sorted(types.items()))]
    return {"sources.md": sources, "commands.md": commands}


def domain_graph(build):
    domain = build / "market-domain/target/classes"
    types = build / "market-types/target/classes"
    output = subprocess.check_output(["jdeps", "-verbose:class", "-filter:none", "--class-path", str(types), str(domain)],
                                     text=True)
    edges = {}
    prefix = "com.yifulu.market.domain."
    for left, right in re.findall(r"^\s*(\S+) +-> +(\S+)", output, re.M):
        if left.startswith(prefix) and right.startswith(prefix):
            a, b = (n.removeprefix(prefix).split(".", 1)[0] for n in (left, right))
            if a != b:
                edges.setdefault((a, b), set()).add((left.removeprefix(prefix), right.removeprefix(prefix)))
    if not edges:
        raise ValueError("No domain edges. Compile the pinned baseline first.")
    return ["# 领域字节码依赖", "", "JDK 17 jdeps，箭头从引用方指向被引用方。按 domain 下一级包聚合，省略包内依赖；类对去重，每条边给出一对可复查的类。", "", "~~~mermaid", "graph LR",
            *(f"  {a} --> {b}" for a, b in sorted(edges)), "~~~", "", "| 引用方 → 被引用方 | 类对数 | 示例 |", "|---|---:|---|",
            *(f"| {a} → {b} | {len(pairs)} | `{' → '.join(min(pairs))}` |" for (a, b), pairs in sorted(edges.items()))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", type=Path, help="Compiled baseline snapshot root")
    parser.add_argument("--write", action="store_true", help="Update the generated Markdown files")
    args = parser.parse_args()
    data = subprocess.check_output(["git", "archive", "--format=zip", BASE], cwd=ROOT)
    with ZipFile(BytesIO(data)) as snapshot:
        pages = source_indexes(snapshot)
    pages["domain-graph.md"] = domain_graph(args.build.resolve())
    for name, lines in pages.items():
        content = "\n".join(lines) + "\n"
        path = HERE / name
        if args.write:
            path.write_text(content, encoding="utf-8", newline="\n")
        elif path.read_text(encoding="utf-8") != content:
            raise SystemExit(f"Mismatch: {name}")
    print("155 Java sources, 73 command signatures, 28 result types and domain edges checked")


if __name__ == "__main__":
    main()
