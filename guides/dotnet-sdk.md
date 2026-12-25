# .NET SDK

The NuGet package `Grula.PricingIntelligencePlatform.Sdk` is a client generated from the API document. This guide describes version 1.0.3.

## Set it up

```csharp
builder.Services.AddHttpClient("GrulaApi", client =>
{
    client.DefaultRequestHeaders.Authorization =
        new AuthenticationHeaderValue("Bearer", builder.Configuration["Grula:Token"]);
})
.AddTypedClient(client => new GrulaApiClient(builder.Configuration["Grula:Url"]!, client));
```

- **Pass the address to the constructor**, `https://api.grula.net`. The client ignores `HttpClient.BaseAddress`, so a test address set only there would not be used. Check that the address starts with https, because the token travels with every request.
- `AddHttpClient<GrulaApiClient>()` doesn't work, because the constructor needs the address as text.
- Keep the token in user secrets or a secret store, not in `appsettings.json`.

## Look up a price

```csharp
var price = await client.GetPriceByPriceDriversAsync(new GetPriceByPriceDriversQuery
{
    EnvironmentId = environmentId,
    CurrencyThreeLetterCode = "EUR",
    PricingDate = pricingDate,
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

`GetPricesByPriceDriversAsync` takes up to 100 `PriceRequests` and answers in the same order. Entries, and `Amount` in them, can be null.

Failed requests throw `ApiException`, with `StatusCode` and the body in `Response`.

## What version 1.0.3 doesn't have

- `quantity`, so Customer Deals with Quantity Breaks above one unit don't apply
- `pricingVersion` and `customerDeal` in responses
- Price Releases, Price Files and Customer Deals
- a check for webhook signatures

If you need one of these, call the API with `HttpClient`. `describe_api_operation` gives you the exact contract, and the guide `caching` describes the signature check. Look on NuGet for a newer version first.
