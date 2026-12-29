# Release

## From pull request to live

1. Open a pull request against `main`.
2. The `CI` workflow installs dependencies, builds the site, and runs the repository tests on the pull request and on pushes to `main`.
3. Cloudflare Pages builds a preview for the pull request.
4. Merge the pull request into `main` after review.

Merging to `main` builds and publishes to https://www.burnvelope.com/ automatically in about a minute. Do not deploy by hand with `npx wrangler deploy`.

Pull request previews have no secret storage. Creating and opening secrets works in the tests and on the live site. Use previews for pages and wording.

## Rate limiting

Cloudflare Pages does not offer a rate limiting binding, so request limits are a zone dashboard setting rather than application code. The Free plan includes one rate limiting rule at no extra cost.

On the `burnvelope.com` zone, open **Security rules** → **Create rule** → **Rate limiting rules** and use:

- Name: `Limit secret creation`
- Expression: `(http.request.uri.path eq "/api/secrets")`
- Characteristic: IP
- Rate: 40 requests per 10 seconds
- Action: Block
- Duration: 10 seconds

That limit is high enough for people who share an office or household IP, and it still caps automated create traffic. Opening uses `/api/secrets/:id`, so a second rule needs a Pro plan or higher. Cloudflare processes the visitor IP for this rule at the edge. The application does not store or log IP addresses.

## Rollback

Cloudflare Pages can restore a previous production deployment from the project's Deployments page. Preview deployments are not rollback targets. See [Cloudflare Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/).

If a bad change is already on `main`, a revert pull request can also be opened and merged. After that merge, confirm the resulting Cloudflare Pages check on `main`.
