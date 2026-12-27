import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const root = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = [
  ["official-testcases.json", "3f8273c5f432090ec1a8a01bd4d545046ad5a28e69eb41a081c5e3e54d3e402b"],
  ["official-jieba-testcases.json", "962babe39228b398f425b039c99255941a62c232815727da92c231159aee52f6"],
];

function isPositiveFinite(value) {
  return Number.isFinite(value) && value > 0;
}

function validateComparisonInputs(o2Report, o3Report) {
  if (!o2Report?.parityPassed) {
    throw new Error("O2 baseline failed native parity; cannot accept build");
  }
  const o2WasmBytes = Number(o2Report.wasmBytes);
  const o3WasmBytes = Number(o3Report?.wasmBytes);
  const o2TotalMs = Number(o2Report.totalWarmMs);
  if (!isPositiveFinite(o2WasmBytes) || !isPositiveFinite(o3WasmBytes) || !isPositiveFinite(o2TotalMs)) {
    throw new Error("Invalid comparison metrics in candidate reports");
  }
  const o3ParityPassed = o3Report?.parityPassed === true;
  const o3TotalMs = Number(o3Report?.totalWarmMs);
  const validO3Timing = isPositiveFinite(o3TotalMs);
  if (o3ParityPassed && !validO3Timing) {
    throw new Error("Invalid O3 timing metrics in parity-passing report");
  }
  return { o2WasmBytes, o3WasmBytes, o2TotalMs, o3TotalMs, validO3Timing, o3ParityPassed };
}

function buildDecisionReasons({
  o3ParityPassed,
  parityError,
  withinSizeCap,
  faster,
  winner,
  wasmGrowthRatio,
  speedupRatio,
}) {
  const reasons = [];
  if (!o3ParityPassed) {
    reasons.push(parityError ? `O3 failed parity (${parityError})` : "O3 failed parity");
  }
  if (!withinSizeCap) reasons.push(`O3 .wasm growth ${(wasmGrowthRatio * 100).toFixed(2)}% exceeds 15% cap`);
  if (o3ParityPassed && !faster) reasons.push(`O3 speedup ${(speedupRatio * 100).toFixed(2)}% below 2% threshold`);
  if (winner === "O3") {
    reasons.push(
      `O3 passed parity with ${(speedupRatio * 100).toFixed(2)}% faster warm time and ${(wasmGrowthRatio * 100).toFixed(2)}% .wasm delta`,
    );
  }
  return reasons.join("; ");
}

export function decideOptimizationWinner(o2Report, o3Report) {
  const { o2WasmBytes, o3WasmBytes, o2TotalMs, o3TotalMs, validO3Timing, o3ParityPassed } = validateComparisonInputs(
    o2Report,
    o3Report,
  );
  const wasmGrowthRatio = (o3WasmBytes - o2WasmBytes) / o2WasmBytes;
  const speedupRatio = validO3Timing ? (o2TotalMs - o3TotalMs) / o2TotalMs : -1;
  const withinSizeCap = wasmGrowthRatio <= 0.15;
  const faster = o3ParityPassed && speedupRatio >= 0.02;
  const winner = o3ParityPassed && withinSizeCap && faster ? "O3" : "O2";

  return {
    winner,
    reason: buildDecisionReasons({
      o3ParityPassed,
      parityError: o3Report?.parityError,
      withinSizeCap,
      faster,
      winner,
      wasmGrowthRatio,
      speedupRatio,
    }),
    o2WasmBytes,
    o3WasmBytes,
    wasmGrowthPercent: Number((wasmGrowthRatio * 100).toFixed(2)),
    o2TotalMs: Number(o2TotalMs.toFixed(2)),
    o3TotalMs: validO3Timing ? Number(o3TotalMs.toFixed(2)) : null,
    speedupPercent: validO3Timing ? Number((speedupRatio * 100).toFixed(2)) : null,
    o3ParityPassed,
    withinSizeCap,
    faster,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function configsForCase(config) {
  return config.endsWith("_jieba") ? [config] : [config, `${config}_jieba`];
}

async function verifyCorpusParity(engine, reference, bundledSet, parse) {
  const fixturePayloads = await Promise.all(
    FIXTURES.map(async ([file, expectedHash]) => {
      const bytes = await fs.readFile(path.join(root, "fixtures", file));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), expectedHash);
      return [file, parse(bytes.toString())];
    }),
  );

  let corpusMatched = 0;
  for (const [file, parsed] of fixturePayloads) {
    for (const c of parsed.cases) {
      for (const config of Object.keys(c.expected)) {
        for (const cfg of configsForCase(config)) {
          if (!bundledSet.has(cfg)) continue;
          assert.equal(engine.convert(cfg, c.input), reference(cfg).convertSync(c.input), `${file}:${c.id}:${cfg}`);
          corpusMatched++;
        }
      }
    }
  }
  return corpusMatched;
}

function buildWellFormedText(pattern, chars) {
  const text = pattern.repeat(Math.ceil(chars / pattern.length)).slice(0, chars);
  return text.isWellFormed() ? text : text.slice(0, -1);
}

function runLongParityAndTiming(engine, reference, bundledConfigs) {
  const warmPattern = "勇敢的士兵在软件开发中心使用鼠标，研究生命起源。 OpenCC 😀\n";
  const benchText = buildWellFormedText(warmPattern, 100000);
  let longMatched = 0;
  const timingByConfig = {};

  for (const config of bundledConfigs) {
    for (const chars of [100000, 1000000]) {
      for (const pattern of ["汉", warmPattern]) {
        const text = buildWellFormedText(pattern, chars);
        assert.equal(engine.convert(config, text), reference(config).convertSync(text), `${config}:${chars}`);
        longMatched++;
      }
    }
    engine.convert(config, benchText);
    const samples = [];
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      engine.convert(config, benchText);
      samples.push(performance.now() - start);
    }
    timingByConfig[config] = Number(median(samples).toFixed(2));
  }
  return { longMatched, timingByConfig };
}

