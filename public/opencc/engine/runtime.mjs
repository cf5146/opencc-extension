import createModule from "./opencc.mjs";

const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });

function collectConfigReferences(value, byVirtualPath, out) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectConfigReferences(item, byVirtualPath, out);
    return;
  }
  if (typeof value.file === "string") {
    const candidate = byVirtualPath.get(`/data/dict/${value.file}`) ?? byVirtualPath.get(`/data/config/${value.file}`);
    if (candidate) out.add(candidate);
  }
  for (const key of ["dict_path", "model_path", "user_dict_path"]) {
    if (typeof value[key] !== "string" || !value[key]) continue;
    const raw = value[key];
    const virtualPath = raw.startsWith("/") ? raw : `/data/config/${raw}`;
    const resource = byVirtualPath.get(virtualPath);
    if (resource) out.add(resource);
  }
  for (const child of Object.values(value)) collectConfigReferences(child, byVirtualPath, out);
}

export async function loadOpenCC(options = {}) {
  const { configs, loadModule = createModule, readResource } = options ?? {};
  const base = new URL("./", import.meta.url),
    node = typeof process !== "undefined" && !!process.versions?.node;
  const read =
    readResource ??
    (async (relative) => {
      const url = new URL(relative, base);
      if (node) {
        const fs = await import("node:fs/promises");
        return new Uint8Array(await fs.readFile(url));
      }
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Resource ${relative}: ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    });
  const manifest = JSON.parse(decoder.decode(await read("engine-resources.json")));
  const mod = await loadModule({ locateFile: (f) => new URL(f, base).href });
  const byVirtualPath = new Map(manifest.resources.map((resource) => [resource.virtualPath, resource]));
  const allowed = new Set();
  for (const resource of manifest.resources) {
    const match = /^\/data\/config\/([^/]+)\.json$/.exec(resource.virtualPath);
    if (match) allowed.add(match[1]);
  }
  const mounted = new Map();
  const decodedConfigs = new Map();
  const prepared = new Set();
  const mountResource = (resource) => {
    const existing = mounted.get(resource.virtualPath);
    if (existing) return existing;
    const job = (async () => {
      const bytes = await read(resource.path);
      const actual = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (actual !== resource.sha256) throw new Error(`Resource hash mismatch: ${resource.path}`);
      if (resource.virtualPath.startsWith("/data/config/") && resource.virtualPath.endsWith(".json")) {
        decodedConfigs.set(resource.virtualPath, JSON.parse(decoder.decode(bytes)));
      }
      mod.FS.mkdirTree(resource.virtualPath.slice(0, resource.virtualPath.lastIndexOf("/")));
      mod.FS.writeFile(resource.virtualPath, bytes);
    })().catch((error) => {
      mounted.delete(resource.virtualPath);
      throw error;
    });
    mounted.set(resource.virtualPath, job);
    return job;
  };
  const prepare = async (config) => {
    if (!allowed.has(config)) throw new Error(`Unsupported config: ${config}`);
    if (prepared.has(config)) return;
    const configPath = `/data/config/${config}.json`;
    const configResource = byVirtualPath.get(configPath);
    if (!configResource) throw new Error(`Unsupported config: ${config}`);
    await mountResource(configResource);
    const parsed = decodedConfigs.get(configPath);
    const needed = new Set();
    collectConfigReferences(parsed, byVirtualPath, needed);
    if (parsed?.segmentation?.type === "jieba" && typeof parsed.segmentation.resources?.dict_path === "string") {
      const dictRaw = parsed.segmentation.resources.dict_path;
      const dictVirtual = dictRaw.startsWith("/") ? dictRaw : `/data/config/${dictRaw}`;
      const dictDir = dictVirtual.slice(0, dictVirtual.lastIndexOf("/"));
      for (const extra of [`${dictDir}/idf.utf8`, `${dictDir}/stop_words.utf8`]) {
        const resource = byVirtualPath.get(extra);
        if (resource) needed.add(resource);
      }
    }
    await Promise.all([...needed].map(mountResource));
    prepared.add(config);
  };
  if (Array.isArray(configs)) {
    await Promise.all(configs.map(prepare));
  } else {
    await Promise.all(manifest.resources.map(mountResource));
    for (const config of allowed) prepared.add(config);
  }
  const handles = new Map();
  let closed = false;
  const heapCall = (text, fn) => {
    const bytes = encoder.encode(text),
      p = mod._malloc(bytes.length + 1);
    if (!p) throw new Error("WASM input allocation failed");
    try {
      mod.HEAPU8.set(bytes, p);
      mod.HEAPU8[p + bytes.length] = 0;
      return fn(p, bytes.length);
    } finally {
      mod._free(p);
    }
  };
  const error = () => new Error(mod.UTF8ToString(mod._oc_error()));
  return {
    manifest,
    prepare,
    get memoryBytes() {
      return mod.HEAPU8.buffer.byteLength;
    },
    convert(config, text) {
      if (closed) throw new Error("OpenCC session closed");
      if (!allowed.has(config)) throw new Error(`Unsupported config: ${config}`);
      if (!prepared.has(config)) throw new Error(`Config not prepared: ${config}`);
      if (typeof text !== "string") throw new TypeError("Text must be a string");
      if (text.includes("\0"))
        throw new Error("Embedded NUL is unsupported by official OpenCC; input was not converted");
      if (!text.isWellFormed()) throw new Error("Malformed UTF-16 input was not converted");
      if (!handles.has(config)) {
        const h = heapCall(`/data/config/${config}.json`, (p) => mod._oc_create(p));
        if (!h) throw error();
        handles.set(config, h);
      }
      const h = handles.get(config);
      return heapCall(text, (p, n) => {
        const output = mod._oc_convert(h, p, n);
        if (!output) throw error();
        return decoder.decode(mod.HEAPU8.subarray(output, output + mod._oc_output_size(h)));
      });
    },
    close() {
      if (closed) return;
      for (const h of handles.values()) mod._oc_destroy(h);
      handles.clear();
      closed = true;
    },
  };
}
