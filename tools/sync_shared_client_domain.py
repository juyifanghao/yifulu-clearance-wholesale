#!/usr/bin/env python3
"""从 clients/admin-web/src/domain/*.ts 确定性生成小程序 CommonJS 纯领域模块（支持 --check 零漂移校验）。"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path
import re
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
WEB_DOMAIN_DIR = ROOT / "clients" / "admin-web" / "src" / "domain"
MINI_GENERATED_DIR = ROOT / "clients" / "mini-program" / "generated"

SHARED_MODULES = (
    "afterSalesPoolCap",
    "checkoutCartSync",
)

MULTI_PUNCT = (
    "===",
    "!==",
    "...",
    "=>",
    "?.",
    "??",
    "==",
    "!=",
    "<=",
    ">=",
    "&&",
    "||",
    "++",
    "--",
    "+=",
    "-=",
    "*=",
    "/=",
)


@dataclass(frozen=True)
class Token:
    kind: str  # WS, COMMENT, STRING, TEMPLATE, IDENT, NUMBER, PUNCT
    text: str


def _scan_string(src: str, start: int) -> int:
    quote = src[start]
    j = start + 1
    n = len(src)
    while j < n:
        ch = src[j]
        if ch == "\\":
            j += 2
        elif ch == quote:
            return j + 1
        else:
            j += 1
    raise ValueError(f"Unterminated string literal at offset {start}")


def _scan_template_expr(src: str, start: int) -> int:
    j = start
    n = len(src)
    depth = 1
    while j < n:
        ch = src[j]
        if ch in ('"', "'"):
            j = _scan_string(src, j)
        elif ch == "`":
            j = _scan_template(src, j)
        elif src.startswith("//", j):
            nl = src.find("\n", j + 2)
            j = n if nl == -1 else nl
        elif src.startswith("/*", j):
            end = src.find("*/", j + 2)
            if end == -1:
                raise ValueError(f"Unterminated comment inside template expression at offset {j}")
            j = end + 2
        elif ch == "{":
            depth += 1
            j += 1
        elif ch == "}":
            depth -= 1
            j += 1
            if depth == 0:
                return j
        else:
            j += 1
    raise ValueError(f"Unterminated template expression at offset {start}")


def _scan_template(src: str, start: int) -> int:
    j = start + 1
    n = len(src)
    while j < n:
        ch = src[j]
        if ch == "\\":
            j += 2
        elif ch == "`":
            return j + 1
        elif src.startswith("${", j):
            j = _scan_template_expr(src, j + 2)
        else:
            j += 1
    raise ValueError(f"Unterminated template literal at offset {start}")


def tokenize(src: str) -> list[Token]:
    tokens: list[Token] = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        if ch in " \t\r\n":
            j = i + 1
            while j < n and src[j] in " \t\r\n":
                j += 1
            tokens.append(Token("WS", src[i:j]))
            i = j
        elif src.startswith("//", i):
            nl = src.find("\n", i + 2)
            end = n if nl == -1 else nl
            tokens.append(Token("COMMENT", src[i:end]))
            i = end
        elif src.startswith("/*", i):
            end = src.find("*/", i + 2)
            if end == -1:
                raise ValueError(f"Unterminated block comment at offset {i}")
            tokens.append(Token("COMMENT", src[i : end + 2]))
            i = end + 2
        elif ch in ('"', "'"):
            end = _scan_string(src, i)
            tokens.append(Token("STRING", src[i:end]))
            i = end
        elif ch == "`":
            end = _scan_template(src, i)
            tokens.append(Token("TEMPLATE", src[i:end]))
            i = end
        elif ch.isalpha() or ch in ("_", "$"):
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in ("_", "$")):
                j += 1
            tokens.append(Token("IDENT", src[i:j]))
            i = j
        elif ch.isdigit():
            j = i + 1
            while j < n and (src[j].isdigit() or src[j] == "_"):
                j += 1
            if j < n and src[j] == "." and j + 1 < n and src[j + 1].isdigit():
                j += 1
                while j < n and (src[j].isdigit() or src[j] == "_"):
                    j += 1
            tokens.append(Token("NUMBER", src[i:j]))
            i = j
        else:
            matched = None
            for op in MULTI_PUNCT:
                if src.startswith(op, i):
                    matched = op
                    break
            if matched is not None:
                tokens.append(Token("PUNCT", matched))
                i += len(matched)
            else:
                tokens.append(Token("PUNCT", ch))
                i += 1
    return tokens


def _next_sig(tokens: list[Token], idx: int) -> int:
    n = len(tokens)
    while idx < n and tokens[idx].kind in ("WS", "COMMENT"):
        idx += 1
    return idx


def _prev_sig(tokens: list[Token], idx: int) -> int:
    idx -= 1
    while idx >= 0 and tokens[idx].kind in ("WS", "COMMENT"):
        idx -= 1
    return idx


def _is_member_access(tokens: list[Token], idx: int) -> bool:
    p = _prev_sig(tokens, idx)
    return p >= 0 and tokens[p].kind == "PUNCT" and tokens[p].text in (".", "?.")


def _find_matching(tokens: list[Token], open_idx: int, open_ch: str, close_ch: str) -> int:
    depth = 0
    i = open_idx
    n = len(tokens)
    while i < n:
        if tokens[i].kind == "PUNCT":
            if tokens[i].text == open_ch:
                depth += 1
            elif tokens[i].text == close_ch:
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    raise ValueError(f"Unmatched {open_ch!r} at token {open_idx}")


def _find_matching_angle(tokens: list[Token], open_idx: int) -> int | None:
    depth = 0
    paren = bracket = brace = 0
    i = open_idx
    n = len(tokens)
    while i < n:
        if tokens[i].kind == "PUNCT":
            t = tokens[i].text
            if t == "(":
                paren += 1
            elif t == ")":
                paren = max(0, paren - 1)
            elif t == "[":
                bracket += 1
            elif t == "]":
                bracket = max(0, bracket - 1)
            elif t == "{":
                brace += 1
            elif t == "}":
                brace = max(0, brace - 1)
            elif t == "<":
                depth += 1
            elif t == ">":
                depth -= 1
                if depth == 0 and paren == 0 and bracket == 0 and brace == 0:
                    return i
            elif t == ";" and paren == 0 and bracket == 0 and brace == 0:
                return None
        i += 1
    return None


def _find_type_end(
    tokens: list[Token],
    start: int,
    stop_puncts: set[str],
    stop_idents: set[str] | None = None,
) -> int:
    paren = bracket = brace = angle = 0
    i = start
    n = len(tokens)
    idents = stop_idents or set()
    while i < n:
        tok = tokens[i]
        if tok.kind == "PUNCT":
            t = tok.text
            if paren == 0 and bracket == 0 and brace == 0 and angle == 0 and t in stop_puncts:
                return i
            if t == "(":
                paren += 1
            elif t == ")":
                paren = max(0, paren - 1)
            elif t == "[":
                bracket += 1
            elif t == "]":
                bracket = max(0, bracket - 1)
            elif t == "{":
                brace += 1
            elif t == "}":
                brace = max(0, brace - 1)
            elif t == "<":
                angle += 1
            elif t == ">":
                angle = max(0, angle - 1)
        elif tok.kind == "IDENT":
            if paren == 0 and bracket == 0 and brace == 0 and angle == 0 and tok.text in idents:
                return i
        i += 1
    return n


def _detect_arrow_after_paren(tokens: list[Token], rparen: int) -> tuple[int | None, int] | None:
    after = _next_sig(tokens, rparen + 1)
    if after >= len(tokens):
        return None
    if tokens[after].kind == "PUNCT" and tokens[after].text == "=>":
        return (None, after)
    if not (tokens[after].kind == "PUNCT" and tokens[after].text == ":"):
        return None
    paren = bracket = brace = angle = 0
    k = after + 1
    n = len(tokens)
    while k < n:
        tok = tokens[k]
        if tok.kind == "PUNCT":
            t = tok.text
            if t == "(":
                paren += 1
            elif t == ")":
                if paren == 0 and bracket == 0 and brace == 0 and angle == 0:
                    return None
                paren -= 1
            elif t == "[":
                bracket += 1
            elif t == "]":
                bracket = max(0, bracket - 1)
            elif t == "{":
                brace += 1
            elif t == "}":
                if paren == 0 and bracket == 0 and brace == 0 and angle == 0:
                    return None
                brace -= 1
            elif t == "<":
                angle += 1
            elif t == ">":
                angle = max(0, angle - 1)
            elif t == "=>" and paren == 0 and bracket == 0 and brace == 0 and angle == 0:
                return (after, k)
            elif t in (";", ",", "=", "?") and paren == 0 and bracket == 0 and brace == 0 and angle == 0:
                return None
        k += 1
    return None


def _strip_top_level(tokens: list[Token]) -> tuple[list[Token], list[str]]:
    out: list[Token] = []
    exported_names: list[str] = []
    brace_depth = 0
    i = 0
    n = len(tokens)

    while i < n:
        tok = tokens[i]
        if brace_depth == 0 and tok.kind == "IDENT":
            if tok.text == "import":
                n1 = _next_sig(tokens, i + 1)
                if n1 >= n or tokens[n1].kind != "IDENT" or tokens[n1].text != "type":
                    raise ValueError("Runtime imports are not supported in shared client domain modules")
                semi = _find_type_end(tokens, n1 + 1, {";"})
                if semi >= n:
                    raise ValueError("Unterminated import type statement")
                i = semi + 1
                continue

            if tok.text == "export":
                n1 = _next_sig(tokens, i + 1)
                if n1 >= n or tokens[n1].kind != "IDENT":
                    raise ValueError("Unsupported export declaration")
                kw = tokens[n1].text
                if kw == "type":
                    semi = _find_type_end(tokens, n1 + 1, {";"})
                    if semi >= n:
                        raise ValueError("Unterminated export type statement")
                    i = semi + 1
                    continue
                if kw == "interface":
                    brace = _find_type_end(tokens, n1 + 1, {"{"})
                    if brace >= n:
                        raise ValueError("Unterminated export interface statement")
                    end_brace = _find_matching(tokens, brace, "{", "}")
                    i = end_brace + 1
                    continue
                if kw in ("function", "const", "let", "var"):
                    n2 = _next_sig(tokens, n1 + 1)
                    if n2 >= n or tokens[n2].kind != "IDENT":
                        raise ValueError(f"Expected identifier after export {kw}")
                    exported_names.append(tokens[n2].text)
                    i = n1
                    continue
                raise ValueError(f"Unsupported export kind: export {kw}")

            if tok.text == "type":
                n1 = _next_sig(tokens, i + 1)
                n2 = _next_sig(tokens, n1 + 1) if n1 < n else n1
                if n1 < n and tokens[n1].kind == "IDENT" and n2 < n and tokens[n2].text in ("=", "<"):
                    semi = _find_type_end(tokens, n2, {";"})
                    if semi >= n:
                        raise ValueError("Unterminated type alias statement")
                    i = semi + 1
                    continue

            if tok.text == "interface":
                n1 = _next_sig(tokens, i + 1)
                if n1 < n and tokens[n1].kind == "IDENT":
                    brace = _find_type_end(tokens, n1 + 1, {"{"})
                    if brace >= n:
                        raise ValueError("Unterminated interface statement")
                    end_brace = _find_matching(tokens, brace, "{", "}")
                    i = end_brace + 1
                    continue

        if tok.kind == "PUNCT":
            if tok.text == "{":
                brace_depth += 1
            elif tok.text == "}":
                brace_depth = max(0, brace_depth - 1)
        out.append(tok)
        i += 1

    return out, exported_names


def _strip_param_list(tokens: list[Token], start: int, end: int) -> list[Token]:
    slices: list[tuple[int, int, int | None]] = []
    paren = bracket = brace = angle = 0
    seg_start = start
    i = start
    while i < end:
        tok = tokens[i]
        if tok.kind == "PUNCT":
            t = tok.text
            if t == "(":
                paren += 1
            elif t == ")":
                paren = max(0, paren - 1)
            elif t == "[":
                bracket += 1
            elif t == "]":
                bracket = max(0, bracket - 1)
            elif t == "{":
                brace += 1
            elif t == "}":
                brace = max(0, brace - 1)
            elif t == "<":
                angle += 1
            elif t == ">":
                angle = max(0, angle - 1)
            elif t == "," and paren == 0 and bracket == 0 and brace == 0 and angle == 0:
                slices.append((seg_start, i, i))
                seg_start = i + 1
        i += 1
    slices.append((seg_start, end, None))

    out: list[Token] = []
    for s_start, s_end, comma_idx in slices:
        paren = bracket = brace = angle = 0
        k = s_start
        saw_optional = False
        done_param = False
        while k < s_end:
            tok = tokens[k]
            if tok.kind == "PUNCT" and paren == 0 and bracket == 0 and brace == 0 and angle == 0:
                if tok.text == "?":
                    saw_optional = True
                    k += 1
                    continue
                if tok.text == ":":
                    if out and out[-1].kind == "WS" and "\n" not in out[-1].text:
                        out.pop()
                    eq_idx = _find_type_end(tokens, k + 1, {"=", ",", ")"})
                    if eq_idx < s_end and tokens[eq_idx].text == "=":
                        if eq_idx - 1 > k and tokens[eq_idx - 1].kind == "WS":
                            out.append(tokens[eq_idx - 1])
                        out.append(tokens[eq_idx])
                        out.extend(_strip_ts_annotations(tokens[eq_idx + 1 : s_end]))
                    else:
                        if saw_optional:
                            out.extend([Token("WS", " "), Token("PUNCT", "="), Token("WS", " "), Token("IDENT", "undefined")])
                        if s_end - 1 > k and tokens[s_end - 1].kind == "WS":
                            out.append(tokens[s_end - 1])
                    done_param = True
                    break
                if tok.text == "=":
                    out.append(tok)
                    out.extend(_strip_ts_annotations(tokens[k + 1 : s_end]))
                    done_param = True
                    break
            if tok.kind == "PUNCT":
                t = tok.text
                if t == "(":
                    paren += 1
                elif t == ")":
                    paren = max(0, paren - 1)
                elif t == "[":
                    bracket += 1
                elif t == "]":
                    bracket = max(0, bracket - 1)
                elif t == "{":
                    brace += 1
                elif t == "}":
                    brace = max(0, brace - 1)
                elif t == "<":
                    angle += 1
                elif t == ">":
                    angle = max(0, angle - 1)
            out.append(tok)
            k += 1
        if not done_param and saw_optional:
            trailing_ws = out.pop() if out and out[-1].kind == "WS" else None
            out.extend([Token("WS", " "), Token("PUNCT", "="), Token("WS", " "), Token("IDENT", "undefined")])
            if trailing_ws is not None:
                out.append(trailing_ws)
        if comma_idx is not None:
            out.append(tokens[comma_idx])
    return out


def _strip_ts_annotations(tokens: list[Token]) -> list[Token]:
    out: list[Token] = []
    i = 0
    n = len(tokens)
    while i < n:
        tok = tokens[i]
        if tok.kind == "IDENT" and tok.text == "function" and not _is_member_access(tokens, i):
            out.append(tok)
            i += 1
            n1 = _next_sig(tokens, i)
            if n1 < n and tokens[n1].kind == "IDENT":
                out.extend(tokens[i : n1 + 1])
                i = n1 + 1
                n1 = _next_sig(tokens, i)
            if n1 < n and tokens[n1].kind == "PUNCT" and tokens[n1].text == "<":
                gt = _find_matching_angle(tokens, n1)
                if gt is None:
                    raise ValueError("Unterminated function type parameter list")
                i = gt + 1
                n1 = _next_sig(tokens, i)
            if n1 < n and tokens[n1].kind == "PUNCT" and tokens[n1].text == "(":
                rparen = _find_matching(tokens, n1, "(", ")")
                out.extend(tokens[i : n1 + 1])
                out.extend(_strip_param_list(tokens, n1 + 1, rparen))
                out.append(tokens[rparen])
                after = _next_sig(tokens, rparen + 1)
                if after < n and tokens[after].kind == "PUNCT" and tokens[after].text == ":":
                    brace = _find_type_end(tokens, after + 1, {"{"})
                    emit_from = brace - 1 if brace - 1 > after and tokens[brace - 1].kind == "WS" else brace
                    i = emit_from
                else:
                    i = rparen + 1
                continue

        if tok.kind == "PUNCT" and tok.text == "(":
            rparen = _find_matching(tokens, i, "(", ")")
            arrow_info = _detect_arrow_after_paren(tokens, rparen)
            if arrow_info is not None:
                colon_idx, arrow_idx = arrow_info
                out.append(tok)
                out.extend(_strip_param_list(tokens, i + 1, rparen))
                out.append(tokens[rparen])
                if colon_idx is not None:
                    emit_from = arrow_idx - 1 if arrow_idx - 1 > colon_idx and tokens[arrow_idx - 1].kind == "WS" else arrow_idx
                    i = emit_from
                else:
                    i = rparen + 1
                continue
            out.append(tok)
            i += 1
            continue

        if tok.kind == "IDENT" and tok.text in ("const", "let", "var") and not _is_member_access(tokens, i):
            out.append(tok)
            i += 1
            b_start = _next_sig(tokens, i)
            out.extend(tokens[i:b_start])
            if b_start < n:
                if tokens[b_start].kind == "IDENT":
                    b_end = b_start + 1
                elif tokens[b_start].kind == "PUNCT" and tokens[b_start].text == "{":
                    b_end = _find_matching(tokens, b_start, "{", "}") + 1
                elif tokens[b_start].kind == "PUNCT" and tokens[b_start].text == "[":
                    b_end = _find_matching(tokens, b_start, "[", "]") + 1
                else:
                    b_end = b_start
                out.extend(tokens[b_start:b_end])
                after = _next_sig(tokens, b_end)
                if after < n and tokens[after].kind == "PUNCT" and tokens[after].text == ":":
                    stop = _find_type_end(tokens, after + 1, {"=", ";", ",", ")"}, {"of", "in"})
                    emit_from = stop - 1 if stop - 1 > after and tokens[stop - 1].kind == "WS" else stop
                    i = emit_from
                else:
                    i = b_end
            else:
                i = b_start
            continue

        if tok.kind == "IDENT" and tok.text == "new" and not _is_member_access(tokens, i):
            out.append(tok)
            i += 1
            cur = _next_sig(tokens, i)
            if cur < n and tokens[cur].kind == "IDENT":
                out.extend(tokens[i : cur + 1])
                i = cur + 1
                while True:
                    nxt = _next_sig(tokens, i)
                    if nxt < n and tokens[nxt].kind == "PUNCT" and tokens[nxt].text == ".":
                        id_idx = _next_sig(tokens, nxt + 1)
                        if id_idx < n and tokens[id_idx].kind == "IDENT":
                            out.extend(tokens[i : id_idx + 1])
                            i = id_idx + 1
                            continue
                    break
                ang = _next_sig(tokens, i)
                if ang < n and tokens[ang].kind == "PUNCT" and tokens[ang].text == "<":
                    gt = _find_matching_angle(tokens, ang)
                    if gt is not None:
                        lp = _next_sig(tokens, gt + 1)
                        if lp < n and tokens[lp].kind == "PUNCT" and tokens[lp].text == "(":
                            i = lp
                            continue
            continue

        out.append(tok)
        i += 1

    return out


def transpile_ts_to_cjs(source_text: str, rel_src: str) -> str:
    tokens = tokenize(source_text)
    stripped_top, exported_names = _strip_top_level(tokens)
    if not exported_names:
        raise ValueError(f"No exported symbols found in {rel_src}")
    stripped_body = _strip_ts_annotations(stripped_top)
    body = "".join(tok.text for tok in stripped_body)
    body = re.sub(r"\n{3,}", "\n\n", body).strip()
    header = f"// Generated by tools/sync_shared_client_domain.py from {rel_src}. Do not edit."
    exports_block = "\n".join(
        [
            "module.exports = {",
            *(f"  {name}," for name in exported_names),
            "};",
        ]
    )
    return "\n".join(
        [
            '"use strict";',
            header,
            "",
            body,
            "",
            exports_block,
            "",
        ]
    )


def expected_outputs() -> dict[Path, str]:
    outputs: dict[Path, str] = {}
    for module_name in SHARED_MODULES:
        src_path = WEB_DOMAIN_DIR / f"{module_name}.ts"
        dst_path = MINI_GENERATED_DIR / f"{module_name}.js"
        rel_src = src_path.relative_to(ROOT).as_posix()
        source_text = src_path.read_text(encoding="utf-8")
        outputs[dst_path] = transpile_ts_to_cjs(source_text, rel_src)
    return outputs


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Sync shared pure-domain TypeScript modules into Mini-Program CommonJS artifacts",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Fail if any generated Mini-Program domain file is out of date",
    )
    args = parser.parse_args()

    outputs = expected_outputs()
    stale: list[str] = []

    for path, content in outputs.items():
        current = path.read_text(encoding="utf-8") if path.is_file() else None
        if args.check:
            if current != content:
                stale.append(path.relative_to(ROOT).as_posix())
        else:
            if current != content:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8", newline="\n")

    if stale:
        print("stale shared client domain artifacts: " + ", ".join(stale), file=sys.stderr)
        return 1
    if not args.check:
        print(f"synced {len(outputs)} shared client domain module(s) to {MINI_GENERATED_DIR.relative_to(ROOT).as_posix()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
