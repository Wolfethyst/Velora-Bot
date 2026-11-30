import type { VeloraEvent, TriggerRule } from "@velora/shared";

export function matchesRule(event: VeloraEvent, rule: TriggerRule): boolean {
  if (!rule.enabled) return false;
  if (rule.eventType !== event.type) return false;

  const message = event.payload.message ?? "";

  // User filter — if specified, only fire for this userId
  if (rule.userId && event.payload.userId !== rule.userId) return false;

  // Text conditions — all specified conditions must pass
  if (rule.containsText) {
    if (!message.toLowerCase().includes(rule.containsText.toLowerCase())) return false;
  }

  if (rule.exactMatch) {
    if (message.toLowerCase() !== rule.exactMatch.toLowerCase()) return false;
  }

  if (rule.startsWith) {
    if (!message.toLowerCase().startsWith(rule.startsWith.toLowerCase())) return false;
  }

  if (rule.matchesRegex) {
    try {
      const re = new RegExp(rule.matchesRegex, "i");
      if (!re.test(message)) return false;
    } catch {
      // Invalid regex — treat as no match rather than crashing
      return false;
    }
  }

  return true;
}
