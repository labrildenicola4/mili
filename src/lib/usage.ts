// Token accounting for one chat question, summed over every Gemini call the
// agent loop makes. Counts only: prices change, so cost is worked out later
// from the logged counts and model name.

import type { GenerateContentResponse } from '@google/genai';

export interface TokenUsage {
  model: string;
  /** Gemini calls made for this question */
  calls: number;
  /** Everything sent to the model, including `cachedTokens` */
  inputTokens: number;
  /** The part of `inputTokens` billed at the cheaper cached rate */
  cachedTokens: number;
  /** Answer plus thinking tokens; both are billed as output */
  outputTokens: number;
}

/** How a question that reached Gemini ended */
export type ChatOutcome = 'complete' | 'cancelled' | 'error';

export interface UsageTracker {
  /** Pass a response stream through unchanged while counting its tokens. */
  track(stream: AsyncIterable<GenerateContentResponse>): AsyncGenerator<GenerateContentResponse>;
  totals(): TokenUsage;
}

export function createUsageTracker(model: string): UsageTracker {
  const totals: TokenUsage = { model, calls: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0 };

  return {
    async *track(stream) {
      totals.calls += 1;
      // Each chunk carries running totals for its call, so keep the highest
      // seen rather than adding them up
      let input = 0;
      let cached = 0;
      let output = 0;
      try {
        for await (const chunk of stream) {
          const usage = chunk.usageMetadata;
          if (usage) {
            input = Math.max(input, (usage.promptTokenCount ?? 0) + (usage.toolUsePromptTokenCount ?? 0));
            cached = Math.max(cached, usage.cachedContentTokenCount ?? 0);
            output = Math.max(output, (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0));
          }
          yield chunk;
        }
      } finally {
        // Also runs when the stream fails or the reader stops early: those
        // tokens were still spent
        totals.inputTokens += input;
        totals.cachedTokens += cached;
        totals.outputTokens += output;
      }
    },
    totals: () => ({ ...totals }),
  };
}
