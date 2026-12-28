# Price Releases

A Price Release is a set of changes to Price Lists and Price Adjustments that is reviewed, published and undone as one. Use it whenever software or an agent prepares prices. Changing Price Lists directly affects live prices at once.

Check that the feature is on with `GET /api/v1/price-releases/availability`. While it is off, the other addresses answer 404.

## The steps

| Step | Request | Role |
|---|---|---|
| Create a draft | `POST /api/v1/price-releases` | Editor |
| Add or change a Price List | `PUT /api/v1/price-releases/{id}/price-lists` | Editor |
| Add or change a Price Adjustment | `PUT /api/v1/price-releases/{id}/discounts` | Editor |
| Import a Price File | `POST /api/v1/price-releases/{id}/import` | Editor |
| Check the changes and problems | `GET /api/v1/price-releases/{id}` | Viewer |
| Run the Price Tests | `GET /api/v1/price-releases/{releaseId}/price-tests` | Viewer |
| Hand it over for review | `POST /api/v1/price-releases/{id}/submit` | Editor |
| Accept differences | `POST /api/v1/price-releases/{releaseId}/price-tests/accept` | Manager |
| Approve | `POST /api/v1/price-releases/{id}/approve` | Manager |
| Publish | `POST /api/v1/price-releases/{id}/publish` | Manager |
| Undo | `POST /api/v1/price-releases/{id}/undo` | Manager |

Each Role includes the ones before it: Viewer, Editor, Manager, Administrator.

The MCP tools go up to submitting. Accepting differences, approving, publishing and undoing are for a person in Grula.

## Rules that are easy to miss

- **Saving replaces all terms.** If you send a Price List with only its EUR price, its other currencies end on the Effective Date. Get the current terms first with `GET /api/v1/price-releases/{id}/price-lists/{priceListId}`, change them, and send them all back. For Price Adjustments, use `GET /api/v1/price-releases/{id}/discounts/{discountId}`. The MCP tools do this for you: with them, what you leave out stays.
- **Two names for one ID.** The `driverId` in those answers goes back as `pricingPolicyDriverId` for Price Lists, and as `categoryDriverId` for Price Adjustments.
- **What a Price List applies to can't change.** End it and add a new one.
- **Every edit makes it a draft again**, also when it was in review or approved.
- **Submitting, approving and publishing need the `version`** from the release you read. If someone changed it since then, the request fails, so nobody approves something they haven't seen.
- **Problems with `isBlocking` must be solved first.** `OutOfDate` means that live prices changed since they were added; `POST /api/v1/price-releases/{id}/refresh` takes them over.
- **The Effective Date is a day in UTC**, today or later. Publishing can happen before it. The new prices can then be looked up at once for days from the Effective Date on.
- **A release holds at most 1000 changes.**

## Price Tests

A Price Test records a lookup and its Expected Price: the net unit price the lookup must return from a day on. Check that the feature is on with `GET /api/v1/price-tests/availability`. It needs Price Releases too. While it is off, the other addresses answer 404.

- **They hold up approving and publishing, not submitting.** While a difference has the status `Open`, both answer 400 with the code `PriceTestsFailing`. Either correct the release, or a Manager accepts the difference with a reason.
- **An acceptance covers exactly those days and prices.** Send `priceTestId`, `from`, `to`, `expectedNetPrice` and `proposedNetPrice` back as you read them, with the `version` of the release. If one of them changes later, the difference is open again.
- **A lookup without a price can't be accepted.** Its `proposedNetPrice` is null.
- **Publishing makes accepted prices the Expected Prices.** Undoing the release brings the earlier ones back.
- **`AlreadyFailing` only warns.** The live price is wrong too, and the release doesn't change it.
- **Changes made directly to live prices aren't held up.** `GET /api/v1/price-tests` runs all tests against the live prices of this moment.
- **Updating a Price Test replaces all its Expected Prices.** What it looks up can't change. Setting up Price Tests needs a Manager.

## Price Files

A Price File is UTF-8 text in CSV form, with up to 1000 rows. It has one column for each driver of the Price Lists, then `currency` and `amount`, and optionally `minPrice`, `maxPrice`, `minPercentOfBase`, `maxPercentOfBase` and `unitCost`. Several values of one driver are separated by `|`.

```csv
Product,Client,currency,amount
ABC,,EUR,100
ABC,ACME GmbH,EUR,95.50
```

Preview it with `POST /api/v1/price-releases/{id}/import/preview`. An import is all or nothing. Values that don't exist yet are refused unless you send `createDriverItems: true`. They are created when the release is published.
