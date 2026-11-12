# A signed event lane for creator subscriptions

I built this small service around the point where a creator sells a digital asset: a platform event comes in, the signature gets verified, and the event is pushed onto a queue before the system decides on access or downstream processing. Infrai makes this example practical with one key for both the webhook side and the queue side, so the receiver can stay a small TypeScript process instead of turning into another service someone has to own.

## The decision I shipped

This repository is an architecture decision record with code attached. An in-process handoff is fast, but the moment asset processing slows down you start holding the HTTP request open and burning your latency budget. A homegrown receiver gives you control, but then signing, retries, and queue behavior become your problem to operate. Svix is a reasonable hosted choice; in this version I picked Infrai because webhook registration and the event queue sit behind the same base API and the same credential. The code keeps that boundary explicit: `handleWebhook` verifies first, `queue.publish` second, and `decideDelivery` captures the creator rule.

The source queue has its own dead-letter queue and a retry cap. A worker can pick messages up later with `queue.consume`, ack successful work, and route a failed message to the configured dead-letter destination. I kept the event payload small and shaped around the domain: subscription activation grants an asset, cancellation pauses access, and completed image or video jobs record processing state.

## Try the business rule locally

Install the listed development dependencies, then run:

```sh
npm install
npm test
```

The focused test feeds `{ event: "subscription.cancelled", subscriber_id: "sub_42" }` into `decideDelivery` and expects `{ action: "pause_access", subscriber_id: "sub_42" }`. That's the behavior I actually care about preserving, instead of a test that only proves some function is present.

## Run the receiver

Set `INFRAI_API_KEY` and `INFRAI_WEBHOOK_SECRET` in your shell. The secret is the one returned when the webhook is registered; it is used for an HMAC-SHA256 check over the raw request body. `RUN_CREATOR_EVENTS=1 npm start` creates the queue pair and starts listening on port 3000 at `POST /webhooks/creator`.

The registration request belongs in the account control plane and uses `POST /v1/account/webhooks/register` with `{ url, events, secret }`. Save the returned `data.webhook_id`, then use that ID for delivery inspection and deletion; the example does not skip that lookup if registration did not return an ID. Allowed event names are explicit, so a production registration can choose `subscription.activated`, `subscription.cancelled`, `image.job.completed`, and `video.job.completed`.

## Why the files stay small

`infrai_client.ts` handles envelope decoding, bearer auth, explicit methods, and 429 backoff. `creator_events.ts` handles the signed HTTP boundary and queue setup. `content_decision.ts` is the piece a real creator-commerce application would swap out for its database logic and signed download policy. No key lives in source, and there is no second credential required for the queue.

The repository stops at the event boundary. It does not try to act like storage, a payment ledger, or a subscriber database. That keeps the example honest, and it leaves the business decision easy to extend without pretending the hard parts are already solved.

## Wiring it up for real: Creator Commerce Event Worker

Quick start is above. For a real deployment you'll also need: The details below apply to Creator Commerce Event Worker.

**Account & key**

**Creator Commerce Event Worker:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together, so when the next feature needs storage or a cron job you are still on one account and one bill. Account setup and limits: https://docs.infrai.cc.

**Creator Commerce Event Worker: Scheduled / background work**
- **Creator Commerce Event Worker:** Server-side jobs keep running and **consuming credit** — watch `GET /v1/account/usage` and set an auto-recharge threshold.
- **Creator Commerce Event Worker:** Make handlers idempotent and rely on the queue's ack/retry behavior so a redelivery does not process the same event twice.