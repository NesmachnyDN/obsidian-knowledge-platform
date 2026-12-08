.DEFAULT_GOAL := accept
SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c
PY := uv run --locked

.PHONY: setup quick accept secrets lint typecheck clones test format
setup:
	uv sync --locked --python 3.12
	npm ci --ignore-scripts --no-audit --no-fund
	git config core.hooksPath .githooks

secrets:
	@$(PY) python -c 'import json,subprocess; r=subprocess.run(["detect-secrets","scan","--no-verify","--disable-plugin","Base64HighEntropyString","--disable-plugin","HexHighEntropyString","--disable-plugin","KeywordDetector"],check=True,capture_output=True,text=True); n=sum(len(v) for v in json.loads(r.stdout)["results"].values()); print("Credential-pattern findings:",n); raise SystemExit(bool(n))'

lint:
	$(PY) ruff check .
	$(PY) ruff format --check .
	./node_modules/.bin/prettier --check .
	@if git ls-files '*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.jsx' '*.mjs' '*.cjs' | grep -c . >/dev/null; then ./node_modules/.bin/oxlint --deny-warnings --report-unused-disable-directives .; else echo "No JS/TS source: lint not applicable"; fi

typecheck:
	$(PY) mypy .
	@if git ls-files '*.ts' '*.tsx' '*.mts' '*.cts' | grep -c . >/dev/null; then ./node_modules/.bin/tsc --noEmit; else echo "No TS source: typecheck not applicable"; fi

clones:
	./node_modules/.bin/jscpd --threshold 0 --min-lines 8 --min-tokens 70 --format python,javascript,typescript --ignore '**/node_modules/**,**/.venv/**,**/.git/**,**/.mypy_cache/**,**/.ruff_cache/**,**/coverage/**' .

quick: secrets
	$(PY) python scripts/quality.py
	git diff --check
	git diff --cached --check
	$(MAKE) lint typecheck clones

test:
	$(PY) coverage run --branch -m unittest discover -s tests -p 'test_*.py'
	$(PY) coverage report --fail-under=85
	@if git ls-files 'tests/*.test.ts' 'tests/*.test.js' 'tests/*.test.mts' 'tests/*.test.mjs' | grep -c . >/dev/null; then node --experimental-strip-types --test --experimental-test-coverage --test-coverage-lines=85 --test-coverage-functions=85 --test-coverage-branches=75; else echo "No JS/TS product tests: runtime acceptance not applicable"; fi

accept: quick test

format:
	$(PY) ruff format .
	./node_modules/.bin/prettier --write .
