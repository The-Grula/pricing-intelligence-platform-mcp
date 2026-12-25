# Errors and retries

An error has a JSON body in the problem details format, with `status`, `title` and usually `detail`. Validation errors can list the fields in `errors`. Price Releases add a stable `code`, such as `NothingChanged` or `HasProblems`. Decide by status and `code`, never by the text.

| Status | Meaning | What to do |
|---|---|---|
| 400 | Invalid request, or a rule forbids it | Correct it. Don't retry |
| 401 | Token missing, wrong, expired or revoked | Alert a person. Don't retry |
| 403 | The User isn't a member, or the Role doesn't allow it | Alert a person |
| 404 | Not found, not yours, or the feature is off | Check the ID and Environment |
| 409 | Someone changed it in the meantime, or the same request is still running | Get it again, look at the change, then decide |
| 429 | The Organization sent too many requests | Wait as long as `Retry-After` says |
| 500 | Unexpected error | Report it if it stays |
| 502, 503, 504 | Temporary | Retry with growing pauses |

A lookup that finds no price is not an error. It answers 200 with `amount: null`.

## Retry safely

- **Reads and price lookups** can always be repeated. A repeated lookup counts again in the analytics.
- **Most changes** take an `X-Idempotency-Key` header with a UUID. Create a new one for each change, and send the same one when you repeat that change after a timeout or a 5xx. Grula then answers with the first result instead of making the change twice. Never reuse a key for another change, because you would get the old answer and nothing would happen.

`describe_api_operation` shows which operations take the header. A few don't, such as creating a Price List directly. If one of those fails halfway, check whether the change was made before you repeat it.

## Update without overwriting others

Items have a `version`. Get the item, change it, and send that `version` back. If someone changed it meanwhile, you get 409. An update replaces the whole item, so also send the fields you don't want to change.

## Rate limits

They count per Organization, not per token, so all integrations share them. Look up to 100 prices in one request with `POST /api/v1/prices`, cache prices, and don't hard-code a limit.

## Lists

Lists take `pageIndex` and `itemsPerPage` (at most 100) and answer with `items`, `total` and `hasNextPage`. Pages start at 1. The addresses under `/api/v1/analytics/price-lookups` start at 0.

## Several Organizations

If the User belongs to several Organizations, send `X-Organization-Id` with requests that have no `environmentId`. Otherwise the API may answer 400.
