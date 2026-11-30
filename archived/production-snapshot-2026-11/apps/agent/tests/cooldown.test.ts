import { describe, expect, it } from "vitest";
import { CooldownStore } from "../src/cooldown.js";

describe("cooldown", () => {
  it("tracks active cooldowns", () => {
    const cooldown = new CooldownStore();
    const now = 1000;
    cooldown.set("rule-a", 3, now);

    expect(cooldown.isActive("rule-a", 1500)).toBe(true);
    expect(cooldown.isActive("rule-a", 5000)).toBe(false);
  });
});
