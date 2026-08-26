> **ARCHIVED — not current.** This document is kept for history and is not maintained.
> Links inside it may point at files that have since moved. For the current system see
> [`CURRENT_STATE.md`](../../CURRENT_STATE.md) and [`README.md`](../../README.md).
> Index: [`docs/archive/`](README.md).

# Open Commerce + Zolofy Managed Commerce Agents: Investment-Style Research Report

## Executive Summary

This report evaluates the two-layer thesis in the supplied research brief: **Open Commerce**, an open-source merchant-authority and deterministic offer-resolution layer for commerce that begins with buyer requirements rather than a pre-existing SKU; and **Zolofy**, a managed merchant-branded AI sales agent that uses that layer to qualify demand, resolve valid offers and eventually transact. The brief explicitly requires the thesis to be challenged rather than validated. fileciteturn0file0

**Overall verdict: VALIDATE BEFORE BUILDING MORE.**

The central insight is real, but the proposed company boundary is currently too broad.

**FACT:** By August 2026, horizontal agentic-commerce infrastructure is becoming crowded at extraordinary speed. Google's Universal Commerce Protocol, or UCP, is explicitly designed as a common merchant-to-agent commerce language, is compatible with REST, MCP, A2A and AP2, and has been developed with a coalition that includes Google, Shopify, Etsy, Wayfair, Target, Walmart, Amazon, Microsoft, Meta, Salesforce, Stripe, Amadeus, Booking.com, Expedia, Hilton and Marriott. citeturn1search10turn1search19 OpenAI's Agentic Commerce Protocol has expanded from checkout into product discovery and merchant feeds in ChatGPT, while Stripe's Agentic Commerce Suite explicitly offers merchants and commerce platforms a cross-agent integration for discovery, checkout and payments. citeturn2search2turn2search5turn1search4 Salesforce, meanwhile, announced in July 2026 that its Shopper, Buyer and Merchant agents are generally available, with ChatGPT integration and Google AI integrations following. citeturn13search5

That makes **“one merchant integration that publishes commerce into all AI channels” a poor standalone differentiation thesis**. Powerful platforms are already attacking precisely that abstraction layer.

**FACT:** The merchant-facing conversational-agent market is no less competitive. Sierra now offers persistent, goal-driven customer agents capable of closing sales and scheduling actions; Gorgias sells an AI Agent for ecommerce; Intercom sells Fin for both service and sales qualification; Decagon is pushing proactive agents; and Salesforce is investing heavily in Agentforce. citeturn5search7turn4search10turn4search2turn4search12turn13search1 In hospitality, Canary can already handle booking, modifications and upselling across voice and messaging and launched an AI Agent Studio in 2026; HiJiffy similarly integrates conversational interfaces with hotel booking systems. citeturn10search0turn10search20turn10search10 In automotive repair, the relevant CarSignal product already combines AI intake, diagnostics, estimates, scheduling and payments in a vertical operating system. citeturn3search1turn3search3

The apparent white space is therefore **not the agent, not MCP, not an agent-commerce protocol, not checkout and not generic CPQ**.

It is narrower:

> **A trusted merchant-side “offer compiler” for transactions in which the purchasable object does not fully exist until customer intent is supplied.**

That means converting:

`requirements + live operational state + merchant rules + permissions`

into:

`a versioned, auditable, executable merchant-authorised offer`.

This is meaningfully different from merely letting an LLM read a rate card. OpenAI itself warns that shopping research can encounter inaccurate or outdated product details, including prices and availability, and tells users to treat the merchant as the final source of truth. citeturn2search11 The opportunity for Zolofy is to **be that authoritative merchant-side source**, especially where the answer is calculated rather than retrieved.

But there is an important catch. **The more valuable this resolution layer is, the harder onboarding becomes.** PDFs, spreadsheets, policies and staff knowledge are not automatically executable rules. Availability may live in PMS, CRM, scheduling, inventory or ERP systems. Exceptions may exist only in employees' heads. Taxes, surcharges, minimums, deadlines, capacity constraints, approvals and bundle dependencies may interact. Turning those inputs into an authoritative commercial engine is potentially a services-heavy implementation business masquerading as SaaS.

That is the most important risk to test.

### Investment conclusion at a glance

| Question | Conclusion |
|---|---|
| Is merchant-side deterministic offer authority valuable? | **Yes, potentially very valuable.** |
| Is a generic website AI sales agent differentiated? | **No.** Horizontal and vertical competition is already substantial. |
| Is “multi-agent-channel compatibility” differentiated? | **No.** UCP, ACP, Stripe, Salesforce and platform-native commerce are moving rapidly. |
| Is protocol compatibility equivalent to distribution? | **Absolutely not.** Google explicitly requires approval before UCP integrations can go live in AI Mode/Gemini; OpenAI controls shopping eligibility, merchant feeds and ranking. citeturn0search6turn0search13turn2search0 |
| Should Open Commerce be the public product first? | **No.** Generalisability is unproven and premature OSS could expose implementation without creating distribution. |
| Should Zolofy start horizontally? | **No.** |
| Strongest initial problem | High-value, semi-structured **private/group/event commerce** and adjacent custom travel/experience quoting. |
| Best company configuration | **Vertical-first Zolofy, with Open Commerce initially hidden underneath.** |
| Best monetisation | Platform subscription + included usage + fee per merchant-valid resolved offer; optional outcome component later. |
| Main moat candidate | Deep system-of-record integration + versioned commercial rules + outcome history + vertical resolution templates + operational switching cost. |
| Main existential risk | Merchant onboarding/integration remains bespoke enough that software economics fail. |
| Most dangerous competitors | Vertical systems of record, not chatbot startups. |
| Main model risk | Conversation commoditises. Deterministic authority does not disappear, but platforms may embed it directly. |
| Seed-investment position today | Interesting enough for an instrumented pilot; **not enough evidence for a horizontal platform bet.** |

The strongest strategy is therefore **not**:

> Open Commerce OSS → attract ecosystem → Zolofy agents → distribute everywhere.

It is:

> **Pick one quote-heavy vertical → become excellent at turning that vertical's messy commercial state into safe executable offers → deploy a first-party AI salesperson as the immediate ROI surface → prove automation and conversion → expose the underlying resolver as an API → only then decide which schemas/adapters deserve to become open infrastructure.**

The non-consensus insight is that **the chat agent should eventually be the least important part of the company**. Foundation models will make conversation, clarification and explanation increasingly cheap and interchangeable. The scarce asset is the merchant-authorised representation of what the business is *actually willing and able to sell right now*, together with the machinery to generate a binding offer and prove why it was valid.

## Research Framing and Method

**Research question.** The relevant question is not “can this product be built?” It plainly can. It is whether Zolofy can find a company boundary in which merchants will pay materially more than implementation and support cost, competitors cannot reproduce the value cheaply, and AI platforms make the product more useful rather than disintermediate it.

The research therefore tests five linked hypotheses:

1. A sufficiently large class of commerce is **intent-first rather than SKU-first**.
2. A meaningful fraction of that commerce can be represented as structured commercial rules rather than irreducible human judgement.
3. Faster, conversational resolution creates enough economic value to pay for the software.
4. The merchant-authority layer can remain valuable as foundation models and agent-commerce platforms improve.
5. Zolofy can acquire and onboard merchants without becoming a low-margin implementation consultancy.

**Scope.** Evidence was prioritised through 18 August 2026. For fast-moving agentic-commerce and AI-agent questions, the research concentrates particularly on 2025–2026 material. Structural industry counts use the latest relevant U.S. Census releases surfaced in the research, chiefly 2022 Economic Census and 2023 County Business Patterns. County Business Patterns covers employer establishments and therefore intentionally understates sectors containing large numbers of non-employer sole proprietors. citeturn15search1turn15search3

The United States is used as the principal quantitative sizing anchor because it offers consistent official establishment-level industry data; it should **not** be interpreted as a recommendation that Zolofy launch there. Geographic wedge selection is a separate GTM decision.

**Source hierarchy.**

| Priority | Evidence type | Examples used | Treatment |
|---|---|---|---|
| Highest | Protocol specifications, official developer docs, government data | UCP specifications; Google Merchant docs; OpenAI merchant docs; Census | Treated as authoritative for documented capabilities/rules |
| High | Primary company product/pricing/docs | Stripe, Sierra, Gorgias, Intercom, Canary, Tripleseat, CarSignal | Authoritative about offered features/prices; vendor performance claims treated cautiously |
| Medium | Company announcements/earnings | Salesforce results, Sierra funding announcement | Useful for stage/strategic direction, not proof of product-market fit |
| Medium | Original company customer studies | Sierra case studies, vendor surveys | Directional; not treated as independent causal evidence |
| Lower | Secondary research | Used sparingly for historical lead-response evidence | Interpretation only |
| Excluded where possible | SEO “best AI agent” lists, affiliate sites, unsourced TAM reports | — | Not used to establish thesis |

