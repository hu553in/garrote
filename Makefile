.DEFAULT_GOAL := check

SHELL := /bin/bash -euo pipefail

BLOOD ?= $(shell command -v blood 2>/dev/null || printf '%s' "$$HOME/.blood/bin/blood")
C_COMPILER ?= clang
CLANG_FORMAT ?= clang-format
CPPCHECK ?= cppcheck
RELEASE_IT := bunx --minimum-release-age 3d release-it
SHELL_FILES := install.sh assets/demo.sh scripts/musl-clang
C_FORMAT_FILES := c/macos_proc.c tests/fixtures/sleeper.c
C_CHECK_FILES := tests/fixtures/sleeper.c
C_FLAGS := -std=c11 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wdouble-promotion -Wformat=2 -Wundef \
	-Wstrict-prototypes -Wold-style-definition -Wnull-dereference -Wcast-qual -Wwrite-strings \
	-Wimplicit-fallthrough -Wvla -Werror
C_ANALYZE_FLAGS := -Xanalyzer -analyzer-werror -Xanalyzer -analyzer-output=text \
	-Xanalyzer -analyzer-checker=core,unix,deadcode,security,nullability,optin.portability.UnixAPI,optin.core.EnumCastOutOfRange \
	-Xanalyzer -analyzer-disable-checker=security.insecureAPI.DeprecatedOrUnsafeBufferHandling
ifeq ($(shell uname -s),Darwin)
C_CHECK_FILES += c/macos_proc.c
endif

.PHONY: install-blood-deps
install-blood-deps:
	"$(BLOOD)" pkg fetch

.PHONY: install-site-deps
install-site-deps:
	bun ci --cwd site

.PHONY: require-site-deps
require-site-deps:
	@test -d site/node_modules/@types/bun || { echo "error: missing site/node_modules/@types/bun — run 'make install-site-deps' first" >&2; exit 1; }

.PHONY: install-deps
install-deps: install-blood-deps install-site-deps

.PHONY: sync
sync:
	bun --cwd site sync

.PHONY: lint
lint: require-site-deps
	bun fmt --check
	bun lint --no-script --max-warnings 0 scripts tests bench
	bun --cwd site sync:check
	bun --cwd site lint
	$(CLANG_FORMAT) --dry-run --Werror $(C_FORMAT_FILES)
	shfmt -d $(SHELL_FILES)
	shellcheck $(SHELL_FILES)

.PHONY: lint-fix
lint-fix: require-site-deps
	bun lint --no-script --max-warnings 0 --fix scripts tests bench
	bun fmt
	bun --cwd site lint:fix
	$(CLANG_FORMAT) -i $(C_FORMAT_FILES)
	shfmt -w $(SHELL_FILES)
	$(MAKE) sync

.PHONY: check-blood
check-blood:
	"$(BLOOD)" check
	"$(BLOOD)" lint --dead src | awk '{ print } / advice lint\[/ { found = 1 } END { exit found }'
	@version="$$(awk -F'"' '/^[[:space:]]*toolchain:/ { print $$2; exit }' package.blood)"; \
	newline=$$'\n'; \
	notice="$$newline$$(cat NOTICE)$$newline"; \
	for file in "$$HOME/.blood/toolchains/v$$version"/{LICENSE,UNICODE-LICENSE.txt}; do \
		text="$$(cat "$$file")"; \
		if [[ ! $$text =~ [^[:space:]] || $$notice != *"$$newline$$text$$newline"* ]]; then \
			echo "error: update NOTICE from $$file" >&2; \
			exit 1; \
		fi; \
	done

.PHONY: check-c
check-c:
	$(C_COMPILER) $(C_FLAGS) -fsyntax-only $(C_CHECK_FILES)
	@tmpdir="$$(mktemp -d "$${TMPDIR:-/tmp}/garrote-analyze.XXXXXX")"; \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	for f in $(C_CHECK_FILES); do \
		$(C_COMPILER) --analyze $(C_ANALYZE_FLAGS) $(C_FLAGS) -o "$$tmpdir/$$(basename "$$f").plist" "$$f"; \
	done
	$(CPPCHECK) --enable=warning,style,performance,portability --check-level=exhaustive --error-exitcode=1 --std=c11 $(C_CHECK_FILES)

.PHONY: check-scripts
check-scripts: require-site-deps
	bun check

.PHONY: check-site
check-site: require-site-deps
	bun --cwd site check
	bun --cwd site knip

.PHONY: check-meta
check-meta:
	lefthook validate
	actionlint

.PHONY: check-vulns
check-vulns:
	bun --cwd site check:vulns

.PHONY: check-static
check-static: lint check-scripts check-blood check-c check-site check-meta

.PHONY: check-static-fix
check-static-fix: lint-fix
	$(MAKE) check-static

.PHONY: test-blood
test-blood:
	"$(BLOOD)" test
	"$(BLOOD)" test --guard
	"$(BLOOD)" test --guard=underflow
	"$(BLOOD)" test --asan
	"$(BLOOD)" test --ubsan

.PHONY: test-site
test-site:
	bun --cwd site run test --coverage

.PHONY: test
test: test-blood test-site

BLOOD_BUILD_FLAGS := --release --opt=z --lto=full
ifeq ($(MUSL),1)
BLOOD_BUILD_ENV := GARROTE_MUSL_CC="$(or $(BLOOD_CC),$(C_COMPILER))" BLOOD_CC="$(CURDIR)/scripts/musl-clang"
BLOOD_BUILD_FLAGS += --target $(shell uname -m)-unknown-linux-musl
endif

.PHONY: build-blood
build-blood:
	BLOOD_CPU=generic $(BLOOD_BUILD_ENV) "$(BLOOD)" build garrote.main $(BLOOD_BUILD_FLAGS) -o ./garrote

.PHONY: build-site
build-site:
	bun --cwd site run build

.PHONY: build
build: build-blood build-site

.PHONY: test-e2e
test-e2e: build-blood
	@tmpdir="$$(mktemp -d "$${TMPDIR:-/tmp}/garrote-e2e-san.XXXXXX")"; \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	$(C_COMPILER) -O0 tests/fixtures/sleeper.c -o "$$tmpdir/sleeper"; \
	export GARROTE_SLEEPER_BIN="$$tmpdir/sleeper"; \
	GARROTE_BIN=./garrote bun test ./tests/e2e.ts; \
	for san in asan ubsan; do \
		"$(BLOOD)" build garrote.main "--$$san" -o "$$tmpdir/garrote-$$san"; \
		GARROTE_BIN="$$tmpdir/garrote-$$san" bun test ./tests/e2e.ts; \
	done

.PHONY: check
check: check-static check-vulns test test-e2e
	$(MAKE) build-site

.PHONY: check-fix
check-fix: lint-fix
	$(MAKE) check

.PHONY: bench
bench:
	BLOOD="$(BLOOD)" bun bench/run.ts

.PHONY: demo
demo:
	bash assets/demo.sh

.PHONY: clean
clean:
	rm -rf ./garrote site/.cloudflare/output

.PHONY: release-patch
release-patch:
	$(RELEASE_IT) patch

.PHONY: release-minor
release-minor:
	$(RELEASE_IT) minor

.PHONY: release-major
release-major:
	$(RELEASE_IT) major
