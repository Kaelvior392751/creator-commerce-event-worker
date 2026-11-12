import assert from "node:assert/strict";
import { decideDelivery } from "./content_decision.ts";

const result = decideDelivery({ event: "subscription.cancelled", subscriber_id: "sub_42" });
assert.deepEqual(result, { action: "pause_access", subscriber_id: "sub_42" });
console.log("content decision: subscription cancellation pauses access");