Suggested repeatable search strings for future updates include `site:ucp.dev checkout MCP specification`, `site:developers.google.com UCP merchant approval`, `site:openai.com merchant ACP shopping feed`, `site:stripe.com agentic commerce`, `site:census.gov NAICS [code] establishments`, `site:[vertical SaaS vendor] AI quote booking agent`, `[vertical] "AI agent" pricing`, and `[vertical] quote response conversion original study`.

**Quality appraisal.** Four questions were applied to material claims: Is the source in a position to know? Is the claim independently measurable? Does the source have a commercial incentive to inflate it? And does the evidence establish a capability, adoption or an economic outcome? This distinction matters. A protocol specification proves what an integration *can* express; it does not prove merchant adoption. A vendor logo page proves a stated customer relationship; it does not prove ROI. Funding proves capital availability; it does not prove product-market fit.

**Terminology used in this report:**

**FACT** denotes externally evidenced information. **INFERENCE** denotes a conclusion drawn from multiple facts. **ESTIMATE** denotes a numerical model based on stated assumptions. **OPINION** denotes the investment/product judgement.

The core conceptual distinction is also important:

**Fixed-catalog commerce:** the purchasable object and usually the price already exist before the shopper arrives.

**Intent-first commerce:** the customer's requirements partly determine what the merchant can offer, and the final commercially valid object may have to be assembled or calculated after those requirements are known.

**CPQ:** configuration, pricing and quoting software is already mature in B2B. Salesforce's current Agentforce Revenue Management, for example, supports configuration, pricing, personalised quotes, discount approvals, contracts, orders and billing; its published U.S. pricing starts at $150/user/month for Revenue Cloud Growth and $200/user/month for Advanced. citeturn13search7

**Zolofy's proposed distinction:** take concepts resembling CPQ and expose them directly to a consumer or SMB buyer through an AI-mediated conversation, with the commercial authority remaining deterministic rather than model-generated.

That distinction is credible. Whether it produces a category or becomes a feature of existing CPQ/vertical SaaS is not yet established.

## Market Map, Competitive Landscape and White Space

The market is better understood as **overlapping control planes** than as one list of “AI commerce agent” companies.

| Layer | Representative players | Owns conversation? | Owns price/rules? | Owns transaction? | Threat to Zolofy |
|---|---|---:|---:|---:|---|
| General customer agents | Sierra, Decagon, Intercom | Yes | Usually calls external systems | Via actions/integrations | **High** for generic agent |
| Ecommerce CX/sales | Gorgias | Yes | Usually ecommerce platform/catalogue | Via ecommerce actions | **High** in retail |
| CRM/enterprise agents | Salesforce Agentforce | Yes | Can connect Revenue Management/data | Yes/integrated | **Very high** enterprise |
| Hospitality agents | Canary, HiJiffy | Yes | Connected PMS/CRS/booking systems | Booking/actions | **Very high** hotels |
| Event/venue systems | Tripleseat, Perfect Venue, Event Temple | Increasingly | Venue/event data, proposals | Contracts/payments | **Very high** if venue wedge |
| Tours/activities | FareHarbor and similar booking systems | Primarily booking interfaces | Inventory/rates | Yes | **High** for fixed tours; lower for bespoke itineraries |
| Vertical auto | CarSignal | Yes/AI intake | Estimates/workflow | Scheduling/payment | **High** automotive |
| CPQ/revenue lifecycle | Salesforce and dedicated CPQ vendors | Increasingly | **Yes** | Order/billing integration | **High** B2B |
| Commerce protocols | UCP, ACP | No single UI | Convey merchant commerce state | Facilitate transactions | **High** to “universal abstraction” thesis |
| Payments/agent-commerce enablement | Stripe, Visa, Mastercard, Adyen ecosystem | No | Usually not primary pricing authority | **Yes** | **High** infrastructure |
| Foundation-model platforms | OpenAI, Google, Anthropic | **Yes** | Can call merchant tools | Increasingly | **High** distribution |

### Horizontal AI agents are already moving into sales

Sierra is no longer usefully characterised as “AI customer support”. Its Horizon product is positioned around long-running agents with goals, memory and proactive action, including closing sales and scheduling activities. Sierra also uses outcome-based commercial models rather than merely token or seat pricing. citeturn5search6turn5search7turn5search8 Sierra announced a $950 million financing in May 2026 at a valuation above $15 billion, giving it exceptional resources to expand its product boundary. citeturn5search4

Gorgias is directly relevant at the smaller merchant end. Its ecommerce AI Agent handles both pre- and post-sales interactions, recommendations and commerce actions; current published pricing is roughly $0.90 per fully resolved AI conversation on annual plans, subject to its plan structure. citeturn4search10turn4search14

Intercom has gone even further in making **sales outcomes** a billable unit. Its Fin for Sales documentation lists roughly $9.99 for a qualified outcome and $0.99 for a disqualified outcome, compared with roughly $0.99 for standard Fin resolutions. citeturn4search2turn4search16 That is strong evidence that “qualified commercial intent” is a viable billing abstraction, though not evidence that Zolofy's customers will accept the same economics.

Salesforce is strategically more dangerous because it can combine agents with CRM, commerce, CPQ, service and integrations. At the end of fiscal 2026 Salesforce reported $800 million of Agentforce ARR and more than 29,000 Agentforce deals; its July 2026 commerce launch introduced Shopper, Buyer and Merchant agents and announced direct participation in ChatGPT and forthcoming Google AI surfaces. citeturn13search1turn13search5

**INFERENCE:** A generic “AI salesperson on your website” is already a commodity trajectory, even if today's implementations vary greatly in quality. Zolofy should assume conversational quality, memory, retrieval, proactive follow-up, multichannel messaging and tool invocation become table stakes.

### Vertical incumbents are the more serious threat

Hospitality demonstrates what happens when the horizontal thesis meets domain software. Canary says its platform serves more than 20,000 hotels across over 125 countries and already offers voice AI that can answer questions, handle reservations and modifications and support upsells through hotel-system integrations. Its 2026 Agent Studio extends the model towards configurable specialist agents. These scale figures are Canary's own claims and should therefore be treated as vendor-reported, not independently audited. citeturn10search0turn10search20

HiJiffy likewise combines conversational hospitality automation with PMS/booking integrations and reports thousands of hotel customers. Again, adoption figures are vendor-reported, but the product overlap is unambiguous. citeturn10search3turn10search10

This makes **ordinary hotel reservations a weak initial wedge**. Most room-night commerce already has explicit inventory, rate-plan and booking-engine objects. The interesting subset is instead group stays, events, retreats, weddings, complex packages and requests involving accommodation plus transfers, food, activities or other constraints.

Even there, incumbents are advancing. Cloudbeds launched new Groups & Events capabilities in 2026 and integrated with Tripleseat to connect group sales with room-block operational data. citeturn14search0turn14search16 Tripleseat says it is used by more than 20,000 hospitality venues and already captures enquiries, sends proposals, manages payments and supports 24/7 direct booking subject to venue approval; it now also markets “Tripleseat Intelligence”. citeturn14search5turn14search17 Perfect Venue similarly manages private-event leads, proposals, costs and availability and has an AI Reply feature trained on a venue's availability, spaces, menu, policies and tone. citeturn14search6turn14search15

This is both bad and good news. It proves the workflow is economically important enough to support substantial software companies, but also shows that Zolofy **cannot win by adding an AI email writer to venue software**.

Automotive is an even clearer example. CarSignal's independent-repair product combines intake, diagnostic assistance, estimates, scheduling, payments and workflow; it charges 1% of paid invoices up to a stated $200 monthly ceiling and leaves diagnoses/quotes subject to human approval. citeturn3search1turn3search3 That is very close to the “vertical-first commerce agent” concept.

### Agentic-commerce infrastructure is converging rapidly

The greatest strategic change since this thesis might first have been conceived is UCP.

UCP's official specification describes a surface-independent commerce protocol with capability negotiation and built-in bindings that include REST/JSON-RPC and integrations with MCP, A2A and AP2. The merchant advertises supported capabilities and endpoints through a profile, including the well-known discovery path. citeturn1search10turn0search3turn1search19 The ecosystem includes not only technology companies but major travel and hotel operators. citeturn1search10

OpenAI's ACP is likewise expanding beyond payment. OpenAI announced Instant Checkout in ChatGPT in September 2025, initially around Etsy with Shopify participation announced, and said the merchant remains merchant of record. citeturn2search2 By March 2026 OpenAI had extended ACP into product discovery and merchant feeds; Target, Sephora, Nordstrom, Lowe's, Best Buy, Home Depot and Wayfair were among named integrations, while Shopify catalogue feeds supplied product information at larger scale. citeturn2search5

