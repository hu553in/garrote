.DEFAULT_GOAL := check

SHELL := /bin/bash -euo pipefail

BLOOD ?= $(shell command -v blood 2>/dev/null || printf '%s' "$$HOME/.blood/bin/blood")
RELEASE_IT := bunx --minimum-release-age 3d release-it
SHELL_FILES := install.sh bench/run.sh tests/e2e.sh

.PHONY: install-blood-deps
install-blood-deps:
	$(BLOOD) pkg fetch

.PHONY: install-site-deps
install-site-deps:
	bun ci --cwd site

.PHONY: install-deps
install-deps: install-blood-deps install-site-deps

.PHONY: sync
sync:
	bun --cwd site sync

.PHONY: lint
lint:
	bun fmt --check
	bun --cwd site sync:check
	bun --cwd site lint
	shfmt -d $(SHELL_FILES)
	shellcheck $(SHELL_FILES)

.PHONY: lint-fix
lint-fix:
	shfmt -w $(SHELL_FILES)
	bun fmt
	bun --cwd site lint:fix

.PHONY: check-blood
check-blood:
	$(BLOOD) check

.PHONY: check-site
check-site:
	bun --cwd site check:types
	bun --cwd site knip

.PHONY: check-vulns
check-vulns:
	bun --cwd site check:vulns

.PHONY: check-static
check-static: lint check-blood check-site
	lefthook validate
	actionlint

.PHONY: check-static-fix
check-static-fix: lint-fix
	$(MAKE) check-static

.PHONY: test-blood
test-blood:
	$(BLOOD) test

.PHONY: test-site
test-site:
	bun --cwd site run test --coverage

.PHONY: test
test: test-blood test-site

.PHONY: build-blood
build-blood:
	BLOOD_CPU=generic $(BLOOD) build garrote.main --release -o ./garrote

.PHONY: build-site
build-site:
	bun --cwd site run build

.PHONY: build
build: build-blood build-site

.PHONY: test-e2e
test-e2e: build-blood
	./tests/e2e.sh ./garrote

.PHONY: check
check: check-static check-vulns test build-site test-e2e

.PHONY: check-fix
check-fix: lint-fix
	$(MAKE) check

.PHONY: bench
bench:
	./bench/run.sh

.PHONY: release-patch
release-patch:
	$(RELEASE_IT) patch

.PHONY: release-minor
release-minor:
	$(RELEASE_IT) minor

.PHONY: release-major
release-major:
	$(RELEASE_IT) major
