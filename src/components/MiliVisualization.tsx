'use client';

import React from 'react';
import type { ChatVisualization, MiliTheme, VisualizationValueFormat } from '../types';

interface VisualizationGalleryProps {
  visualizations: ChatVisualization[];
  theme: MiliTheme;
  darkMode: boolean;
}

function formatValue(value: number, format: VisualizationValueFormat = 'number'): string {
  if (!Number.isFinite(value)) return '-';
  switch (format) {
    case 'integer':
      return Math.round(value).toString();
    case 'decimal_1':
      return value.toFixed(1);
    case 'decimal_2':
      return value.toFixed(2);
    case 'decimal_3':
      return value.toFixed(3);
    case 'percent':
      return `${value.toFixed(1)}%`;
    case 'percent_0':
      return `${Math.round(value)}%`;
    default:
      return `${Math.round(value * 10) / 10}`;
  }
}

function polarToCartesian(cx: number, cy: number, radius: number, angleInDegrees: number): { x: number; y: number } {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180;
  return {
    x: cx + (radius * Math.cos(angleInRadians)),
    y: cy + (radius * Math.sin(angleInRadians)),
  };
}

function describeArc(cx: number, cy: number, radius: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, radius, endAngle);
  const end = polarToCartesian(cx, cy, radius, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return [
    'M', cx, cy,
    'L', start.x, start.y,
    'A', radius, radius, 0, largeArcFlag, 0, end.x, end.y,
    'Z',
  ].join(' ');
}

function describeDonutSector(
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
): string {
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  const startOuter = polarToCartesian(cx, cy, outerRadius, startAngle);
  const endOuter = polarToCartesian(cx, cy, outerRadius, endAngle);
  const startInner = polarToCartesian(cx, cy, innerRadius, startAngle);
  const endInner = polarToCartesian(cx, cy, innerRadius, endAngle);

  return [
    'M', startOuter.x, startOuter.y,
    'A', outerRadius, outerRadius, 0, largeArcFlag, 1, endOuter.x, endOuter.y,
    'L', endInner.x, endInner.y,
    'A', innerRadius, innerRadius, 0, largeArcFlag, 0, startInner.x, startInner.y,
    'Z',
  ].join(' ');
}

function buildBadgeText(name: string | undefined): string {
  if (!name) return '?';
  const words = name.split(/\s+/).filter(Boolean).slice(0, 2);
  if (!words.length) return '?';
  return words.map(word => word[0]?.toUpperCase() || '').join('');
}

function splitLabel(label: string): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return words;
  const midpoint = Math.ceil(words.length / 2);
  return [words.slice(0, midpoint).join(' '), words.slice(midpoint).join(' ')];
}

function toSvgId(value: string): string {
  return value.replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
}