Stripe is explicitly selling abstraction from this fragmentation. Its Agentic Commerce Suite is intended to allow a merchant to sell across multiple AI agents through one integration, with ecosystem relationships encompassing agent platforms and commerce platforms such as Squarespace, Wix, WooCommerce and BigCommerce. citeturn1search4turn1search6 Stripe also provides agent-specific payment primitives such as Shared Payment Tokens and has expanded those relationships to card networks and other payment providers. citeturn1search2turn1search3

**OPINION:** Open Commerce should therefore **not** attempt to be “UCP but open” or a proprietary universal agent-commerce protocol. That layer already has much stronger coalition players.

### The actual white space

The strongest unresolved problem is what happens *before* a standard protocol can expose a valid checkout object.

Consider a private event:

> 85 people, Friday evening in October, vegetarian-heavy menu, £9,000 budget, projector, exclusive room, cash bar, three-hour event, accessibility requirement.

No SKU necessarily exists called:

> `PRIVATE_EVENT_85_OCT_FRI_VEG_PROJECTOR_ACCESSIBLE_3HR`.

The system must resolve at least:

- suitable room and capacity;
- date/time availability;
- minimum spend;
- menu choices and per-person pricing;
- compulsory fees;
- equipment;
- staffing constraints;
- deposits and cancellation schedule;
- applicable promotions;
- merchant-specific exceptions;
- tax;
- approval requirements.

Only then can an executable commercial object exist.

**INFERENCE:** UCP/ACP can become an excellent *transport and transaction layer for that object* without necessarily being the merchant's engine for constructing it. That is the strongest conceptual space for Open Commerce.

The same structure appears in custom tours, complex rentals, certain trade services, logistics, group travel and some manufacturing. It is much weaker wherever price is intentionally discretionary, technical inspection is unavoidable, or the service cannot be reliably represented before a human professional intervenes.

The product boundary that survives therefore looks less like a protocol and more like:

> **merchant commerce policy engine + offer resolver + audit system + adapters.**

Conversation is a client.

UCP is a client.

ACP is a client.

The merchant's own website is a client.

A human salesperson can also be a client.

That architectural reversal materially strengthens the thesis.

## Vertical Opportunity, Customer Problem and Buyer Behaviour

### Vertical ranking

The table below scores each candidate from **1 to 5**, where 5 is favourable for Zolofy. For potentially adverse factors such as regulation, incumbent strength, API complexity and integration difficulty, a higher number means **lower adverse burden**. The composite score weights manual quoting, AI resolvability, integration feasibility and rapid ROI most heavily.

These are **OPINION/ESTIMATE scores**, not externally measured market statistics.

Abbreviations: inbound buyer intent **IB**; manual quoting **MQ**; pricing complexity **PC**; structured rate card **SR**; lead volume **LV**; average transaction value **ATV**; conversion pain **CP**; willingness to automate **WA**; AI resolvability **AR**; favourable availability/API burden **API**; low regulatory risk **RR**; weak incumbent strength **IS**; easy integration **ID**; short sales cycle **SC**; willingness to pay **WTP**; rapid ROI **ROI**; website-agent fit **WEB**; future agent-channel fit **AG**.

| Vertical | IB | MQ | PC | SR | LV | ATV | CP | WA | AR | API | RR | IS | ID | SC | WTP | ROI | WEB | AG | Score |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Private-event venues** | 5 | 5 | 4 | 4 | 4 | 5 | 5 | 4 | 5 | 4 | 5 | 3 | 4 | 4 | 4 | 5 | 5 | 4 | **89** |
| **Hotel groups/events/retreats** | 4 | 5 | 5 | 4 | 4 | 5 | 5 | 4 | 4 | 2 | 5 | 2 | 2 | 3 | 5 | 5 | 5 | 5 | **83** |
| **Custom tours/DMCs/private experiences** | 4 | 5 | 4 | 3 | 4 | 4 | 4 | 4 | 4 | 3 | 5 | 3 | 3 | 4 | 4 | 4 | 5 | 5 | **80** |
| Home services: HVAC/roofing/etc. | 5 | 5 | 4 | 3 | 5 | 5 | 5 | 4 | 3 | 2 | 4 | 2 | 2 | 4 | 5 | 5 | 5 | 3 | **79** |
| Equipment rentals | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 3 | 5 | 3 | 3 | 4 | 4 | 4 | 4 | 4 | **78** |
| Freight/logistics | 5 | 5 | 5 | 4 | 5 | 4 | 5 | 4 | 4 | 2 | 4 | 2 | 2 | 2 | 5 | 4 | 3 | 4 | **77** |
| Automotive repair | 5 | 4 | 4 | 4 | 5 | 3 | 4 | 4 | 3 | 3 | 5 | 2 | 3 | 5 | 4 | 4 | 4 | 3 | **76** |
| B2B professional services | 3 | 5 | 4 | 2 | 3 | 5 | 4 | 3 | 2 | 5 | 4 | 4 | 5 | 2 | 5 | 3 | 4 | 3 | **73** |
| Custom manufacturing | 3 | 5 | 5 | 3 | 3 | 5 | 4 | 3 | 2 | 2 | 4 | 2 | 1 | 2 | 5 | 3 | 3 | 3 | **63** |
| Elective health/cosmetic | 4 | 3 | 3 | 3 | 4 | 5 | 4 | 3 | 2 | 2 | 1 | 3 | 2 | 3 | 5 | 4 | 4 | 2 | **63** |

The rankings need interpretation rather than blind acceptance.

**Private-event commerce is the best laboratory.** Buyer requirements are naturally conversational; the commercial vocabulary is bounded; a large proportion of the offer can be deterministic; the ticket is high enough to matter; and a web enquiry is already a normal workflow. Yet the presence of Tripleseat, Perfect Venue and hotel group-sales platforms means this is **not** an empty market. Tripleseat's product already covers inquiry through proposal and payment, and Perfect Venue already has AI-assisted responses. citeturn14search5turn14search15 Zolofy must automate the **commercial resolution itself**, not merely lead capture or communication.

**Custom tours/DMCs are more strategically interesting than ordinary tours.** FareHarbor says more than 20,000 companies use its tour/activity/rental platform and already provides direct booking and private-event functionality. citeturn13search8 The opportunity is therefore not “book a £70 walking tour at 14:00”; it is “design a valid private four-day itinerary for this party, dates, transport constraints, interests and budget”. U.S. Census data report 2,584 employer tour-operator establishments and 9,308 travel-agency establishments in 2023; those counts exclude many non-employer operators and do not equal the addressable market, but establish that the sector is materially populated rather than hypothetical. citeturn16search2turn16search12

**Hotel group and event sales have excellent problem fit but weaker entrant economics.** Cloudbeds, Tripleseat, Event Temple and other hospitality platforms are already consolidating group/event workflows, while Canary and HiJiffy are expanding agent functionality. citeturn14search0turn14search3turn10search20 Zolofy should enter this segment only through an integration or an unusually narrow use case, not attempt to become another PMS or general hotel agent.

**Home services have enormous pain but a weaker “final offer without human intervention” fit.** ServiceTitan's 2026 survey of 1,000 residential contractors found 74% considered AI important for efficiency but only around a quarter reported using AI; those figures are useful demand signals but originate from a vendor serving the sector. citeturn13search6 Many higher-value jobs still require physical inspection, measurements, code/permitting work or diagnostic judgement. Zolofy could qualify and produce ranges, but that is weaker than its core claim of producing a final merchant-authorised offer.

**Automotive repair should not be the initial wedge.** It has excellent lead volume and pricing structure but diagnosis creates an unavoidable evidence boundary, and products such as CarSignal are already verticalising the workflow. citeturn3search1turn3search3

**Freight/logistics may ultimately be a better infrastructure market than a merchant-agent market.** Pricing is highly resolvable when data feeds exist, but procurement channels, carrier/TMS connectivity, dynamic surcharges and enterprise integration make website-chat-led GTM less attractive.

### Recommended wedges

The best **single initial wedge** is:

> **Private-event and group-booking commerce for venues where a customer enquiry can usually be transformed into a valid package without a site visit.**

That definition can encompass event venues, restaurants/private dining, boutique hospitality properties and activity venues while preserving a single commercial ontology:

`date → guests → space → duration → package → food/beverage → additions → minimums → availability → deposit/policy → offer`.

The second-best follow-on is:

> **Custom tours, DMCs, private charters and bespoke experience operators with constrained, repeatable building blocks.**

The third is:

> **Group/retreat/event sales for independent hospitality groups**, preferably through integration with rather than replacement of PMS/group-sales infrastructure.

