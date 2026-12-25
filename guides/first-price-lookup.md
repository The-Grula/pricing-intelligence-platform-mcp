# First price lookup

## What you need

- **Address:** `https://api.grula.net`. Always use https.
- **Personal Access Token:** a person creates it in Grula under Settings. Send it as `Authorization: Bearer <token>`. It acts as that User and has their Role; for price lookups, Viewer is enough. Keep it in a secret store or an environment variable, never in code. If the User leaves the Organization, the token stops working there, so use one that doesn't belong to a person who might.
- **Environment ID:** each Environment is a separate pricing setup. Make the ID a setting, so that tests can use another one than production.

## One price

`POST /api/v1/price`

```json
{
  "environmentId": "11111111-1111-4111-8111-111111111111",
  "priceDrivers": [
    { "name": "Product", "value": "ABC" },
    { "name": "Client", "value": "ACME GmbH" }
  ],
  "currencyThreeLetterCode": "EUR",
  "pricingDate": "2027-01-15T00:00:00Z",
  "quantity": 100
}
```

- `priceDrivers` needs at least one driver, each name at most once, and no blank names or values. Leave out a driver you have no value for.
- `pricingDate` is the Pricing Date. `null` means now. For an order, send its date, so that you get the price of that day.
- `quantity` is optional and must be above 0. It only matters for Customer Deals with Quantity Breaks. The price is always per unit.

The response, shortened:

```json
{
  "amount": { "amount": 95.0, "currencyThreeLetterCode": "EUR" },
  "priceComponents": [],
  "customerDeal": null,
  "pricingVersion": 42
}
```

`amount` is the net unit price, after Price Adjustments and guardrails. `priceComponents` shows how it came about.

## Many prices

`POST /api/v1/prices` takes `environmentId` and up to 100 `priceRequests`, each with the same fields as above. The answer is a list in the same order. Use it instead of many single requests. One invalid entry fails the whole request.

## No price is not an error

If no price is found, the API answers 200 and `amount` is `null`. In a list, a whole entry can also be `null`. Decide what your application does then, such as asking a person. Never treat it as a price of zero.

## How a price is found

1. A Customer Deal that matches replaces everything below.
2. A Price List matches if the lookup contains one of its values for each of its drivers. If several match, the one with the most drivers wins.
3. If the winning Price List has no price in that currency on that day, there is usually no price. Grula doesn't fall back to a more general Price List, except from one that a Price Release created or ended.
4. Price Adjustments that match are applied in the order of their categories.
5. Guardrails keep the result within limits.

## Typical mistakes

- **A misspelt or unknown value causes no error.** `"Client": "ACME Gmbh."` can still return a price, but without that client's discount. Send exactly the values that Grula has, and compare them when you sync master data.
- **Drivers have to be named as in Grula.** Names that nothing uses are ignored without a message.
- **Leaving out a driver** can remove the only matching Price List, or a discount.

With these tools, `find_driver_values` lists the valid names and values, `look_up_prices` with `explain` shows the steps behind a price, and `list_lookups_without_price` shows what your integration asked for in vain. Every lookup is recorded in the Organization's analytics.
