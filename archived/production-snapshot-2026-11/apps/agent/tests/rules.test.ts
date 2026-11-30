import { describe, expect, it } from "vitest";
import { matchesRule } from "../src/rules/engine.js";
import type { TriggerRule, VeloraEvent } from "@velora/shared";

describe("rules engine", () => {
  it("matches text trigger", () => {
    const event: VeloraEvent = {
      type: "chat.message",
      payload: { message: "hello !hello" }
    };

    const rule: TriggerRule = {
      id: "1",
      enabled: true,
      eventType: "chat.message",
      containsText: "!hello",
      action: { type: "chat.send", data: { message: "ok" } },
      cooldownSec: 2
    };

    expect(matchesRule(event, rule)).toBe(true);
  });
});
