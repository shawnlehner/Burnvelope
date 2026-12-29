# Release

This note records the release path that the repository and GitHub currently show.

## From pull request to `main`

1. Open a pull request against `main`.
2. The `CI` workflow installs dependencies, builds the site, and runs the secret-lifecycle tests on the pull request and on pushes to `main`.
3. Merge the pull request into `main` after review.

The repository README describes a manual production deploy: `npm run build`, then `npx wrangler deploy`. `wrangler.toml` names the project `burnvelope` and binds the `SECRETS` KV namespace.

GitHub shows no Deployments records and no commit checks or statuses on recent `main` commits. Those GitHub records do not show an automatic production deploy after a push to `main`.

## Rollback

The repository does not document a rollback procedure. GitHub has no deployment history for this project, so a previous production deployment cannot be identified from GitHub alone.

If a bad change is already on `main`, revert it with a new pull request and merge that revert. Restoring an earlier live deployment, if the hosting provider keeps one, has to be done from that provider's deployment history.
