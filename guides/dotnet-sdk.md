# .NET SDK

The NuGet package `Grula.PricingIntelligencePlatform.Sdk` is a client generated from the API document. This guide describes version 1.0.8.

## Set it up

```csharp
builder.Services.AddHttpClient("GrulaApi", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Grula:Url"]!);
    client.DefaultRequestHeaders.Authorization =
        new AuthenticationHeaderValue("Bearer", builder.Configuration["Grula:Token"]);
})
.AddTypedClient(client => new GrulaApiClient(client));
```

- The client calls the `BaseAddress` of the `HttpClient`, and `https://api.grula.net/` if there is none. Check that the address starts with https, because the token travels with every request.
- `AddHttpClient<GrulaApiClient>()` doesn't work, because the client has two constructors.
- Keep the token in user secrets or a secret store, not in `appsettings.json`.

## Look up a price

```csharp
var price = await client.GetPriceByPriceDriversAsync(new GetPriceByPriceDriversQuery
{
    EnvironmentId = environmentId,
    CurrencyThreeLetterCode = "EUR",
    PricingDate = pricingDate,
    Quantity = 1,
    PriceDrivers =
    [
        new PriceDriver { Name = "Product", Value = "ABC" },
        new PriceDriver { Name = "Client", Value = "ACME GmbH" },
    ],
}, cancellationToken);

if (price?.Amount is null)
{
    // No price was found. This is not a price of zero.
}
```

`GetPricesByPriceDriversAsync` takes up to 100 `PriceRequests` and answers in the same order. It can't send the header `X-Price-Copy`; for that, set it on a separate `HttpClient`. Entries, and `Amount` in them, can be null. Each price also has the `PricingVersion`, and the `CustomerDeal` if one applied.

Failed requests throw `ApiException`, with `StatusCode`. `ApiException.Response` holds the body, unless the API document describes the error, as for some 400 answers. Then the exception is an `ApiException<T>`, with the parsed body in `Result`.

## Everything else

The client has one method for each operation of the API, named after its operation ID, such as `SubmitPriceReleaseAsync` or `GetPriceReleaseTestsAsync`. `describe_api_operation` gives you the contract. Methods that change something take the idempotency key as `x_Idempotency_Key`, a new UUID as text for each change.

`WebhookSignatureVerifier.Parse`, in the namespace `Grula.PricingIntelligencePlatform.Sdk.Webhooks`, checks the signature of a webhook and reads it. The guide `caching` explains what to do with it.

## Older versions

- 1.0.7 and 1.0.6 fail in `GetMyMembershipAsync` for Editors, Managers and Administrators, because they don't know the permissions for sales checks. They have no methods for sales checks either.
- 1.0.5 fails in `GetMyMembershipAsync` for Managers and Administrators, and has no Price Tests.
- 1.0.3 ignores `BaseAddress`, and has no quantity, Pricing Version, Customer Deals, Price Releases or webhook check. After an upgrade, the results of the list methods have new type names, such as `IPagedOfDriverReadModel` instead of `DriverReadModelIPaged`.
