# Roadmap

What is next and what it depends on. Nothing here is implemented — if it were, it would
be in [`CURRENT_STATE.md`](CURRENT_STATE.md) instead.

Roadmap items are written as intentions, never as capabilities. If a sentence here
reads like a feature description, it is written wrong.

---

## 0. Choose a licence

**Blocking everything else.** The README calls this project open-source; `package.json`
declares ISC; there is no `LICENSE` file. Until one exists, the code is technically
all-rights-reserved and nobody can safely depend on it.

This is a decision for the project owner, not an implementation task. MIT, Apache-2.0
and ISC differ meaningfully — Apache-2.0 carries an explicit patent grant, which matters
for infrastructure intended to sit under other people's commerce.

## 1. Bring the agent interface onto Core

**The largest open piece of work.**

Today the MCP tools call the Convex engine, which has no contract hash, no
`ReviewState` and no publication authority gate. The trust machinery this project is
architecturally about lives in OpenCommerce Core, which no MCP tool reaches. See
[`ARCHITECTURE.md`](ARCHITECTURE.md) §3.

Roughly, in order:

1. An adapter letting `list_products` / `resolve_price` read a published Core Contract
2. `create_checkout_mandate` issuing against a Core Quote, so the mandate carries a
   contract hash and version
3. A migration path for existing Convex catalog rows
4. Retiring the Convex CPQ path once nothing depends on it

**Depends on:** deciding whether Convex-authored products are migrated or deprecated.
That is a product decision, not a technical one, and it is not yet made.

**Until it is done,** no document in this repository may describe the agent-facing
surface as being backed by contract hashing or merchant authority review.

## 2. Authenticate the MCP server

The endpoint is public and unauthenticated: anyone can list the catalog, resolve prices
and mint signed mandates. Acceptable for a preview; not for anything real.

Open questions: what an agent's identity even *is* here, whether merchants need
per-merchant keys, and how rate limiting interacts with anonymous buyer agents.

## 3. Standing policy engine

`approval_source` is currently carried and echoed but never evaluated. A real policy
engine would let a user express standing authority — *"dispatch under AED 500 without
asking me"* — and have Zolofy enforce it at mandate issue.

**Depends on** a durable identity for the authorising user, which does not exist yet.

## 4. Signed work-order abstraction

Make Work Order a distinct artifact type rather than a mandate with different fields:
its own body schema, lifecycle and verification semantics. See
[`docs/artifacts.md`](docs/artifacts.md).

**Depends on** item 3 — a work order without enforceable policy is just a mandate.

## 5. Real provider dispatch

Replace the `dispatch_work_order` mock with at least one real provider integration,
including the parts a mock never has to face: rejection, timeout, and the in-doubt case
where the adapter cannot tell whether the dispatch happened.

Core already models execution attempts, idempotency and reconciliation. Nothing is
wired to a real provider on either engine.

**Depends on** a provider willing to be integrated. That is a business dependency.

## 6. Independent verifier package

A small library that takes an artifact and the published JWKS and returns
verified/rejected with a reason — no Zolofy dependency, no network call.

The algorithm is already specified in [`docs/artifacts.md`](docs/artifacts.md); this is
packaging it so a third party does not have to reimplement canonicalisation correctly.
The value is precisely that it lets someone verify **without trusting us**.

## 7. Artifact supersession

Explicit `supersedes` linkage between artifacts, so a revised offer points at what it
replaced. Today supersession is implicit in consumption and expiry.

## 8. Additional protocol adapters

The architecture claims a new protocol should be an edge adapter, not a change to the
authority layer. **That claim is untested** — MCP is the only transport implemented, so
the abstraction has never had to survive a second one.

The first additional adapter is worth building partly to find out whether the claim is
true. See [`docs/protocols.md`](docs/protocols.md).

## 9. Provider registry

A way to describe which providers can execute which kinds of work order, with routing.
**Depends on** items 4 and 5.

## 10. Generalised verification SDK

Beyond item 6: helpers for executors that want to verify before acting, including
consumption tracking so a replayed mandate is caught at the executor rather than
relying on Zolofy.

---

## Deliberately not planned

- **Owning consumer demand.** Zolofy powers merchants' own buyer experiences; it is not
  a marketplace and does not aggregate demand across merchants.
- **Letting a model price anything.** Not a limitation to be lifted later. It is the
  product.
- **A second authority artifact format.** One artifact model, many transports.

---

## Keeping this honest

An item moves from here to `CURRENT_STATE.md` **only when it is verifiably working**,
and lands under *Reference / mock* rather than *Working* if any part of it is
simulated. Every meaningful architecture change updates `CURRENT_STATE.md` and the
affected canonical document in the same pull request.
