"""Inventory the current checkout. Reuse Surefire dependencies or resolve them from the Maven reactor."""
import argparse
from collections import Counter
import csv
import hashlib
import os
import shutil
import tempfile
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".build" / "naming"


def tracked():
    result = subprocess.check_output(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=ROOT)
    return sorted({p for p in result.decode("utf-8").split("\0") if p and (ROOT / p).is_file()})


def rows(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream, delimiter="\t"))


def external_jars(classpath):
    paths = [p for p in classpath.split(os.pathsep)
             if p.endswith(".jar") and not Path(p).name.startswith("market-")]
    return paths if paths and all(Path(p).is_file() for p in paths) else []


def maven_command():
    name = "mvn.cmd" if os.name == "nt" else "mvn"
    wrapper = ROOT / ("mvnw.cmd" if os.name == "nt" else "mvnw")
    if wrapper.is_file():
        return str(wrapper)
    installed = shutil.which(name)
    if installed:
        return installed
    for variable in ("MAVEN_HOME", "M2_HOME"):
        home = os.environ.get(variable)
        if home and (Path(home) / "bin" / name).is_file():
            return str(Path(home) / "bin" / name)
    sys.exit("Maven is required to resolve the test classpath in this checkout.")


def resolved_classpath():
    reports = ROOT / "market-app/target/surefire-reports"
    # A report predating a reactor dependency change cannot describe this checkout.
    poms = [ROOT / "pom.xml", *ROOT.glob("market-*/pom.xml")]
    latest_pom = max(pom.stat().st_mtime_ns for pom in poms)
    for report in sorted(reports.glob("TEST-*.xml")):
        if report.stat().st_mtime_ns < latest_pom:
            continue
        try:
            root = ET.parse(report)
        except ET.ParseError:
            continue
        prop = root.find(".//property[@name='java.class.path']")
        if prop is not None:
            jars = external_jars(prop.get("value", ""))
            if jars:
                print("Naming classpath from market-app Surefire.", flush=True)
                return jars
    # Compile reactor modules so Maven can resolve sibling dependencies without a local install.
    # The reactor runs serially and market-app writes its test-scope classpath last.
    print("Resolving naming classpath with Maven (compile and test-scope dependencies).", flush=True)
    with tempfile.TemporaryDirectory(dir=OUT) as directory:
        destination = Path(directory) / "classpath.txt"
        subprocess.run([maven_command(), "-B", "-ntp", "-T1", "-pl", "market-app", "-am", "compile",
                        "org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath",
                        "-DincludeScope=test", f"-Dmdep.outputFile={destination}"], cwd=ROOT, check=True)
        jars = external_jars(destination.read_text(encoding="utf-8").strip())
        if not jars:
            sys.exit("Maven returned an empty or unusable external test classpath.")
        return jars


def audit_java(files):
    jars = resolved_classpath()
    (OUT / "classpath.txt").write_text(os.pathsep.join(jars), encoding="utf-8")
    (OUT / "java-files.txt").write_text("\n".join(f for f in files if f.endswith(".java")), encoding="utf-8")
    subprocess.run(["java", "-Xms16m", "-Xmx320m", "-XX:+UseSerialGC", "-XX:ActiveProcessorCount=2",
                    "-Dfile.encoding=UTF-8", "tools/naming/SourceInventory.java", str(OUT)], cwd=ROOT, check=True)


def severity(s):
    if not s["path"].startswith("market-") or "/src/main/" not in s["path"]:
        return ""
    if s["kind"] not in {"LOCAL_VARIABLE", "FIELD", "PARAMETER", "BINDING_VARIABLE", "RESOURCE_VARIABLE", "EXCEPTION_PARAMETER"}:
        return ""
    if len(s["name"]) != 1 or int(s["uses"]) == 0:
        return ""
    span = int(s["lastLine"]) - int(s["line"])
    if span < 8:
        return ""
    return "P2" if s["kind"] == "FIELD" or span >= 30 else "P3"


def summaries():
    findings = []
    for s in rows(OUT / "symbols.tsv"):
        priority = severity(s)
        if priority:
            findings.append((priority, s))
    with (OUT / "findings.tsv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
        writer.writerow(["severity", "path", "line", "lastLine", "kind", "owner", "name", "type", "uses"])
        for priority, s in findings:
            writer.writerow([priority, *(s[k] for k in ("path","line","lastLine","kind","owner","name","type","uses"))])
    domains = {p.split("/domain/", 1)[1].split("/")[0] for p in
               (OUT / "java-files.txt").read_text(encoding="utf-8").splitlines() if "/market/domain/" in p}
    graph = ["flowchart LR", *(f"  {d}[{d}]" for d in sorted(domains))]
    for edge in rows(OUT / "domain-edges.tsv"):
        graph.append(f"  {edge['from']} --> {edge['to']}")
    (OUT / "domain.mmd").write_text("\n".join(graph) + "\n", encoding="utf-8")
    return [s for _, s in findings if s["path"].startswith("market-case/")
            and s["editable"] == "true"]


def source_counts():
    def counts(name):
        with (OUT / name).open(encoding="utf-8", newline="") as stream:
            return Counter(r["path"] for r in csv.DictReader(stream, delimiter="\t") if r.get("kind") != "parse-recovery")
    symbols = counts("symbols.tsv") + counts("other-symbols.tsv")
    findings = counts("findings.tsv") + counts("other-names.tsv")
    with (OUT / "source-counts.tsv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
        writer.writerow(["path", "parser", "symbolEntries", "namingCandidates", "syntaxRecoveryNodes"])
        for file in rows(OUT / "files.tsv"):
            if file["parser"] != "resource":
                path = file["path"]
                writer.writerow([path, file["parser"], symbols[path], findings[path], file["syntaxRecoveryNodes"] or "0"])


def main():
    global OUT
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="fail on long-lived single-letter Case variables or new domain edges")
    parser.add_argument("--java-only", action="store_true")
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--compare", type=Path, help="before-rename report from the same analyzer and source set")
    args = parser.parse_args()
    OUT = args.out.resolve()
    OUT.mkdir(parents=True, exist_ok=True)
    files = tracked()
    audit_java(files)
    migrations = hashlib.sha256()
    for file in files:
        if file.startswith("db/migration/") and file.endswith(".sql"):
            migrations.update(file.encode() + b"\0" + (ROOT / file).read_bytes().replace(b"\r\n", b"\n"))
    (OUT / "migrations.sha256").write_text(migrations.hexdigest() + "\n", encoding="ascii")
    violations = summaries()
    if not args.java_only:
        from other_sources import inventory
        inventory(ROOT, OUT, files)
        source_counts()
    print(f"{len(violations)} gated Case declarations; reports in {OUT}")
    if args.compare:
        for name in ("bindings.sha256", "contracts.sha256", "migrations.sha256"):
            if (OUT / name).read_text().strip() != (args.compare / name).read_text().strip():
                sys.exit(f"Rename-only comparison failed: {name}")
    if args.check:
        expected = (ROOT / "tools/naming/domain-edges.allow").read_text(encoding="utf-8").splitlines()
        actual = [f"{edge['from']} -> {edge['to']}" for edge in rows(OUT / "domain-edges.tsv")]
        additions = sorted(set(actual) - set(expected))
        if additions:
            sys.exit("Review new domain dependencies: " + ", ".join(additions))
    if args.check and violations:
        for s in violations:
            print(f"{s['path']}:{s['line']} {s['name']} ({s['type']})")
        sys.exit(1)


if __name__ == "__main__":
    main()
