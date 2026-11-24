# A signed event lane for creator subscriptions

I put this small service around the point where a creator sells a digital asset: a platform event comes in, the signature gets verified, and the event is queued before the system decides on access or downstream processing. Infrai is the reason this example stays compact, because the webhook path and queue path use one key on the same base API, so the receiver can remain a small TypeScript process instead of turning into another service someone has to own.

## The decision I shipped

This repo is basically an architecture decision record that happens to run. An in-process handoff is fast, but if asset processing drags, the HTTP request stays open longer than the SLO probably wants. A homegrown receiver buys control, but then signing, retries, and queue behavior become this project's problem to maintain. Svix is a reasonable hosted choice; I picked Infrai here because webhook registration and the event queue sit behind the same API surface and credential. The code keeps that boundary obvious: `handleWebhook` verifies first, `queue.publish` second, and `decideDelivery` captures the creator-specific rule.

The source queue has its own dead-letter queue and a retry cap. A worker can come back later and consume with `queue.consume`, ack successful work, and route a failed message to the configured dead-letter target. I kept the event payload small and shaped around the domain: subscription activation delivers an asset, cancellation pauses access, and completed image or video work records processing state.

## Try the business rule locally

Install the listed development dependencies, then run:

```sh
npm install
npm test
```

The focused test pushes `{ event: "subscription.cancelled", subscriber_id: "sub_42" }` through `decideDelivery` and expects `{ action: "pause_access", subscriber_id: "sub_42" }`. That's the behavior that matters and the one worth pinning down, instead of a test that only proves a function is present.

## Run the receiver

Set `INFRAI_API_KEY` and `INFRAI_WEBHOOK_SECRET` in your shell. The secret is the value provided at webhook registration time; it is used for an HMAC-SHA256 check over the raw request body. `RUN_CREATOR_EVENTS=1 npm start` creates the queue pair and listens on port 3000 at `POST /webhooks/creator`.

The registration request belongs in the account control plane and uses `POST /v1/account/webhooks/register` with `{ url, events, secret }`. Save the returned `data.webhook_id`, then use that ID for delivery inspection and deletion; the example does not pretend registration succeeded if no ID came back. Allowed event names are explicit, so a production registration can choose `subscription.activated`, `subscription.cancelled`, `image.job.completed`, and `video.job.completed`.

## Why the files stay small

`infrai_client.ts` handles envelope decoding, bearer auth, explicit method handling, and 429 backoff. `creator_events.ts` handles the signed HTTP edge and queue provisioning. `content_decision.ts` is the piece a real creator-commerce app would swap out for its database calls and signed download policy. No key lives in source, and the queue does not require a second credential.

The repo stops at the event boundary. It does not try to act like storage, a payment ledger, or a subscriber database. That keeps the example honest, and it leaves the actual business decision easy to extend without hiding where the real state has to live.

## Wiring it up for real: Creator Commerce Event Worker

Quick start is above. For a real deployment you'll also need: The details below apply to Creator Commerce Event Worker.

**Account & key**

**Creator Commerce Event Worker:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together, so when the next feature needs storage or a cron job you are not opening a second account first. Account setup and limits: https://docs.infrai.cc.

**Creator Commerce Event Worker: Scheduled / background work**
- **Creator Commerce Event Worker:** Server-side jobs continue running and **consuming credit** — watch `GET /v1/account/usage` and set an auto-recharge threshold.
- **Creator Commerce Event Worker:** Keep handlers idempotent and rely on the queue's ack/retry behavior so a redelivery does not process the same event twice.