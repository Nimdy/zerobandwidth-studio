# Releases

- [v0.1.1](v0.1.1.md) (2026-12-16): security update for Next.js, and clip effects at the clip's own size.
- [v0.1.0](v0.1.0.md) (2026-12-13): the first source release.

ZeroBandwidth Studio is released as **versioned source releases** (`vMAJOR.MINOR.PATCH`, [Semantic
Versioning](https://semver.org/)). Install a release tag, never an arbitrary commit.

- **MAJOR:** a change that needs action beyond the upgrade command, such as a database change that cannot be rolled
  back automatically, a new required model or a dropped host.
- **MINOR:** new capabilities, compatible with the previous release.
- **PATCH:** fixes.

Each release is built from one approved source snapshot, checked before publication, and arrives here as an ordinary
reviewed change, so this repository's history, issues and discussions stay intact. Each release has:
- a file here, `vX.Y.Z.md`, written from the template below;
- an entry in the [changelog](../../CHANGELOG.md);
- a GitHub release with the tag.

```markdown
# ZeroBandwidth Studio vX.Y.Z (YYYY-MM-DD)

## Highlights
One short paragraph per user-visible change.

## Installing or upgrading
- From scratch: docs/INSTALL.md.
- Upgrading: `scripts/deploy-dgx.sh vX.Y.Z` (docs/guide/UPGRADING.md). Whether dependencies, models or the database
  change, and the rollback.

## Model changes
New, changed or removed model files, with their exact versions. Gated repositories need their terms accepted.

## Fixed
Issue references (#N).

## Security
Fixed vulnerabilities, with credit unless the reporter asked otherwise.

## Known limitations
What does not work yet, on which host.

## Verification
The source commit and tree of this release, and the checks it passed before publication.
```