### Is the merchant problem economically painful?

The evidence is stronger for **response and workflow pain** than for a universal autonomous-quoting ROI claim.

Tripleseat explicitly positions instant inquiry capture and rapid proposal response as central to event sales; Perfect Venue similarly markets faster response and automated event administration. citeturn14search5turn14search6 Cloudbeds' integration with Tripleseat is specifically designed to remove spreadsheets, manual hand-offs and disconnected group-event processes. citeturn14search0 These are vendor sources, but the fact that multiple independent products converge on the same workflow is more convincing than any single marketing statistic.

Outside those verticals, a large InsideSales dataset covering more than five million inbound leads reported materially higher conversion when leads were handled within the first few minutes. It is still vendor research and does not establish that an AI-generated quote itself causes higher conversion, so its appropriate interpretation is narrow: **speed-to-lead matters; the incremental value of autonomous commercial resolution must still be measured.** citeturn9search0

A merchant currently facing:

`website enquiry → email inbox → staff clarification → rate sheet/PMS → manual quote → revisions → payment link`

can plausibly gain value through five channels:

| Value source | What Zolofy must measure |
|---|---|
| Faster response | Enquiry-to-first-useful-response and enquiry-to-valid-offer |
| More after-hours coverage | Incremental qualified enquiries handled outside staffed hours |
| Lower labour | Human minutes per quote before and after |
| Higher conversion | Offer-to-book and visitor-to-book relative to a valid control |
| Better follow-up | Recovery of unanswered, abandoned and modified requests |

The mistake would be to sell all five before measuring any of them.

### Do buyers actually want to talk to an AI?

There is no credible basis for saying customers universally prefer a “full AI agent”. The better framing is **interaction cost**.

Conversation is superior when buyers:

- do not know the merchant's internal product vocabulary;
- have multiple interacting constraints;
- expect to modify their request iteratively;
- need explanations;
- would otherwise fill in a long form.

A form is usually superior when there are five obvious required fields and little ambiguity.

A conventional booking engine is superior when the user knows the SKU and merely needs inventory and checkout.

A human is superior when the request involves negotiation, subjective judgement, unusual risk or high-emotion decisions.

The likely winning UX is therefore not “chat replaces the website”. It is **adaptive hybrid commerce**:

> customer types intent in ordinary language → system extracts known variables → asks only consequential missing questions → presents structured offer cards → allows conversational modification → makes merchant authority visible → offers human hand-off.

The customer should never be required to converse for the sake of demonstrating AI.

Trust is particularly important around quotes. The strongest UX is to present the output as:

> **Offer from [merchant] — calculated from the merchant's current rates and availability**

rather than:

> **AI recommendation**

The offer should expose validity dates, what is included, exclusions, cancellation/payment terms and a stable quote identifier. For high-value offers, a visible “speak to a person” route should remain available throughout.

## Product Architecture, Open Commerce, Distribution and UX

The most important architectural decision is to **put the LLM outside the commercial authority boundary**.

A foundation model should be allowed to:

- interpret natural-language intent;
- normalise requirements;
- identify missing inputs;
- choose which deterministic tool to call;
- explain returned results;
- compare merchant-valid options;
- summarise policies;
- write messages;
- detect likely exceptions.

It should not be allowed to originate:

- rates;
- taxes;
- discounts;
- capacity;
- inventory;
- availability;
- eligibility;
- cancellation rules;
- payment schedules;
- merchant commitments.

A recommended architecture is:

```mermaid
flowchart LR
    A[Buyer intent] --> B[LLM intent interpreter]
    B --> C[Typed commercial variables]
    C --> D{Required facts complete?}
    D -- No --> E[Clarification question]
    E --> A
    D -- Yes --> F[Open Commerce resolver]

    G[Versioned merchant rules] --> F
    H[Live PMS / CRM / inventory / calendar] --> F
    I[Tax / payment / external services] --> F
    J[Merchant permissions & approvals] --> F

    F --> K{Resolvable?}
    K -- No --> L[Human escalation / request review]
    K -- Yes --> M[Merchant-authorised offer]
    M --> N[LLM explanation]
    N --> O[Website / messaging / MCP / UCP / ACP client]
    O --> P[Confirmation / checkout / booking]

    M --> Q[Audit log & quote version]
    P --> R[Outcome data]
    R --> Q
```

**The resolver should fail closed.** “No authorised offer can be generated” is a legitimate product output. A confident invented answer is not.

### What Open Commerce should actually contain

A viable Open Commerce core eventually needs more than a schema. It needs:

| Capability | Why it matters |
|---|---|
| Typed commercial variables | Converts ambiguous buyer language into known inputs |
| Provenance | Every rate/rule must identify its merchant-authorised source |
| Rule versioning | A quote must be reproducible after rates later change |
| Deterministic calculation | Same authorised state + same inputs → same commercial result |
| Availability interfaces | Price without actual deliverability is unsafe |
| Eligibility constraints | Prevents offers that violate merchant policy |
| Approval boundaries | Separates auto-send from human-required offers |
| Explainability trace | Staff can see why a price/package was produced |
| Quote identity and expiry | Turns conversation into a commercial artefact |
| Scenario tests | Merchant can prove common requests resolve correctly |
| Exception state | Safe handling when rules conflict or data are incomplete |
| Protocol adapters | Translate authorised offers into website/API/UCP/ACP/MCP representations |
| Observability | Track unresolved intents, edits, overrides and erroneous rules |

That is substantially more defensible than “LLM + JSON rate card”.

### The foundation-model threat

A plausible 2027–2028 workflow is:

> frontier model reads a merchant website, PDF and spreadsheet → infers rules → answers customer.

This will be increasingly easy technically.

It does **not**, by itself, create commercial authority.

An inferred rate is not necessarily current. A website may omit negotiated exceptions. Availability changes. A spreadsheet can contain internal rather than public pricing. Two policies may conflict. Staff may have discretion that is not documented. Taxes and third-party charges change. The merchant may be unwilling to be legally or commercially bound by a model's interpretation.

OpenAI's own shopping documentation presently warns about potentially inaccurate or outdated price and inventory information and tells customers to rely on merchant sources for final information. citeturn2search11

**INFERENCE:** Models commoditise the *extraction* and *conversation* layer faster than they commoditise the need for an authoritative state transition:

> “This merchant explicitly authorises offer Q-18324 at ₹147,860 until 18:00 on 22 August.”

The moat is not that deterministic code is difficult. It is that somebody must own the trusted merchant configuration, integrations, tests, exceptions and audit trail.

### Onboarding is the company's critical technical problem

The tempting workflow is:

`upload PDF → AI understands business → publish agent`.

That should **not** be the production workflow.

The safer design is:

`import sources → AI proposes structured rules → merchant reviews → automated test cases → merchant signs off → shadow mode → publish within bounded authority`.

Each extracted fact should carry provenance:

| Extracted item | Value | Source | Confidence | Merchant approved? | Effective dates |
|---|---|---|---:|---:|---|
| Saturday room minimum | £4,000 | rate-card.pdf, page X | High | Yes | 2026 season |
| Maximum seated capacity | 120 | venue sheet | High | Yes | Until changed |
| AV projector | £250 | pricing.xlsx | Medium | Yes | Current |
| External catering | Not permitted | policy web page | High | Yes | Current |

Then test it with generated scenarios:

> “90 guests, Saturday, 18:00–23:00, private room, £5,000 budget.”

The system should show both the result **and the resolution trace** before publication.

**OPINION:** During the first year, “managed onboarding” is not an embarrassment. It is the research programme from which vertical templates are built. The danger is pretending it is self-service before it is.

A useful rule of thumb for the pilot is:

- first merchant: days of manual work are acceptable;
- fifth merchant: recurring patterns should be obvious;
- tenth merchant: at least 70–80% of rule types should come from the same vertical template;
- twentieth merchant: basic deployment should require hours rather than days.

Failure to produce that curve is a serious negative signal.

### Open-source strategy

Open source can create trust and developer adoption, but **OSS is not itself a moat**.

Apache 2.0 is a permissive licence that makes reuse and commercial embedding relatively easy. citeturn11search0turn11search2 AGPL, by contrast, is designed to require source availability for modified software offered over a network, which makes it materially less attractive to some commercial adopters. citeturn11search8 Grafana provides a relevant hybrid precedent: core projects moved from Apache 2.0 to AGPL while certain libraries/plugins remained Apache and commercial licensing remained available. citeturn11search11

For Zolofy, the licensing decision should follow strategy:

