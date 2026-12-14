import type { TimelinePoint } from "../types";

export function TimelineChart({ data }: { data: TimelinePoint[] }) {
  const width = 920;
  const height = 220;
  const padL = 44;
  const padR = 14;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(...data.map((d) => d.total), 1);
  const barW = plotW / data.length;

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[680px] h-auto">
        {/* Split background bands */}
        <rect x={padL} y={padT} width={barW * 30} height={plotH} fill="rgba(56,189,248,0.05)" />
        <rect x={padL + barW * 30} y={padT} width={barW * 8} height={plotH} fill="rgba(251,191,36,0.06)" />
        <rect x={padL + barW * 38} y={padT} width={barW * 11} height={plotH} fill="rgba(244,63,94,0.07)" />

        {/* Split labels */}
        <text x={padL + barW * 15} y={12} fill="#7dd3fc" fontSize="10" textAnchor="middle">TRAIN (1–30)</text>
        <text x={padL + barW * 34} y={12} fill="#fcd34d" fontSize="10" textAnchor="middle">VAL (31–38)</text>
        <text x={padL + barW * 43.5} y={12} fill="#fda4af" fontSize="10" textAnchor="middle">TEST (39–49)</text>

        {/* Horizontal gridlines */}
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          return (
            <g key={frac}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#1e293b" strokeWidth="1" />
              <text x={padL - 6} y={y + 3} fill="#64748b" fontSize="9" textAnchor="end">
                {Math.round(maxVal * frac).toLocaleString()}
              </text>
            </g>
          );
        })}

        {/* Stacked bars: illicit (bottom), licit (mid), unknown (top) */}
        {data.map((d, i) => {
          const x = padL + i * barW + 1.5;
          const bw = Math.max(barW - 3, 2);
          const hIll = (d.illicit / maxVal) * plotH;
          const hLic = (d.licit / maxVal) * plotH;
          const hUnk = (d.unknown / maxVal) * plotH;
          const yIll = padT + plotH - hIll;
          const yLic = yIll - hLic;
          const yUnk = yLic - hUnk;

          return (
            <g key={d.step}>
              <title>{`Step ${d.step} (${d.split}): total ${d.total.toLocaleString()} | illicit ${d.illicit} | licit ${d.licit} | unknown ${d.unknown}`}</title>
              <rect x={x} y={yUnk} width={bw} height={hUnk} fill="#334155" rx="1" />
              <rect x={x} y={yLic} width={bw} height={hLic} fill="#10b981" rx="1" />
              <rect x={x} y={yIll} width={bw} height={Math.max(hIll, d.illicit > 0 ? 1.5 : 0)} fill="#f43f5e" rx="1" />
              {(d.step === 1 || d.step % 5 === 0 || d.step === 49) && (
                <text x={x + bw / 2} y={height - 14} fill="#94a3b8" fontSize="9" textAnchor="middle">
                  {d.step}
                </text>
              )}
            </g>
          );
        })}

        {/* Legend */}
        <g transform={`translate(${padL}, ${height - 4})`} fontSize="9" fill="#cbd5e1">
          <rect x={0} y={-7} width={8} height={8} fill="#f43f5e" rx="1" />
          <text x={12} y={0}>Illicit (class 1)</text>
          <rect x={95} y={-7} width={8} height={8} fill="#10b981" rx="1" />
          <text x={107} y={0}>Licit (class 2)</text>
          <rect x={182} y={-7} width={8} height={8} fill="#334155" rx="1" />
          <text x={194} y={0}>Unknown (class 3 — excluded from supervised loss)</text>
        </g>
      </svg>
    </div>
  );
}
