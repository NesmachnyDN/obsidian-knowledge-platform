"""Small zero-debt inventory guard; standard tools handle lint and tests."""

import ast
import io
import re
import subprocess
import tokenize
from pathlib import Path

PYTHON = {".py", ".pyi"}
JAVASCRIPT = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"}
ROOTS = {"src", "plugin", "core", "contracts", "worker", "tools", "scripts", "tests"}
SUPPRESSION = re.compile(
    r"(?<![\w])(?:noqa|type:\s*ignore|mypy:\s*ignore|fmt:\s*(?:off|skip)|"
    r"pragma:\s*no\s*(?:cover|branch)|jscpd:ignore|eslint-disable|oxlint-disable|"
    r"@ts-ignore|@ts-nocheck|@ts-expect-error|prettier-ignore)\b",
    re.IGNORECASE,
)
REQUIRED = {
    "AGENTS.md",
    "README.md",
    "docs/product/SPEC.md",
    "docs/architecture/ARCHITECTURE.md",
    "docs/product/ROADMAP.md",
    "docs/architecture/REUSE.md",
    "docs/product/ACCEPTANCE.md",
    "docs/development/SDD.md",
    "docs/development/CODE_QUALITY_STANDARDS.md",
    "uv.lock",
    "Makefile",
    "pyproject.toml",
    ".github/workflows/quality.yml",
    ".githooks/pre-commit",
    ".oxlintrc.json",
    "tsconfig.json",
    "package-lock.json",
}


def source_findings(path: Path, content: str) -> list[str]:
    """Report bounded, actionable violations without printing source text."""
    findings = []
    limit = 800 if path.parts[0] == "tests" else 500
    if len(content.splitlines()) > limit:
        findings.append(f"{path}: exceeds {limit} lines")
    if path.suffix in PYTHON:
        tree = ast.parse(content)
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                ceiling = 500 if isinstance(node, ast.ClassDef) else 150
                if (node.end_lineno or node.lineno) - node.lineno + 1 > ceiling:
                    findings.append(f"{path}:{node.lineno}: exceeds {ceiling} symbol lines")
        comments = (
            token.string
            for token in tokenize.generate_tokens(io.StringIO(content).readline)
            if token.type == tokenize.COMMENT
        )
    else:
        comments = (match.group() for match in re.finditer(r"(?m)//[^\n]*|/\*[\s\S]*?\*/", content))
    if any(SUPPRESSION.search(comment) for comment in comments):
        findings.append(f"{path}: unapproved suppression directive")
    return findings


def inventory_findings(paths: list[Path]) -> list[str]:
    names = {path.as_posix() for path in paths}
    findings = [f"Missing required file: {name}" for name in sorted(REQUIRED - names)]
    runtime = [p for p in paths if p.parts[0] not in {"scripts", "tests", "tools"}]
    for path in paths:
        if path.suffix in PYTHON | JAVASCRIPT and path.parts[0] not in ROOTS:
            findings.append(f"{path}: undeclared source root")
        if (
            path.parts[0] in {"private", "vault", ".obsidian"}
            or path.suffix in {".pem", ".key", ".sqlite", ".sqlite3", ".db"}
            or (path.name.startswith(".env") and path.name != ".env.example")
        ):
            findings.append("Forbidden private or credential-bearing artifact path")
    if any(p.suffix in PYTHON for p in runtime) and not any(
        p.parts[0] == "tests" and p.name.startswith("test_") and p.name != "test_quality.py"
        for p in paths
    ):
        findings.append("Python runtime requires product tests")
    if any(p.suffix in JAVASCRIPT for p in runtime) and not any(
        p.parts[0] == "tests" and ".test." in p.name for p in paths
    ):
        findings.append("JS/TS runtime requires product tests")
    if any(
        p.parts[0] in {"model", "profiles", "mappings"} and p.suffix in {".json", ".yaml", ".yml"}
        for p in paths
    ) and not any(
        p.parts[0] == "tests" and p.name.startswith("test_") and p.name != "test_quality.py"
        for p in paths
    ):
        findings.append("Metamodel artifacts require conformance tests")
    return findings


def main() -> int:
    result = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True)
    paths = [Path(name) for name in result.stdout.decode().split("\0") if name]
    findings = inventory_findings(paths)
    for path in paths:
        if path.suffix in PYTHON | JAVASCRIPT:
            findings.extend(source_findings(path, path.read_text(encoding="utf-8")))
    for finding in findings:
        print(finding)
    print(f"Inventory: {len(paths)} tracked paths, {len(findings)} violations")
    return int(bool(findings))


if __name__ == "__main__":
    raise SystemExit(main())