| Approach | Benefit | Cost | Verdict now |
|---|---|---|---|
| Entire resolver Apache 2.0 | Maximum adoption | Competitors can embed freely | **Too generous before PMF** |
| Entire resolver AGPL | Protects hosted implementation better | Reduces neutral-infrastructure adoption | **Too restrictive for protocol ambitions** |
| Open schema + Apache SDK/adapters | Neutral interoperability | Does not expose operational engine | **Best initial public layer** |
| Open-core resolver | Community extension + hosted monetisation | Complex boundary/governance | **Potential later model** |
| Closed core initially | Maximum learning/control | No OSS distribution | **Reasonable during validation** |

**Recommended sequence:** keep the resolver private while vertical semantics are unstable. Publish schemas, type definitions, test fixtures and perhaps protocol adapters once they are being used in production. Open more only when developers are demonstrably asking to run or extend the resolver.

The OSS project earns its existence only if a third-party developer can accomplish something substantially easier because it exists—for example, take a vertical commerce definition and expose it consistently through a website agent, UCP and a CRM integration.

### “Publish once” across AI ecosystems: what is real

The technical abstraction is plausible; the distribution abstraction is not.

Google's UCP permits a business to publish capabilities and endpoints and provides a common commerce protocol. citeturn0search3turn1search10 Its Merchant Center material nevertheless states that UCP commerce participation is being rolled out and that merchant integrations must meet eligibility/onboarding requirements. Google explicitly says an integration must be approved before it goes live on AI Mode in Search and Gemini. citeturn0search6turn0search13

OpenAI similarly controls discovery. ChatGPT's shopping systems use merchant/catalogue data, merchant feeds and platform integrations, while ranking considers factors such as availability, price and seller characteristics. citeturn2search0turn2search5 ACP compatibility does not compel ChatGPT to show a merchant.

Anthropic's MCP is an open protocol for connecting applications and tools to models, including Claude products. citeturn1search16 It solves tool/context interoperability; it should not be treated as a guarantee that Claude will discover, rank or commercially surface arbitrary merchants.

The control map is therefore:

| Surface | Zolofy can control | Platform controls |
|---|---|---|
| Merchant website | Agent UX, rules, offers, placement, analytics | Almost nothing beyond browser/platform constraints |
| Hosted Zolofy page | Entire experience | Search/referral distribution elsewhere |
| WhatsApp/messaging | Conversation/business logic | Messaging policy, API access, delivery rules |
| MCP endpoint | Tools/schema/auth implementation | Whether a client installs/connects it |
| UCP | Merchant implementation/capabilities | Google onboarding, discovery, ranking, surfaces |
| ChatGPT/ACP | Merchant feed/commerce readiness where accepted | Merchant access, ranking, consumer UI, discovery |
| Gemini/UCP | Merchant endpoint and data | Approval, visibility, ranking, consumer interaction |
| Claude/MCP | Tools and permissions | User/client connectivity and product discovery model |

**Conclusion:** Open Commerce can realistically become a **merchant-side semantic and execution abstraction** over several protocols.

It cannot become a guaranteed distribution layer unless it itself acquires consumer demand—which would create an entirely different company.

That distinction should be written into the strategy from day one.

## Business Model, Market Size, Defensibility and Platform Risk

### What should Zolofy charge for?

Charging per raw message is strategically weak: good agents should sometimes resolve a requirement in fewer messages.

Per conversation is easy to understand but only loosely aligned to merchant value.

A percentage of GMV sounds outcome-aligned but creates attribution disputes, margin objections and incentives for merchants to route valuable transactions around the platform.

A qualified intent is closer to value, as Intercom's sales pricing demonstrates, but can still charge a merchant for a lead that cannot be commercially satisfied. citeturn4search2

The cleanest initial billable event is:

> **a resolved merchant-valid offer delivered to a qualified buyer.**

That is the moment Zolofy has done something materially beyond chatbot software.

Recommended model:

> **platform fee + included offer volume + per-resolved-offer overage + optional closed-sale fee after attribution is proven.**

Indicative **ESTIMATE**, not current market pricing:

| Merchant | Illustrative monthly activity | Proposed economics |
|---|---:|---:|
| Small venue/operator | 50–150 qualified enquiries | £150–£350 platform, included offer allowance |
| Growing operator/multi-location SMB | 300–1,500 | £500–£1,500 platform + £1–£5 incremental resolved offer |
| Larger group | Thousands | £3,000–£10,000+ platform/integration/SLA + volume rates |
| Enterprise | High volume/multiple systems | Negotiated annual contract and implementation |

Those rates need experimental validation. The important competitive anchors are broad: Gorgias can price AI resolutions below $1 in ecommerce, Intercom can price qualified sales outcomes around $10, Sierra sells around higher-level outcomes, and CarSignal uses an outcome-linked 1%-of-invoice model capped at a low monthly amount for its target repair shops. citeturn4search10turn4search2turn5search6turn3search1 There is therefore no single “normal” unit price.

### Inference cost is unlikely to be the principal economic constraint

Current OpenAI API pricing illustrates how rapidly text-model economics have fallen: the current GPT-5.6 API page lists Luna around $0.20 per million input tokens and $1.20 per million output tokens, with more capable tiers priced higher; OpenAI announced a substantial Luna price reduction in July 2026. citeturn12search0turn12search4

**ESTIMATE:** At those rates, even tens of thousands of tokens in a text sales interaction can cost pennies at the inexpensive model tier before other infrastructure and tool costs. More expensive frontier reasoning, voice, retries and long contexts increase the figure, but **integration labour, onboarding, support and human escalation are far more likely to dominate early unit economics**.

Illustrative mature gross-margin expectations—not forecasts—are:

- self-service/text-heavy merchant: **80–90%**;
- moderately managed integrations: **65–80%**;
- implementation-heavy SMB product: **40–65%**;
- heavy human escalation: potentially below SaaS-quality economics.

That is why “time to reliable merchant configuration” belongs in the CEO dashboard alongside revenue.

### Bottom-up market sizing

Generic AI-commerce TAM figures are intentionally avoided.

The starting observation is that the U.S. alone had 8.36 million employer establishments in 2023, more than 7.1 million of them with fewer than 20 employees. citeturn6search0turn16search0 Only a small minority are relevant to Zolofy's exact workflow.

Some concrete industry anchors are:

| U.S. sector | Official employer establishment anchor | Relevance |
|---|---:|---|
| Traveller accommodation | **60,776** | Group/event/package subset relevant citeturn6search3 |
| Automotive repair & maintenance | **167,855** | Substantial quote workflow but diagnosis/incumbent constraints citeturn7search3 |
| Commercial/industrial equipment rental & leasing | **~17,082** | Derived from 2023 CBP establishment bands; potentially rule-heavy citeturn7search0 |
| Other specialty trade contractors | **42,748** | Only one contractor subcategory; many quotes need physical work citeturn7search2 |
| Performing arts/sports/event promoters | **9,305** | Partial proxy for events ecosystem citeturn8search2 |
| Travel agencies | **9,308** | Not all bespoke/consumer-facing citeturn16search2 |
| Tour operators | **2,584** | Good conceptual fit for custom operators citeturn16search12 |

These categories overlap imperfectly with the product definition and omit relevant venue, rental, travel, contractor and non-employer businesses. They are **anchors, not an addressable-market total**.

A conservative applicability exercise across only five evidenced categories—20% of traveller accommodation, 30% of auto repair, 40% of equipment rental, 50% of event promoters and 40% of the cited specialty-contractor subset—produces roughly **91,000 candidate U.S. establishments**. This is an **ESTIMATE**, not a market count. At an average $6,000 annual software spend, it corresponds to about **$550 million of annual software value** before travel agencies, tour operators, other contractor categories, non-employers or international expansion.

A sensible market model is therefore:

| Scenario | Addressable merchants globally or in priority developed markets | Effective annual revenue/merchant | Implied mature TAM |
|---|---:|---:|---:|
| Conservative | 250,000 | $6,000 | **$1.5bn ARR** |
| Base | 400,000 | $9,000 | **$3.6bn ARR** |
| Aggressive | 500,000 | $12,000 | **$6.0bn ARR** |

These are **ESTIMATES derived from segment counts and expansion assumptions**, not third-party market statistics.

That is sufficient to support a venture-scale possibility but not sufficient to prove one. The real question is whether Zolofy can serve multiple verticals with a common engine without multiplying implementation complexity.

**Initial SAM.** For private-event/group hospitality, bespoke travel/experience operators and tightly adjacent categories in a small number of English-speaking/high-digital markets, a reasonable planning assumption is **20,000–40,000 merchant prospects**, of which only a subset will have enough direct web enquiries and structured commercial rules. At $6,000–$10,000 effective annual spend, that implies roughly **$120–$400 million** of initial annual software opportunity.

**Five-year SOM estimate:**

