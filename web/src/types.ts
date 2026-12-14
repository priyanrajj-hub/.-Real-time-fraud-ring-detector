export type GroundTruthLabel = "illicit" | "licit" | "unknown";
export type SeverityLevel = "critical" | "high" | "medium" | "low";
export type CaseStatus = "open" | "confirmed_suspicious" | "dismissed";

export interface ShapReason {
  feature: string;
  value: number;
  shapValue: number;
  direction: "increases_risk" | "decreases_risk";
  summary: string;
}

export interface AlertItem {
  alertId: string;
  txId: string;
  ringId: string;
  step: number;
  riskScore: number;
  severity: SeverityLevel;
  groundTruth: GroundTruthLabel;
  btc: number | null;
  fee: number | null;
  inDeg: number;
  outDeg: number;
  patternTags: string[];
  reasons: ShapReason[];
  status: CaseStatus;
}

export interface RingNode {
  id: string;
  step: number;
  label: GroundTruthLabel;
  btc: number | null;
  fee: number | null;
  inDeg: number;
  outDeg: number;
  score: number;
  hop: number;
  isSeed: boolean;
  inScc: boolean;
  inCycle: boolean;
}

export interface RingEdge {
  source: string;
  target: string;
  stepFrom: number;
  stepTo: number;
  btc: number | null;
}

export interface TrailHop {
  hop: number;
  from: string;
  to: string;
  stepFrom: number;
  stepTo: number;
  btc: number | null;
  targetLabel: GroundTruthLabel;
}

export interface RingDetail {
  ringId: string;
  step: number;
  seedTxId: string;
  patternTags: string[];
  memberCount: number;
  edgeCount: number;
  nodes: RingNode[];
  edges: RingEdge[];
  moneyTrail: TrailHop[];
}

export interface ModelRow {
  model: string;
  feature_set: string;
  val_threshold: number;
  val_f1: number;
  pr_auc: number;
  illicit_precision: number;
  illicit_recall: number;
  illicit_f1: number;
  precision_at_100: number;
  precision_at_500: number;
  alerts_per_10k_labeled: number;
  alerts_per_10k_unknown: number;
  test_flagged_labeled: number;
  test_flagged_unknown: number;
}

export interface TimelinePoint {
  step: number;
  split: "train" | "val" | "test";
  total: number;
  illicit: number;
  licit: number;
  unknown: number;
  btcVolume: number;
  missingBtcCount: number;
}

export interface RingWatchDigest {
  schemaVersion: string;
  generatedAt: string;
  dataset: {
    id: string;
    name: string;
    kind: "REAL";
    sourceRepo: string;
    datasetUrl: string;
    paperUrl: string;
    licenseNote: string;
    nodes: number;
    edges: number;
    timeSteps: number;
    classCounts: { illicit: number; licit: number; unknown: number };
    missingTotalBtc: number;
    unknownHandling: string;
  };
  syntheticDatasetNote: {
    id: string;
    name: string;
    kind: "SYNTHETIC";
    status: string;
    kaggleUrl: string;
    docsUrl: string;
    license: string;
  };
  split: {
    trainSteps: string;
    valSteps: string;
    testSteps: string;
    trainLabeled: number;
    trainIllicit: number;
    valLabeled: number;
    valIllicit: number;
    testLabeled: number;
    testIllicit: number;
    testUnknown: number;
  };
  leakageCheck: {
    passed: boolean;
    cutoff_step: number;
    max_feature_diff_after_removing_future_edges: number;
    backward_edges_excluded_from_causal_graph: number;
    unknown_class_3_excluded_from_supervised_loss: boolean;
  };
  models: ModelRow[];
  daa: {
    nodes: number;
    edges: number;
    edge_directionality: {
      same_step: number;
      forward_step: number;
      backward_step: number;
    };
    total_causal_build_ms: number;
    algorithms: Array<{
      name: string;
      time_complexity: string;
      space_complexity: string;
      measured: string;
    }>;
    full_uf_components: number;
    max_uf_component: number;
    full_nontrivial_sccs: number;
    full_max_scc: number;
    total_cycles_le4: number;
    fan_in_hubs_ge5: number;
    fan_out_hubs_ge5: number;
  };
  phase1Postgres: {
    engine: string;
    hostPort: number;
    loadRun1RowsInserted: number;
    loadRun1Secs: number;
    loadRun2RowsInserted: number;
    loadRun2Secs: number;
    partitionsCreated: number;
    partitionsScannedInQuery: number;
    explainBeforeMs: number;
    explainBeforeSharedHits: number;
    explainAfterMs: number;
    explainAfterSharedHits: number;
    speedupFactor: number;
    bufferReductionFactor: number;
    dbAudit: {
      totalEdges: number;
      illicit: number;
      licit: number;
      unknownNull: number;
      missingBtcVal: number;
    };
  };
  timeline: TimelinePoint[];
  alerts: AlertItem[];
  rings: Record<string, RingDetail>;
  searchIndex: Record<string, string[]>;
}

export interface AnalystAuditAction {
  actionId: number;
  alertId: string;
  ringId: string;
  txId: string;
  actorRole: "analyst" | "admin";
  action: "confirm_suspicious" | "dismiss" | "reopen";
  previousStatus: CaseStatus;
  newStatus: CaseStatus;
  version: number;
  note: string;
  createdAt: string;
}
