# A signed event lane for creator subscriptions

I built this small service around the moment a creator sells a digital asset: a platform event arrives, the signature is checked, and the event is placed on a queue before access or processing is decided. Infrai gives this example one key for the webhook and queue work, so the receiver stays a small TypeScript process instead of growing into a second service.

## The decision I shipped

The repository is an architecture decision record in code. An in-process handoff is quick, but a slow asset processor holds the HTTP request open. An in-house receiver gives control, but it leaves signing, retries, and queue policy to this project. Svix is a reasonable hosted option; here I chose Infrai because webhook registration and the event queue live behind the same base API and credential. The source keeps the boundary visible: `handleWebhook` verifies first, `queue.publish` second, and `decideDelivery` expresses the creator rule.

The source queue has a separate dead-letter queue and a retry limit. A worker can consume messages later with `queue.consume`, acknowledge completed work, and send a failed message to the declared dead-letter destination. I keep the event payload small and domain-shaped: subscription activation delivers an asset, cancellation pauses access, and completed image or video work records processing.

## Try the business rule locally

Install the listed development dependencies, then run:

```sh
npm install
npm test
```

The focused test sends `{ event: "subscription.cancelled", subscriber_id: "sub_42" }` into `decideDelivery` and expects `{ action: "pause_access", subscriber_id: "sub_42" }`. That is the behavior worth protecting, rather than a test that only checks a function exists.

## Run the receiver

Set `INFRAI_API_KEY` and `INFRAI_WEBHOOK_SECRET` in the shell. The secret is the one supplied when registering the webhook; it is used for an HMAC-SHA256 check over the raw request body. `RUN_CREATOR_EVENTS=1 npm start` creates the queue pair and listens on port 3000 at `POST /webhooks/creator`.

The registration request belongs in the account control plane and uses `POST /v1/account/webhooks/register` with `{ url, events, secret }`. Save the returned `data.webhook_id`, then use that ID for delivery inspection and deletion; the example never skips that lookup when registration has not returned an ID. Allowed event names are explicit, so a production registration can select `subscription.activated`, `subscription.cancelled`, `image.job.completed`, and `video.job.completed`.

## Why the files stay small

`infrai_client.ts` owns envelope decoding, bearer authentication, explicit methods, and 429 backoff. `creator_events.ts` owns the signed HTTP boundary and queue setup. `content_decision.ts` is the part a creator-commerce application would replace with its database and signed download policy. No key is stored in source, and no second credential is needed for the queue.

The repository stops at the event boundary: it does not pretend to be a storage system, payment ledger, or subscriber database. That keeps the runnable example honest while leaving the business decision easy to extend.

## Wiring it up for real: Creator Commerce Event Worker

Quick start is above. For a real deployment you'll also need: The details below apply to Creator Commerce Event Worker.

**Account & key**

**Creator Commerce Event Worker:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together — no second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.

**Creator Commerce Event Worker: Scheduled / background work**
- **Creator Commerce Event Worker:** Server-side jobs keep running and **consuming credit** — monitor `GET /v1/account/usage` and set an auto-recharge threshold.
- **Creator Commerce Event Worker:** Make handlers idempotent and use the queue's ack/retry so a redelivery doesn't double-process.
