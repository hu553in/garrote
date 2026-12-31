# Contributing

Use English for issues, pull requests, and documentation. Report vulnerabilities
[privately](SECURITY.md).

## Before you write code

Open an [issue](https://github.com/hu553in/garrote/issues/new) to discuss a new feature or a change
to how Garrote selects or stops processes. Small fixes and documentation changes can go straight to
a pull request.

## Pull requests

- Keep each pull request focused. Use a Conventional Commit title such as
  `fix: preserve the exit code after a timeout`.
- For a bug fix, include a test that reproduces the failure. Use disposable processes you own for
  tests that send signals.
- Follow the [development setup](README.md#development) and run `make check`. Tell us which OS and
  architecture you tested on and what you couldn't verify.
- AI-assisted contributions are welcome. Have your agent follow [AGENTS.md](AGENTS.md) and review
  the entire diff yourself.