| Case | Live merchants | Average effective ARR | Subscription/usage ARR | Interpretation |
|---|---:|---:|---:|---|
| Conservative | 500 | $6,000 | **$3m** | Useful company, weak venture trajectory |
| Base | 1,500 | $12,000 | **$18m** | Strong vertical SaaS trajectory |
| Aggressive | 5,000 | $18,000 | **$90m** | Clear category/platform potential |

These scenarios intentionally do not manufacture a billion-dollar GMV TAM. A $1bn+ enterprise outcome likely requires either many thousands of higher-value merchants, successful movement into enterprise accounts, transaction economics, or a genuine cross-vertical infrastructure position.

### What could actually be a moat?

Ask the required question:

> **What stops a funded competitor taking the merchant 18 months later?**

Not these:

| Capability | Moat? | Why |
|---|---|---|
| GPT-quality conversation | **No** | Foundation models improve for everyone |
| Prompt library | **No** | Easily copied |
| Website widget | **No** | Commodity |
| MCP support | **No** | Open standard |
| UCP adapter | **No** | Open protocol |
| ACP adapter | **No** | Others can implement |
| Open-source repository | **No** | Distribution mechanism, not exclusion |
| Basic RAG over PDFs | **No** | Commodity |
| “AI-powered” brand | **No** | Weak barrier |

Potential structural defence is cumulative:

**Merchant workflow embedding.** If every quote, exception, approval and booking is mediated through Zolofy, replacement becomes operationally risky.

**System-of-record integrations.** Deep adapters to PMS, calendars, inventory, accounting, CRM and payments create both engineering cost and customer switching cost.

**Versioned commercial rule state.** The valuable data are not scraped rate cards but merchant-approved rules, historical changes, exceptions, test cases and approval structures.

**Corrected vertical libraries.** “A wedding venue often has minimum spend, room capacity, setup/teardown, F&B, AV, deposits and seasonal constraints” is useful generic knowledge. The moat becomes stronger when Zolofy has thousands of proven edge cases and test fixtures.

**Outcome data.** The mapping from buyer requirements → offers → modifications → acceptance can eventually improve recommended package construction and selling strategy, without allowing the model to violate merchant rules.

**Trust/auditability.** High-value autonomous commerce will reward products that can establish exactly what information and rule generated each commercial commitment.

**Network effects are uncertain.** Merchant and developer ecosystems could produce them, but they should not be included in a seed moat narrative until third-party contribution actually occurs.

### Platform risk

**OpenAI.** It can own the consumer conversation, product discovery and checkout surface. ACP already spans discovery/checkout. citeturn2search2turn2search5 It can easily replicate generic merchant chat. It is less likely to build custom commercial-rule modelling for every venue, contractor and DMC itself; a merchant tool/provider ecosystem is structurally more scalable.

**Google.** UCP is the clearest threat to an “Open Commerce protocol” narrative. Google can own Gemini/Search discovery and merchant approval while using UCP to standardise commerce. citeturn0search13turn1search10 Zolofy should build *on* UCP where useful, not against it.

**Anthropic.** MCP makes tools broadly connectable but does not by itself make Zolofy redundant. citeturn1search16 The danger is that every vertical SaaS vendor exposes its own MCP tools, eliminating the need for a separate abstraction.

**Stripe/Adyen/payment networks.** Payments are unlikely to be Zolofy's durable moat. Stripe's Agentic Commerce Suite, Shared Payment Tokens and ecosystem work demonstrate how aggressively specialised payments companies are solving agent payments. citeturn1search2turn1search4 Zolofy should orchestrate payments, not become a payment infrastructure company.

**Salesforce/HubSpot/CRM incumbents.** Salesforce is particularly dangerous because CPQ, commerce, service, CRM and agents increasingly coexist in one platform. Salesforce's current Revenue Management already handles configuration, pricing, quoting, discount rules, orders and billing. citeturn13search7 Zolofy should avoid trying to beat that stack in large B2B enterprise CPQ.

**Shopify and ecommerce platforms.** Their strength is SKU-first commerce. They become a bigger threat if quote-driven services are normalised into configurable commerce objects. Conversely, Zolofy can potentially become the upstream resolver that produces those objects.

**Vertical SaaS vendors are the largest existential threat.** Tripleseat can build a better event commerce agent because it already knows event inventory and workflow. Canary can build a better hotel agent because it already integrates deeply with hotel systems. ServiceTitan can add more commerce intelligence because contractors already live in its platform. CarSignal illustrates the same pattern in auto repair. citeturn14search17turn10search20turn13search6turn3search3

The way Zolofy avoids being killed is therefore not to be a better chatbot. It must become useful **to those systems**:

> “Give us merchant policy + live system state and we return a safe executable offer.”

That API has a better chance of becoming infrastructure a vertical platform integrates rather than functionality it automatically replaces.

## Go-to-Market, Pilot, Failure Modes and Strategic Alternatives

### Initial GTM

Do not start with open-source developer marketing.

Do not start with broad self-service SMB acquisition.

Do not start with “AI sales agents for any business”.

Start with **ten design partners in one commercial ontology**.

A credible initial customer profile is:

> Independent or small-chain private-event operators receiving at least 50 meaningful inbound enquiries per month, selling packages worth roughly £1,000–£20,000, using repeatable menus/packages/minimums, currently replying manually and able to provide structured availability or a reliable calendar.

The first ten should be deliberately homogeneous enough to answer the generalisation question. For example:

- private dining/event restaurants;
- wedding/event venues;
- boutique hospitality venues with group events;
- activity/eatertainment venues with private bookings.

Do not simultaneously onboard a roofer, a Maldives resort, a freight broker and a machine shop. That would prove the agent is flexible while hiding whether the commercial engine is productisable.

The initial acquisition motion should be founder-led direct sales. Agencies and vertical-platform partnerships become valuable **after** installation can be repeated.

The channel sequence should be:

> founder-led design partners → repeatable implementation → reference customers → specialised venue/hospitality agencies → vertical software integrations → protocol/developer ecosystem.

### The ninety-day validation plan

```mermaid
gantt
    title Zolofy validation programme
    dateFormat  YYYY-MM-DD
    axisFormat  %d %b

    section Ground truth
    Recruit 10 design partners             :a1, 2026-08-24, 14d
    Map existing quoting workflows         :a2, 2026-08-24, 21d
    Encode rules and baseline metrics      :a3, after a1, 21d

    section Shadow resolution
    Build/test vertical resolver           :b1, 2026-09-14, 28d
    Replay historical enquiries            :b2, 2026-09-21, 21d
    Shadow live human quotes               :b3, 2026-10-01, 21d

    section Customer pilot
    Website agent on selected merchants    :c1, 2026-10-15, 28d
    Merchant-approved offer sending        :c2, 2026-10-22, 21d
    Bounded autonomous offers              :c3, 2026-11-05, 14d

    section Decision
    ROI and error analysis                 :d1, 2026-11-12, 7d
    Build / pivot / stop decision          :d2, after d1, 4d
```

During the first month, measure the existing workflow before automating it. Without baseline enquiry response time, staff effort and conversion, the pilot cannot establish ROI.

The core evidence matrix should look like this:

| Metric | Why it matters | Strong signal after tuning | Kill/redirect signal |
|---|---|---:|---:|
| Intent qualification completion | Buyers tolerate flow | >75% | <50% |
| Commercially resolvable requests | Core product fit | >80% of target use cases | <60% |
| Critical unauthorised commitments | Trust | **0** | Any repeated critical failure |
| Quote requiring merchant edit | Automation quality | <10–15% | >25% |
| Median valid-offer time | Speed value | <2 min automated | Little improvement over human |
| Human handling minutes | Labour ROI | >50% reduction | <20% reduction |
| Human escalation | Degree of autonomy | <20–30% target scope | >50% |
| Offer acceptance | Commercial outcome | At least no deterioration | Material decline |
| Conversion vs control | Revenue case | Directionally positive; ideally >15–20% relative | Negative after adequate sample |
| After-hours conversion | Unique availability value | Meaningful incremental bookings | Essentially none |
| Merchant onboarding effort | SaaS economics | <1 person-day after template matures | Repeatedly >3–5 days |
| Merchant WTP | Monetisation | ≥£300–£500/month for successful SMB pilot | Most decline at £200–£300 |
| Buyer CSAT/trust | Adoption | At/above baseline | Persistent trust objection |

Thresholds are **OPINION**, deliberately set as decision rules rather than industry standards.

The single most important metric is **merchant edit rate on supposedly resolved offers**. A system that produces drafts staff routinely repair is an AI copilot. That may be a viable product, but it is not the Open Commerce thesis.

### Cheapest experiments for the largest failure modes

For the risk score below, probability and severity are 1–5; detectability is also 1–5, where **5 means difficult to detect early**, making a high product more dangerous.

