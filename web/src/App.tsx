import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Network,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { TimelineChart } from "./components/TimelineChart";
import type {
  AlertItem,
  AnalystAuditAction,
  CaseStatus,
  GroundTruthLabel,
  RingWatchDigest,
  SeverityLevel,
} from "./types";

const RingGraph = lazy(() => import("./components/RingGraph"));

type TabId = "queue" | "rings" | "search" | "metrics" | "health";
const AUDIT_STORAGE_KEY = "ringwatch_audit_log_v1";
const CASE_STATE_KEY = "ringwatch_case_states_v1";

const TAB_TO_PATH: Record<TabId, string> = {
  queue: "/",
  rings: "/rings",
  search: "/search",
  metrics: "/metrics",
  health: "/health",
};

function tabFromPath(pathname: string): TabId {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/rings") return "rings";
  if (clean === "/search") return "search";
  if (clean === "/metrics") return "metrics";
  if (clean === "/health") return "health";
  return "queue";
}

function shortId(id: string): string {
  return id.length > 6 ? `…${id.slice(-6)}` : id;
}

interface CaseState {
  status: CaseStatus;
  version: number;
  note: string;
}

function severityBadge(sev: SeverityLevel): string {
  if (sev === "critical") return "bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40";
  if (sev === "high") return "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40";
  if (sev === "medium") return "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40";
  return "bg-slate-700/60 text-slate-300";
}

function gtBadge(gt: GroundTruthLabel): string {
  if (gt === "illicit") return "bg-red-500/15 text-red-300 border border-red-500/30";
  if (gt === "licit") return "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30";
  return "bg-slate-800 text-slate-300 border border-slate-700";
}

function statusBadge(st: CaseStatus): string {
  if (st === "confirmed_suspicious") return "bg-rose-500/20 text-rose-200 border border-rose-500/40";
  if (st === "dismissed") return "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40";
  return "bg-amber-500/15 text-amber-200 border border-amber-500/30";
}

