# Sales checks

Grula compares the price of each order and invoice line with the price that was agreed for that customer on that day. It shows differences as Discrepancy Cases, for people to decide. It never changes an order or invoice.

Send the lines from your shop or ERP. For Odoo and Business Central, the [ERP connector](https://github.com/The-Grula/pricing-intelligence-platform-connectors) does it without code. The feature has to be switched on for the Organization. Until then, the API answers 404, and `GET /api/v1/sales-checks/availability` says `enabled: false`.

## Send lines

`POST /api/v1/sales-checks/sales-lines`, with the token of an Editor, Manager or Administrator:

```json
{
  "environmentId": "11111111-1111-4111-8111-111111111111",
  "step": "Invoice",
  "lines": [
    {
      "document": "INV-1001",
      "line": "1",
      "customer": "C-4711",
      "product": "ABC",
      "documentDate": "2027-01-20",
      "orderDate": "2027-01-15",
      "quantity": 100,
      "currencyThreeLetterCode": "EUR",
      "netPrice": 92.5,
      "drivers": [
        { "name": "Product", "value": "ABC" },
        { "name": "Client", "value": "ACME GmbH" },
        { "name": "Region", "value": "" }
      ],
      "origin": { "step": "ErpOrder", "document": "SO-2002", "line": "1" }
    }
  ],
  "completeDocuments": ["INV-1001"]
}
```

- `step` is `ShopOrder`, `ErpOrder` or `Invoice`. Send only confirmed orders and posted invoices, no carts, quotes or drafts.
- `document` and `line` identify the line. Sending the same one again replaces it, and changes nothing if it is the same. So you can repeat a request after a failure. `line` must stay the same when the document changes.
- `netPrice` is for one unit, after all discounts and without tax. `quantity` must be in the unit that prices in Grula are set for.
- `drivers` uses the names and values of your price lookups. An empty value says that there is none. If you leave out a driver that a rule needs, Grula takes it from an earlier step of the same sale, or doesn't check the line and names the driver.
- `origin` links a line to an earlier step. With it, Grula shows where the price first went wrong, and counts the sale once.
- `orderDate` decides which prices apply. Without it, Grula takes the date of the first document of the sale.
- Send freight, services and discounts that have a line of their own with `isProduct: false`. They are listed, but not checked.
- `customer` is a number, not the name of a person. Don't send contact names or addresses.

A request takes up to 1,000 lines. The answer says how many were received, how many were new or changed, and how many were left out because their document is older than 13 months. One invalid line fails the whole request.

## Credit notes

Send them with the step `Invoice` and a negative `quantity`. `creditedInvoice` names the `document` and `line` they credit. At the invoiced price, it counts as a return, and otherwise as a correction of the price. Without `creditedInvoice`, the line isn't checked.

## Removed lines and cancelled orders

`completeDocuments` names documents whose lines are all in the request. Lines that Grula had of them before, and that are missing now, are withdrawn. For a cancelled order, name it there and send no lines.

## When to send

Send new and changed lines every few minutes, rather than once a day. Grula checks them within minutes. If nothing happened, send a request with the step and an empty `lines`. After two days without a request for a step, Grula warns that it went silent.

If the answer is 409, the lines are being checked at that moment. Wait a few seconds, then repeat the request.

## Read the result

- `GetDiscrepancyCases` lists the cases, and `GetDiscrepancyCase` returns one with all its lines and prices.
- `GetUncheckedSalesLines` lists what couldn't be checked, with the reason. Look there first when lines seem to be missing.
- `GetSalesCheckOverview` adds up the amounts per currency and shows how much was checked.

People decide the cases in Grula. An integration shouldn't do that for them.