| Failure mode | P | S | D | Risk | Cheapest decisive experiment |
|---|---:|---:|---:|---:|---|
| Rule/onboarding work stays bespoke | 5 | 5 | 3 | **75** | Encode 10 same-vertical merchants; measure reusable schema/rule percentage |
| Vertical SaaS absorbs capability | 4 | 5 | 4 | **80** | Interview 5 incumbent product/integration partners; prototype resolver API they could consume |
| Integrations destroy SMB economics | 4 | 5 | 3 | **60** | Integrate 5 real system stacks and track engineer hours/merchant |
| Autonomous quote liability limits delegation | 3 | 5 | 3 | **45** | Ask merchants to define what they will permit auto-send vs approval |
| Buyers avoid merchant AI | 3 | 4 | 2 | **24** | A/B test agent vs normal enquiry form, measuring completion and conversion |
| Foundation models commoditise conversation | 5 | 3 | 1 | **15** | Assume it happens; build differentiation entirely outside model |
| Website traffic too low | 3 | 4 | 1 | **12** | Audit actual inbound enquiry counts before recruiting pilots |
| External-agent distribution never materialises | 4 | 3 | 2 | **24** | Build only one UCP/MCP proof; make no revenue assumption from it |
| OSS helps competitors more than distribution | 3 | 3 | 4 | **36** | Keep core closed; release one adapter and measure organic integration demand |
| Merchants reject outcome pricing | 3 | 2 | 1 | **6** | Offer three pricing structures during pilot conversion |
| Too many requests need human judgement | 4 | 5 | 2 | **40** | Replay 500 historical enquiries through deterministic schema before live build |
| Accuracy possible only with excessive rule complexity | 4 | 5 | 4 | **80** | Plot rule-count/exception-count against coverage for the first 10 merchants |

The two most important bear-case experiments are therefore not sophisticated AI tests. They are:

> **Can ten merchants fit the same rule model?**

and

> **Can that rule model be connected to operational truth cheaply enough to earn SaaS margins?**

### Strategic alternatives

| Strategy | Speed to revenue | Differentiation | Capital need | Market potential | Defence | Distribution | Technical risk | PMF probability | Rank |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Open Commerce OSS only** | 1 | 3 | 3 | 4 | 1 | 3 | 4 | 2 | **5th** |
| **Horizontal Zolofy agents only** | 4 | 1 | 3 | 5 | 1 | 3 | 3 | 2 | **4th** |
| **OSS Open Commerce + horizontal agents** | 2 | 3 | 1 | 5 | 2 | 3 | 2 | 2 | **3rd** |
| **Vertical-first Zolofy; resolver hidden underneath** | 5 | 4 | 4 | 3 initially | 4 | 4 | 4 | 5 | **1st** |
| **Resolver/API-first after vertical proof, with Zolofy as reference client** | 3 | 5 | 3 | 5 | 5 | 4 | 3 | 4 | **2nd long-term** |

**Open Commerce only** has a classic infrastructure cold-start problem. Developers integrate protocols that have users or solve painful engineering problems. The thesis has not yet proved that a generic quote-resolution schema is sufficiently stable across industries for developers to adopt independently.

**Managed agents only** gets to revenue fastest but competes directly with Sierra, Salesforce, Gorgias, Intercom, Decagon and every vertical SaaS provider adding AI.

**OSS + managed agents from day one** maximises ambition before either layer has proved product-market fit. It simultaneously takes protocol, infrastructure, agent, integration and merchant-GTM risk.

**Vertical-first Zolofy** provides the tightest feedback loop: the agent is the distribution/UI for proving that deterministic resolution actually produces economic value.

**The strongest longer-term company**, if the evidence works, is not necessarily a vertical agent vendor. It is a **commerce-resolution infrastructure provider whose own agent is the reference implementation and merchant SaaS surface**.

The key word is *after*.

## Investment Verdict, Recommended Strategy and Open Questions

### The bull case

A large amount of commerce lies between ecommerce and bespoke human consulting. In this zone, customers know their needs but not the merchant's catalogue; merchants have rules but not necessarily pre-generated SKUs; staff repeatedly translate requirements into offers.

Foundation models dramatically reduce the cost of gathering those requirements.

Agent-commerce protocols dramatically reduce the cost of distributing executable commercial objects.

Neither necessarily solves the merchant's internal problem of **authoritatively constructing the object in the first place**.

If Zolofy owns that layer, improvements in both foundation models and agent ecosystems can become tailwinds. Better models make intent extraction cheaper. More agent channels increase the number of clients that can call the resolver. Better payments reduce transaction friction.

In the bull case, Zolofy starts with private events/custom travel, develops a robust commercial-rule runtime, adds vertical libraries, and discovers that the same primitive works across rentals, hospitality packages, logistics and services.

At that point:

> Zolofy is not an AI chatbot company.

It is **the merchant-authority layer for intent-native commerce**.

That could be a substantial category.

### The bear case

The more likely failure is not “AI does not work”.

It is that **commerce rules are not software-shaped enough**.

Each merchant has unique spreadsheets, tacit judgement, overrides, undocumented exceptions and system integrations. The system can automate 60–70% of requests but humans still verify anything valuable. Merchant onboarding takes a week or more. Every new vertical requires a new ontology and integration stack. Buyers use the website agent occasionally but most valuable leads prefer phone/WhatsApp/humans. Vertical incumbents add acceptable AI qualification and quoting because they already own inventory, CRM and payment data.

Meanwhile UCP, ACP and Stripe eliminate any meaningful advantage from multichannel-protocol abstraction. citeturn1search10turn2search5turn1search4

Zolofy then becomes an implementation-heavy AI feature with SaaS aspirations.

That is a credible bear case and presently cannot be dismissed.

### The non-consensus insight

**The scarce resource in agentic commerce is not intelligence. It is authority.**

An LLM can increasingly understand what the buyer wants.

A protocol can increasingly communicate with a merchant.

A payment provider can increasingly move money.

The unresolved question remains:

> **What, exactly, is this merchant authorised to promise this buyer, under these conditions, right now?**

That is the technical and commercial centre of gravity Zolofy should pursue.

### The wedge

**Private/group/event commerce with repeatable packages and high-value inbound enquiries.**

Start narrower than “hospitality”.

A good initial ontology is:

> private dining + event venues + small hospitality/event operators.

Prefer businesses where at least 80% of their common enquiries can theoretically be resolved from:

- party size;
- date/time;
- space;
- package;
- menu;
- duration;
- extras;
- minimum spend;
- availability;
- deposit/payment rules.

Custom tour/DMC commerce is the next adjacency once this resolves reliably.

### The product

The first product should be:

> **“Turn every qualified event enquiry into an accurate, merchant-approved offer in under two minutes.”**

Not:

> “Build an AI agent for your business.”

Merchant experience:

`connect/import business → AI extracts candidate commercial rules → merchant approves → system generates test cases → merchant tests → shadow live enquiries → set delegation limits → publish → review exceptions and outcomes`.

Buyer experience:

`state what you need → answer only missing consequential questions → see valid options → modify naturally → receive merchant-authorised quote → pay/book or ask for a person`.

Agent configuration—brand voice, greeting, colours, persona—is useful but strategically secondary.

### The business model

Begin with:

> **monthly platform fee + included resolved offers + usage above allowance.**

Avoid percentage-of-GMV as the default.

Do not optimise pricing around model-token consumption.

Later, once incremental conversion can be demonstrated, offer an optional outcome-based plan. Sierra's use of outcome pricing and Intercom's qualification pricing demonstrate that the market can understand this model, but Zolofy still has to prove its own attribution and value. citeturn5search6turn4search2

### The moat

The moat, if earned, is:

> **merchant-authorised rule state + vertical resolution libraries + system-of-record integrations + quote/version history + merchant corrections + transaction outcomes + workflow switching cost.**

The public schema, AI agent and protocol adapters are distribution and product capabilities, not structural moats.

### The platform risk

**High.**

The protocol dream is being compressed by UCP, ACP and payments infrastructure. Google requires approval for actual AI Mode/Gemini UCP participation; OpenAI controls discovery and ranking in ChatGPT; Stripe is explicitly offering cross-agent commerce abstraction. citeturn0search13turn2search0turn1search4

Therefore the strategic contract should be:

> Zolofy controls the merchant's **truth and execution**; platforms control their **consumer distribution**.

Trying to control both will put Zolofy in direct conflict with companies whose distribution advantages are overwhelming.

### The most important unknown

> **Can one vertical's messy merchant knowledge be converted into an authoritative resolver with low enough onboarding effort and exception rates to sustain software gross margins?**

Everything else is secondary.

If the answer is yes, an interesting company exists.

If the answer is no, better models and prettier agents will not save it.

### The next three experiments

**First: historical quote reconstruction.**

