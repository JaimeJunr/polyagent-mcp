#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_TIMEOUT_MS, engineHealthy, hasEngine, type Engine } from "./cli.js";
import { PROFILE_ALWAYS_LOAD, resolveProfile } from "./profile.js";
import {
  hookDisabled, isAlwaysLoaded, measureToolCost, renderDoctor, savingsVerdict, skillListingChars, toolCostChars,
  type DoctorReport, type EngineStatus, type FixedCost,
} from "./doctor.js";
import { readServerSurface } from "./serverSurface.js";
import { engineHealthReport, QUOTA_WINDOW_MS, readUsage } from "./usage.js";

// Diagnóstico explícito: lê engines e saúde e monta o servidor em processo só para medir o custo fixo.
const ENGINES: Engine[] = ["codex", "claude", "grok", "opencode", "kimi", "muse"];
const HERE = dirname(fileURLToPath(import.meta.url));

function engineStatuses(): EngineStatus[] {
  const health = engineHealthReport(readUsage(), Date.now(), 30 * 60 * 1000, DEFAULT_TIMEOUT_MS, QUOTA_WINDOW_MS);
  return ENGINES.map((engine) => ({
    engine,
    installed: hasEngine(engine),
    healthy: engineHealthy(engine, health),
  }));
}

async function hookChars(): Promise<number | null> {
  const path = join(HERE, "..", "hooks", "prefer-polyagent.mjs");
  if (!existsSync(path)) return null;
  const mod = await import(pathToFileURL(path).href) as { sessionStartContext?: () => string };
  return mod.sessionStartContext?.().length ?? null;
}

async function measureFixedCost(): Promise<FixedCost> {
  const profile = resolveProfile(process.env.POLYAGENT_PROFILE);
  const { tools, instructions, skills } = await readServerSurface(profile);
  const alwaysLoadBreakdown = tools.filter(isAlwaysLoaded).map(measureToolCost);
  const minimalBreakdown = tools.filter((t) => PROFILE_ALWAYS_LOAD.minimal.includes(t.name)).map(measureToolCost);
  const off = hookDisabled(process.env.POLYAGENT_HOOK_MODE);
  return {
    alwaysLoadChars: toolCostChars(alwaysLoadBreakdown),
    alwaysLoadBreakdown,
    instructionsChars: instructions.length,
    hookChars: off ? 0 : await hookChars(),
    hookDisabled: off,
    profile,
    minimalAlwaysLoadChars: toolCostChars(minimalBreakdown),
    skillListingChars: skillListingChars(skills),
  };
}

const engines = engineStatuses();
const present = engines.filter((e) => e.installed).map((e) => e.engine);
const unhealthy = engines.filter((e) => e.installed && !e.healthy).map((e) => e.engine);
const report: DoctorReport = { engines, verdict: savingsVerdict(present, unhealthy), fixedCost: null };
try {
  report.fixedCost = await measureFixedCost();
} catch (error) {
  report.fixedCostError = error instanceof Error ? error.message.split("\n")[0] : String(error);
}
console.log(renderDoctor(report));
