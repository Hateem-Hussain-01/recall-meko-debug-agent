// Tiny JSON-file stats store for Recall's dashboard metrics.
// This is *app* telemetry (counts of diagnoses, hits, tokens), not bug data —
// all bug knowledge lives in Meko. Safe to reset any time.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const file = join(dir, "stats.json");

const EMPTY = {
  diagnoses: 0,
  recallHits: 0,
  recallMisses: 0,
  promotions: 0,
  memoriesAdded: 0,
  tokensSavedByMeko: 0,
  tokensSpentLlm: 0,
  llmDiagnosesAvoided: 0,
  searches: 0,
  startedAt: new Date().toISOString(),
};

export function loadStats() {
  try {
    if (!existsSync(file)) return { ...EMPTY };
    return { ...EMPTY, ...JSON.parse(readFileSync(file, "utf8")) };
  } catch {
    return { ...EMPTY };
  }
}

export function saveStats(stats) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(stats, null, 2));
}

export function bump(patch) {
  const stats = loadStats();
  for (const [k, v] of Object.entries(patch)) {
    stats[k] = (stats[k] || 0) + v;
  }
  stats.updatedAt = new Date().toISOString();
  saveStats(stats);
  return stats;
}
