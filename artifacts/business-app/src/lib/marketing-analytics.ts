export type MarketingAnalyticsEvent =
  | "trial_cta_click"
  | "registration_started"
  | "registration_step_completed"
  | "registration_validation_failed"
  | "registration_submitted"
  | "registration_completed"
  | "registration_failed"
  | "sign_up"
  | "trial_activated"
  | "paid_subscription_activated"
  | "purchase"
  | "invite_registration_submitted"
  | "invite_registration_completed"
  | "invite_registration_failed"
  | "tool_save_to_job_intent"
  | "tool_saved_to_job";

type MarketingAnalyticsProperties = Record<string, string | number | boolean | undefined>;
type MarketingAnalyticsDetail = MarketingAnalyticsProperties & { event: MarketingAnalyticsEvent };

const pendingEvents: MarketingAnalyticsDetail[] = [];
let eventSubscriber: ((detail: MarketingAnalyticsDetail) => void) | null = null;
const ACQUISITION_SOURCE_KEY = "twd_acquisition_source";

export function trackMarketingEvent(
  event: MarketingAnalyticsEvent,
  properties: MarketingAnalyticsProperties = {},
): void {
  if (typeof window === "undefined") return;

  const context: MarketingAnalyticsProperties = {
    device_category: window.matchMedia("(max-width: 767px)").matches ? "mobile" : "desktop",
    viewport_width: window.innerWidth,
    viewport_height: window.innerHeight,
  };
  if (document.referrer) context.referrer = document.referrer;

  if (event === "trial_cta_click" && properties.source) {
    sessionStorage.setItem(ACQUISITION_SOURCE_KEY, String(properties.source));
  }

  const acquisitionSource =
    properties.source ||
    sessionStorage.getItem(ACQUISITION_SOURCE_KEY) ||
    window.location.pathname;
  const detail: MarketingAnalyticsDetail = {
    event,
    ...context,
    ...properties,
    source: acquisitionSource,
    current_path: window.location.pathname,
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