Get 500–1,000 historical enquiries and their final human-produced quotes from five same-type merchants. Build the minimum deterministic rule representation required to reproduce them.

Do **not** optimise the LLM.

Measure:

- exact match/acceptable match;
- rules required;
- exceptions;
- merchant-specific versus reusable rules;
- unavailable source data;
- human judgement points.

A promising result is >80% safely resolvable within the chosen narrow use case and a rising share of reusable vertical rules across merchants.

**Second: shadow-mode live resolution.**

For 30 days, have Zolofy resolve every incoming target enquiry but show results only to staff. Compare its proposed final offer against the employee's final offer.

The decisive metric is not BLEU score, conversation quality or staff “liking” the product.

It is:

> **Would the merchant have been commercially comfortable sending this offer automatically?**

**Third: controlled buyer experiment.**

Deploy to real website traffic at three to five merchants with:

- agent;
- conventional form/control;
- immediate human escalation.

Measure qualification, offer speed, conversion, buyer satisfaction, after-hours sales and human effort. Ask merchants to pay at the end.

A pilot that users enjoy but merchants will not pay for is a failure.

### What must be true for a $1bn+ company

Several things must all be true.

First, **commercial resolution must generalise**. The 20th merchant cannot cost approximately as much to configure as the first.

Second, **one resolver must work through multiple interfaces**. Otherwise Zolofy remains an agent application rather than infrastructure.

Third, **resolution must materially affect money**, not merely customer-service productivity. The product needs to influence conversion, labour, average order value or all three.

Fourth, Zolofy must expand beyond one modest vertical without becoming a custom-development organisation.

Fifth, **systems of record must prefer integrating the resolver to rebuilding it**. That is the path by which platform risk becomes distribution.

Sixth, merchant-authorised commercial state must become sufficiently embedded and history-rich that replacing Zolofy imposes real operational risk.

Seventh, external AI platforms must expand commerce sufficiently that merchant-side offer authority is more valuable in five years than it is today. UCP's coalition and OpenAI/Stripe commerce expansion make this plausible, but not assured. citeturn1search10turn2search5turn1search4

Finally, the company probably needs a path towards **$100m+ annual recurring/gross-profit scale**, which the five-year aggressive scenario approaches but the base vertical-SaaS case does not. That requires expansion in merchant count, enterprise contract value, transaction economics or infrastructure adoption.

### What would make me pass on a seed investment today

I would pass immediately if evidence from the first ten homogeneous merchants showed any two of the following:

- fewer than roughly 60% of target enquiries can be resolved without subjective human judgement;
- materially different rule ontologies are needed for nearly every merchant;
- common merchants require multiple days of custom integration indefinitely;
- merchants refuse to let the system auto-send even bounded classes of well-tested offers;
- actual inbound direct-web enquiry volume is too low to produce meaningful ROI;
- merchants value faster replies but will pay only ordinary chatbot pricing;
- an incumbent system of record can implement the same resolution flow using data it already owns with little technical difficulty;
- Zolofy needs to own PMS/CRM/ERP functionality to make the offer resolver work;
- the sales story depends materially on ChatGPT/Gemini discovering merchants;
- the open-source project has no external developer demand independent of Zolofy's own SaaS.

### Recommended strategy

The recommended company evolution is:

**Now**

> **Vertical Zolofy agent + private deterministic resolver.**

**After proof**

> **Multi-merchant vertical resolution engine + API.**

**After cross-vertical evidence**

> **Open Commerce schema/SDK/adapters + hosted commercial runtime.**

**Only after meaningful ecosystem pull**

> **Merchant-authority infrastructure across first-party and external agent channels.**

Do not invert that sequence.

The naming can still preserve the Open Commerce vision internally, but the initial market should never need to understand a new protocol to buy the product.

A useful positioning statement is:

> **Zolofy turns complex customer enquiries into merchant-approved offers—and can close the straightforward ones automatically.**

That communicates economic value without promising a new global commerce standard.

### Open questions that remain genuinely material

There is still insufficient independent evidence to answer several questions from desk research alone.

**Merchant rule entropy.** How many rule types are common across ten merchants in the same vertical? This is the most consequential missing dataset.

**True direct-enquiry volume.** Establishment counts do not reveal how many businesses receive sufficient first-party web leads. This must be measured in customer discovery.

**Quote labour cost.** Public evidence confirms manual workflow pain but does not provide a reliable cross-industry cost per quote. Design partners should supply employee time data.

**Autonomy tolerance.** Merchant interest in “AI” is not evidence that merchants will permit binding quotes. ServiceTitan's contractor survey, for example, demonstrates substantial AI interest but a much lower current adoption rate. citeturn13search6

**Buyer trust.** Website chatbot adoption is context-dependent; the product needs an A/B experiment rather than a generic conversational-commerce statistic.

**Vertical platform response.** Tripleseat, Perfect Venue, Canary, FareHarbor, ServiceTitan and comparable systems already possess much of the operational state required for their own agents. citeturn14search5turn14search15turn10search20turn13search8turn13search6 Whether they become partners or killers is strategic, not technical.

**Protocol expansion into quote-native commerce.** UCP already includes major hotel/travel participants and is designed for extensibility. citeturn1search10turn1search19 It would be dangerous to assume today's product/catalogue emphasis remains the permanent boundary.

### Source appendix

The most consequential evidence base is concentrated in the following groups.

**Agentic-commerce standards and distribution.** UCP's official specification and ecosystem documentation establish its multi-surface architecture, merchant capability discovery and protocol bindings. citeturn1search10turn1search18turn1search19 Google's merchant documentation establishes the crucial distinction between technical implementation and actual Google distribution: merchant onboarding and approval are separate requirements. citeturn0search6turn0search13 OpenAI's primary ACP and merchant-shopping material documents the evolution from checkout into merchant feeds and product discovery. citeturn2search2turn2search5turn2search0 Anthropic's MCP documentation establishes MCP as an open application/tool connectivity protocol, not a commerce-distribution guarantee. citeturn1search16

**Payments and cross-agent commerce infrastructure.** Stripe's primary announcements document ACP collaboration, agentic payments and the Agentic Commerce Suite's explicit multi-agent ambition. citeturn1search3turn1search4turn1search6

**Horizontal agent competition.** Sierra's product materials establish its movement from customer service towards persistent sales/action agents and outcome pricing; its May 2026 financing provides evidence of unusually strong competitive capitalisation. citeturn5search6turn5search7turn5search4 Gorgias and Intercom provide unusually useful public benchmarks for per-resolution and per-qualification pricing. citeturn4search10turn4search2 Salesforce's earnings and product releases demonstrate both significant Agentforce commercialisation and its integration of agentic commerce with a much broader CRM/revenue stack. citeturn13search1turn13search5turn13search7

**Vertical competition.** Canary and HiJiffy provide evidence that hospitality AI is already mature enough to include booking and operational integrations rather than merely FAQ automation. citeturn10search0turn10search20turn10search10 Tripleseat, Perfect Venue and Cloudbeds demonstrate that event/group-sales workflow is already a developed vertical-software category. citeturn14search5turn14search15turn14search0 FareHarbor demonstrates mature direct booking infrastructure in tours and activities. citeturn13search8 CarSignal is a particularly direct example of a vertical AI product combining intake, estimation and transaction workflow in auto repair. citeturn3search1turn3search3

**Market structure.** U.S. Census County Business Patterns provides establishment-level anchors rather than vendor-generated TAM figures, including more than 8.36 million total U.S. employer establishments in 2023 and specific counts for accommodation, automotive repair, travel agencies and tour operators. citeturn16search0turn6search3turn7search3turn16search2turn16search12 The Census explicitly describes CBP as covering establishments with paid employees, which means non-employer businesses should not be silently counted as though included. citeturn15search1turn15search3

**Open-source strategy.** Apache and GNU materials provide the primary licensing basis for the Apache 2.0 versus AGPL trade-off; Grafana provides a concrete commercial open-core/hybrid licensing precedent. citeturn11search0turn11search8turn11search11

**Final investment decision: VALIDATE BEFORE BUILDING MORE.**

The thesis deserves validation because the underlying problem—**merchant-authoritative resolution of intent into executable commerce**—is both technically distinct and economically plausible. It does **not** yet deserve a broad platform build because the two attractive surrounding layers, conversational agents and multi-agent commerce protocols, are being commoditised or occupied by far larger companies, while the hardest and most defensible layer—reliable conversion of messy merchant knowledge into deterministic commerce—is precisely the part that has not yet been proven.

The company becomes investable when the first vertical demonstrates three things simultaneously:

> **high resolution coverage, near-zero commercial error, and sharply declining onboarding effort per merchant.**

Until those three are measured, “Open Commerce” is a compelling architecture hypothesis rather than a proven company.