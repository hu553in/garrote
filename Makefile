.DEFAULT_GOAL := check

SHELL := /bin/bash -euo pipefail

BLOOD ?= blood
RELEASE_IT := bunx --minimum-release-age 3d release-it
C_FLAGS := -std=c11 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wdouble-promotion -Wformat=2 -Wundef \
	-Wstrict-prototypes -Wold-style-definition -Wnull-dereference -Wcast-qual -Wwrite-strings \
	-Wimplicit-fallthrough -Wvla -Werror
C_ANALYZE_FLAGS := -Xanalyzer -analyzer-werror -Xanalyzer -analyzer-output=text \
	-Xanalyzer -analyzer-checker=core,unix,deadcode,security,nullability,optin.portability.UnixAPI,optin.core.EnumCastOutOfRange \
	-Xanalyzer -analyzer-disable-checker=security.insecureAPI.DeprecatedOrUnsafeBufferHandling

SHELL_FILES := git grep -z --untracked -Il '' -- '*.sh' '*.bash' scripts/musl-clang ':!site/src/data/install.sh'
C_FILES := git grep -z --untracked -Il '' -- '*.c' '*.h'
C_SOURCES := git grep -z --untracked -Il '' -- '*.c'
ifneq ($(shell uname -s),Darwin)
C_SOURCES += ':!c/macos_proc.c'
endif

.PHONY: install-blood-deps
install-blood-deps:
	"$(BLOOD)" pkg fetch

.PHONY: install-site-deps
install-site-deps:
	bun ci --cwd site

.PHONY: require-site-deps
require-site-deps:
	@test -d site/node_modules/@types/bun || { echo "error: missing site/node_modules/@types/bun. Run 'make install-site-deps' first" >&2; exit 1; }

.PHONY: install-deps
install-deps: install-blood-deps install-site-deps

.PHONY: lint
lint: require-site-deps
	bun fmt --check
	bun lint --no-script --max-warnings 0 scripts tests bench
	bun --cwd site sync:check
	bun --cwd site lint
	$(C_FILES) | xargs -0 -r clang-format --dry-run --Werror --
	$(SHELL_FILES) | xargs -0 -r shfmt -d --
	$(SHELL_FILES) | xargs -0 -r shellcheck --

.PHONY: lint-fix
lint-fix: require-site-deps
	bun lint --no-script --max-warnings 0 --fix scripts tests bench
	bun fmt
	bun --cwd site lint:fix
	$(C_FILES) | xargs -0 -r clang-format -i --
	$(SHELL_FILES) | xargs -0 -r shfmt -w --
	bun --cwd site sync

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
	@tidy_flags=($(C_FLAGS) -resource-dir "$$(clang -print-resource-dir)"); \
	if [ "$$(uname -s)" = Darwin ]; then \
		tidy_flags+=(-isysroot "$$(xcrun --show-sdk-path)"); \
	fi; \
	$(C_SOURCES) | while IFS= read -r -d '' file; do \
		clang $(C_FLAGS) -fsyntax-only "./$$file"; \
		clang --analyze $(C_ANALYZE_FLAGS) $(C_FLAGS) -o - "./$$file"; \
		clang-tidy "./$$file" -- "$${tidy_flags[@]}"; \
	done; \
	$(C_SOURCES) | xargs -0 -r cppcheck --enable=warning,style,performance,portability --check-level=exhaustive --error-exitcode=1 --std=c11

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
test-site: require-site-deps
	bun --cwd site run test --coverage

.PHONY: test
test: test-blood test-site

BLOOD_BUILD_FLAGS := --release --opt=z --lto=full
ifeq ($(MUSL),1)
BLOOD_BUILD_ENV := GARROTE_MUSL_CC="$(or $(BLOOD_CC),clang)" BLOOD_CC="$(CURDIR)/scripts/musl-clang"
BLOOD_BUILD_FLAGS += --target $(shell uname -m)-unknown-linux-musl
endif

.PHONY: build-blood
build-blood:
	BLOOD_CPU=generic $(BLOOD_BUILD_ENV) "$(BLOOD)" build garrote.main $(BLOOD_BUILD_FLAGS) -o ./garrote

.PHONY: build-site
build-site: require-site-deps
	bun --cwd site run build

.PHONY: build
build: build-blood build-site

.PHONY: test-e2e
test-e2e: build-blood
	@tmpdir="$$(mktemp -d "$${TMPDIR:-/tmp}/garrote-e2e-san.XXXXXX")"; \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	clang -O0 tests/fixtures/sleeper.c -o "$$tmpdir/sleeper"; \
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
	rm -rf ./garrote site/.cloudflare site/.tanstack site/public/tailwind-license.txt

.PHONY: release-patch
release-patch:
	$(RELEASE_IT) patch

.PHONY: release-minor
release-minor:
	$(RELEASE_IT) minor

.PHONY: release-major
release-major:
	$(RELEASE_IT) major