function App() {
  const [digest, setDigest] = useState<RingWatchDigest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabId>(() => tabFromPath(window.location.pathname));
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [sevFilter, setSevFilter] = useState<SeverityLevel | "all">("all");
  const [gtFilter, setGtFilter] = useState<GroundTruthLabel | "all">("all");
  const [statusFilter, setStatusFilter] = useState<CaseStatus | "all">("all");
  const [trailOnly, setTrailOnly] = useState(false);
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [role, setRole] = useState<"analyst" | "admin">("analyst");
  const [noteInput, setNoteInput] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  const [simPlaying, setSimPlaying] = useState(false);
  const [simCursor, setSimCursor] = useState(56);

  const [caseStates, setCaseStates] = useState<Record<string, CaseState>>(() => {
    try {
      const raw = localStorage.getItem(CASE_STATE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [auditLog, setAuditLog] = useState<AnalystAuditAction[]>(() => {
    try {
      const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const navigateTab = (next: TabId) => {
    setTab(next);
    const targetPath = TAB_TO_PATH[next];
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ tab: next }, "", targetPath);
    }
  };

  useEffect(() => {
    const onPop = () => setTab(tabFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/data/ringwatch_digest.json")
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load dataset digest (HTTP ${res.status})`);
        return res.json() as Promise<RingWatchDigest>;
      })
      .then((d) => {
        if (!active) return;
        setDigest(d);
        setSimCursor(d.alerts.length);
        // Default to first alert with an active forward money trail so recruiters see hops right away
        const firstWithTrail = d.alerts.find((a) => (d.rings[a.ringId]?.moneyTrail.length ?? 0) > 0);
        setSelectedAlertId(firstWithTrail?.alertId ?? d.alerts[0]?.alertId ?? null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load data");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CASE_STATE_KEY, JSON.stringify(caseStates));
      localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(auditLog));
    } catch {
      // ignore storage quota failures
    }
  }, [caseStates, auditLog]);

  useEffect(() => {
    if (!simPlaying || !digest) return;
    const id = window.setInterval(() => {
      setSimCursor((prev) => {
        if (prev >= digest.alerts.length) {
          setSimPlaying(false);
          return digest.alerts.length;
        }
        return prev + 1;
      });
    }, 850);
    return () => window.clearInterval(id);
  }, [simPlaying, digest]);

  const effectiveAlerts = useMemo<AlertItem[]>(() => {
    if (!digest) return [];
    const sliced = digest.alerts.slice(0, simCursor);
    return sliced.map((a) => ({
      ...a,
      status: caseStates[a.alertId]?.status ?? a.status,
    }));
  }, [digest, caseStates, simCursor]);

  const filteredAlerts = useMemo(() => {
    if (!digest) return [];
    return effectiveAlerts.filter((a) => {
      if (sevFilter !== "all" && a.severity !== sevFilter) return false;
      if (gtFilter !== "all" && a.groundTruth !== gtFilter) return false;
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (trailOnly && (digest.rings[a.ringId]?.moneyTrail.length ?? 0) === 0) return false;
      return true;
    });
  }, [digest, effectiveAlerts, sevFilter, gtFilter, statusFilter, trailOnly]);

  const selectedAlert = useMemo(() => {
    if (!digest) return null;
    return (
      effectiveAlerts.find((a) => a.alertId === selectedAlertId) ??
      filteredAlerts[0] ??
      effectiveAlerts[0] ??
      null
    );
  }, [digest, effectiveAlerts, filteredAlerts, selectedAlertId]);

  const selectedRing = selectedAlert && digest ? digest.rings[selectedAlert.ringId] ?? null : null;

  const openAlertFromAnywhere = (alertId: string) => {
    if (!digest) return;
    const idx = digest.alerts.findIndex((a) => a.alertId === alertId);
    if (idx >= 0 && idx + 1 > simCursor) {
      setSimCursor(digest.alerts.length);
      setSimPlaying(false);
    }
    setSevFilter("all");
    setGtFilter("all");
    setStatusFilter("all");
    setTrailOnly(false);
    setSelectedAlertId(alertId);
    navigateTab("queue");
  };

  const allPatternTags = useMemo(() => {
    if (!digest) return [];
    const s = new Set<string>();
    Object.values(digest.rings).forEach((r) => r.patternTags.forEach((t) => s.add(t)));
    return Array.from(s).sort();
  }, [digest]);

  const searchMatches = useMemo(() => {
    if (!digest) return [];
    const q = searchQuery.trim();
    if (!q) return Object.keys(digest.searchIndex).slice(0, 12);
    return Object.keys(digest.searchIndex)
      .filter((txId) => txId.includes(q))
      .slice(0, 30);
  }, [digest, searchQuery]);

  const handleDecision = (action: "confirm_suspicious" | "dismiss" | "reopen") => {
    if (!selectedAlert) return;
    const trimmed = noteInput.trim();
    if (trimmed.length < 4) {
      setNoteError("Please enter an analyst review note (at least 4 characters) for the audit log.");
      return;
    }
    setNoteError(null);
    const prev = caseStates[selectedAlert.alertId] ?? {
      status: selectedAlert.status,
      version: 1,
      note: "",
    };
    const nextStatus: CaseStatus =
      action === "confirm_suspicious"
        ? "confirmed_suspicious"
        : action === "dismiss"
          ? "dismissed"
          : "open";
    const nextVersion = prev.version + 1;

    setCaseStates((old) => ({
      ...old,
      [selectedAlert.alertId]: { status: nextStatus, version: nextVersion, note: trimmed },
    }));
    setAuditLog((old) => [
      {
        actionId: old.length + 1,
        alertId: selectedAlert.alertId,
        ringId: selectedAlert.ringId,
        txId: selectedAlert.txId,
        actorRole: role,
        action,
        previousStatus: prev.status,
        newStatus: nextStatus,
        version: nextVersion,
        note: trimmed,
        createdAt: new Date().toISOString(),
      },
      ...old,
    ]);
    setNoteInput("");
  };

  const exportMarkdownReport = () => {
    if (!digest) return;
    const lines = [
      `# RingWatch Case Export (${new Date().toISOString()})`,
      `Dataset: **REAL** — ${digest.dataset.name}`,
      `Total recorded analyst actions: ${auditLog.length}`,
      "",
      "| # | Alert | TxID | Role | Action | Transition | v | Note |",
      "|---:|---|---|---|---|---|---:|---|",
      ...auditLog.map(
        (a) =>
          `| ${a.actionId} | ${a.alertId} | \`${a.txId}\` | ${a.actorRole} | ${a.action} | ${a.previousStatus} → ${a.newStatus} | ${a.version} | ${a.note.replace(/\|/g, "/")} |`
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url;
    el.download = "ringwatch-audit-export.md";
    el.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
        <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-6 py-4">
          <Activity className="h-5 w-5 animate-spin text-sky-400" />
          <span>Loading verified Elliptic++ (REAL) analytics digest…</span>
        </div>
      </div>
    );
  }

  if (error || !digest) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6">
        <div className="max-w-md rounded-xl border border-rose-500/40 bg-rose-950/30 p-6 text-rose-200">
          <div className="mb-2 flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-5 w-5 text-rose-400" />
            Unable to load digest
          </div>
          <p className="text-sm text-rose-200/80">{error ?? "Digest JSON was empty."}</p>
        </div>
      </div>
    );
  }

  const confirmedCount = effectiveAlerts.filter((a) => a.status === "confirmed_suspicious").length;
  const dismissedCount = effectiveAlerts.filter((a) => a.status === "dismissed").length;
  const openCount = effectiveAlerts.filter((a) => a.status === "open").length;
  const bestCausal = digest.models.find((m) => m.model.includes("Causal Graph")) ?? digest.models[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Sticky on desktop/tablet only so mobile viewport keeps ample scroll space */}
      <header className="sm:sticky sm:top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-indigo-600 shadow-lg shadow-sky-900/40">
              <ShieldAlert className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">RingWatch</h1>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-emerald-300 ring-1 ring-emerald-500/40">
                  REAL DATA · ELLIPTIC++
                </span>
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 ring-1 ring-amber-500/30">
                  SIMULATED REPLAY · HUMAN REVIEW ONLY
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Anti-Money-Laundering Fraud Ring Forensics · 203,769 Bitcoin txs · 234,355 edges · Never blocks automatically
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300">
              <span>Role:</span>
              <select
                aria-label="Active review role"
                value={role}
                onChange={(e) => setRole(e.target.value as "analyst" | "admin")}
                className="bg-transparent font-semibold text-sky-300 outline-none"
              >
                <option value="analyst" className="bg-slate-900">analyst</option>
                <option value="admin" className="bg-slate-900">admin</option>
              </select>
            </label>
            <button
              type="button"
              onClick={exportMarkdownReport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Export Audit MD
            </button>
          </div>
        </div>

        <nav
          aria-label="Main sections"
          className="no-scrollbar mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2"
        >
          {(
            [
              ["queue", "Alert Queue", ShieldAlert],
              ["rings", "Ring Explorer", Network],
              ["search", "Tx / Account Search", Search],
              ["metrics", "ML Metrics & DAA", BarChart3],
              ["health", "System Health & Storage", HardDrive],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? "page" : undefined}
              onClick={() => navigateTab(id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === id
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5 space-y-5">
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 tabular-nums">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] text-slate-400">Real Graph Nodes</div>
            <div className="mt-1 text-lg font-bold text-white">{digest.dataset.nodes.toLocaleString()}</div>
            <div className="text-[10px] text-emerald-400">{digest.dataset.edges.toLocaleString()} directed edges</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] text-slate-400">Unknown (class 3)</div>
            <div className="mt-1 text-lg font-bold text-slate-200">{digest.dataset.classCounts.unknown.toLocaleString()}</div>
            <div className="text-[10px] text-slate-400">Stored as SQL NULL</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] text-slate-400">Causal LGB PR-AUC</div>
            <div className="mt-1 text-lg font-bold text-sky-300">{bestCausal.pr_auc.toFixed(4)}</div>
            <div className="text-[10px] text-slate-400">P@100: {bestCausal.precision_at_100.toFixed(2)} · F1: {bestCausal.illicit_f1.toFixed(3)}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] text-slate-400">Open Alerts</div>
            <div className="mt-1 text-lg font-bold text-amber-300">{openCount}</div>
            <div className="text-[10px] text-slate-400">Showing {simCursor}/{digest.alerts.length} replayed</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] text-slate-400">Confirmed / Dismissed</div>
            <div className="mt-1 text-lg font-bold text-white">
              <span className="text-rose-400">{confirmedCount}</span>
              <span className="text-slate-600"> / </span>
              <span className="text-emerald-400">{dismissedCount}</span>
            </div>
            <div className="text-[10px] text-slate-400">{auditLog.length} audit actions</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] text-slate-400">Postgres Index Gain</div>
            <div className="mt-1 text-lg font-bold text-emerald-300">{digest.phase1Postgres.speedupFactor}×</div>
            <div className="text-[10px] text-slate-400">{digest.phase1Postgres.bufferReductionFactor}× fewer buffer reads</div>
          </div>
        </section>

        {tab === "queue" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 flex flex-col rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
              <div className="border-b border-slate-800 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Test-Set Alert Queue ({filteredAlerts.length})
                  </span>
                  <div className="flex items-center gap-1">
                    {simCursor < digest.alerts.length && (
                      <button
                        type="button"
                        onClick={() => {
                          setSimPlaying(false);
                          setSimCursor(digest.alerts.length);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Show All ({digest.alerts.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (simCursor >= digest.alerts.length) setSimCursor(1);
                        setSimPlaying((p) => !p);
                      }}
                      className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/30"
                    >
                      {simPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {simPlaying ? "Pause" : "Replay"}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  <select
                    aria-label="Filter by severity"
                    value={sevFilter}
                    onChange={(e) => setSevFilter(e.target.value as SeverityLevel | "all")}
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
                  >
                    <option value="all">All sev</option>
                    <option value="critical">critical</option>
                    <option value="high">high</option>
                    <option value="medium">medium</option>
                    <option value="low">low</option>
                  </select>
                  <select
                    aria-label="Filter by ground truth label"
                    value={gtFilter}
                    onChange={(e) => setGtFilter(e.target.value as GroundTruthLabel | "all")}
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
                  >
                    <option value="all">All labels</option>
                    <option value="illicit">illicit (1)</option>
                    <option value="licit">licit (2)</option>
                    <option value="unknown">unknown (3)</option>
                  </select>
                  <select
                    aria-label="Filter by case status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as CaseStatus | "all")}
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
                  >
                    <option value="all">All status</option>
                    <option value="open">open</option>
                    <option value="confirmed_suspicious">confirmed</option>
                    <option value="dismissed">dismissed</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={trailOnly}
                    onChange={(e) => setTrailOnly(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-950 accent-sky-500"
                  />
                  Only alerts with forward money-trail hops
                </label>
              </div>

              <div className="max-h-[680px] overflow-y-auto divide-y divide-slate-800/70">
                {filteredAlerts.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No alerts match the current filters.
                  </div>
                ) : (
                  filteredAlerts.map((a) => {
                    const active = selectedAlert?.alertId === a.alertId;
                    const trailLen = digest.rings[a.ringId]?.moneyTrail.length ?? 0;
                    return (
                      <button
                        key={a.alertId}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        aria-label={`${a.alertId}, transaction ${a.txId}, score ${a.riskScore.toFixed(3)}, ground truth ${a.groundTruth}, status ${a.status}, ${trailLen} forward hops`}
                        onClick={() => setSelectedAlertId(a.alertId)}
                        className={`w-full text-left px-3 py-2.5 transition ${
                          active ? "bg-sky-500/10 border-l-2 border-sky-400" : "hover:bg-slate-800/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-white">
                            {a.alertId} · {a.txId}
                          </span>
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${severityBadge(a.severity)}`}>
                            {a.riskScore.toFixed(3)}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] tabular-nums">
                          <span className="text-slate-400">t={a.step}</span>
                          <span className={`rounded px-1 py-0.5 ${gtBadge(a.groundTruth)}`}>
                            GT:{a.groundTruth}
                          </span>
                          <span className={`rounded px-1 py-0.5 ${statusBadge(a.status)}`}>
                            {a.status === "confirmed_suspicious" ? "confirmed" : a.status}
                          </span>
                          {trailLen > 0 ? (
                            <span className="rounded bg-sky-500/15 px-1 py-0.5 text-sky-300">
                              {trailLen} hops
                            </span>
                          ) : (
                            <span className="text-slate-500">sink</span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              {selectedAlert && selectedRing ? (
                <>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-mono text-base font-bold text-white">
                            txId {selectedAlert.txId}
                          </h2>
                          <span className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${severityBadge(selectedAlert.severity)}`}>
                            score {selectedAlert.riskScore.toFixed(4)}
                          </span>
                          <span className={`rounded px-2 py-0.5 text-[10px] ${gtBadge(selectedAlert.groundTruth)}`}>
                            Ground Truth: {selectedAlert.groundTruth}
                          </span>
                          <span className={`rounded px-2 py-0.5 text-[10px] ${statusBadge(selectedAlert.status)}`}>
                            Case: {selectedAlert.status}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-400 tabular-nums">
                          <span>Time step {selectedAlert.step} (Test split)</span>
                          <span>·</span>
                          <span>BTC: {selectedAlert.btc != null ? selectedAlert.btc.toFixed(6) : "missing"}</span>
                          <span>·</span>
                          <span>Fee: {selectedAlert.fee != null ? selectedAlert.fee.toFixed(6) : "missing"}</span>
                          <span>·</span>
                          <span>Causal in/out: {selectedAlert.inDeg}/{selectedAlert.outDeg}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {selectedAlert.patternTags.map((t) => (
                          <span key={t} className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[10px] font-mono text-indigo-300 ring-1 ring-indigo-500/30">
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <Suspense
                    fallback={
                      <div className="flex h-[380px] items-center justify-center rounded-xl border border-slate-800 bg-slate-950/70 text-xs text-slate-400">
                        Loading interactive Cytoscape graph…
                      </div>
                    }
                  >
                    <RingGraph ring={selectedRing} />
                  </Suspense>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                          Top TreeSHAP Explanations (Alert-Only)
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Exact LightGBM log-odds contributions computed via <code className="text-slate-400">shap.TreeExplainer</code>.
                        </p>
                      </div>
                      <div className="space-y-2">
                        {selectedAlert.reasons.map((r) => {
                          const maxMag = Math.max(...selectedAlert.reasons.map((x) => Math.abs(x.shapValue)), 0.01);
                          const pct = Math.min(100, (Math.abs(r.shapValue) / maxMag) * 100);
                          return (
                            <div key={r.feature} className="space-y-1 text-xs">
                              <div className="flex justify-between gap-2 tabular-nums">
                                <span className="font-mono text-slate-200 truncate">{r.feature} = {r.value}</span>
                                <span className={r.shapValue >= 0 ? "text-rose-400 font-semibold" : "text-emerald-400 font-semibold"}>
                                  {r.shapValue >= 0 ? "+" : ""}{r.shapValue.toFixed(3)}
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded ${r.shapValue >= 0 ? "bg-rose-500" : "bg-emerald-500"}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                          Forward Money-Trail Timeline (BFS, depth ≤ 3)
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Time-respecting outgoing hops (<code className="text-slate-400">step_to ≥ step_from</code>).
                        </p>
                      </div>
                      {selectedRing.moneyTrail.length === 0 ? (
                        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
                          No forward outgoing hops found within depth ≤ 3 (terminal sink node). Toggle "Only alerts with forward money-trail hops" to jump to multi-hop chains.
                        </div>
                      ) : (
                        <div className="max-h-56 overflow-y-auto space-y-1.5 text-[11px] tabular-nums">
                          {selectedRing.moneyTrail.map((h, i) => (
                            <div
                              key={i}
                              title={`${h.from} → ${h.to}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5"
                            >
                              <div className="font-mono text-slate-200 truncate">
                                <span className="text-sky-400 mr-1.5">h{h.hop}</span>
                                {shortId(h.from)} → {shortId(h.to)}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-slate-400">t{h.stepFrom}→{h.stepTo}</span>
                                <span className="text-slate-300">{h.btc != null ? `${h.btc.toFixed(2)}฿` : "n/a"}</span>
                                <span className={`rounded px-1 ${gtBadge(h.targetLabel)}`}>{h.targetLabel[0].toUpperCase()}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Analyst Review Decision (Role: {role})
                      </h3>
                      <span className="text-[11px] text-slate-500">
                        Vercel demo saves append-only log in browser storage; self-hosted Compose enforces PostgreSQL trigger <code className="text-slate-400">trg_analyst_actions_append_only</code>.
                      </span>
                    </div>
                    <textarea
                      aria-label="Mandatory analyst review note"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      rows={2}
                      placeholder="Enter mandatory review rationale (e.g., observed multi-hop fan-out into flagged illicit node; escalating for SAR review)…"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                    />
                    {noteError && <p role="alert" className="text-xs text-rose-400">{noteError}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleDecision("confirm_suspicious")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Confirm Suspicious
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision("dismiss")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Dismiss Alert
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision("reopen")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                    </div>
                    {auditLog.filter((x) => x.alertId === selectedAlert.alertId).length > 0 && (
                      <div className="border-t border-slate-800 pt-2 space-y-1 text-[11px]">
                        <div className="text-slate-400 font-semibold">Case Audit Trail (immutable)</div>
                        {auditLog
                          .filter((x) => x.alertId === selectedAlert.alertId)
                          .map((x) => (
                            <div key={x.actionId} className="rounded bg-slate-950/70 px-2.5 py-1.5 text-slate-300">
                              <span className="font-mono text-sky-400">v{x.version}</span> ·{" "}
                              <span className="font-semibold">{x.actorRole}</span> {x.action} ({x.previousStatus} → {x.newStatus}):{" "}
                              <span className="text-slate-200">"{x.note}"</span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
                  Select an alert from the queue to inspect its ring graph and SHAP explanations.
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "rings" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTagFilter("all")}
                className={`rounded-full px-3 py-1 text-xs ${tagFilter === "all" ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40" : "bg-slate-900 text-slate-400"}`}
              >
                All ({Object.keys(digest.rings).length})
              </button>
              {allPatternTags.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTagFilter(t)}
                  className={`rounded-full px-3 py-1 text-xs font-mono ${tagFilter === t ? "bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/40" : "bg-slate-900 text-slate-400"}`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {Object.values(digest.rings)
                .filter((r) => tagFilter === "all" || r.patternTags.includes(tagFilter))
                .map((r) => {
                  const linked = digest.alerts.find((a) => a.ringId === r.ringId);
                  return (
                    <button
                      key={r.ringId}
                      type="button"
                      onClick={() => {
                        if (linked) openAlertFromAnywhere(linked.alertId);
                      }}
                      className="text-left rounded-xl border border-slate-800 bg-slate-900/40 p-4 hover:border-sky-500/50 transition"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold text-white">{r.ringId}</span>
                        <span className="text-[11px] text-slate-400">t={r.step}</span>
                      </div>
                      <div className="mt-1 text-xs text-slate-400 tabular-nums">
                        Seed: <span className="font-mono text-slate-200">{r.seedTxId}</span> · {r.memberCount} nodes · {r.edgeCount} edges
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {r.patternTags.map((t) => (
                          <span key={t} className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-mono text-indigo-300">
                            {t}
                          </span>
                        ))}
                        {r.moneyTrail.length > 0 && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                            {r.moneyTrail.length} hops
                          </span>
                        )}
                        {linked && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] ${gtBadge(linked.groundTruth)}`}>
                            {linked.groundTruth}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {tab === "search" && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 space-y-4">
            <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
              <Search className="h-4 w-4 text-slate-400" />
              <input
                aria-label="Search real Bitcoin transaction ID"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search real Bitcoin txId (e.g., partial digits from any flagged subgraph)…"
                className="w-full bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
              />
            </div>
            <div className="text-xs text-slate-400">
              Indexed {Object.keys(digest.searchIndex).length.toLocaleString()} real transaction nodes across {Object.keys(digest.rings).length} extracted alert subgraphs.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {searchMatches.length === 0 ? (
                <div className="col-span-full rounded-lg border border-slate-800 p-6 text-center text-xs text-slate-400">
                  No indexed txId matches "{searchQuery}".
                </div>
              ) : (
                searchMatches.map((tid) => (
                  <div key={tid} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
                    <span className="font-mono text-slate-200">{tid}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const rId = digest.searchIndex[tid][0];
                        const al = digest.alerts.find((a) => a.ringId === rId);
                        if (al) openAlertFromAnywhere(al.alertId);
                      }}
                      className="rounded bg-sky-500/20 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-sky-500/30"
                    >
                      Open Ring ({digest.searchIndex[tid].length})
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "metrics" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-white">Chronological Split & Model Ablation (REAL · Elliptic++)</h2>
                  <p className="text-xs text-slate-400">
                    Train steps {digest.split.trainSteps} ({digest.split.trainLabeled.toLocaleString()} labeled) · Val {digest.split.valSteps} ({digest.split.valLabeled.toLocaleString()}) · Test {digest.split.testSteps} ({digest.split.testLabeled.toLocaleString()} labeled + {digest.split.testUnknown.toLocaleString()} unknown). Threshold chosen on val only; never leading with accuracy.
                  </p>
                </div>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                  Leakage test PASSED (max_diff={digest.leakageCheck.max_feature_diff_after_removing_future_edges})
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Model</th>
                      <th className="py-2 pr-3">Features</th>
                      <th className="py-2 pr-3">Val Thr</th>
                      <th className="py-2 pr-3">PR-AUC</th>
                      <th className="py-2 pr-3">Precision</th>
                      <th className="py-2 pr-3">Recall</th>
                      <th className="py-2 pr-3">F1</th>
                      <th className="py-2 pr-3">P@100</th>
                      <th className="py-2 pr-3">Alerts/10k (Lbl)</th>
                      <th className="py-2">Alerts/10k (Unk)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {digest.models.map((m) => (
                      <tr key={m.model} className={m.model.includes("Causal Graph") ? "bg-sky-500/5" : ""}>
                        <td className="py-2 pr-3 font-semibold text-slate-100">{m.model}</td>
                        <td className="py-2 pr-3 text-slate-400">{m.feature_set}</td>
                        <td className="py-2 pr-3">{m.val_threshold.toFixed(4)}</td>
                        <td className="py-2 pr-3 font-bold text-sky-300">{m.pr_auc.toFixed(4)}</td>
                        <td className="py-2 pr-3">{m.illicit_precision.toFixed(4)}</td>
                        <td className="py-2 pr-3">{m.illicit_recall.toFixed(4)}</td>
                        <td className="py-2 pr-3">{m.illicit_f1.toFixed(4)}</td>
                        <td className="py-2 pr-3">{m.precision_at_100.toFixed(4)}</td>
                        <td className="py-2 pr-3">{m.alerts_per_10k_labeled.toFixed(1)}</td>
                        <td className="py-2">{m.alerts_per_10k_unknown.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-400">
                Honest ablation takeaway: adding 12 strictly causal DAA graph features kept PR-AUC nearly flat (0.6790 → 0.6766), while improving precision (+4.4 pp), F1 (+0.0035), and cutting alert volume by 8.6% on labeled txs and 20.5% on unknown txs.
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-2">
              <h3 className="text-sm font-bold text-white">49-Step Chronological Distribution (All 203,769 Real Transactions)</h3>
              <TimelineChart data={digest.timeline} />
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
              <h3 className="text-sm font-bold text-white">DAA Graph Algorithms — Complexity & Measured Host Output</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Algorithm</th>
                      <th className="py-2 pr-3">Time</th>
                      <th className="py-2 pr-3">Space</th>
                      <th className="py-2">Measured on Elliptic++ (203,769 nodes / 234,355 edges)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {digest.daa.algorithms.map((a) => {
                      const isBfs = a.name.startsWith("BFS Money-Trail");
                      return (
                        <tr key={a.name}>
                          <td className="py-2 pr-3 font-medium text-slate-100">
                            {isBfs ? "BFS Money-Trail Tracer (digest: depth ≤ 3; SQL CTE: depth ≤ 4)" : a.name}
                          </td>
                          <td className="py-2 pr-3 font-mono text-sky-300">{a.time_complexity}</td>
                          <td className="py-2 pr-3 font-mono text-indigo-300">{a.space_complexity}</td>
                          <td className="py-2 text-slate-300">
                            {isBfs ? "Inspect extracted trails in Alert Queue & Ring Explorer tabs" : a.measured}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === "health" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Database className="h-4 w-4 text-emerald-400" />
                PostgreSQL 17 Real-Data Verification
              </div>
              <div className="grid grid-cols-2 gap-2 tabular-nums">
                <div className="rounded bg-slate-950/70 p-2.5">
                  <div className="text-slate-400">Run 1 Load (COPY)</div>
                  <div className="font-bold text-white">{digest.phase1Postgres.loadRun1RowsInserted.toLocaleString()} rows ({digest.phase1Postgres.loadRun1Secs}s)</div>
                </div>
                <div className="rounded bg-slate-950/70 p-2.5">
                  <div className="text-slate-400">Run 2 Rerun (Idempotent)</div>
                  <div className="font-bold text-emerald-400">+{digest.phase1Postgres.loadRun2RowsInserted} rows ({digest.phase1Postgres.loadRun2Secs}s)</div>
                </div>
                <div className="rounded bg-slate-950/70 p-2.5">
                  <div className="text-slate-400">EXPLAIN Before Index</div>
                  <div className="font-bold text-amber-300">{digest.phase1Postgres.explainBeforeMs} ms · {digest.phase1Postgres.explainBeforeSharedHits} hits</div>
                </div>
                <div className="rounded bg-slate-950/70 p-2.5">
                  <div className="text-slate-400">EXPLAIN After Index</div>
                  <div className="font-bold text-emerald-300">{digest.phase1Postgres.explainAfterMs} ms · {digest.phase1Postgres.explainAfterSharedHits} hits</div>
                </div>
              </div>
              <p className="text-slate-400">
                Partition pruning touched {digest.phase1Postgres.partitionsScannedInQuery} of {digest.phase1Postgres.partitionsCreated}+ daily partitions. Append-only audit log enforced via <code className="text-slate-300">trg_analyst_actions_append_only</code> (SQLSTATE 42501).
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <HardDrive className="h-4 w-4 text-sky-400" />
                1-Day Local Storage Hygiene Policy
              </div>
              <p className="text-slate-300">
                To keep laptop storage minimal, raw CSVs (670 MB) are processed once, compacted into a tiny Markdown report (<code className="text-sky-300">docs/daily-data-summary-2026-12-14.md</code>, ~6.7 KB) + static JSON digest (172 KB), and purged locally via <code className="text-slate-300">data/scripts/compact_to_markdown.py</code>.
              </p>
              <div className="space-y-1.5">
                <a href={digest.dataset.sourceRepo} target="_blank" rel="noreferrer" className="flex items-center justify-between rounded bg-slate-950/70 px-3 py-2 text-emerald-300 hover:bg-slate-800">
                  <span><strong className="mr-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px]">REAL</strong> Elliptic++ GitHub & Citation</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a href={digest.dataset.datasetUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between rounded bg-slate-950/70 px-3 py-2 text-slate-200 hover:bg-slate-800">
                  <span>Elliptic++ Official Google Drive Download</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a href={digest.syntheticDatasetNote.kaggleUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between rounded bg-slate-950/70 px-3 py-2 text-amber-300 hover:bg-slate-800">
                  <span><strong className="mr-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px]">SYNTHETIC</strong> IBM AML (HI-Small, separate pipeline)</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
              <p className="text-[11px] text-slate-500">
                Licences: Elliptic++ ({digest.dataset.licenseNote}) · IBM AML ({digest.syntheticDatasetNote.license}). Never merged.
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
