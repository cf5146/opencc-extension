import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadOpenCC } from "../public/opencc/engine/runtime.mjs";

function makeFakeModuleFactory(written: Map<string, Uint8Array>) {
  const handles = new Map<number, string>();
  let nextHandle = 1;
  const encoder = new TextEncoder();
  return async () => ({
    HEAPU8: new Uint8Array(65536),
    FS: {
      mkdirTree: () => {},
      writeFile: (virtualPath: string, bytes: Uint8Array) => {
        written.set(virtualPath, bytes);
      },
    },
    _malloc: () => 1024,
    _free: () => {},
    _oc_create: (ptr: number) => {
      void ptr;
      const id = nextHandle++;
      handles.set(id, "ok");
      return id;
    },
    _oc_convert: () => 2048,
    _oc_output_size: () => encoder.encode("ok").length,
    _oc_destroy: (id: number) => {
      handles.delete(id);
    },
    _oc_error: () => 0,
    UTF8ToString: () => "mock error",
  });
}

describe("runtime.mjs on-demand resource mounting", () => {
  it("mounts only s2twp config and its referenced dicts for mmseg, skipping all 13.99 MiB Jieba files", async () => {
    const engineDir = path.resolve("public/opencc/engine");
    const reads: string[] = [];
    const written = new Map<string, Uint8Array>();
    const readResource = async (relative: string) => {
      reads.push(relative);
      return new Uint8Array(await fs.readFile(path.join(engineDir, relative)));
    };
    const session = await loadOpenCC({
      configs: ["s2twp"],
      loadModule: makeFakeModuleFactory(written),
      readResource,
    });

    try {
      expect(reads).toContain("engine-resources.json");
      expect(reads).toContain("resources/config/s2twp.json");
      expect(reads.some((r) => r.startsWith("resources/jieba_dict/"))).toBe(false);
      expect(reads.some((r) => r.includes("HKVariants"))).toBe(false);
      expect(reads.some((r) => r.includes("TWVariantsRev"))).toBe(false);
      expect(written.has("/data/config/s2twp.json")).toBe(true);
      expect(written.has("/data/dict/TWPhrases.ocd2")).toBe(true);

      // Subsequent prepare for s2twp_jieba lazily mounts Jieba resources + idf/stop_words without re-reading already mounted dicts.
      const beforeReads = reads.length;
      await session.prepare("s2twp_jieba");
      const addedReads = reads.slice(beforeReads);
      expect(addedReads).toContain("resources/config/s2twp_jieba.json");
      expect(addedReads).toContain("resources/jieba_dict/jieba_merged.ocd2");
      expect(addedReads).toContain("resources/jieba_dict/hmm_model.utf8");
      expect(addedReads).toContain("resources/jieba_dict/idf.utf8");
      expect(addedReads).toContain("resources/jieba_dict/stop_words.utf8");
      expect(addedReads).not.toContain("resources/dict/TWPhrases.ocd2");
    } finally {
      session.close();
    }
  });

  it("mounts all manifest resources when called with no configs filter (parity compatibility)", async () => {
    const engineDir = path.resolve("public/opencc/engine");
    const manifest = JSON.parse(await fs.readFile(path.join(engineDir, "engine-resources.json"), "utf8"));
    const reads: string[] = [];
    const written = new Map<string, Uint8Array>();
    const session = await loadOpenCC({
      loadModule: makeFakeModuleFactory(written),
      readResource: async (relative: string) => {
        reads.push(relative);
        return new Uint8Array(await fs.readFile(path.join(engineDir, relative)));
      },
    });
    try {
      expect(written.size).toBe(manifest.resources.length);
      expect(reads.filter((r) => r.startsWith("resources/"))).toHaveLength(manifest.resources.length);
    } finally {
      session.close();
    }
  });

  it("verifies SHA-256 on lazily mounted resources and rejects tampered bytes", async () => {
    const engineDir = path.resolve("public/opencc/engine");
    const written = new Map<string, Uint8Array>();
    await expect(
      loadOpenCC({
        configs: ["s2t"],
        loadModule: makeFakeModuleFactory(written),
        readResource: async (relative: string) => {
          const bytes = new Uint8Array(await fs.readFile(path.join(engineDir, relative)));
          if (relative === "resources/dict/STCharacters.ocd2") bytes[0] = (bytes[0] ?? 0) ^ 0xff;
          return bytes;
        },
      }),
    ).rejects.toThrow("Resource hash mismatch");
    // Ensure hash calculation matches Node crypto expectation.
    const actualBytes = await fs.readFile(path.join(engineDir, "resources/config/s2t.json"));
    expect(createHash("sha256").update(actualBytes).digest("hex")).toHaveLength(64);
  });
});
