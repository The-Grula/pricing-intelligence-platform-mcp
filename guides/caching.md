# Caching prices

## The rule

A price that you looked up for a Pricing Date holds until one of these happens:

- the Pricing Version of the Environment goes above the one that came with the price
- that Pricing Date is over

So the cache key needs everything you sent: Environment, driver values, currency, Pricing Date and, if you send it, quantity. Store the `pricingVersion` from the response next to the price.

Don't work out prices for other quantities from `customerDeal.quantityBreaks`. It is for display only, because another Customer Deal may apply there.

## Pricing Version

Every price in a lookup response carries `pricingVersion`. You can also read the current one with `GET /api/v1/pricing-version`. It only goes up, and it may skip numbers, so compare with "higher than" and never expect the next number.

If it is higher than the one you stored, drop the cached prices and look them up again when you need them. Nothing says which single prices changed.

A price that starts or ends because its period begins or ends doesn't change the Pricing Version. That is why the Pricing Date belongs in the key.

## Webhooks

A webhook tells you about a new Pricing Version, so you don't have to poll. An Administrator registers an address with `POST /api/v1/webhook-endpoints`. It must be a public https address, and an Environment can have up to 5. The response contains a `secret` that starts with `whsec_`. It is shown only once, so store it safely. `POST /api/v1/webhook-endpoints/{id}/test` sends a test notification.

Grula sends a POST with this body:

```json
{
  "id": "5f0c7a52-0c1f-4f0e-9a43-0d7a4f2b8f11",
  "type": "pricing.changed",
  "createdAt": "2027-01-01T08:00:00Z",
  "environmentId": "11111111-1111-4111-8111-111111111111",
  "pricingVersion": 42,
  "kinds": ["pricingPolicies"],
  "affectedFrom": null,
  "affectedTo": null
}
```

It never contains prices. `null` in `affectedFrom` and `affectedTo` means every date. A test has the type `webhook.test`.

### Check the signature

1. Read the raw body as text, before anything parses it.
2. Take `Grula-Webhook-Timestamp` (Unix seconds). Refuse it if it is more than 5 minutes off.
3. Compute the HMAC-SHA256 of `<timestamp>.<raw body>`, with the whole secret, including `whsec_`, as the key in UTF-8. Write it as lowercase hex with `v1=` in front.
4. Compare it in constant time with `Grula-Webhook-Signature`. That header can hold several signatures separated by spaces; one match is enough.

### Handle it

- Answer with a 2xx status within 10 seconds, and do slow work afterwards. Other answers are repeated for 24 hours, with growing pauses.
- A notification can arrive more than once and out of order. Ignore an `id` you have seen, and keep the highest `pricingVersion`.
- Changes are collected. A notification comes about a minute after the last change, and at most 5 minutes after the first.
- Webhooks can be missed, for example while your system is down. Also compare the Pricing Version when you start and from time to time.
