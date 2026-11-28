"""Read-only declaration inventory for scripts, client code, templates and migrations."""
import ast
import csv
from functools import cache
from html.parser import HTMLParser
import importlib
from itertools import groupby
import sys


class TemplateNames(HTMLParser):
    """WXML has valueless wx:else and quoted moustache expressions."""
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.names = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if value and (key in {"name", "id", "wx:for-item", "wx:for-index"}
                          or key.startswith(("bind", "catch"))):
                self.names.append((self.getpos()[0], key, value))


@cache
def parser(language):
    from tree_sitter import Language, Parser
    module = "typescript" if language in {"typescript", "tsx"} else language
    factory = "language_" + language if module == "typescript" else "language"
    return Parser(Language(getattr(importlib.import_module("tree_sitter_" + module), factory)()))


def python_symbols(source):
    for node in ast.walk(ast.parse(source)):
        name = None
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            name = node.name
        elif isinstance(node, ast.arg):
            name = node.arg
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            name = node.id
        elif isinstance(node, ast.alias):
            name = node.asname or node.name.split(".")[0]
        elif isinstance(node, ast.ExceptHandler):
            name = node.name
        if name:
            yield node.lineno, type(node).__name__, name


def bound_names(node):
    if node is None:
        return
    if node.type in {"identifier", "property_identifier", "private_property_identifier", "type_identifier",
                     "shorthand_property_identifier_pattern", "string", "number"}:
        yield node
    elif node.type in {"object_pattern", "array_pattern", "rest_pattern", "formal_parameters"}:
        for child in node.named_children:
            yield from bound_names(child)
    elif node.type == "pair_pattern":
        yield from bound_names(node.child_by_field_name("value"))
    elif node.type in {"assignment_pattern", "object_assignment_pattern"}:
        yield from bound_names(node.child_by_field_name("left"))
    elif node.type in {"required_parameter", "optional_parameter"}:
        yield from bound_names(node.child_by_field_name("pattern"))


def mysql_symbols(source):
    from sqlglot import Dialect, exp, parse_one
    tokens = Dialect.get_or_raise("mysql").tokenize(source)
    for separator, group in groupby(tokens, key=lambda t: t.token_type.name == "SEMICOLON"):
        if separator:
            continue
        statement = list(group)
        first = statement[0]
        commands = []
        if first.text.upper() in {"CREATE", "ALTER"}:
            commands.append((source[first.start:statement[-1].end + 1], first.line - 1))
        if first.text.upper() == "PREPARE" and len(statement) > 1:
            yield first.line, "prepared-statement", statement[1].text.split()[0]
        for token in statement:
            if token.token_type.name == "STRING" and token.text.upper().startswith(("CREATE ", "ALTER ")):
                commands.append((token.text, source.count("\n", 0, token.start)))
        for command, offset in commands:
            ddl = parse_one(command, read="mysql")
            if not isinstance(ddl, (exp.Create, exp.Alter)):
                raise ValueError(f"Unparsed MySQL DDL at line {offset + 1}")
            for node in ddl.walk():
                if isinstance(node, (exp.Table, exp.ColumnDef, exp.IndexColumnConstraint, exp.Constraint, exp.Index)):
                    if isinstance(node.this, exp.Identifier):
                        yield offset + node.this.meta["line"], type(node).__name__, node.name


JS_LANGUAGES = {"javascript", "typescript", "tsx"}
JS_DECL = {"class_declaration", "abstract_class_declaration", "function_declaration", "function_expression",
           "generator_function_declaration", "generator_function", "method_definition", "method_signature",
           "interface_declaration", "type_alias_declaration", "type_parameter", "enum_declaration",
           "enum_assignment", "public_field_definition", "field_definition", "property_signature",
           "variable_declarator", "function_signature", "internal_module"}
LANGUAGES = {".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".ts": "typescript",
             ".tsx": "tsx", ".sql": "sql", ".html": "html", ".wxml": "html", ".css": "css", ".wxss": "css"}


def parsed_symbols(source, language, offset=0):
    stack = [parser(language).parse(source).root_node]
    while stack:
        node = stack.pop()
        kind = node.type
        stack.extend(reversed(node.named_children))
        targets = []
        if kind == "ERROR" or node.is_missing:
            yield offset + node.start_point.row + 1, "parse-recovery", kind
        if language in JS_LANGUAGES:
            if kind in JS_DECL:
                targets = bound_names(node.child_by_field_name("name"))
            elif kind == "formal_parameters":
                targets = bound_names(node)
            elif kind in {"arrow_function", "catch_clause"}:
                targets = bound_names(node.child_by_field_name("parameter"))
            elif kind == "import_specifier":
                targets = bound_names(node.child_by_field_name("alias") or node.child_by_field_name("name"))
            elif kind in {"import_clause", "namespace_import"}:
                targets = [c for c in node.named_children if c.type == "identifier"]
            elif kind == "pair":
                targets = bound_names(node.child_by_field_name("key"))
        elif language == "css" and kind in {"class_name", "id_name", "keyframes_name", "property_name"}:
            targets = [node]
        elif language == "html":
            if kind == "raw_text" and node.parent.type in {"script_element", "style_element"}:
                inner = "javascript" if node.parent.type == "script_element" else "css"
                yield from parsed_symbols(node.text, inner, offset + node.start_point.row)
            elif kind == "attribute" and len(node.named_children) == 2:
                attr, value = node.named_children
                if attr.text in {b"id", b"name", b"wx:for-item", b"wx:for-index"}:
                    targets = [value]
        for target in targets:
            yield offset + target.start_point.row + 1, kind, target.text.decode("utf-8")


def inventory(root, out, files):
    sys.path.insert(0, str(root / ".build" / "naming-parser"))
    with (out / "other-symbols.tsv").open("w", encoding="utf-8", newline="") as syms, \
            (out / "files.tsv").open("w", encoding="utf-8", newline="") as listing, \
            (out / "other-names.tsv").open("w", encoding="utf-8", newline="") as candidates:
        symbols = csv.writer(syms, delimiter="\t", lineterminator="\n")
        manifest = csv.writer(listing, delimiter="\t", lineterminator="\n")
        names = csv.writer(candidates, delimiter="\t", lineterminator="\n")
        names.writerow(["classification", "path", "line", "kind", "name"])
        symbols.writerow(["path", "line", "kind", "name"])
        manifest.writerow(["path", "parser", "syntaxRecoveryNodes"])
        for file in files:
            path = root / file
            ext = path.suffix
            language = LANGUAGES.get(ext)
            if ext == ".py":
                language = "python"
                entries = python_symbols(path.read_bytes())
            elif ext == ".sql":
                language = "mysql"
                entries = mysql_symbols(path.read_text(encoding="utf-8"))
            elif ext == ".wxml":
                language = "wxml"
                template = TemplateNames()
                template.feed(path.read_text(encoding="utf-8"))
                template.close()
                entries = template.names
            elif language:
                entries = parsed_symbols(path.read_bytes(), language)
            else:
                manifest.writerow([file, "javac" if ext == ".java" else "resource", ""])
                continue
            recovery = 0
            for line, kind, name in entries:
                symbols.writerow([file, line, kind, name])
                recovery += kind == "parse-recovery"
                if len(name) == 1 and name.isidentifier():
                    generated = "/generated/" in file or file == "tools/legacy-operator/contracts.js"
                    names.writerow(["generated" if generated else "review", file, line, kind, name])
            manifest.writerow([file, language, recovery])
