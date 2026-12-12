/**
 * Raw behavior events (MongoDB view_events / search_events) expire after this many days through
 * TTL indexes; daily_stats keeps the per-day totals for good. Analyses over raw events therefore
 * look back at most this far.
 */
export const EVENT_RETENTION_DAYS = 180;
