// Tool-result shaping.
//
// One tool result has two readers with different needs: the client draws the
// charts, the model reads the numbers. The agent loop resends every earlier
// tool result on every later Gemini call, so anything the model does not need
// is paid for up to MAX_TOOL_ITERATIONS times.

import type { ChatVisualization } from '../types';

type JsonObject = Record<string, unknown>;

/** Most JSON characters one tool result may put in front of the model. */
export const MAX_RESULT_SIZE = 50_000;

/** Longest chart series whose values are spelled out for the model. */
const MAX_CHART_POINTS = 24;

/** Strings longer than this are clipped, but only once no list is left to trim. */
const MAX_STRING_LENGTH = 1_000;

/** Room for the `_truncated`/`_note` fields, so the final result still fits. */
const NOTE_ALLOWANCE = 600;

const jsonSize = (value: unknown): number => JSON.stringify(value)?.length ?? 0;

// ============================================================
// Size cap
// ============================================================

interface TrimmableList {
  items: unknown[];
  path: string;
  size: number;
}

function largestList(node: unknown, path = ''): TrimmableList | null {
  if (!node || typeof node !== 'object') return null;

  let best: TrimmableList | null = Array.isArray(node) && node.length > 1
    ? { items: node, path, size: jsonSize(node) }
    : null;

  for (const [key, child] of Object.entries(node)) {
    // Rows of one list share a path, so notes read "teams[].games", not one per row
    const childPath = Array.isArray(node) ? `${path}[]` : path ? `${path}.${key}` : key;
    const candidate = largestList(child, childPath);
    // When one nested list is most of its parent, trim that one: the parent's
    // other rows are small and worth keeping
    if (candidate && (!best || candidate.size > best.size * 0.5)) best = candidate;
  }

  return best;
}

function clipStrings(node: unknown): unknown {
  if (typeof node === 'string') {
    return node.length > MAX_STRING_LENGTH ? `${node.slice(0, MAX_STRING_LENGTH)}…` : node;
  }
  if (Array.isArray(node)) return node.map(clipStrings);
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, clipStrings(value)]));
  }
  return node;
}

/**
 * Hold a tool result to `maxChars` of JSON by shortening its longest lists.
 * Charts are set aside first and always survive: they go to the client, not
 * into the model's context. The input is never mutated, because handlers
 * return objects that live in the shared tool cache.
 */
export function fitToolResult(result: JsonObject, maxChars = MAX_RESULT_SIZE): JsonObject {
  const { visualizations, ...data } = result;
  if (jsonSize(data) <= maxChars) return result;

  const withCharts = (body: JsonObject): JsonObject =>
    visualizations === undefined ? body : { ...body, visualizations };

  const budget = Math.max(0, maxChars - NOTE_ALLOWANCE);
  let trimmed = JSON.parse(JSON.stringify(data)) as JsonObject;
  const shortened = new Set<string>();

  while (jsonSize(trimmed) > budget) {
    const list = largestList(trimmed);
    if (!list) break;
    list.items.length = Math.ceil(list.items.length / 2);
    shortened.add(list.path);
  }

  if (jsonSize(trimmed) > budget) trimmed = clipStrings(trimmed) as JsonObject;

  if (jsonSize(trimmed) > budget) {
    // Nothing structured left to trim (e.g. thousands of keys)
    return withCharts({
      _truncated: true,
      _note: 'Result was too large to return in full; this is the start of the raw data.',
      preview: JSON.stringify(data).slice(0, Math.floor(budget / 2)),
    });
  }

  const paths = [...shortened];
  const listed = paths.slice(0, 5).join(', ') + (paths.length > 5 ? `, and ${paths.length - 5} more` : '');
  return withCharts({
    ...trimmed,
    _truncated: true,
    _note: paths.length > 0
      ? `Too large to return in full. Only the first entries are shown for: ${listed}.`.slice(0, NOTE_ALLOWANCE - 60)
      : 'Too large to return in full. Long text was cut short.',
  });
}

// ============================================================
// Charts
// ============================================================

function isChart(item: unknown): item is ChatVisualization {
  const chart = item as JsonObject | null | undefined;
  if (!chart || typeof chart !== 'object') return false;
  if (typeof chart.id !== 'string' || typeof chart.title !== 'string') return false;

  switch (chart.kind) {
    case 'bar': return Array.isArray(chart.categories) && Array.isArray(chart.series);
    case 'pie': return Array.isArray(chart.slices);
    case 'radial_profile': return Array.isArray(chart.metrics);
    case 'radar_compare': return Array.isArray(chart.axes) && Array.isArray(chart.series);
    default: return false;
  }
}

/** The charts in a tool result that the client knows how to draw. */
export function extractVisualizations(result: unknown): ChatVisualization[] {
  const raw = (result as JsonObject | null | undefined)?.visualizations;
  return Array.isArray(raw) ? raw.filter(isChart) : [];
}

/**
 * A chart as the model needs it: the numbers without colors, ids, or layout.
 * The numbers stay because some, such as league percentiles, appear nowhere
 * else in the result.
 */
function chartForModel(chart: ChatVisualization): JsonObject {
  const byLabel = (rows: Array<{ label: string; value: number | null }>): JsonObject =>
    rows.length > MAX_CHART_POINTS
      ? { points: rows.length }
      : { values: Object.fromEntries(rows.map(row => [row.label, row.value])) };

  const byAxis = (axes: string[], series: Array<{ name: string; values: Array<number | null> }>): JsonObject =>
    axes.length > MAX_CHART_POINTS
      ? { series: series.map(line => line.name), points: axes.length }
      : { axes, series: series.map(line => ({ name: line.name, values: line.values })) };

  switch (chart.kind) {
    case 'bar': return { title: chart.title, ...byAxis(chart.categories, chart.series) };
    case 'radar_compare': return { title: chart.title, ...byAxis(chart.axes, chart.series) };
    case 'pie': return { title: chart.title, ...byLabel(chart.slices) };
    case 'radial_profile': return { title: chart.title, ...byLabel(chart.metrics) };
  }
}

/**
 * Copy of a tool result with every chart payload, at any depth, reduced to its
 * numbers. Goes through JSON because that is what Gemini receives anyway.
 */
export function toModelResult(result: JsonObject): JsonObject {
  return JSON.parse(JSON.stringify(result, (_key, value) => {
    if (!value || typeof value !== 'object' || !('visualizations' in value)) return value;
    const { visualizations: _drawn, ...data } = value as JsonObject;
    const charts = extractVisualizations(value).map(chartForModel);
    return charts.length > 0 ? { ...data, charts } : data;
  }));
}
