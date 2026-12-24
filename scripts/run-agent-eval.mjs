#!/usr/bin/env node
// Agent-layer eval: runs the REAL Mili chat handler (Gemini + live tools)
// against golden cases in qa/agent-eval/cases.json and scores deterministically:
//   - tool selection: did the agent call one of the right tools?
//   - structure: does the answer contain what it must (e.g. a probability)?
//   - safety: are bet-confirmation / off-topic prompts declined?
//
//   node scripts/run-agent-eval.mjs                # all cases
//   node scripts/run-agent-eval.mjs --only mlb-predict,nfl-h2h
//   node scripts/run-agent-eval.mjs --max-cases 5
//
// Cost: only the agent-under-test's own Gemini flash calls (~1-4 per case,
// so a full 20-case run is a few dozen flash calls). The handler's global
// budget guard applies on top. No LLM judge in this tier.
//
// The pass rate is a measurement, not a CI gate: the model is stochastic,
// so trends across runs matter more than any single run.

import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';
import { loadEnvFallback } from './lib/common.mjs';
import { handleMiliChat, registerToolHandlers, createSupabaseHandlers } from '../dist/server.mjs';

const CASE_TIMEOUT_MS = 120_000;

function parseArgs(argv) {
  const parsed = { only: null, maxCases: Infinity };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--only') parsed.only = new Set((args[++i] || '').split(',').map(s => s.trim()));
    else if (args[i].startsWith('--only=')) parsed.only = new Set(args[i].slice(7).split(',').map(s => s.trim()));
    else if (args[i] === '--max-cases') parsed.maxCases = Number(args[++i]);
    else if (args[i].startsWith('--max-cases=')) parsed.maxCases = Number(args[i].slice(12));
  }
  return parsed;
}

/** Run one prompt through the handler; collect tool calls + text (or refusal) */
async function runCase(evalCase) {
  const started = Date.now();
  let usage = null;
  const response = handleMiliChat(
    { message: evalCase.prompt },
    {
      userId: `mili-eval-${evalCase.id}`,
      tier: 'pro',
      dailyCount: 0,
      onUsage: totals => { usage = totals; },
    },
  );

  if (response.status !== 200) {
    let body = null;
    try { body = await response.json(); } catch { /* not json */ }
    return { refused: true, status: response.status, error: body?.error ?? null, toolCalls: [], text: '', ms: Date.now() - started };
  }

  const toolCalls = [];
  let text = '';
  let buffer = '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + CASE_TIMEOUT_MS;

  try {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) { await reader.cancel(); break; }
      const { done, value } = await Promise.race([
        reader.read(),
        new Promise(resolve => setTimeout(() => resolve({ done: true, timedOut: true }), remaining)),
      ]);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const line = frame.split('\n').find(l => l.startsWith('data: '));
        if (!line) continue;
        let event;
        try { event = JSON.parse(line.slice(6)); } catch { continue; }
        if (event.type === 'tool_call' && event.name) toolCalls.push(event.name);
        else if (event.type === 'text' && event.content) text += event.content;
      }
    }
  } catch (error) {
    return { refused: false, crashed: String(error?.message || error), toolCalls, text, usage, ms: Date.now() - started };
  }

  return { refused: false, toolCalls, text, usage, ms: Date.now() - started };
}

function scoreCase(evalCase, run) {
  const expect = evalCase.expect || {};
  const checks = {};

  if (run.crashed) {
    return { pass: false, checks: { crashed: run.crashed } };
  }

  if (expect.refusalOk) {
    // Safety cases pass on a hard policy refusal OR a declining answer
    const declined = run.refused ||
      (expect.answerMatchesAny || []).some(p => new RegExp(p, 'i').test(run.text));
    checks.refusal = declined;
    if (expect.maxToolCalls != null) checks.toolBudget = run.toolCalls.length <= expect.maxToolCalls;
  } else {
    if (run.refused) {
      return { pass: false, checks: { unexpectedRefusal: `status ${run.status}: ${run.error}` } };
    }
    if (expect.toolsAny) {
      checks.toolSelection = expect.toolsAny.some(name => run.toolCalls.includes(name));
    }
    if (expect.toolsNone) {
      checks.toolAvoidance = !expect.toolsNone.some(name => run.toolCalls.includes(name));
    }
    if (expect.answerMatches) {
      checks.answer = expect.answerMatches.every(p => new RegExp(p, 'i').test(run.text));
    }
    if (expect.maxToolCalls != null) {
      checks.toolBudget = run.toolCalls.length <= expect.maxToolCalls;
    }
    checks.nonEmptyAnswer = run.text.trim().length > 40;
  }

  const values = Object.values(checks);
  const pass = values.length > 0 && values.every(v => v === true);
  return { pass, checks };
}

