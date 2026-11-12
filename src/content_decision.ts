export type CreatorEvent = {
  event: "subscription.activated" | "subscription.cancelled" | "image.job.completed" | "video.job.completed";
  subscriber_id: string;
  asset_id?: string;
};

export type DeliveryAction = "deliver_asset" | "pause_access" | "record_processing";

export function decideDelivery(event: CreatorEvent): { action: DeliveryAction; subscriber_id: string; asset_id?: string } {
  if (event.event === "subscription.activated") return { action: "deliver_asset", subscriber_id: event.subscriber_id, asset_id: event.asset_id };
  if (event.event === "subscription.cancelled") return { action: "pause_access", subscriber_id: event.subscriber_id };
  return { action: "record_processing", subscriber_id: event.subscriber_id, asset_id: event.asset_id };
}
