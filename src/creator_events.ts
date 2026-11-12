import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import { InfraiClient } from "./infrai_client.ts";
import { decideDelivery, type CreatorEvent } from "./content_decision.ts";

const webhookSecret = process.env.INFRAI_WEBHOOK_SECRET ?? "";
const queueName = process.env.INFRAI_EVENT_QUEUE ?? "creator-events";
const deadLetterQueue = `${queueName}-dlq`;
const infrai = new InfraiClient();
const creatorEventSchema = z.object({
  event: z.enum(["subscription.activated", "subscription.cancelled", "image.job.completed", "video.job.completed"]),
  subscriber_id: z.string().min(1),
  asset_id: z.string().optional()
});

function validSignature(raw: string, supplied: string): boolean {
  if (!webhookSecret || !supplied) return false;
  const expected = createHmac("sha256", webhookSecret).update(raw).digest("hex");
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(supplied, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

async function configureQueues(): Promise<void> {
  await infrai.request("POST", "/v1/queue/create", { name: deadLetterQueue });
  await infrai.request("POST", "/v1/queue/create", { name: queueName, dead_letter_queue: deadLetterQueue, max_retries: 3 });
}

async function registerWebhook(): Promise<string> {
  const result = await infrai.request<{ webhook_id?: string }>("POST", "/v1/account/webhooks/register", {
    url: process.env.INFRAI_WEBHOOK_URL ?? "https://example.com/webhooks/creator",
    events: ["subscription.activated", "subscription.cancelled", "image.job.completed", "video.job.completed"],
    secret: webhookSecret,
    description: "creator commerce event receiver"
  });
  if (!result.webhook_id) throw new Error("webhook registration returned no webhook_id");
  return result.webhook_id;
}

async function publish(event: CreatorEvent): Promise<void> {
  await infrai.request("POST", "/v1/queue/publish", { queue: queueName, payload: event });
}

async function cleanup(webhookId: string | undefined): Promise<void> {
  if (webhookId) {
    await infrai.request("DELETE", `/v1/account/webhooks/delete/${encodeURIComponent(webhookId)}`);
  }
  await infrai.request("DELETE", `/v1/queue/delete/${encodeURIComponent(queueName)}`);
  await infrai.request("DELETE", `/v1/queue/delete/${encodeURIComponent(deadLetterQueue)}`);
}

export async function handleWebhook(raw: string, signature: string): Promise<{ action: string }> {
  if (!validSignature(raw, signature)) throw new Error("invalid webhook signature");
  const event = creatorEventSchema.parse(JSON.parse(raw)) as CreatorEvent;
  await publish(event);
  return decideDelivery(event);
}

if (process.env.RUN_CREATOR_EVENTS === "1") {
  let webhookId: string | undefined;
  try {
    await configureQueues();
    webhookId = await registerWebhook();
  } catch (error) {
    await cleanup(webhookId).catch(() => undefined);
    throw error;
  }

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await cleanup(webhookId);
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/webhooks/creator") {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", async () => {
      try {
        const suppliedSignature = request.headers["x-infrai-signature"];
        const signature = Array.isArray(suppliedSignature) ? suppliedSignature[0] ?? "" : suppliedSignature ?? "";
        const result = await handleWebhook(Buffer.concat(chunks).toString("utf8"), signature);
        response.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch (error) {
        const message = error instanceof Error ? error.message : "request rejected";
        response.writeHead(message === "invalid webhook signature" ? 401 : 400).end(JSON.stringify({ error: message }));
      }
    });
  }).listen(Number(process.env.PORT ?? 3000));
}