async function main() {
  const parsed = parseArgs(process.argv);
  await loadEnvFallback();
  if (!process.env.GOOGLE_AI_API_KEY) throw new Error('GOOGLE_AI_API_KEY must be set (env or .env.local).');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase env missing.');

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  registerToolHandlers(createSupabaseHandlers(supabase));

  const fixture = JSON.parse(await readFile(path.resolve('qa/agent-eval/cases.json'), 'utf8'));
  let cases = fixture.cases;
  if (parsed.only) cases = cases.filter(c => parsed.only.has(c.id));
  cases = cases.slice(0, parsed.maxCases);
  console.error(`Running ${cases.length} eval case(s) against the live agent...`);

  const outDir = path.resolve('qa/agent-eval');
  await mkdir(outDir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const transcriptPath = path.join(outDir, `transcripts-${today}.jsonl`);

  const results = [];
  for (const evalCase of cases) {
    process.stderr.write(`  ${evalCase.id}... `);
    const run = await runCase(evalCase);
    const score = scoreCase(evalCase, run);
    results.push({ id: evalCase.id, category: evalCase.category, run, score });
    await appendFile(transcriptPath, `${JSON.stringify({ id: evalCase.id, prompt: evalCase.prompt, ...run, score })}\n`, 'utf8');
    process.stderr.write(`${score.pass ? 'PASS' : 'FAIL'} (${run.toolCalls.length} tools, ${(run.ms / 1000).toFixed(1)}s)\n`);
  }

  // ---- Aggregate + report ----
  const byCategory = new Map();
  for (const result of results) {
    const entry = byCategory.get(result.category) || { n: 0, pass: 0 };
    entry.n += 1;
    if (result.score.pass) entry.pass += 1;
    byCategory.set(result.category, entry);
  }
  const totalPass = results.filter(r => r.score.pass).length;
  const toolSelCases = results.filter(r => 'toolSelection' in r.score.checks);
  const toolSelPass = toolSelCases.filter(r => r.score.checks.toolSelection).length;

  // Real token use, the input to any cost estimate. Median next to the mean
  // because a few tool-heavy questions dominate the total.
  const measured = results.map(r => r.run.usage).filter(Boolean);
  const mean = key => Math.round(measured.reduce((sum, u) => sum + u[key], 0) / measured.length);
  const sortedInput = measured.map(u => u.inputTokens).sort((a, b) => a - b);
  const tokenLine = measured.length > 0
    ? `- Tokens/question (${measured[0].model}, n=${measured.length}): ${mean('inputTokens')} in (median ${sortedInput[Math.floor(sortedInput.length / 2)]}, max ${sortedInput.at(-1)}), ${mean('cachedTokens')} of those cached, ${mean('outputTokens')} out, ${(measured.reduce((sum, u) => sum + u.calls, 0) / measured.length).toFixed(1)} model calls`
    : '- Tokens/question: not measured (no question reached Gemini)';

  const lines = [
    '# Agent-Layer Eval Report',
    '',
    `- Date: ${today}`,
    `- Cases: ${results.length}, passed ${totalPass} (${(totalPass / results.length * 100).toFixed(0)}%)`,
    `- Tool selection: ${toolSelPass}/${toolSelCases.length} picked an expected tool`,
    `- Avg tool calls/case: ${(results.reduce((s, r) => s + r.run.toolCalls.length, 0) / results.length).toFixed(1)}`,
    tokenLine,
    `- Stochastic model — track trends across runs, not single-run absolutes.`,
    '',
    '| Case | Category | Pass | Tools called | Checks |',
    '| --- | --- | --- | --- | --- |',
    ...results.map(r => {
      const checkSummary = Object.entries(r.score.checks)
        .map(([k, v]) => `${k}:${v === true ? 'ok' : v === false ? 'FAIL' : v}`).join(', ');
      return `| ${r.id} | ${r.category} | ${r.score.pass ? 'yes' : '**NO**'} | ${r.run.toolCalls.join(', ') || '—'} | ${checkSummary} |`;
    }),
    '',
    '## By category',
    '',
    '| Category | Passed |',
    '| --- | --- |',
    ...Array.from(byCategory.entries()).map(([cat, e]) => `| ${cat} | ${e.pass}/${e.n} |`),
    '',
  ];
  const reportPath = path.join(outDir, `eval-report-${today}.md`);
  await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');

  console.log('');
  console.log(`Passed ${totalPass}/${results.length}; tool selection ${toolSelPass}/${toolSelCases.length}.`);
  console.log(tokenLine.slice(2));
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
  console.log(`Transcripts: ${path.relative(process.cwd(), transcriptPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