function withAlpha(color: string, alpha: number): string {
  const normalized = color.trim();

  if (normalized.startsWith('#')) {
    let hex = normalized.slice(1);
    if (hex.length === 3) {
      hex = hex.split('').map(char => char + char).join('');
    }
    if (hex.length === 6) {
      const red = parseInt(hex.slice(0, 2), 16);
      const green = parseInt(hex.slice(2, 4), 16);
      const blue = parseInt(hex.slice(4, 6), 16);
      return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    }
  }

  const rgbMatch = normalized.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${alpha})`;
  }

  return normalized;
}

function ChartCard({
  title,
  subtitle,
  children,
  theme,
  darkMode,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  theme: MiliTheme;
  darkMode: boolean;
}) {
  return (
    <div
      style={{
        marginTop: '10px',
        padding: '12px',
        borderRadius: '14px',
        border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : theme.border}`,
        background: darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.55)',
      }}
    >
      <div style={{ marginBottom: '10px' }}>
        <div
          style={{
            fontSize: '13px',
            lineHeight: 1.2,
            fontFamily: "'JetBrains Mono', monospace",
            color: darkMode ? theme.gold : theme.text,
          }}
        >
          {title}
        </div>
        {subtitle && (
          <div
            style={{
              marginTop: '4px',
              fontSize: '12px',
              lineHeight: 1.35,
              color: theme.textSecondary,
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function EmptyState({ label, theme }: { label: string; theme: MiliTheme }) {
  return (
    <div style={{ fontSize: '12px', color: theme.textSecondary }}>
      {label}
    </div>
  );
}

function BarChart({
  visualization,
  theme,
  darkMode,
}: {
  visualization: Extract<ChatVisualization, { kind: 'bar' }>;
  theme: MiliTheme;
  darkMode: boolean;
}) {
  const width = 380;
  const height = 230;
  const padLeft = 38;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 56;
  const chartWidth = width - padLeft - padRight;
  const chartHeight = height - padTop - padBottom;
  const values = visualization.series.flatMap(series => series.values).filter((value): value is number => value != null);
  const maxValue = values.length > 0 ? Math.max(...values, 1) : 1;
  const categories = visualization.categories;
  const seriesCount = Math.max(visualization.series.length, 1);
  const groupWidth = chartWidth / Math.max(categories.length, 1);
  const barWidth = Math.min(28, (groupWidth * 0.72) / seriesCount);
  const gridLines = 4;

  if (categories.length === 0 || values.length === 0) {
    return (
      <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
        <EmptyState label="No chartable comparison values available." theme={theme} />
      </ChartCard>
    );
  }

  return (
    <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '8px' }}>
        {visualization.series.map(series => (
          <div key={series.name} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: theme.textSecondary }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '2px', backgroundColor: series.color, display: 'inline-block' }} />
            {series.name}
          </div>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', overflow: 'visible' }}>
        {Array.from({ length: gridLines + 1 }).map((_, index) => {
          const y = padTop + ((chartHeight / gridLines) * index);
          const tickValue = maxValue * (1 - (index / gridLines));
          return (
            <g key={index}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill={theme.textSecondary}
              >
                {formatValue(tickValue, visualization.valueFormat)}
              </text>
            </g>
          );
        })}
        {categories.map((category, categoryIndex) => {
          const groupX = padLeft + (groupWidth * categoryIndex);
          return (
            <g key={category}>
              {visualization.series.map((series, seriesIndex) => {
                const rawValue = series.values[categoryIndex];
                const value = rawValue ?? 0;
                const barHeight = rawValue != null ? (value / maxValue) * chartHeight : 0;
                const x = groupX + (groupWidth - (barWidth * seriesCount)) / 2 + (seriesIndex * barWidth);
                const y = padTop + chartHeight - barHeight;
                return (
                  <g key={`${category}-${series.name}`}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth - 2}
                      height={barHeight}
                      rx="4"
                      fill={series.color}
                      opacity={rawValue == null ? 0.25 : 0.92}
                    />
                    {rawValue != null && (
                      <text
                        x={x + ((barWidth - 2) / 2)}
                        y={Math.max(y - 4, 10)}
                        textAnchor="middle"
                        fontSize="9"
                        fill={theme.textSecondary}
                      >
                        {formatValue(rawValue, visualization.valueFormat)}
                      </text>
                    )}
                  </g>
                );
              })}
              <text
                x={groupX + (groupWidth / 2)}
                y={height - 22}
                textAnchor="middle"
                fontSize="10"
                fill={theme.textSecondary}
              >
                {category}
              </text>
            </g>
          );
        })}
      </svg>
    </ChartCard>
  );
}

function PieChart({
  visualization,
  theme,
  darkMode,
}: {
  visualization: Extract<ChatVisualization, { kind: 'pie' }>;
  theme: MiliTheme;
  darkMode: boolean;
}) {
  const slices = visualization.slices.filter(slice => slice.value > 0);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  if (total <= 0) {
    return (
      <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
        <EmptyState label="No pie-chart values available." theme={theme} />
      </ChartCard>
    );
  }

  let angle = 0;
  const cx = 92;
  const cy = 92;
  const radius = 76;

  return (
    <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
      <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
        <svg viewBox="0 0 184 184" style={{ width: '184px', maxWidth: '100%', height: 'auto' }}>
          {slices.map(slice => {
            const sliceAngle = (slice.value / total) * 360;
            const path = describeArc(cx, cy, radius, angle, angle + sliceAngle);
            angle += sliceAngle;
            return <path key={slice.label} d={path} fill={slice.color} stroke={darkMode ? 'rgba(0,0,0,0.18)' : '#ffffff'} strokeWidth="1.5" />;
          })}
          <circle cx={cx} cy={cy} r="34" fill={darkMode ? 'rgba(18,20,24,0.92)' : 'rgba(255,255,255,0.95)'} />
          <text x={cx} y={cy - 4} textAnchor="middle" fontSize="11" fill={theme.textSecondary}>Total</text>
          <text x={cx} y={cy + 14} textAnchor="middle" fontSize="18" fill={theme.text}>
            {formatValue(total, visualization.valueFormat)}
          </text>
        </svg>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minWidth: '140px' }}>
          {slices.map(slice => {
            const pct = (slice.value / total) * 100;
            return (
              <div key={slice.label} style={{ display: 'grid', gridTemplateColumns: '10px 1fr auto', gap: '8px', alignItems: 'center' }}>
                <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: slice.color, display: 'inline-block' }} />
                <span style={{ fontSize: '12px', color: theme.text }}>{slice.label}</span>
                <span style={{ fontSize: '12px', color: theme.textSecondary }}>
                  {formatValue(slice.value, visualization.valueFormat)} • {pct.toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </ChartCard>
  );
}

function RadialProfileChart({
  visualization,
  theme,
  darkMode,
}: {
  visualization: Extract<ChatVisualization, { kind: 'radial_profile' }>;
  theme: MiliTheme;
  darkMode: boolean;
}) {
  const metrics = visualization.metrics.filter(metric => metric.value != null);
  const maxValue = visualization.maxValue || 100;
  const width = 420;
  const height = 420;
  const cx = 210;
  const cy = 220;
  const innerRadius = 42;
  const outerRadius = 142;
  const ringCount = 4;
  const sectorPadding = 4;
  const entity = visualization.entity;
  const badgeText = entity?.badgeText || buildBadgeText(entity?.name);

  if (!metrics.length) {
    return (
      <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
        <EmptyState label="No profile-wheel values available." theme={theme} />
      </ChartCard>
    );
  }

  return (
    <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
      {entity ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}>
          {entity.imageUrl ? (
            <img
              src={entity.imageUrl}
              alt=""
              width={48}
              height={48}
              style={{ width: '48px', height: '48px', objectFit: 'contain', borderRadius: '50%', background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)' }}
            />
          ) : (
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                background: darkMode ? 'linear-gradient(145deg, rgba(196,163,90,0.25), rgba(74,123,208,0.28))' : 'linear-gradient(145deg, rgba(196,163,90,0.18), rgba(74,123,208,0.22))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '16px',
                fontFamily: "'JetBrains Mono', monospace",
                color: theme.text,
                border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : theme.border}`,
              }}
            >
              {badgeText}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <div style={{ fontSize: '17px', fontFamily: "'Playfair Display', serif", fontWeight: 700, color: theme.text }}>
              {entity.name}
            </div>
            {entity.subtitle ? (
              <div style={{ fontSize: '12px', color: theme.textSecondary }}>
                {entity.subtitle}
              </div>
            ) : null}
            {entity.meta?.length ? (
              <div style={{ fontSize: '11px', color: theme.textSecondary }}>
                {entity.meta.join(' • ')}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', overflow: 'visible' }}>
        {Array.from({ length: ringCount }).map((_, index) => {
          const radius = innerRadius + (((outerRadius - innerRadius) / ringCount) * (index + 1));
          return (
            <circle
              key={index}
              cx={cx}
              cy={cy}
              r={radius}
              fill="none"
              stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}
              strokeDasharray="4 5"
              strokeWidth="1"
            />
          );
        })}
        {metrics.map((metric, index) => {
          const angleStep = 360 / metrics.length;
          const startAngle = (-90 + (index * angleStep)) + sectorPadding;
          const endAngle = (-90 + ((index + 1) * angleStep)) - sectorPadding;
          const normalizedValue = Math.max(0, Math.min(maxValue, metric.value ?? 0));
          const filledOuterRadius = innerRadius + ((normalizedValue / maxValue) * (outerRadius - innerRadius));
          const backgroundPath = describeDonutSector(cx, cy, innerRadius, outerRadius, startAngle, endAngle);
          const filledPath = describeDonutSector(cx, cy, innerRadius, Math.max(innerRadius + 2, filledOuterRadius), startAngle, endAngle);
          const midAngle = (startAngle + endAngle) / 2;
          const valuePoint = polarToCartesian(cx, cy, Math.max(innerRadius + 20, filledOuterRadius - 14), midAngle);
          const labelPoint = polarToCartesian(cx, cy, outerRadius + 32, midAngle);
          const anchor = labelPoint.x < cx - 18 ? 'end' : labelPoint.x > cx + 18 ? 'start' : 'middle';
          const labelLines = splitLabel(metric.label);

          return (
            <g key={`${metric.label}-${index}`}>
              <path d={backgroundPath} fill={darkMode ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)'} />
              <path d={filledPath} fill={metric.color} opacity={0.95} />
              <line
                x1={cx}
                y1={cy}
                x2={polarToCartesian(cx, cy, outerRadius + 6, midAngle).x}
                y2={polarToCartesian(cx, cy, outerRadius + 6, midAngle).y}
                stroke={darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'}
                strokeWidth="1"
              />
              {metric.value != null ? (
                <text
                  x={valuePoint.x}
                  y={valuePoint.y + 4}
                  textAnchor="middle"
                  fontSize="11"
                  fill={darkMode ? '#ffffff' : '#ffffff'}
                  style={{ fontWeight: 700 }}
                >
                  {formatValue(metric.value, visualization.valueFormat || 'percent_0')}
                </text>
              ) : null}
              <text x={labelPoint.x} y={labelPoint.y} textAnchor={anchor} fontSize="11" fill={theme.textSecondary}>
                {labelLines.map((line, lineIndex) => (
                  <tspan key={`${metric.label}-${lineIndex}`} x={labelPoint.x} dy={lineIndex === 0 ? 0 : 13}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={34} fill={darkMode ? 'rgba(18,20,24,0.95)' : 'rgba(255,255,255,0.95)'} />
        <circle cx={cx} cy={cy} r={26} fill={darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)'} stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'} />
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize="15" fill={theme.text} style={{ fontWeight: 700, letterSpacing: '0.04em' }}>
          {badgeText}
        </text>
      </svg>
      {visualization.footer ? (
        <div style={{ marginTop: '8px', fontSize: '11px', color: theme.textSecondary, textAlign: 'center' }}>
          {visualization.footer}
        </div>
      ) : null}
    </ChartCard>
  );
}

function RadarCompareChart({
  visualization,
  theme,
  darkMode,
}: {
  visualization: Extract<ChatVisualization, { kind: 'radar_compare' }>;
  theme: MiliTheme;
  darkMode: boolean;
}) {
  const populatedIndices = visualization.axes
    .map((_, index) => index)
    .filter(index => visualization.series.some(series => series.values[index] != null));
  const axes = populatedIndices.map(index => visualization.axes[index]);
  const series = visualization.series.map(item => ({
    ...item,
    values: populatedIndices.map(index => item.values[index] ?? null),
  }));

  if (axes.length < 3) {
    return (
      <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
        <EmptyState label="No radar-comparison values available." theme={theme} />
      </ChartCard>
    );
  }

  const maxValue = visualization.maxValue || 100;
  const width = 460;
  const height = 430;
  const cx = 230;
  const cy = 214;
  const radius = axes.length >= 8 ? 124 : 132;
  const ringCount = 5;
  const angleStep = 360 / axes.length;
  const labelRadius = radius + (axes.length >= 8 ? 44 : 36);
  const chartId = toSvgId(visualization.id);

  const pointFor = (axisIndex: number, value: number | null) => {
    const angle = -90 + (axisIndex * angleStep);
    const normalized = value == null ? 0 : Math.max(0, Math.min(maxValue, value)) / maxValue;
    return polarToCartesian(cx, cy, radius * normalized, angle);
  };

  const labelFor = (axisIndex: number) => {
    const angle = -90 + (axisIndex * angleStep);
    return polarToCartesian(cx, cy, labelRadius, angle);
  };

  const polygonPath = (values: Array<number | null>) => values
    .map((value, index) => {
      const point = pointFor(index, value);
      return `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`;
    })
    .join(' ') + ' Z';

  return (
    <ChartCard title={visualization.title} subtitle={visualization.subtitle} theme={theme} darkMode={darkMode}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
        {series.map(item => (
          <div
            key={item.name}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '12px',
              color: theme.text,
              padding: '6px 10px',
              borderRadius: 999,
              border: `1px solid ${withAlpha(item.color, darkMode ? 0.35 : 0.24)}`,
              background: darkMode ? withAlpha(item.color, 0.12) : withAlpha(item.color, 0.08),
            }}
          >
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: item.color, display: 'inline-block', boxShadow: `0 0 0 3px ${withAlpha(item.color, darkMode ? 0.18 : 0.1)}` }} />
            {item.name}
          </div>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', overflow: 'visible' }}>
        <defs>
          <radialGradient id={`${chartId}-surface`} cx="50%" cy="45%" r="62%">
            <stop offset="0%" stopColor={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(74,123,208,0.09)'} />
            <stop offset="100%" stopColor={darkMode ? 'rgba(74,123,208,0.02)' : 'rgba(74,123,208,0.02)'} />
          </radialGradient>
          {series.map((item, index) => (
            <React.Fragment key={item.name}>
              <radialGradient id={`${chartId}-fill-${index}`} cx="50%" cy="45%" r="68%">
                <stop offset="0%" stopColor={withAlpha(item.color, (item.fillOpacity ?? 0.18) + 0.08)} />
                <stop offset="100%" stopColor={withAlpha(item.color, Math.max((item.fillOpacity ?? 0.18) - 0.08, 0.04))} />
              </radialGradient>
              <filter id={`${chartId}-glow-${index}`} x="-40%" y="-40%" width="180%" height="180%">
                <feDropShadow dx="0" dy="0" stdDeviation="5" floodColor={item.color} floodOpacity={darkMode ? 0.28 : 0.16} />
              </filter>
            </React.Fragment>
          ))}
        </defs>
        <circle
          cx={cx}
          cy={cy}
          r={radius + 18}
          fill={`url(#${chartId}-surface)`}
          stroke={darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}
        />
        {Array.from({ length: ringCount }).map((_, index) => {
          const ringRadius = (radius / ringCount) * (index + 1);
          const tickValue = ((index + 1) / ringCount) * maxValue;
          return (
            <g key={index}>
              <circle
                cx={cx}
                cy={cy}
                r={ringRadius}
                fill={darkMode ? `rgba(118, 145, 176, ${0.012 + ((ringCount - index) * 0.01)})` : `rgba(118, 145, 176, ${0.01 + ((ringCount - index) * 0.012)})`}
                stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}
                strokeWidth="1"
              />
              <text
                x={cx}
                y={cy - ringRadius + 12}
                textAnchor="middle"
                fontSize="10"
                fill={theme.textSecondary}
              >
                {formatValue(tickValue, visualization.valueFormat || 'percent_0')}
              </text>
            </g>
          );
        })}
        {axes.map((axis, index) => {
          const lineEnd = polarToCartesian(cx, cy, radius + 4, -90 + (index * angleStep));
          const labelPoint = labelFor(index);
          const anchor = labelPoint.x < cx - 18 ? 'end' : labelPoint.x > cx + 18 ? 'start' : 'middle';
          const lines = splitLabel(axis);

          return (
            <g key={axis}>
              <line
                x1={cx}
                y1={cy}
                x2={lineEnd.x}
                y2={lineEnd.y}
                stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}
                strokeWidth="1"
              />
              <text
                x={labelPoint.x}
                y={labelPoint.y}
                textAnchor={anchor}
                fontSize="11"
                fill={theme.textSecondary}
                style={{ fontWeight: 500 }}
              >
                {lines.map((line, lineIndex) => (
                  <tspan
                    key={`${axis}-${lineIndex}`}
                    x={labelPoint.x}
                    dy={lineIndex === 0 ? 0 : 13}
                  >
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
        {series.map((item, seriesIndex) => (
          <g key={item.name}>
            <path
              d={polygonPath(item.values)}
              fill={`url(#${chartId}-fill-${seriesIndex})`}
              stroke={item.color}
              strokeWidth="3"
              strokeLinejoin="round"
              filter={`url(#${chartId}-glow-${seriesIndex})`}
            />
            {item.values.map((value, index) => {
              if (value == null) return null;
              const point = pointFor(index, value);
              return (
                <g key={`${item.name}-${axes[index]}`}>
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r="8"
                    fill={withAlpha(item.color, darkMode ? 0.18 : 0.12)}
                  />
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r="4.8"
                    fill={item.color}
                    stroke={darkMode ? 'rgba(18,20,24,0.95)' : '#ffffff'}
                    strokeWidth="1.8"
                  />
                </g>
              );
            })}
          </g>
        ))}
        <circle
          cx={cx}
          cy={cy}
          r="5"
          fill={darkMode ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)'}
        />
      </svg>
      {visualization.footer ? (
        <div style={{ marginTop: '8px', fontSize: '11px', color: theme.textSecondary, textAlign: 'center' }}>
          {visualization.footer}
        </div>
      ) : null}
    </ChartCard>
  );
}

export function VisualizationGallery({ visualizations, theme, darkMode }: VisualizationGalleryProps) {
  if (!visualizations.length) return null;

  return (
    <>
      {visualizations.map(visualization => (
        <React.Fragment key={visualization.id}>
          {visualization.kind === 'bar' ? (
            <BarChart visualization={visualization} theme={theme} darkMode={darkMode} />
          ) : visualization.kind === 'pie' ? (
            <PieChart visualization={visualization} theme={theme} darkMode={darkMode} />
          ) : visualization.kind === 'radar_compare' ? (
            <RadarCompareChart visualization={visualization} theme={theme} darkMode={darkMode} />
          ) : visualization.kind === 'radial_profile' ? (
            <RadialProfileChart visualization={visualization} theme={theme} darkMode={darkMode} />
          ) : (
            null
          )}
        </React.Fragment>
      ))}
    </>
  );
}
