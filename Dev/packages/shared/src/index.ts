import { z } from "zod";

export const veloraEventSchema = z.object({
  type: z.enum(["chat.message", "chat.first_words", "voice.command", "channel.follow", "channel.subscribe", "channel.redeem"]),
  payload: z.object({
    message: z.string().optional(),
    userId: z.string().optional(),
    rewardId: z.string().optional()
  }).passthrough()
}).passthrough()
;

export const triggerRuleSchema = z.object({
  id: z.string(),
  enabled: z.boolean(),
  eventType: veloraEventSchema.shape.type,
  // Text matching conditions (all specified conditions must pass)
  containsText: z.string().optional(),
  exactMatch: z.string().optional(),
  startsWith: z.string().optional(),
  matchesRegex: z.string().optional(),
  // User filtering
  userId: z.string().optional(),
  action: z.object({
    type: z.enum(["chat.send", "sound.play", "webhook.post", "obs.control", "csharp.exec"]),
    data: z.record(z.any())
  }),
  cooldownSec: z.number().int().nonnegative()
});

export type VeloraEvent = z.infer<typeof veloraEventSchema>;
export type TriggerRule = z.infer<typeof triggerRuleSchema>;

/**
 * Levenshtein edit distance between two strings.
 */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = [];
  for (let i = 0; i <= m; i++) dp.push(i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0]!;
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const temp = dp[i]!;
      dp[i] = a[i - 1] === b[j - 1]
        ? prev
        : 1 + Math.min(prev, dp[i]!, dp[i - 1]!);
      prev = temp;
    }
  }
  return dp[m]!;
}

/**
 * Check whether a transcript fuzzy-matches any of the given wake words.
 * Returns the matched wake word or null.
 *
 * Strategy:
 * 1. Exact substring match (current behavior).
 * 2. Per-word edit-distance: each word in the wake phrase is compared against
 *    each word in the transcript. A word matches if edit distance <= 40% of
 *    the longer word's length (min 1). All words in the wake phrase must match.
 */
export function fuzzyMatchWakeWord(
  transcript: string,
  wakeWords: string[],
): string | null {
  const tNorm = transcript.toLowerCase().trim();
  if (!tNorm) return null;

  for (const ww of wakeWords) {
    const wwNorm = ww.toLowerCase().trim();
    if (!wwNorm) continue;

    // 1. Exact substring
    if (tNorm.includes(wwNorm)) return ww;

    // 2. Per-word fuzzy match
    const wwTokens = wwNorm.split(/\s+/);
    const tTokens = tNorm.split(/\s+/);

    const allMatch = wwTokens.every((wwTok) =>
      tTokens.some((tTok) => {
        const maxLen = Math.max(wwTok.length, tTok.length);
        const threshold = Math.max(1, Math.floor(maxLen * 0.4));
        return editDistance(wwTok, tTok) <= threshold;
      }),
    );

    if (allMatch) return ww;
  }

  return null;
}
