# Contributing

## Describe user-facing changes with a change fragment

Releases are built from change fragments: small YAML files in `.changes/unreleased`
that you commit alongside your change. Each fragment becomes one line of the release
notes, under the section its kind names.

Install [Changie](https://changie.dev/guide/installation/), then run this from the
repository root and answer the prompts:

```sh
changie new
```

Or pass everything at once:

```sh
changie new --kind fix --body '**NewX:** Load accounts when the composer account switcher opens'
```

| Kind | Release notes section |
| --- | --- |
| `breaking` | ⚠ BREAKING CHANGES |
| `feature` | ✨ New Features |
| `improvement` | 🔧 Improvements |
| `fix` | 🐛 Bug Fixes |
| `app-support` | 🚀 Updated App Support |

Start the body with the app the change affects, such as `**NewX:**`, and write it for
people using the patches. A change users won't notice, such as a refactor or a CI fix,
needs no fragment. Edit or delete a fragment file directly if you need to.

## How releases happen

Only `main` releases. Fragments stay pending in `.changes/unreleased` on `dev` (CI
checks that they are valid) until `dev` is merged into `main`. When fragments are
pending, that merge publishes a release: it adds them to `CHANGELOG.md` as one
version, deletes them, and merges `main` back into `dev`.

Versions follow [CalVer](https://calver.org/) as `YYYY.MM.MICRO` in UTC: the year, the
month without a leading zero, and a counter that starts at 0 each month, such as
`v2026.12.0`, `v2026.12.1`, then `v2027.1.0`. The pending release notes appear in the
log of every Release workflow run. To preview them locally, run
`changie batch v2026.12.0 --dry-run` with any version.
