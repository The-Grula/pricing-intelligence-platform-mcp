---
status: accepted
---

# Agents prepare price changes, but can't approve or publish them

The Grula command line can approve and publish a Price Release, and change live prices directly. This server can't. It has tools up to submitting a Price Release for review, and none for approving, returning, publishing or undoing one, or for changing a live Price List or Price Adjustment.

An agent picks tools by itself, and it reads text that others wrote: code, web pages, names in Grula. A Manager may approve their own Price Release, so with a Manager's token one agent could prepare, approve and publish a wrong price without anyone looking at it. A missing tool is the only limit in this server that an agent can't talk itself around.

The same goes for Price Tests, which hold up a Price Release that changes an agreed price. The server can run them, but it can't accept a difference, and it can't create, change or delete a Price Test. An agent that could change the Expected Price could get its own price through.

It is the same with Discrepancy Cases. The server shows them, but it can't decide one, change its owner or send Sales Lines. Whether a customer was charged wrongly is a question about money between two companies, and a person has to answer for it.

Rebates are money owed to a customer. The server shows Rebate Agreements and their Rebate Settlements, but it can't create or change an agreement, approve or withdraw a settlement, or record a credit note.

The tools are also few and written by hand, in the words of the glossary. Every tool takes up room in the agent's context, and similar ones get mixed up.

## Considered Options

- **All the command line's operations as tools**: rejected for the reasons above.
- **Publishing with a confirmation parameter**: rejected. The agent would fill it in itself.
- **Relying on the client to ask the person**: rejected. People switch these questions off.

## Consequences

- A person always has to open Grula to approve and publish, to accept a difference from a Price Test, to decide a Discrepancy Case, and to change a Rebate Agreement or approve its settlement.
- This only limits the server. An agent that can also run commands can use the same token with the command line or `curl`. The real limit is the Role: a token of an Editor can't approve or publish, nor approve a Rebate Settlement.
- `test/setup.test.ts` lists every tool, so adding one is a deliberate step.
