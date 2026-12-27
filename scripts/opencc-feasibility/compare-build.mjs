import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const root = path.dirname(fileURLToPath(import.meta.url));

export function decideOptimizationWinner(o2Report, o3Report) {
  if (!o2Report?.parityPassed) {
    throw new Error("O2 baseline failed native parity; cannot accept build");
  }
  const o2WasmBytes = Number(o2Report.wasmBytes);
  const o3WasmBytes = Number(o3Report?.wasmBytes);
  const o2TotalMs = Number(o2Report.totalWarmMs);
  const o3ParityPassed = o3Report?.parityPassed === true;
  if (
    !Number.isFinite(o2WasmBytes) ||
    o2WasmBytes <= 0 ||
    !Number.isFinite(o3WasmBytes) ||
    o3WasmBytes <= 0 ||
    !Number.isFinite(o2TotalMs) ||
    o2TotalMs <= 0
  ) {
    throw new Error("Invalid comparison metrics in candidate reports");
  }

  const wasmGrowthRatio = (o3WasmBytes - o2WasmBytes) / o2WasmBytes;
  const o3TotalMs = Number(o3Report?.totalWarmMs);
  const validO3Timing = Number.isFinite(o3TotalMs) && o3TotalMs > 0;
  if (o3ParityPassed && !validO3Timing) {
    throw new Error("Invalid O3 timing metrics in parity-passing report");
  }
  const speedupRatio = validO3Timing ? (o2TotalMs - o3TotalMs) / o2TotalMs : -1;
  const withinSizeCap = wasmGrowthRatio <= 0.15;
  const faster = o3ParityPassed && speedupRatio >= 0.02;
  const winner = o3ParityPassed && withinSizeCap && faster ? "O3" : "O2";

  const reasons = [];
  if (!o3ParityPassed) {
    reasons.push(o3Report?.parityError ? `O3 failed parity (${o3Report.parityError})` : "O3 failed parity");
  }
  if (!withinSizeCap) reasons.push(`O3 .wasm growth ${(wasmGrowthRatio * 100).toFixed(2)}% exceeds 15% cap`);
  if (o3ParityPassed && !faster) reasons.push(`O3 speedup ${(speedupRatio * 100).toFixed(2)}% below 2% threshold`);
  if (winner === "O3") {
    reasons.push(
      `O3 passed parity with ${(speedupRatio * 100).toFixed(2)}% faster warm time and ${(wasmGrowthRatio * 100).toFixed(2)}% .wasm delta`,
    );
  }

  return {
    winner,
    reason: reasons.join("; "),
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
    if (!nativeCache.has(cfg)) nativeCache.set(cfg, new Native(cfg + ".json", { includeTofuRiskDictionaries: true }));
    return nativeCache.get(cfg);
  };

  let corpusMatched = 0;
  let longMatched = 0;
  let parityError = null;
  const timingByConfig = {};
  const fixtures = [
    ["official-testcases.json", "3f8273c5f432090ec1a8a01bd4d545046ad5a28e69eb41a081c5e3e54d3e402b"],
    ["official-jieba-testcases.json", "962babe39228b398f425b039c99255941a62c232815727da92c231159aee52f6"],
  ];

  try {
    const fixturePayloads = await Promise.all(
      fixtures.map(async ([file, expectedHash]) => {
        const bytes = await fs.readFile(path.join(root, "fixtures", file));
        assert.equal(createHash("sha256").update(bytes).digest("hex"), expectedHash);
        return [file, parse(bytes.toString())];
      }),
    );

    for (const [file, parsed] of fixturePayloads) {
      for (const c of parsed.cases) {
        for (const config of Object.keys(c.expected)) {
          for (const cfg of config.endsWith("_jieba") ? [config] : [config, `${config}_jieba`]) {
            if (!bundledSet.has(cfg)) continue;
            assert.equal(engine.convert(cfg, c.input), reference(cfg).convertSync(c.input), `${file}:${c.id}:${cfg}`);
            corpusMatched++;
          }
        }
      }
    }

    const warmPattern = "勇敢的士兵在软件开发中心使用鼠标，研究生命起源。 OpenCC 😀\n";
    const warmText = warmPattern.repeat(Math.ceil(100000 / warmPattern.length)).slice(0, 100000);
    const benchText = warmText.isWellFormed() ? warmText : warmText.slice(0, -1);

    for (const config of bundledConfigs) {
      for (const chars of [100000, 1000000]) {
        for (const pattern of ["汉", warmPattern]) {
          let text = pattern.repeat(Math.ceil(chars / pattern.length)).slice(0, chars);
          if (!text.isWellFormed()) text = text.slice(0, -1);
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
  await fs.writeFile(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(report, null, 2));
}

function parseCliArgs(argv) {
  const args = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        args.set(token, true);
      } else {
        args.set(token, value);
        i++;
      }
    } else {
      positional.push(token);
    }
  }
  return { args, positional };
}

async function main() {
  const { args, positional } = parseCliArgs(process.argv.slice(2));
  if (args.has("--compare")) {
    const o2File = String(args.get("--compare"));
    const o3File = positional[0];
    if (!o3File) throw new Error("Usage: compare-build.mjs --compare <o2.json> <o3.json>");
    const o2 = JSON.parse(await fs.readFile(o2File, "utf8"));
    const o3 = JSON.parse(await fs.readFile(o3File, "utf8"));
    const result = decideOptimizationWinner(o2, o3);
    const outPath = typeof args.get("--out") === "string" ? args.get("--out") : "engine-comparison-report.json";
    await fs.writeFile(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
    const md = [
      "## Official WASM Optimization Comparison (-O2 vs -O3)",
      "",
      `- **Winner**: \`${result.winner}\` (${result.reason})`,
      `- **.wasm size**: O2 = ${result.o2WasmBytes} B, O3 = ${result.o3WasmBytes} B (${result.wasmGrowthPercent >= 0 ? "+" : ""}${result.wasmGrowthPercent}%)`,
      `- **Warm 100k sum across ${o2.configs.length} configs**: O2 = ${result.o2TotalMs} ms, O3 = ${result.o3TotalMs ?? "N/A"} ms (${result.speedupPercent === null ? "N/A" : `${result.speedupPercent >= 0 ? "+" : ""}${result.speedupPercent}%`})`,
      "",
    ].join("\n");
    if (typeof args.get("--markdown") === "string") {
      await fs.writeFile(args.get("--markdown"), md, "utf8");
    }
    console.log(md);
    return;
  }

  const label = typeof args.get("--label") === "string" ? args.get("--label") : "O2";
  const allowParityFailure = Boolean(args.get("--allow-parity-failure"));
  const distDir = path.resolve(typeof args.get("--dist") === "string" ? args.get("--dist") : path.join(root, "dist"));
  const outPath = path.resolve(
    typeof args.get("--out") === "string" ? args.get("--out") : path.join(distDir, `compare-${label}.json`),
  );
  await evaluateCandidate({ label, distDir, outPath, allowParityFailure });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
