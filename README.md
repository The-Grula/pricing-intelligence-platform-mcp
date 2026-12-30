# Grula MCP server

Connects AI agents such as Claude Code, Cursor and GitHub Copilot to the [Grula Pricing Intelligence Platform](https://grula.net/en). It is for developers who integrate Grula into their own systems. With it, your agent can:

- **write the integration**: find API operations, read their exact contracts, and read guides on lookups, caching, webhooks and errors
- **check it against real data**: look up prices and see how they came about, find driver values, and see which lookups found no price
- **explain wrong prices**: see where an order or invoice charged something other than agreed, and what the agreed price was
- **explain customer rebates**: see what a customer has earned back in a period, which purchases counted, and what is missing to the next tier
- **prepare price changes**: put them in a Price Release, test them against agreed prices, and submit it for review

It can't approve or publish a Price Release, accept a difference from a Price Test, decide a Discrepancy Case, change or approve anything about Rebates, or change live prices directly. A person does that in Grula.

It runs on your computer and needs Node.js 22 or newer.

## 1. Add the server

**Claude Code**

```sh
claude mcp add --transport stdio grula -- npx -y @grula/mcp
```

**Cursor**, in `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "grula": { "command": "npx", "args": ["-y", "@grula/mcp"] }
  }
}
```

**VS Code**, in `.mcp.json` in the workspace folder:

```json
{
  "mcpServers": {
    "grula": { "type": "stdio", "command": "npx", "args": ["-y", "@grula/mcp"] }
  }
}
```

These files contain no secrets, so you can commit them.

## 2. Sign in

Reading the API's contracts and the guides needs no token. Everything else needs a Personal Access Token, which you create in Grula under Settings.

**Save it with the [Grula command line](https://www.npmjs.com/package/@grula/cli).** This works in every client:

```sh
npx @grula/cli auth login < token-file          # Bash
Get-Clipboard | npx @grula/cli auth login       # PowerShell
```

It is saved as plain text in your user profile, outside your projects.

**Or set the environment variable `GRULA_TOKEN`.** Clients don't always pass your variables on, so name it in the configuration. In the `.mcp.json` of Claude Code or VS Code, add this to the server:

```json
"env": { "GRULA_TOKEN": "${GRULA_TOKEN}" }
```

Never write the token itself into such a file, or into the chat.

The agent can do what your Role allows, within its tools. To only read, use a token of a Viewer. To prepare Price Releases, use one of an Editor. An agent that can run commands could also use your token without this server, so the Role is the real limit.

## 3. Try it

> Which Grula Environments can I reach?

> Write a client for Grula price lookups in this project, with caching.

> Why does client ACME GmbH pay 95 EUR for product ABC?

> Where did invoices charge the wrong price this month, and why?

> Send the orders of this shop to Grula's sales checks.

> How much does ACME GmbH still have to buy this year to reach the next rebate tier?

> Prepare a Price Release that raises the EUR price of product ABC to 105 on 1 January.

Lookups that the agent makes are real ones. They are recorded in your Organization's lookup analytics.

## Settings

All are environment variables, and all are optional.

| Variable | Meaning |
|---|---|
| `GRULA_TOKEN` | Personal Access Token. Wins over the saved one |
| `GRULA_ENVIRONMENT_ID` | The Environment to use when the agent names none. Wins over the command line's saved default |
| `GRULA_READ_ONLY` | `1` hides every tool that changes something |
| `GRULA_API_URL` | Another API, such as `http://localhost:60052` |

With only one Environment, reading uses it without asking. Creating or changing a Price Release always needs a chosen one.

## Tools

| Tools | Purpose |
|---|---|
| `search_api`, `describe_api_operation`, `read_guide` | Write the integration |
| `get_access` | Your Role, Organizations, Environments and features |
| `look_up_prices`, `list_lookups_without_price` | Prices, and lookups that found none |
| `find_driver_values`, `find_price_lists`, `find_price_adjustments` | What prices are made of |
| `list_price_releases`, `get_price_release` | See Price Releases |
| `run_price_tests` | Compare agreed prices with live ones, or with those of a Price Release |
| `list_discrepancy_cases`, `get_discrepancy_case` | Wrong prices in orders and invoices. Only for reading |
| `list_rebate_agreements`, `get_rebate_agreement` | What customers get back after a period. Only for reading |
| `create_price_release`, `edit_price_release`, `refresh_price_release`, `submit_price_release`, `withdraw_price_release` | Prepare one and submit it |
| `save_price_list_in_release`, `save_price_adjustment_in_release`, `change_many_prices_in_release`, `end_in_release`, `remove_change_from_release` | Change what is in it |
| `preview_price_file_in_release`, `import_price_file_into_release` | Import a CSV file from the project folder |

## Development

```sh
npm ci
npm run typecheck
npm test                  # against a fake API
node src/main.ts          # run without building
```

`npm run e2e` runs the built server against a local API. It creates a Price Release there and deletes it again, and needs the token of an Editor or Manager:

```sh
npm run build
GRULA_API_URL=http://localhost:60052 GRULA_E2E_TOKEN_FILE=/path/to/token npm run e2e
```

`openapi/v1.json` is a copy of the live API document. A weekly workflow fails when the two differ. Then run `npm run spec:update`, and check the tools and guides that use what changed.

### Releasing

The first version is published by hand with `npm publish`. After that, set up [trusted publishing](https://docs.npmjs.com/trusted-publishers) on npm for the workflow `release.yml` in this repository. From then on, raise the version with `npm version`, and push the commit and its tag.

## License

[MIT](LICENSE)
