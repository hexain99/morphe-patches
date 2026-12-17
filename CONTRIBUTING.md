# Contributing

## Describe user-facing changes with a change fragment

Releases are built from change fragments: small YAML files in `.changes/unreleased`
that you commit alongside your change. Each fragment becomes one line of the release
notes, and its kind decides the next version.

Install [Changie](https://changie.dev/guide/installation/), then run this from the
repository root and answer the prompts:

```sh
changie new
```

Or pass everything at once:

```sh
changie new --kind fix --body '**NewX:** Load accounts when the composer account switcher opens'
```

| Kind | Release notes section | Version bump |
| --- | --- | --- |
| `breaking` | ⚠ BREAKING CHANGES | major |
| `feature` | ✨ New Features | minor |
| `improvement` | 🔧 Improvements | patch |
| `fix` | 🐛 Bug Fixes | patch |
| `app-support` | 🚀 Updated App Support | patch |

Start the body with the app the change affects, such as `**NewX:**`, and write it for
people using the patches. A change users won't notice, such as a refactor or a CI fix,
needs no fragment. Edit or delete a fragment file directly if you need to.

## How releases happen

Only `main` releases. Fragments stay pending in `.changes/unreleased` on `dev` (CI
checks that they are valid) until `dev` is merged into `main`. When fragments are
pending, that merge publishes a release: it adds them to `CHANGELOG.md` as one
version, deletes them, and merges `main` back into `dev`.

Preview the next version and its notes with `changie next auto` and
`changie batch auto --dry-run`.
