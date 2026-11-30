import type { VeloraEvent, TriggerRule } from "@velora/shared";

export function matchesRule(event: VeloraEvent, rule: TriggerRule): boolean {
  if (!rule.enabled) return false;
  if (rule.eventType !== event.type) return false;

  if (rule.containsText) {
    const message = event.payload.message ?? "";
    return message.toLowerCase().includes(rule.containsText.toLowerCase());
  }

  return true;
}
