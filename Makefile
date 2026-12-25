.DEFAULT_GOAL := check

SHELL := /bin/bash -euo pipefail

BLOOD ?= $(shell command -v blood 2>/dev/null || printf '%s' "$$HOME/.blood/bin/blood")
C_COMPILER ?= clang
CLANG_FORMAT ?= clang-format
CPPCHECK ?= cppcheck
RELEASE_IT := bunx --minimum-release-age 3d release-it
SHELL_FILES := install.sh
C_FORMAT_FILES := c/posix_signal.c c/macos_proc.c tests/fixtures/sleeper.c
C_CHECK_FILES := c/posix_signal.c tests/fixtures/sleeper.c
C_FLAGS := -std=c11 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wdouble-promotion -Wformat=2 -Wundef \
	-Wstrict-prototypes -Wold-style-definition -Wnull-dereference -Wcast-qual -Wwrite-strings \
	-Wimplicit-fallthrough -Wvla -Werror
C_ANALYZE_FLAGS := -Xanalyzer -analyzer-werror -Xanalyzer -analyzer-output=text \
	-Xanalyzer -analyzer-checker=core,unix,deadcode,security,nullability,optin.portability.UnixAPI,optin.core.EnumCastOutOfRange \
	-Xanalyzer -analyzer-disable-checker=security.insecureAPI.bzero \
	-Xanalyzer -analyzer-disable-checker=security.insecureAPI.DeprecatedOrUnsafeBufferHandling
ifeq ($(shell uname -s),Darwin)
C_CHECK_FILES += c/macos_proc.c
endif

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
	bun lint --no-script --max-warnings 0 tests bench
	bun --cwd site sync:check
	bun --cwd site lint
	$(CLANG_FORMAT) --dry-run --Werror $(C_FORMAT_FILES)
	shfmt -d $(SHELL_FILES)
	shellcheck $(SHELL_FILES)

.PHONY: lint-fix
lint-fix:
	shfmt -w $(SHELL_FILES)
	$(CLANG_FORMAT) -i $(C_FORMAT_FILES)
	bun lint --no-script --max-warnings 0 --fix tests bench
	bun fmt
	bun --cwd site lint:fix

.PHONY: check-blood
check-blood:
	$(BLOOD) check
	$(BLOOD) lint --dead src

.PHONY: check-c
check-c:
	$(C_COMPILER) $(C_FLAGS) -fsyntax-only $(C_CHECK_FILES)
	@tmpdir="$$(mktemp -d "$${TMPDIR:-/tmp}/garrote-analyze.XXXXXX")"; \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	for f in $(C_CHECK_FILES); do \
		$(C_COMPILER) --analyze $(C_ANALYZE_FLAGS) $(C_FLAGS) -o "$$tmpdir/$$(basename "$$f").plist" "$$f"; \
	done
	$(CPPCHECK) --enable=warning,style,performance,portability --check-level=exhaustive --error-exitcode=1 --std=c11 --suppress=missingIncludeSystem $(C_CHECK_FILES)

.PHONY: check-scripts
check-scripts:
	bun check

.PHONY: check-site
check-site:
	bun --cwd site check:types
	bun --cwd site knip

.PHONY: check-vulns
check-vulns:
	bun --cwd site check:vulns

.PHONY: check-static
check-static: lint check-blood check-c check-scripts check-site
	lefthook validate
	actionlint

.PHONY: check-static-fix
check-static-fix: lint-fix
	$(MAKE) check-static

.PHONY: test-blood
test-blood:
	$(BLOOD) test
	$(BLOOD) test --guard
	$(BLOOD) test --guard=underflow
	$(BLOOD) test --asan
	$(BLOOD) test --ubsan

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
	bun tests/e2e.ts ./garrote
	@tmpdir="$$(mktemp -d "$${TMPDIR:-/tmp}/garrote-e2e-san.XXXXXX")"; \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	$(BLOOD) build garrote.main --asan -o "$$tmpdir/garrote-asan"; \
	bun tests/e2e.ts "$$tmpdir/garrote-asan"; \
	$(BLOOD) build garrote.main --ubsan -o "$$tmpdir/garrote-ubsan"; \
	bun tests/e2e.ts "$$tmpdir/garrote-ubsan"

.PHONY: check
check: check-static check-vulns test build-site test-e2e

.PHONY: check-fix
check-fix: lint-fix
	$(MAKE) check

.PHONY: bench
bench:
	bun bench/run.ts

.PHONY: clean
clean:
	rm -rf ./garrote dist

.PHONY: release-patch
release-patch:
	$(RELEASE_IT) patch

.PHONY: release-minor
release-minor:
	$(RELEASE_IT) minor

.PHONY: release-major
release-major:
	$(RELEASE_IT) major
