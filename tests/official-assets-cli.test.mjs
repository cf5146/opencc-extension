import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs/promises";

const verifier = path.resolve("scripts/verify-official-assets.mjs");
describe("official asset verification CLI", () => {
  it("ships the engine index without the browser-reserved manifest filename", async () => {
    const root = path.resolve("public/opencc/engine");
    const entries = await fs.readdir(root, { recursive: true });
    expect(entries.filter((file) => path.basename(file).toLowerCase() === "manifest.json")).toEqual([]);
    expect(entries).toContain("engine-resources.json");
  });
  it.each(["../outside", "--help", "CHROME"])("rejects an unknown build target %s before reading files", (target) => {
    const result = spawnSync(process.execPath, [verifier, target], { encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Unknown build target; use chrome, firefox or edge");
  });
  it("verifies the bundled source assets with no target", async () => {
    const lock = JSON.parse(await fs.readFile(path.resolve("scripts/opencc-feasibility/artifact-lock.json"), "utf8"));
    const result = spawnSync(process.execPath, [verifier], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `${lock.artifacts.length + lock.resources.length} bundled engine/resource hashes verified`,
    );
  });
});
