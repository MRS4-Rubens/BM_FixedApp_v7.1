'use client'

import type * as React from 'react'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import { cn } from '@/lib/utils'
import type { MonthlySalesData } from '@/lib/actions/reports/get-sales-by-period'
import { formatChartAxisCurrency, formatChartCurrency } from '@/lib/reports/chart-format'

interface ReportsChartTooltipProps {
  active?: boolean
  payload?: Array<{ payload: MonthlySalesData }>
  coordinate?: { x: number; y: number }
  mode: 'turnover_tax' | 'tax_split'
}

function ReportsChartTooltip({
  active,
  payload,
  coordinate,
  mode,
}: ReportsChartTooltipProps) {
  if (!active || !payload || !payload.length) return null
  const item = payload[0].payload

  const x = coordinate?.x ?? 150
  let alignClass = '-translate-x-1/2'
  let caretStyle: React.CSSProperties = { left: '50%' }

  if (x < 115) {
    alignClass = '-translate-x-[15%]'
    caretStyle = { left: '20%' }
  } else if (x > 500) {
    alignClass = '-translate-x-[85%]'
    caretStyle = { left: '80%' }
  }

  return (
    <div
      className={cn(
        'relative rounded-xl border border-slate-700/80 bg-slate-950/95 px-3 py-2 text-white shadow-2xl backdrop-blur-md z-50 pointer-events-none select-none min-w-[220px] animate-in fade-in-0 zoom-in-95 duration-150',
        alignClass,
      )}
    >
      {/* Downward Caret Arrow pointing directly down to the bar */}
      <span
        className="absolute -translate-x-1/2 top-full border-[5px] border-transparent border-t-slate-950/95"
        style={caretStyle}
      />

      {/* Header: Interval Label + Invoice count */}
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-[13px] font-bold text-white tracking-tight">
          {item.label}
        </span>
        <span className="text-[11px] font-medium text-slate-400">
          ({item.invoice_count} inv{item.invoice_count === 1 ? '' : 's'})
        </span>
      </div>

      <div className="border-b border-slate-800/80 my-1.5" />

      {mode === 'turnover_tax' ? (
        <div className="space-y-1 text-[11px]">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="size-2 rounded-full bg-indigo-500 shrink-0" />
              Taxable Turnover:
            </span>
            <span className="font-bold text-white font-mono text-[12px]">
              {formatChartCurrency(item.subtotal)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="size-2 rounded-full bg-emerald-500 shrink-0" />
              Output GST:
            </span>
            <span className="font-bold text-emerald-400 font-mono text-[12px]">
              {formatChartCurrency(item.total_tax)}
            </span>
          </div>

          <div className="border-t border-slate-800/60 pt-1 mt-1 flex items-center justify-between gap-4 font-semibold">
            <span className="text-slate-200">Total Invoiced:</span>
            <span className="font-bold text-white font-mono text-[12px]">
              {formatChartCurrency(item.grand_total)}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-1 text-[11px]">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="size-2 rounded-full bg-sky-400 shrink-0" />
              CGST:
            </span>
            <span className="font-bold text-sky-400 font-mono text-[12px]">
              {formatChartCurrency(item.total_cgst)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="size-2 rounded-full bg-emerald-400 shrink-0" />
              SGST/UTGST:
            </span>
            <span className="font-bold text-emerald-400 font-mono text-[12px]">
              {formatChartCurrency(item.total_sgst)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="size-2 rounded-full bg-purple-400 shrink-0" />
              IGST:
            </span>
            <span className="font-bold text-purple-400 font-mono text-[12px]">
              {formatChartCurrency(item.total_igst)}
            </span>
          </div>

          <div className="border-t border-slate-800/60 pt-1 mt-1 flex items-center justify-between gap-4 font-semibold">
            <span className="text-slate-200">Total GST Liability:</span>
            <span className="font-bold text-white font-mono text-[12px]">
              {formatChartCurrency(item.total_tax)}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

export interface ReportsChartProps {
  salesData: MonthlySalesData[]
  chartMode: 'turnover_tax' | 'tax_split'
  maxVal: number
  maxBarSize: number
}

export function ReportsChart({ salesData, chartMode, maxVal, maxBarSize }: ReportsChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={salesData}
        margin={{ top: 12, right: 10, left: -14, bottom: 2 }}
      >
        <defs>
          <linearGradient id="reportsTurnoverGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity={1} />
            <stop offset="100%" stopColor="#4338ca" stopOpacity={0.9} />
          </linearGradient>
          <linearGradient id="reportsGstGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity={1} />
            <stop offset="100%" stopColor="#059669" stopOpacity={0.9} />
          </linearGradient>
          <linearGradient id="reportsCgstGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity={1} />
            <stop offset="100%" stopColor="#0284c7" stopOpacity={0.9} />
          </linearGradient>
          <linearGradient id="reportsSgstGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34d399" stopOpacity={1} />
            <stop offset="100%" stopColor="#059669" stopOpacity={0.9} />
          </linearGradient>
          <linearGradient id="reportsIgstGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a78bfa" stopOpacity={1} />
            <stop offset="100%" stopColor="#6d28d9" stopOpacity={0.9} />
          </linearGradient>
        </defs>

        <CartesianGrid
          strokeDasharray="3 3"
          vertical={false}
          stroke="hsl(var(--border) / 0.5)"
        />

        <XAxis
          dataKey="label"
          axisLine={false}
          tickLine={false}
          tick={{
            fontSize: 11,
            fill: 'hsl(var(--muted-foreground))',
            fontWeight: 600,
          }}
          dy={6}
        />

        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{
            fontSize: 10,
            fill: 'hsl(var(--muted-foreground))',
            fontWeight: 500,
          }}
          tickFormatter={formatChartAxisCurrency}
          allowDecimals={false}
          domain={[0, maxVal > 0 ? 'auto' : 1000]}
        />

        <Tooltip
          content={<ReportsChartTooltip mode={chartMode} />}
          cursor={false}
          position={{ y: -6 }}
          allowEscapeViewBox={{ x: true, y: true }}
        />

        {chartMode === 'turnover_tax' ? (
          <>
            <Bar
              dataKey="subtotal"
              name="Taxable Turnover"
              stackId="a"
              fill="url(#reportsTurnoverGradient)"
              maxBarSize={maxBarSize}
              animationDuration={500}
            />
            <Bar
              dataKey="total_tax"
              name="GST Liability"
              stackId="a"
              fill="url(#reportsGstGradient)"
              radius={[5, 5, 0, 0]}
              maxBarSize={maxBarSize}
              animationDuration={500}
            />
          </>
        ) : (
          <>
            <Bar
              dataKey="total_cgst"
              name="CGST"
              stackId="b"
              fill="url(#reportsCgstGradient)"
              maxBarSize={maxBarSize}
              animationDuration={500}
            />
            <Bar
              dataKey="total_sgst"
              name="SGST/UTGST"
              stackId="b"
              fill="url(#reportsSgstGradient)"
              maxBarSize={maxBarSize}
              animationDuration={500}
            />
            <Bar
              dataKey="total_igst"
              name="IGST"
              stackId="b"
              fill="url(#reportsIgstGradient)"
              radius={[5, 5, 0, 0]}
              maxBarSize={maxBarSize}
              animationDuration={500}
            />
          </>
        )}
      </BarChart>
    </ResponsiveContainer>
  )
}