async function evaluateCandidate({ label, distDir, outPath, allowParityFailure = false }) {
  const require = createRequire(path.join(root, "package.json"));
  const Native = (await import(pathToFileURL(require.resolve("opencc")))).default;
  await import(pathToFileURL(require.resolve("opencc-jieba")));
  const { parse } = require("jsonc-parser");
  assert.equal(Native.version, "1.4.2");

  const manifest = JSON.parse(await fs.readFile(path.join(distDir, "engine-resources.json"), "utf8"));
  const wasmArtifact = manifest.artifacts.find((item) => item.path === "opencc.wasm");
  assert.ok(wasmArtifact, "Missing opencc.wasm in dist/engine-resources.json");

  const { loadOpenCC } = await import(pathToFileURL(path.join(distDir, "runtime.mjs")));
  const engine = await loadOpenCC();
  const bundledConfigs = engine.manifest.resources
    .map((resource) => /^\/data\/config\/([^/]+)\.json$/.exec(resource.virtualPath)?.[1])
    .filter(Boolean)
    .sort();
  const bundledSet = new Set(bundledConfigs);
  const nativeCache = new Map();
  const reference = (cfg) => {
    if (!nativeCache.has(cfg)) nativeCache.set(cfg, new Native(`${cfg}.json`, { includeTofuRiskDictionaries: true }));
    return nativeCache.get(cfg);
  };

  let corpusMatched = 0;
  let longMatched = 0;
  let parityError = null;
  let timingByConfig = {};

  try {
    corpusMatched = await verifyCorpusParity(engine, reference, bundledSet, parse);
    const longResult = runLongParityAndTiming(engine, reference, bundledConfigs);
    longMatched = longResult.longMatched;
    timingByConfig = longResult.timingByConfig;
  } catch (error) {
    if (!allowParityFailure || label === "O2") {
      throw error;
    }
    parityError = error instanceof Error ? error.message : String(error);
  } finally {
    engine.close();
  }

  const totalWarmMs = Number(
    Object.values(timingByConfig)
      .reduce((acc, ms) => acc + ms, 0)
      .toFixed(2),
  );
  const report = {
    label,
    wasmBytes: wasmArtifact.bytes,
    wasmSha256: wasmArtifact.sha256,
    initialMemoryBytes: manifest.policy?.initialMemoryBytes ?? null,
    optLevel: manifest.policy?.optLevel ?? null,
    configs: bundledConfigs,
    corpusMatched,
    longMatched,
    parityPassed: parityError === null && corpusMatched >= 779 && longMatched === bundledConfigs.length * 4,
    parityError,
    timingByConfig,
    totalWarmMs,
  };
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(report, null, 2));
}

function parseCliArgs(argv) {
  const args = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args.set(token, true);
    } else {
      args.set(token, next);
      i++;
    }
  }
  return { args, positional };
}

function formatSignedPercent(value) {
  if (value === null) return "N/A";
  const prefix = value >= 0 ? "+" : "";
  return `${prefix}${value}%`;
}

function formatComparisonMarkdown(o2, result) {
  const o3MsLabel = result.o3TotalMs === null ? "N/A" : String(result.o3TotalMs);
  return [
    "## Official WASM Optimization Comparison (-O2 vs -O3)",
    "",
    `- **Winner**: \`${result.winner}\` (${result.reason})`,
    `- **.wasm size**: O2 = ${result.o2WasmBytes} B, O3 = ${result.o3WasmBytes} B (${formatSignedPercent(result.wasmGrowthPercent)})`,
    `- **Warm 100k sum across ${o2.configs.length} configs**: O2 = ${result.o2TotalMs} ms, O3 = ${o3MsLabel} ms (${formatSignedPercent(result.speedupPercent)})`,
    "",
  ].join("\n");
}

function stringArg(args, key, fallback) {
  const value = args.get(key);
  return typeof value === "string" ? value : fallback;
}

async function runCompareCli(args, positional) {
  const o2File = String(args.get("--compare"));
  const o3File = positional[0];
  if (!o3File) throw new Error("Usage: compare-build.mjs --compare <o2.json> <o3.json>");
  const [o2Raw, o3Raw] = await Promise.all([fs.readFile(o2File, "utf8"), fs.readFile(o3File, "utf8")]);
  const o2 = JSON.parse(o2Raw);
  const o3 = JSON.parse(o3Raw);
  const result = decideOptimizationWinner(o2, o3);
  const outPath = stringArg(args, "--out", "engine-comparison-report.json");
  await fs.writeFile(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  const md = formatComparisonMarkdown(o2, result);
  const mdPath = stringArg(args, "--markdown", "");
  if (mdPath) {
    await fs.writeFile(mdPath, md, "utf8");
  }
  console.log(md);
}

async function main() {
  const { args, positional } = parseCliArgs(process.argv.slice(2));
  if (args.has("--compare")) {
    await runCompareCli(args, positional);
    return;
  }
  const label = stringArg(args, "--label", "O2");
  const allowParityFailure = Boolean(args.get("--allow-parity-failure"));
  const distDir = path.resolve(stringArg(args, "--dist", path.join(root, "dist")));
  const outPath = path.resolve(stringArg(args, "--out", path.join(distDir, `compare-${label}.json`)));
  await evaluateCandidate({ label, distDir, outPath, allowParityFailure });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
