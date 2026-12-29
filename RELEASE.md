# Release

This note records the release path shown by the repository, GitHub checks, and Cloudflare Pages comments.

## From pull request to live

1. Open a pull request against `main`.
2. The `CI` workflow installs dependencies, builds the site, and runs the repository tests on the pull request and on pushes to `main`.
3. Cloudflare Pages builds the pull request and posts a preview deployment comment from `cloudflare-workers-and-pages[bot]`.
4. Merge the pull request into `main` after review.

Recent merges to `main` (`40d3361`, `8d4a0cc`, and `2371f64`) each produced a successful `Cloudflare Pages` check titled `Deployed successfully`. Pull request builds include a branch preview URL. The `main` checks list a `pages.dev` deployment URL and do not include a branch preview URL.

The repository README also describes a manual deploy with `npm run build` and `npx wrangler deploy`. `wrangler.toml` names the project `burnvelope` and binds the `SECRETS` KV namespace.

GitHub Deployments records for this repository are empty. Production alias updates are not listed in the GitHub check output.

## Rollback

Cloudflare Pages can restore a previous production deployment from the project's Deployments page. Preview deployments are not rollback targets. See [Cloudflare Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/).

If a bad change is already on `main`, a revert pull request can also be opened and merged. After that merge, confirm the resulting Cloudflare Pages check on `main`.
