// Mili chat handler - the host app wraps this in its own API route
// Handles the Gemini function-calling loop with SSE streaming
// Includes: Google Search grounding, rate limiting, input validation, cost protection

import { getGeminiClient, getSystemPrompt, GEMINI_MODEL, MAX_TOOL_ITERATIONS } from '../lib/gemini';
import { TOOL_DECLARATIONS, executeToolCall } from '../lib/tools';
import { TOOL_DISPLAY_NAMES, type ChatVisualization, type GroundingSource } from '../types';
import {
  checkRateLimit,
  validateChatInput,
  sanitizeToolArgs,
  sanitizeToolOutput,
  filterResponseContent,
  acquireStream,
  releaseStream,
  checkGlobalBudget,
} from '../lib/security';
import { logSecurityEvent } from '../lib/security-headers';
import { evaluatePolicyScope } from '../lib/policy';
import type { Content, Part } from '@google/genai';

export { configureLimits, getLimits, getGlobalBudgetStatus } from '../lib/security';
export type { RateLimits } from '../lib/security';
export { evaluatePolicyScope } from '../lib/policy';

export const FREE_DAILY_LIMIT = 5;

interface ChatRequest {
  message: string;
  history?: Array<{ role: string; content: string }>;
  mode?: 'debate';
}

interface ChatContext {
  userId: string;
  tier: 'free' | 'pro';
  dailyCount: number;
  /** Called after successful query to log it */
  onQueryComplete?: (data: {
    userId: string;
    queryText: string;
    responseText: string;
    toolsUsed: string[];
  }) => Promise<void>;
}

type MiliMode = 'debate' | undefined;

interface ExecutedToolResult {
  name: string;
  response: Record<string, unknown>;
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(item => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

function summarizeToolResult(result: ExecutedToolResult): string | null {
  const response = result.response;
  const summary = asTrimmedString(response.summary);
  const verdict = asTrimmedString(response.verdict);
  const methodology = asTrimmedString(response.methodology);
  const keySignals = extractStringArray(response.keySignals).slice(0, 3);
  const warnings = extractStringArray(response.warnings).slice(0, 2);
  const advantages = Array.isArray(response.advantages)
    ? response.advantages
      .map((item) => {
        const typed = item as Record<string, unknown> | null | undefined;
        const detail = asTrimmedString(typed?.detail);
        const winner = asTrimmedString(typed?.winner);
        if (detail && winner) return `${winner}: ${detail}`;
        return detail;
      })
      .filter((value): value is string => Boolean(value))
      .slice(0, 3)
    : [];
  const hasVisualizations = Array.isArray(response.visualizations) && response.visualizations.length > 0;

  const parts: string[] = [];
  if (summary) parts.push(summary);
  else if (verdict) parts.push(verdict);

  if (keySignals.length > 0) {
    parts.push(`Key signals: ${keySignals.join(' ')}`);
  } else if (advantages.length > 0) {
    parts.push(`Key edges: ${advantages.join(' ')}`);
  }

  if (!summary && !verdict && methodology) {
    parts.push(methodology);
  }

  if (warnings.length > 0) {
    parts.push(`Note: ${warnings.join(' ')}`);
  }

  if (hasVisualizations) {
    parts.push('Charts are attached below.');
  }

  return parts.length > 0 ? parts.join('\n\n') : null;
}

function synthesizeResponseFromToolResults(results: ExecutedToolResult[]): string | null {
  const successful = results.filter(result => !asTrimmedString(result.response.error));
  const prioritized = successful.length > 0 ? successful : results;

  for (const result of prioritized) {
    const synthesized = summarizeToolResult(result);
    if (synthesized) return synthesized;
  }

  const firstError = prioritized
    .map(result => asTrimmedString(result.response.error))
    .find(Boolean);

  if (firstError) {
    return `I found data for the request, but the response assembly failed. The most useful tool result came back with: ${firstError}`;
  }

  return null;
}

function getSourceDomain(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, '');
  } catch {
    return uri;
  }
}

