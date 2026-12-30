# Working on this repository

- No tool may approve, return, publish or undo a Price Release, accept a difference from a Price Test, add, change or delete a Price Test, decide a Discrepancy Case or change its owner, change a Rebate Agreement, approve or withdraw a Rebate Settlement or record its credit note, or change live prices directly. See `docs/adr/0001`.
- Tools use the words in the platform's `GLOSSARY.md`, not the API's names.
- Keep the tools few. Before you add one, check whether `describe_api_operation` or a guide is enough.
- A tool that changes something has the effect `change`, needs an explicitly chosen Environment, and says in its result what is there now.
- Changing an existing item keeps everything that the agent didn't name. Ending something has to be explicit.
- Every statement in `guides/` must be true for the live API. Check it against the platform's code.
- Nothing may print a token, and stdout belongs to the MCP protocol.
- No `any`, no dead code, no comments. A new runtime dependency needs a good reason.
- Before you finish, run `npm run typecheck` and `npm test`.
- `npm run e2e` changes data. It refuses anything but a local API.
