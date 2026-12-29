# Release

## From pull request to live

1. Open a pull request against `main`.
2. The `CI` workflow installs dependencies, builds the site, and runs the repository tests on the pull request and on pushes to `main`.
3. Cloudflare Pages builds a preview for the pull request.
4. Merge the pull request into `main` after review.

Merging to `main` builds and publishes to https://www.burnvelope.com/ automatically in about a minute. Do not deploy by hand with `npx wrangler deploy`.

Pull request previews have no secret storage. Creating and opening secrets works in the tests and on the live site. Use previews for pages and wording.

## Rate limiting

On the `burnvelope.com` zone, open **Security rules** → **Create rule** → **Rate limiting rules** and use:

- Name: `Limit secret API requests`
- Expression: `(starts_with(http.request.uri.path, "/api/secrets"))`
- Characteristic: IP
- Rate: 15 requests per 10 seconds
- Action: Block
- Duration: 10 seconds

## Rollback

Cloudflare Pages can restore a previous production deployment from the project's Deployments page. Preview deployments are not rollback targets. See [Cloudflare Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/).

If a bad change is already on `main`, a revert pull request can also be opened and merged. After that merge, confirm the resulting Cloudflare Pages check on `main`.