function toGroundingSource(raw: unknown): GroundingSource | null {
  const candidate = raw as Record<string, unknown> | null | undefined;
  const source = (candidate?.web || candidate?.source || candidate?.retrievedContext || candidate) as Record<string, unknown> | null | undefined;
  const uri = typeof source?.uri === 'string'
    ? source.uri
    : typeof source?.url === 'string'
      ? source.url
      : null;
  if (!uri || !/^https?:\/\//.test(uri)) return null;

  const domain = getSourceDomain(uri);
  const title = typeof source?.title === 'string' && source.title.trim().length > 0
    ? source.title.trim()
    : domain;

  return { title, uri, domain };
}

function dedupeSources(sources: GroundingSource[]): GroundingSource[] {
  const byUri = new Map<string, GroundingSource>();
  for (const source of sources) byUri.set(source.uri, source);
  return Array.from(byUri.values());
}

function extractGroundingSources(candidate: unknown): GroundingSource[] {
  const typedCandidate = candidate as Record<string, unknown> | null | undefined;
  const groundingMetadata = typedCandidate?.groundingMetadata as Record<string, unknown> | undefined;
  const citationMetadata = typedCandidate?.citationMetadata as Record<string, unknown> | undefined;
  const sourceLists = [
    groundingMetadata?.groundingChunks,
    groundingMetadata?.sources,
    citationMetadata?.citationSources,
  ];

  const extracted: GroundingSource[] = [];
  for (const sourceList of sourceLists) {
    if (!Array.isArray(sourceList)) continue;
    for (const item of sourceList) {
      const source = toGroundingSource(item);
      if (source) extracted.push(source);
    }
  }

  return dedupeSources(extracted);
}

function extractVisualizations(candidate: unknown): ChatVisualization[] {
  const typedCandidate = candidate as Record<string, unknown> | null | undefined;
  const raw = typedCandidate?.visualizations;
  if (!Array.isArray(raw)) return [];

  return raw.filter((item): item is ChatVisualization => {
    const chart = item as Record<string, unknown> | null | undefined;
    if (!chart || typeof chart !== 'object') return false;
    if (typeof chart.id !== 'string' || typeof chart.title !== 'string' || typeof chart.kind !== 'string') return false;

    if (chart.kind === 'bar') {
      return Array.isArray(chart.categories) && Array.isArray(chart.series);
    }

    if (chart.kind === 'pie') {
      return Array.isArray(chart.slices);
    }

    if (chart.kind === 'radial_profile') {
      return Array.isArray(chart.metrics);
    }

    if (chart.kind === 'radar_compare') {
      return Array.isArray(chart.axes) && Array.isArray(chart.series);
    }

    return false;
  });
}

function getFunctionToolConfig(mode?: MiliMode) {
  return {
    systemInstruction: getSystemPrompt(mode),
    tools: [
      { functionDeclarations: TOOL_DECLARATIONS },
    ],
  };
}

function getSearchToolConfig(mode?: MiliMode) {
  return {
    systemInstruction: getSystemPrompt(mode),
    tools: [
      { googleSearch: {} },
    ],
  };
}

function shouldUseSearchOnly(message: string): boolean {
  const normalized = message.toLowerCase();
  return [
    /\bbreaking news\b/,
    /\blatest news\b/,
    /\brumou?r\b/,
    /\btrade\b/,
    /\btraded\b/,
    /\btransfer\b/,
    /\bsigned\b/,
    /\bsigning\b/,
    /\bfired\b/,
    /\bhired\b/,
    /\bfavorite to win\b/,
    /\bfavou?rite to win\b/,
    /\bodds to win\b/,
    /\btitle odds\b/,
    /\bchampionship odds\b/,
    /\bmvp odds\b/,
    /\bmost likely to win\b/,
    /\bwho is favored\b/,
    /\bwho's favored\b/,
    /\bwho is favourite\b/,
    /\bwho's favourite\b/,
  ].some((pattern) => pattern.test(normalized));
}

async function streamSearchResponse(
  ai: ReturnType<typeof getGeminiClient>,
  controller: ReadableStreamDefaultController<Uint8Array>,
  sseEvent: (data: Record<string, unknown>) => Uint8Array,
  contents: Content[],
  mode: MiliMode,
): Promise<{ text: string; groundingSources: GroundingSource[] }> {
  let text = '';
  let groundingSources: GroundingSource[] = [];

  const response = await ai.models.generateContentStream({
    model: GEMINI_MODEL,
    contents,
    config: getSearchToolConfig(mode),
  });

  for await (const chunk of response) {
    const candidate = chunk.candidates?.[0];
    if (candidate) {
      groundingSources = dedupeSources([
        ...groundingSources,
        ...extractGroundingSources(candidate),
      ]);
    }

    const parts = candidate?.content?.parts || [];
    for (const part of parts) {
      if (!part.text) continue;
      const safeText = filterResponseContent(part.text);
      text += safeText;
      controller.enqueue(sseEvent({ type: 'text', content: safeText }));
    }
  }

  return { text, groundingSources };
}

function normalizeStreamErrorMessage(error: Error): string {
  const raw = error.message || 'Something went wrong. Please try again.';

  if (raw.includes('include_server_side_tool_invocations')) {
    return 'The chat tool stack is misconfigured for Gemini built-in search. Normal chat should not hit this now, but if it does, redeploy the latest server code.';
  }

  const nestedMessageMatch = raw.match(/"message":"([^"]+)"/);
  if (nestedMessageMatch?.[1]) {
    return nestedMessageMatch[1].replace(/\\"/g, '"');
  }

  return raw.substring(0, 200);
}

/**
 * Handle a Mili chat request. Returns a streaming Response with SSE events.
 *
 * Security features:
 * - Per-user rate limiting (burst + sustained + daily)
 * - Concurrent stream limiting (max 2 per user)
 * - Input validation and sanitization
 * - Tool argument sanitization
 * - Global API budget protection (Gemini + Polymarket)
 * - Abuse detection (rapid-fire pattern → auto-flag)
 */
export function handleMiliChat(
  body: ChatRequest,
  context: ChatContext,
): Response {
  const encoder = new TextEncoder();

  function sseEvent(data: Record<string, unknown>): Uint8Array {
    return encoder.encode(`data: ${JSON.stringify(data)}\n\n`);
  }

  // ---- Security Layer ----

  // 1. Rate limit check (burst, sustained, daily, abuse detection)
  const rateResult = checkRateLimit(context.userId, context.tier, context.dailyCount);
  if (!rateResult.allowed) {
    return new Response(
      JSON.stringify({
        error: 'rate_limited',
        message: rateResult.reason,
        retryAfterMs: rateResult.retryAfterMs,
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 2. Input validation and sanitization
  const validation = validateChatInput(body.message, body.history);
  if (!validation.valid) {
    return new Response(
      JSON.stringify({ error: validation.error }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const message = validation.sanitizedMessage!;
  const history = validation.sanitizedHistory!;

  // 3. Scope and policy gate
  const policyDecision = evaluatePolicyScope(message, history);
  if (!policyDecision.allowed) {
    return new Response(
      JSON.stringify({
        error: policyDecision.label,
        message: policyDecision.message,
        reason: policyDecision.reason,
      }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 4. Concurrent stream check
  if (!acquireStream(context.userId)) {
    return new Response(
      JSON.stringify({
        error: 'concurrent_limit',
        message: 'You already have an active request. Please wait for it to finish.',
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 5. Global Gemini budget check
  if (!checkGlobalBudget('gemini')) {
    releaseStream(context.userId);
    return new Response(
      JSON.stringify({
        error: 'budget_exceeded',
        message: 'Mili is temporarily at capacity. Please try again in a few minutes.',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // ---- Build Request ----

  const contents: Content[] = [];
  for (const msg of history) {
    if (msg.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: msg.content }] });
    } else if (msg.role === 'assistant') {
      contents.push({ role: 'model', parts: [{ text: msg.content }] });
    }
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const ai = getGeminiClient();
        const toolsUsed: string[] = [];
        let fullResponse = '';
        let groundingSources: GroundingSource[] = [];
        let currentContents = [...contents];
        let iterations = 0;
        let totalToolCalls = 0;
        const executedToolResults: ExecutedToolResult[] = [];
        const MAX_TOTAL_TOOL_CALLS = 40; // Hard cap on total tool calls per request
        const searchOnly = shouldUseSearchOnly(message);

        // Send rate limit warning if applicable
        if (rateResult.warning) {
          controller.enqueue(sseEvent({ type: 'warning', message: rateResult.warning }));
        }

        if (searchOnly) {
          const searchResult = await streamSearchResponse(ai, controller, sseEvent, currentContents, body.mode);
          fullResponse = searchResult.text;
          groundingSources = searchResult.groundingSources;

          if (!fullResponse.trim()) {
            const fallback = "I couldn't find enough grounded information to answer that cleanly. Try asking in a more specific sports context and I'll take another crack at it.";
            fullResponse = fallback;
            controller.enqueue(sseEvent({ type: 'text', content: fallback }));
          }

          if (groundingSources.length > 0) {
            controller.enqueue(sseEvent({ type: 'sources', sources: groundingSources }));
          }

          if (context.onQueryComplete) {
            try {
              await context.onQueryComplete({
                userId: context.userId,
                queryText: message.substring(0, 2000),
                responseText: fullResponse.substring(0, 10000),
                toolsUsed,
              });
            } catch (logError) {
              console.error('Mili: Failed to log query:', logError);
            }
          }

          controller.enqueue(sseEvent({ type: 'done' }));
          controller.close();
          return;
        }

        while (iterations < MAX_TOOL_ITERATIONS) {
          iterations++;

          // Budget check for each Gemini call in the loop
          if (iterations > 1 && !checkGlobalBudget('gemini')) {
            controller.enqueue(sseEvent({ type: 'text', content: '\n\n*[Reached API limit — response may be incomplete]*' }));
            break;
          }

          const response = await ai.models.generateContentStream({
            model: GEMINI_MODEL,
            contents: currentContents,
            config: getFunctionToolConfig(body.mode),
          });

          let hasFunctionCalls = false;
          const functionCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
          const modelParts: Part[] = [];

          for await (const chunk of response) {
            const candidate = chunk.candidates?.[0];
            if (candidate) {
              groundingSources = dedupeSources([
                ...groundingSources,
                ...extractGroundingSources(candidate),
              ]);
            }
            const parts = chunk.candidates?.[0]?.content?.parts || [];

            for (const part of parts) {
              if (part.functionCall) {
                hasFunctionCalls = true;
                functionCalls.push({
                  id: part.functionCall.id || '',
                  name: part.functionCall.name!,
                  args: (part.functionCall.args as Record<string, unknown>) || {},
                });
              }

              if (part.text) {
                // Filter response for accidentally leaked secrets before streaming to user
                const safeText = filterResponseContent(part.text);
                fullResponse += safeText;
                controller.enqueue(sseEvent({ type: 'text', content: safeText }));
              }

              // Push ALL parts (including thoughtSignature) — Gemini 3 requires them
              modelParts.push(part);
            }
          }

          if (!hasFunctionCalls) break;

          // Hard cap on total tool calls
          totalToolCalls += functionCalls.length;
          if (totalToolCalls > MAX_TOTAL_TOOL_CALLS) {
            controller.enqueue(sseEvent({ type: 'text', content: '\n\n*[Tool call limit reached]*' }));
            break;
          }

          // Execute all function calls in parallel with sanitized args
          const results = await Promise.all(
            functionCalls.map(async (fc) => {
              const displayName = TOOL_DISPLAY_NAMES[fc.name] || fc.name;
              controller.enqueue(sseEvent({ type: 'tool_call', name: fc.name, displayName }));

              // Sanitize tool arguments
              const sanitizedArgs = sanitizeToolArgs(fc.name, fc.args);
              if (!sanitizedArgs) {
                controller.enqueue(sseEvent({ type: 'tool_result', name: fc.name }));
                return { id: fc.id, name: fc.name, response: { error: 'Invalid tool arguments' } };
              }

              toolsUsed.push(fc.name);
              const rawResult = await executeToolCall(fc.name, sanitizedArgs);

              // Sanitize tool output — defense against prompt injection via tool results
              const { sanitized: result, injectionDetected } = sanitizeToolOutput(fc.name, rawResult);
              if (injectionDetected) {
                logSecurityEvent('tool_injection_detected', { tool: fc.name, userId: context.userId });
              }

              if (result && typeof result === 'object') {
                executedToolResults.push({
                  name: fc.name,
                  response: result as Record<string, unknown>,
                });
              }

              const visualizations = extractVisualizations(result);
              if (visualizations.length > 0) {
                controller.enqueue(sseEvent({ type: 'visualization', visualizations }));
              }

              controller.enqueue(sseEvent({ type: 'tool_result', name: fc.name }));
              return { id: fc.id, name: fc.name, response: result as Record<string, unknown> };
            }),
          );

          const functionResponseParts: Part[] = [];
          for (const r of results) {
            functionResponseParts.push({
              functionResponse: { id: r.id, name: r.name, response: r.response },
            });
          }

          currentContents.push({ role: 'model', parts: modelParts });
          currentContents.push({ role: 'user', parts: functionResponseParts });
        }

        // Safety net: if the loop finished with tool data but no text,
        // make one final Gemini call WITHOUT tools to force a text response
        if (!fullResponse.trim() && toolsUsed.length > 0) {
          try {
            const finalResponse = await ai.models.generateContentStream({
              model: GEMINI_MODEL,
              contents: [
                ...currentContents,
                { role: 'user', parts: [{ text: 'Now answer my original question using the data you just retrieved. Be analytical — show what data you used and walk through your reasoning.' }] },
              ],
              config: {
                systemInstruction: getSystemPrompt(body.mode),
                // No tools — force a text-only response
              },
            });
            for await (const chunk of finalResponse) {
              const candidate = chunk.candidates?.[0];
              if (candidate) {
                groundingSources = dedupeSources([
                  ...groundingSources,
                  ...extractGroundingSources(candidate),
                ]);
              }
              const parts = chunk.candidates?.[0]?.content?.parts || [];
              for (const part of parts) {
                if (part.text) {
                  const safeText = filterResponseContent(part.text);
                  fullResponse += safeText;
                  controller.enqueue(sseEvent({ type: 'text', content: safeText }));
                }
              }
            }
          } catch (finalErr) {
            console.error('Mili: Final response generation failed:', finalErr);
          }
        }

        // Last resort: if still no text after everything, send a fallback
        if (!fullResponse.trim()) {
          const synthesized = synthesizeResponseFromToolResults(executedToolResults);
          const fallback = synthesized || "I pulled some data but couldn't put together a response. Could you rephrase your question? I'll take another crack at it.";
          fullResponse = fallback;
          controller.enqueue(sseEvent({ type: 'text', content: fallback }));
        }

        if (groundingSources.length > 0) {
          controller.enqueue(sseEvent({ type: 'sources', sources: groundingSources }));
        }

        // Log the query
        if (context.onQueryComplete) {
          try {
            await context.onQueryComplete({
              userId: context.userId,
              queryText: message.substring(0, 2000),
              responseText: fullResponse.substring(0, 10000),
              toolsUsed,
            });
          } catch (logError) {
            console.error('Mili: Failed to log query:', logError);
          }
        }

        controller.enqueue(sseEvent({ type: 'done' }));
        controller.close();
      } catch (error) {
        console.error('Mili chat stream error:', error);
        let errMsg = 'Something went wrong. Please try again.';
        if (error instanceof Error) {
          if (error.message.includes('429') || error.message.includes('RESOURCE_EXHAUSTED')) {
            errMsg = 'Gemini API rate limit hit. Wait a minute and try again, or enable billing on your Google AI key.';
          } else if (error.message.includes('404') || error.message.includes('not found')) {
            errMsg = `Model not found: ${GEMINI_MODEL}. Check the model name.`;
          } else if (error.message.includes('API_KEY') || error.message.includes('401') || error.message.includes('403')) {
            errMsg = 'Invalid Gemini API key. Check GOOGLE_AI_API_KEY.';
          } else {
            errMsg = normalizeStreamErrorMessage(error);
          }
        }
        controller.enqueue(sseEvent({ type: 'error', message: errMsg }));
        controller.close();
      } finally {
        releaseStream(context.userId);
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Connection': 'keep-alive',
    },
  });
}
