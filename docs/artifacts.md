# Artifacts

The normative definition of what Zolofy produces, what each thing means, and how a
third party verifies it.

An **artifact** is a self-contained commercial claim. It carries everything needed to
check it — canonical body, digest, signature, validity window — so verification never
requires calling Zolofy. That independence is the point: the artifact outlives the
transport that produced it and the session that requested it.

Implementation status for each type is in [`CURRENT_STATE.md`](../CURRENT_STATE.md).
This document defines the model; it does not claim everything below is finished.

---

## The chain

```text
Intent
  ↓                    interpreted by an agent, never authoritative
Resolved Offer
  ↓                    priced by merchant logic, not yet authorised
Signed Mandate / Work Order
  ↓                    authority to transact, bounded in time
Policy Authority
  ↓                    who permitted this, under what standing rule
Execution
  ↓                    attempted exactly once, reconcilable
Trace / Receipt
```

Each step narrows what is possible. Intent is unbounded; a resolved offer is one
priced configuration; a mandate is that offer plus authority plus an expiry; execution
is that mandate spent once.

---

## Types

### Ephemeral Offer

A merchant-priced configuration that has been resolved but **not yet authorised**.

Replaces the older term *ephemeral SKU*. "SKU" implies a catalogue entry that exists
independently and can be re-ordered; this is neither. It is a priced answer to one
specific question, it expires, and it is not a thing the merchant stocks. The Convex
table is still named `ephemeral_skus`; the terminology has moved, the schema has not.

| | |
|---|---|
| Contains | resolved variables, computed amount, currency, merchant + product reference |
| Authority | none — pricing only |
| Lifetime | short; superseded by any re-resolution |
| Signed | not necessarily |

An Ephemeral Offer is safe to show, discard and recompute. Nothing may be executed
against it.

### Checkout Mandate

An Ephemeral Offer plus **authority to transact**, bounded in time.

| | |
|---|---|
| Contains | canonical offer body, digest, signature, validity window, lifecycle state |
| Authority | yes — this is the authorisation |
| Lifetime | 900 seconds from issue |
| Signed | RS256, required |
| Single-use | yes — consumption is terminal |

This is the artifact an executing system checks. It answers: *what was authorised, by
whom, for how much, and until when* — verifiably, without trusting the agent that
requested it.

### Signed Work Order

A mandate whose execution is a **service action** rather than a purchase: dispatch a
technician, schedule a visit, perform a job.

Structurally a mandate — same digest, signature and validity semantics — but the
execution side is a provider handoff with a scheduling window and an issue summary
rather than a cart. It also carries `approval_source`, distinguishing an action the
user confirmed explicitly from one a standing policy permitted.

Today `dispatch_work_order` accepts and echoes these fields; the work order is **not
yet a distinct signed artifact type**, and no policy is evaluated.

### Commerce Trace

A signature over a cart body **prepared by another provider's agent**.

This is the interoperability primitive. When a buyer's agent assembles a cart in some
other commerce system — one that has never heard of Zolofy — a Commerce Trace creates a
verifiable approval boundary immediately before checkout: *this exact cart, at this
exact total, was what the buyer approved at this moment.*

Zolofy holds no credentials for that provider, executes nothing there, and stores no
session. It binds an agent-supplied body to a signature and a validity window. The
provider need not verify it for the trace to be useful — it is evidence, and evidence
is worth having before the fact rather than after.

### Dispatch Record

The outcome of executing a Work Order: which provider accepted, when, under what
scheduling window, and the current execution state.

A Dispatch Record is a **receipt, not an authority**. It describes what happened; it
permits nothing. Today it is produced entirely by the mock in `dispatch_work_order`.

---

## Common fields

Every artifact carries:

**Stable ID.** Unique and durable. In Core, IDs are *deterministic* — derived from the
pricing rule and chosen offering rather than randomly generated — so re-resolving the
same request reproduces the same line identity. That is what makes two independent
resolutions comparable.

**Canonical body.** The commercial content, serialised deterministically: NFC-normalised
Unicode, keys sorted, UTF-8, no insignificant whitespace. Canonicalisation is part of
the specification, not an implementation detail — two implementations must agree
byte-for-byte or the digest is meaningless.

**SHA-256 digest.** Over the canonical body. In Core this doubles as *identity*: a
contract's hash is computed over exactly its commercial content, so non-commercial
fields (display metadata, review state, timestamps) are excluded by construction and
cannot move it.

**RS256 signature.** Over the digest. Public key published as JWKS at
`/.well-known/ucp-keys`.

**Validity window.** Issue time and expiry. Currently 900 seconds. An expired artifact
is refused, never leniently accepted.

**Lifecycle state.** `active` → `consumed` | `expired`. Transitions are one-way.

**Correlation handles.** `cart_context_id`, `trace_id`, `mandate_id`, `dispatch_id` —
enough to reconstruct a chain across systems without a shared database.

---

## Supersession

When a buyer changes their mind, the previous artifact is **not** edited. A new one is
issued and the previous is superseded.

This matters because a signature covers a body: mutating the body invalidates the
signature, and mutating both means the artifact never had a stable meaning. Supersession
keeps every issued artifact independently checkable forever, which is what an audit
trail requires.

Supersession is currently expressed only through consumption and expiry. An explicit
`supersedes` linkage is planned, not built.

---

## Verification semantics

To verify an artifact, holding only the artifact and the published JWKS:

1. **Canonicalise** the body using the specified rules.
2. **Digest** — recompute SHA-256; compare to the declared digest. Mismatch ⇒ reject.
3. **Signature** — verify RS256 against the JWKS key. Failure ⇒ reject.
4. **Validity** — check the window against your own clock. Expired ⇒ reject.
5. **Lifecycle** — if you can observe state, a `consumed` artifact must not be executed
   again.

Steps 1–4 require **no contact with Zolofy**. Step 5 requires whatever system tracks
consumption — typically the executor's own idempotency record, not a Zolofy call.

**Every check fails closed.** Malformed, tampered, expired and already-consumed are all
refusals. There is no degraded mode in which an unverifiable artifact is honoured,
because a signature that is sometimes optional is not a signature.

A packaged verifier library does not exist yet — the algorithm above is the contract in
the meantime. See [`ROADMAP.md`](../ROADMAP.md).

---

## What is deliberately *not* in an artifact

- **Anything a model said.** Prose, explanations and recommendations are not commercial
  content and are never signed.
- **Presentation.** Display names, images and branding live outside the contract, so
  changing a photograph cannot alter a commercial identity.
- **Provider credentials.** Zolofy never stores them, so they cannot appear in a body.
