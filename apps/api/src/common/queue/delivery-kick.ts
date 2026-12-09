/**
 * "Notifications were just queued — deliver them soon." On a long-running server the relay's timer picks rows up
 * within seconds anyway. On serverless there is no timer, so the request handler (`serverless.ts`) checks this flag
 * when a response finishes and runs one delivery pass in the background.
 */
let wanted = false;

export function requestDelivery(): void {
  wanted = true;
}

/** True once per request: reads and clears the flag. */
export function takeDeliveryRequest(): boolean {
  const was = wanted;
  wanted = false;
  return was;
}
