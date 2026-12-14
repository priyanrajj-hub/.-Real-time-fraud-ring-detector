import { useEffect, useRef, useState } from "react";
import cytoscape, { type Core } from "cytoscape";
import type { RingDetail, RingNode } from "../types";
import { Maximize2 } from "lucide-react";

interface RingGraphProps {
  ring: RingDetail;
  onSelectNode?: (node: RingNode) => void;
}

type LayoutMode = "cose" | "breadthfirst" | "concentric";

function shortId(id: string): string {
  return id.length > 6 ? `…${id.slice(-6)}` : id;
}

function groundTruthFill(label: RingNode["label"]): string {
  if (label === "illicit") return "#ef4444";
  if (label === "licit") return "#10b981";
  return "#64748b";
}

export function RingGraph({ ring, onSelectNode }: RingGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("cose");
  const [selected, setSelected] = useState<RingNode | null>(
    () => ring.nodes.find((n) => n.isSeed) ?? ring.nodes[0] ?? null
  );

  useEffect(() => {
    setSelected(ring.nodes.find((n) => n.isSeed) ?? ring.nodes[0] ?? null);
  }, [ring.ringId, ring.nodes]);

  useEffect(() => {
    if (!containerRef.current) return;
    const nodeById = new Map(ring.nodes.map((n) => [n.id, n]));

    const cy = cytoscape({
      container: containerRef.current,
      elements: [
        ...ring.nodes.map((n) => ({
          data: {
            id: n.id,
            label: `${shortId(n.id)}\nt=${n.step}`,
            color: groundTruthFill(n.label),
            borderColor: n.isSeed ? "#fde047" : n.inCycle ? "#fb923c" : "#0f172a",
            borderWidth: n.isSeed ? 4 : n.inCycle || n.inScc ? 3 : 1.5,
            size: n.isSeed ? 42 : Math.min(36, 22 + (n.inDeg + n.outDeg) * 2),
          },
        })),
        ...ring.edges.map((e, i) => ({
          data: {
            id: `e-${i}-${e.source}-${e.target}`,
            source: e.source,
            target: e.target,
            label: e.btc != null ? `${e.btc.toFixed(2)}` : "",
          },
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            "background-color": "data(color)",
            "border-color": "data(borderColor)",
            "border-width": "data(borderWidth)",
            width: "data(size)",
            height: "data(size)",
            label: "data(label)",
            color: "#e2e8f0",
            "font-size": "9px",
            "font-family": "ui-monospace, SFMono-Regular, monospace",
            "text-valign": "bottom",
            "text-margin-y": 4,
            "text-wrap": "wrap",
            "text-outline-color": "#020617",
            "text-outline-width": 1.5,
          },
        },
        {
          selector: "node:selected",
          style: {
            "border-color": "#38bdf8",
            "border-width": 4,
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.8,
            "line-color": "#475569",
            "target-arrow-color": "#94a3b8",
            "target-arrow-shape": "triangle",
            "curve-style": "bezier",
            label: "data(label)",
            color: "#94a3b8",
            "font-size": "8px",
            "text-rotation": "autorotate",
            "text-background-color": "#0f172a",
            "text-background-opacity": 0.7,
            "text-background-padding": "2px",
          },
        },
      ],
      layout: {
        name: layoutMode,
        animate: false,
        padding: 28,
        ...(layoutMode === "breadthfirst" ? { directed: true, spacingFactor: 1.1 } : {}),
      } as cytoscape.LayoutOptions,
      minZoom: 0.35,
      maxZoom: 3,
      wheelSensitivity: 0.25,
    });

    cy.on("tap", "node", (evt) => {
      const id = evt.target.id();
      const found = nodeById.get(id) ?? null;
      setSelected(found);
      if (found && onSelectNode) onSelectNode(found);
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [ring, layoutMode, onSelectNode]);

  return (
    <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-950/70 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-300">
          <span className="font-semibold text-slate-100">{ring.ringId}</span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-500 ring-2 ring-yellow-300" />
            Seed ring
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
            Illicit (1)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Licit (2)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
            Unknown (3)
          </span>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Graph layout mode">
          {(["cose", "breadthfirst", "concentric"] as LayoutMode[]).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={layoutMode === m}
              onClick={() => setLayoutMode(m)}
              className={`rounded px-2 py-0.5 capitalize transition ${
                layoutMode === m
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              {m}
            </button>
          ))}
          <button
            type="button"
            onClick={() => cyRef.current?.fit(undefined, 24)}
            title="Fit graph"
            aria-label="Fit graph to viewport"
            className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        role="img"
        aria-label={`Directed transaction graph for ${ring.ringId} with ${ring.memberCount} nodes and ${ring.edgeCount} edges centered on txId ${ring.seedTxId}. Node fills reflect ground truth labels; gold ring marks the seed alert.`}
        className="h-[340px] w-full bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:18px_18px]"
      />

      {selected && (
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 border-t border-slate-800 bg-slate-900/60 px-3 py-2 text-[11px] tabular-nums">
          <div className="col-span-2 sm:col-span-2">
            <div className="text-slate-400">Selected txId {selected.isSeed ? "(Seed)" : ""}</div>
            <div className="font-mono font-semibold text-slate-100 truncate">{selected.id}</div>
          </div>
          <div>
            <div className="text-slate-400">Step / Hop</div>
            <div className="text-slate-200">t={selected.step} · h={selected.hop}</div>
          </div>
          <div>
            <div className="text-slate-400">Ground Truth</div>
            <div
              className={
                selected.label === "illicit"
                  ? "text-red-400 font-semibold"
                  : selected.label === "licit"
                    ? "text-emerald-400 font-semibold"
                    : "text-slate-300"
              }
            >
              {selected.label}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Total BTC</div>
            <div className="text-slate-200">{selected.btc != null ? selected.btc.toFixed(4) : "missing"}</div>
          </div>
          <div>
            <div className="text-slate-400">In/Out · Score</div>
            <div className="text-sky-300 font-semibold">
              {selected.inDeg}/{selected.outDeg} · {selected.score.toFixed(3)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default RingGraph;
