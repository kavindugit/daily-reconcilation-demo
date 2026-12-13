import React from 'react';
import { fmt, fmtQty } from './analyticsFormatters';

/**
 * Tufte Inline Sparkline (80x18px, no axes/gridlines/labels).
 * Shows historical purchase rate trajectory ending at the current invoice rate.
 * Min dot: coral (#e15759) · Max dot: steel blue (#4e79a7) · Latest dot: red if hiked else muted charcoal.
 */
export const PriceHistorySparkline = ({ history = [], currentRate = 0, itemCode = '' }) => {
  const pointsRaw = [
    ...[...(Array.isArray(history) ? history : [])]
      .reverse()
      .map((h) => Number(h?.unit_price || 0))
      .filter((v) => v > 0),
    ...(Number(currentRate) > 0 ? [Number(currentRate)] : []),
  ];

  if (pointsRaw.length < 2) return null;

  const width = 76;
  const height = 18;
  const padX = 3;
  const padY = 3;
  const min = Math.min(...pointsRaw);
  const max = Math.max(...pointsRaw);
  const range = max - min || 1;
  const n = pointsRaw.length;

  const getX = (i) => padX + (i / (n - 1)) * (width - padX * 2);
  const getY = (v) =>
    max === min
      ? height / 2
      : height - padY - ((v - min) / range) * (height - padY * 2);

  const polylinePoints = pointsRaw.map((v, i) => `${getX(i).toFixed(1)},${getY(v).toFixed(1)}`).join(' ');
  const minIdx = pointsRaw.indexOf(min);
  const maxIdx = pointsRaw.indexOf(max);
  const prevRate = pointsRaw[n - 2];
  const latestRate = pointsRaw[n - 1];
  const latestColor =
    latestRate > prevRate * 1.001
      ? '#ee1c24'
      : latestRate < prevRate * 0.999
        ? '#059669'
        : '#525252';

  const ariaLabel = `Purchase rate trend for ${itemCode || 'item'}: ${n} orders from LKR ${fmt(min)} min to LKR ${fmt(max)} max, latest LKR ${fmt(latestRate)}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={ariaLabel}
      className="inline-block align-middle shrink-0 overflow-visible"
    >
      <title>{ariaLabel}</title>
      <polyline
        points={polylinePoints}
        fill="none"
        stroke="#737373"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={getX(minIdx)} cy={getY(min)} r="1.6" fill="#e15759" />
      <circle cx={getX(maxIdx)} cy={getY(max)} r="1.6" fill="#4e79a7" />
      <circle cx={getX(n - 1)} cy={getY(latestRate)} r="2" fill={latestColor} />
    </svg>
  );
};

/**
 * Tufte Proportional 2-Segment Stock Bar (Old KTH Stock + Added by This Invoice).
 * Zero border/chrome — visually encodes stock expansion ratio inline in table cells.
 */
export const StockIncreaseBar = ({ oldStock = 0, addedQty = 0, isOverstocked = false }) => {
  const oldVal = Math.max(0, Number(oldStock) || 0);
  const addVal = Math.max(0, Number(addedQty) || 0);
  const total = oldVal + addVal;
  if (total <= 0) return null;

  const oldPct = (oldVal / total) * 100;
  const addPct = (addVal / total) * 100;
  const label = `KTH stock: ${fmtQty(oldVal)} before invoice plus ${fmtQty(addVal)} added equals ${fmtQty(total)}`;

  return (
    <div
      className="w-20 h-1.5 rounded-full bg-neutral-100 overflow-hidden flex ml-auto mt-1"
      role="img"
      aria-label={label}
      title={label}
    >
      {oldPct > 0 && (
        <div
          style={{ width: `${oldPct}%` }}
          className="h-full bg-neutral-400"
        />
      )}
      {addPct > 0 && (
        <div
          style={{ width: `${addPct}%` }}
          className={`h-full ${isOverstocked ? 'bg-amber-600' : 'bg-neutral-900'}`}
        />
      )}
    </div>
  );
};

/**
 * Tufte Horizontal Margin-Shift Dumbbell Plot (Old Margin % -> New Margin %).
 * - Title asserts the key finding (Tufte Rule 20)
 * - No top/right borders, no gridlines, no Legend component (Rules 1, 2, 3)
 * - Range-frame x-axis with 0% breakeven and 15% target reference lines (Rules 4, 13)
 * - Gray first, #ee1c24 red highlight selectively for margin drops / below cost (Rule 8)
 * - Click / Enter on any track focuses and expands that SKU in the line-item table (Rule 15 & 16)
 */
export const MarginShiftDumbbellChart = ({ items = [], onSelectRowKey }) => {
  const comparable = (Array.isArray(items) ? items : [])
    .map((it, idx) => ({
      ...it,
      _rowKey: `${it.item_code || idx}-${idx}`,
    }))
    .filter(
      (it) =>
        Number(it.last_sell_price) > 0 &&
        it.old_gross_margin_pct != null &&
        Number(it.invoiced_unit_price) > 0
    );

  // Tufte Rule 22: don't chart 0-1 items when the table & KPI sentence already say it
  if (comparable.length < 2) return null;

  // Sort worst margin drops first so the accountant's eye lands on risk immediately
  const sorted = [...comparable]
    .sort((a, b) => (Number(a.margin_diff_pp ?? 0)) - (Number(b.margin_diff_pp ?? 0)))
    .slice(0, 12);

  const droppedCount = comparable.filter((i) => i.is_margin_dropped).length;
  const belowCostCount = comparable.filter((i) => i.is_margin_squeezed).length;
  const improvedCount = comparable.filter((i) => Number(i.margin_diff_pp ?? 0) > 0.05).length;

  let findingTitle = `Margins held steady across all ${comparable.length} comparable SKUs`;
  if (belowCostCount > 0) {
    findingTitle = `Margin dropped on ${droppedCount} of ${comparable.length} SKUs — ${belowCostCount} now billed at or above last sell price`;
  } else if (droppedCount > 0) {
    findingTitle = `Margin eroded on ${droppedCount} of ${comparable.length} comparable SKUs vs prior purchase`;
  } else if (improvedCount > 0) {
    findingTitle = `Margin improved on ${improvedCount} of ${comparable.length} comparable SKUs due to lower buy rates`;
  }

  // Range-frame domain spanning data + reference lines (0% and 15%)
  const allVals = sorted.flatMap((i) => [
    Number(i.old_gross_margin_pct),
    Number(i.gross_margin_pct),
  ]);
  const rawMin = Math.min(...allVals, 0);
  const rawMax = Math.max(...allVals, 15);
  const pad = Math.max(4, (rawMax - rawMin) * 0.12);
  const domainMin = Math.floor((rawMin - pad) / 5) * 5;
  const domainMax = Math.ceil((rawMax + pad) / 5) * 5;
  const span = domainMax - domainMin || 1;
  const toPct = (v) => ((v - domainMin) / span) * 100;

  const zeroLeft = toPct(0);
  const targetLeft = toPct(15);

  return (
    <section
      aria-label={findingTitle}
      className="rounded-xl border border-neutral-200 px-5 py-4"
      style={{ backgroundColor: '#fffff8' }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <div>
          <h4
            className="text-sm font-semibold text-neutral-900 leading-snug"
            style={{ fontFamily: '"Palatino Linotype", Palatino, Georgia, serif' }}
          >
            {findingTitle}
          </h4>
          <p className="text-[11px] text-neutral-500 mt-0.5">
            Hollow circle = Old margin (last buy) · Filled dot = New margin (this invoice) · Click any SKU to inspect below
            {comparable.length > 12 ? ` · Showing top 12 worst shifts of ${comparable.length}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-neutral-600 tabular-nums">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#ee1c24] inline-block" aria-hidden="true" />
            Dropped ({droppedCount})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-700 inline-block" aria-hidden="true" />
            Improved ({improvedCount})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-neutral-500 inline-block" aria-hidden="true" />
            Stable ({comparable.length - droppedCount - improvedCount})
          </span>
        </div>
      </div>

      {/* Reference line header row */}
      <div className="grid grid-cols-[120px_1fr_92px] sm:grid-cols-[150px_1fr_108px] items-end gap-3 mb-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">SKU</span>
        <div className="relative h-4 text-[10px] font-mono tabular-nums text-neutral-500">
          <span
            style={{ left: `${zeroLeft}%` }}
            className="absolute -translate-x-1/2 whitespace-nowrap text-red-700/80 font-semibold"
          >
            0% Cost
          </span>
          <span
            style={{ left: `${targetLeft}%` }}
            className="absolute -translate-x-1/2 whitespace-nowrap text-neutral-500"
          >
            15% Target
          </span>
        </div>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 text-right">
          Old → New
        </span>
      </div>

      {/* Tracks */}
      <div className="relative space-y-1">
        {sorted.map((item) => {
          const oldM = Number(item.old_gross_margin_pct);
          const newM = Number(item.gross_margin_pct);
          const diff = Number(item.margin_diff_pp ?? (newM - oldM));
          const isDrop = diff < -0.05;
          const isGain = diff > 0.05;
          const leftPct = toPct(Math.min(oldM, newM));
          const widthPct = Math.max(0.4, Math.abs(toPct(newM) - toPct(oldM)));
          const oldPos = toPct(oldM);
          const newPos = toPct(newM);

          const strokeColor = isDrop
            ? '#ee1c24'
            : isGain
              ? '#047857'
              : '#737373';

          return (
            <button
              key={item._rowKey}
              type="button"
              onClick={() => onSelectRowKey && onSelectRowKey(item._rowKey)}
              className="w-full grid grid-cols-[120px_1fr_92px] sm:grid-cols-[150px_1fr_108px] items-center gap-3 py-1 px-1 -mx-1 rounded hover:bg-neutral-200/50 transition-colors text-left kth-focus-ring group"
              aria-label={`${item.item_code}: old margin ${oldM.toFixed(1)}%, new margin ${newM.toFixed(1)}%, change ${diff >= 0 ? '+' : ''}${diff.toFixed(1)} percentage points`}
            >
              <span className="font-mono text-[11px] font-semibold text-neutral-800 truncate group-hover:text-neutral-950">
                {item.item_code}
              </span>

              {/* Track with vertical reference lines */}
              <div className="relative h-4 flex items-center">
                {/* 0% breakeven line */}
                <div
                  style={{ left: `${zeroLeft}%` }}
                  className="absolute top-0 bottom-0 border-l border-dashed border-red-300/80 pointer-events-none"
                  aria-hidden="true"
                />
                {/* 15% target line */}
                <div
                  style={{ left: `${targetLeft}%` }}
                  className="absolute top-0 bottom-0 border-l border-dashed border-neutral-300 pointer-events-none"
                  aria-hidden="true"
                />
                {/* Subtle baseline rail */}
                <div className="w-full h-px bg-neutral-200/70" aria-hidden="true" />
                {/* Connecting shift segment */}
                <div
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    backgroundColor: strokeColor,
                  }}
                  className="absolute h-[2px] rounded-full"
                  aria-hidden="true"
                />
                {/* Old margin hollow dot */}
                <span
                  style={{ left: `${oldPos}%`, borderColor: '#737373', backgroundColor: '#fffff8' }}
                  className="absolute w-2.5 h-2.5 -ml-1.5 rounded-full border-[1.5px]"
                  aria-hidden="true"
                />
                {/* New margin filled dot */}
                <span
                  style={{ left: `${newPos}%`, backgroundColor: strokeColor }}
                  className="absolute w-2.5 h-2.5 -ml-1.5 rounded-full"
                  aria-hidden="true"
                />
              </div>

              <span className="text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                <span className="text-neutral-400">{oldM.toFixed(1)}→</span>
                <span
                  className={`font-bold ${
                    isDrop || item.is_margin_squeezed
                      ? 'text-red-700'
                      : isGain
                        ? 'text-emerald-700'
                        : 'text-neutral-800'
                  }`}
                >
                  {newM.toFixed(1)}%
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Range-frame bottom axis */}
      <div className="grid grid-cols-[120px_1fr_92px] sm:grid-cols-[150px_1fr_108px] gap-3 mt-1.5 pt-1">
        <span />
        <div className="relative border-t border-neutral-300 pt-1 flex justify-between text-[10px] font-mono tabular-nums text-neutral-500">
          <span>{domainMin}%</span>
          <span>{Math.round((domainMin + domainMax) / 2)}%</span>
          <span>{domainMax}%</span>
        </div>
        <span />
      </div>
    </section>
  );
};
