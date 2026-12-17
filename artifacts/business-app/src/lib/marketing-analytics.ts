export type MarketingAnalyticsEvent =
  | "trial_cta_click"
  | "registration_started"
  | "registration_step_completed"
  | "registration_validation_failed"
  | "registration_submitted"
  | "registration_completed"
  | "registration_failed"
  | "sign_up"
  | "invite_registration_submitted"
  | "invite_registration_completed"
  | "invite_registration_failed";

type MarketingAnalyticsProperties = Record<string, string | number | boolean | undefined>;
type MarketingAnalyticsDetail = MarketingAnalyticsProperties & { event: MarketingAnalyticsEvent };

const pendingEvents: MarketingAnalyticsDetail[] = [];
let eventSubscriber: ((detail: MarketingAnalyticsDetail) => void) | null = null;

export function trackMarketingEvent(
  event: MarketingAnalyticsEvent,
  properties: MarketingAnalyticsProperties = {},
): void {
  if (typeof window === "undefined") return;

  const detail: MarketingAnalyticsDetail = {
    event,
    ...properties,
    source: properties.source || window.location.pathname,
    ts: Date.now(),
  };

  if (eventSubscriber) {
    eventSubscriber(detail);
  } else {
    pendingEvents.push(detail);
  }
}

export function subscribeMarketingEvents(
  subscriber: (detail: MarketingAnalyticsDetail) => void,
): () => void {
  eventSubscriber = subscriber;
  pendingEvents.splice(0).forEach(subscriber);

  return () => {
    if (eventSubscriber === subscriber) eventSubscriber = null;
  };
}
