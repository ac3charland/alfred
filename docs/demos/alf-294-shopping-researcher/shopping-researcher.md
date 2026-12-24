---
branch: claude/nifty-rubin-04hcii
---

# ALF-294 — Shopping requests in the research routine

*2026-12-24T19:02:45.082Z*

A Research item that asks **which product to buy** now gets a shopping report: a first choice and alternatives, a comparison table, and links to order. Open questions keep the report they had. The research skill makes the call from the brief, so the Routine's saved prompt is unchanged.

**1. Dispatch is the same.** The capture *Best robot vacuum under $400* was classified Research, dispatched, and is now researching in the Reader.

![](shopping-researcher-image-1.png)

**2. A live run of the skill, and what it could not show.** A fresh agent was given the saved prompt and that dispatch's payload, and followed the skill through to a 200 from the delivery route. It recognised a shopping request and used the shopping shape. The container it ran in blocks review and shop sites, so it could open no product page. As the skill requires, it invented no URL; [its report](live-run-report.md), as delivered and unverified, said:

> - **Roborock Q7 M5+** — no order link confirmed
> - **eufy C10 (Auto-Empty)** — no order link confirmed
> - **Tapo RV30 Max Plus** — no order link confirmed

So a real run with confirmed order links has **not** been seen yet; that needs the Routine's own environment, which has full network access. The rest of this doc uses `report.md`, a hand-written sample in the same shape with placeholder products and shops.

**3. Order links survive delivery and reach the summariser.** The block boots the app, delivers the sample, and builds the Worker's summary request from the HTML alfred stored. The sample cites source [2] in its text while link [2] is a shop, the mix-up the prompt warns the model about.

```bash
docs/demos/alf-298-research/with-app.sh docs/demos/alf-294-shopping-researcher/order-links.mjs
```

```output
delivered → 200

Where to order, as the summariser reads it:
Prices as seen on 2026-12-24.
Sample Lamp One — Maker Store [2] , $79; Shop A [3] , $84
Sample Lamp Mini — Shop A [4] , $45
Sample Lamp Clamp — no order link confirmed

and what each number opens:
  [2] https://maker.example.com/lamp-one
  [3] https://shop-a.example.com/p/lamp-one
  [4] https://shop-a.example.com/p/lamp-mini
```

**4. The order links in the Reader.** The gist leads with the pick and its price, and each pick with a confirmed page has its order link, under *Further reading*; the pick without one is skipped. A Sonnet agent answered the exact request from step 3, standing in for the Worker's API call, and the Worker's own code turned its link numbers into these URLs. This deployment has no Instapaper; with it configured, the same links are a tick list, each opened by its ↗.

![](shopping-researcher-image-2.png)

**5. The Inbox classifier's boundary.** A Haiku agent was given the new classifier prompt and twelve captures, once each. Research: *best standing desk for a small room*, *which e-reader should I get mum for her birthday?*, *find a good carry-on suitcase under $250*, *noise cancelling earbuds: AirPods Pro vs Bose QC*, *what's the evidence on creatine for older adults*. Task: *buy milk*, *order more dishwasher tablets*, *buy the Sony XM6 headphones*, *book a plumber for the kitchen sink*, *look up what time the hardware store closes*, *return the toaster to Target*. Left blank: *new desk lamp*.
