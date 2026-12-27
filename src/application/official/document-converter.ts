import { MAX_BATCH_TEXTS } from "./protocol.js";
import { createResultCache } from "./result-cache.js";
import { captureSelection, type CapturedSelection, type TextSnapshot } from "./selection-snapshot.js";
import { configName, type ConversionOptions } from "./settings.js";

export type ConvertBatch = (texts: string[], options: ConversionOptions) => Promise<string[]>;

export const MAX_ORIGINAL_SNAPSHOT_CHARS = 262144;

interface Snapshot extends TextSnapshot {
  source: string;
  partial: boolean;
  fromSelection: boolean;
}

interface OriginalRecord {
  original: string;
  lastValue: string;
  key: string;
  partial: boolean;
}

const excluded =
  "script,style,noscript,textarea,input,select,option,pre,code,[contenteditable]:not([contenteditable=false]),[translate=no]";

async function yieldToMain() {
  const schedulerApi = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof schedulerApi?.yield === "function") {
    await schedulerApi.yield();
    return;
  }
  if (typeof MessageChannel === "function") {
    await new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(undefined);
    });
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function* snapshotBatches(snapshots: Snapshot[]) {
  for (let i = 0; i < snapshots.length;) {
    const batch: Snapshot[] = [];
    let size = 0;
    while (i < snapshots.length && (batch.length === 0 || (batch.length < MAX_BATCH_TEXTS && size < 65536))) {
      const s = snapshots[i++]!;
      batch.push(s);
      size += s.source.length;
    }
    yield { batch, more: i < snapshots.length };
  }
}

export function createDocumentConverter(convertBatch: ConvertBatch) {
  const cache = createResultCache();
  let generation = 0;
  let appliedConfig: string | undefined;
  let hasUncapturedWrite = false;
  const originals = new WeakMap<Text, OriginalRecord>();

  const cancel = () => {
    generation++;
  };

  const eligible = (node: Text) => {
    if (!node.isConnected || node.parentElement?.closest(excluded)) return false;
    if (/\p{Script=Han}/u.test(node.data)) return true;
    const rec = originals.get(node);
    return rec !== undefined && rec.lastValue === node.data && /\p{Script=Han}/u.test(rec.original);
  };

  const validateOutput = (output: string[], length: number) => {
    if (output.length !== length || output.some((s) => typeof s !== "string"))
      throw new Error("轉換引擎回傳無效結果；原文保留。");
  };

  const convertSnapshots = async (batch: Snapshot[], options: ConversionOptions) => {
    const expected = generation;
    const config = configName(options);
    const texts = batch.map((s) => s.source.slice(s.start, s.end));
    const keys = texts.map((text) => JSON.stringify([config, text]));
    const known = keys.map((key) => cache.get(key));
    const missing = new Map<string, string>();
    for (let i = 0; i < keys.length; i++) if (known[i] === undefined) missing.set(keys[i]!, texts[i]!);
    const resolved = new Map<string, string>();
    if (missing.size) {
      const output = await convertBatch([...missing.values()], options);
      validateOutput(output, missing.size);
      let i = 0;
      for (const key of missing.keys()) {
        const value = output[i++]!;
        resolved.set(key, value);
        if (expected === generation) cache.set(key, value);
      }
    }
    return keys.map((key, i) => known[i] ?? resolved.get(key)!);
  };

  async function apply(
    snapshots: Snapshot[],
    options: ConversionOptions,
    expected: number,
    stillValid = () => true,
    atomic = false,
  ) {
    let count = 0;
    const key = configName(options),
      pending: Array<{ s: Snapshot; output: string }> = [];
    const unchanged = (s: Snapshot) => eligible(s.node) && s.node.parentNode === s.parent && s.node.data === s.value;

    const baseOriginal = (s: Snapshot) => {
      const rec = originals.get(s.node);
      return rec && rec.lastValue === s.value ? rec.original : s.source;
    };

    const recordOriginal = (s: Snapshot, next: string, wrote: boolean) => {
      const base = baseOriginal(s);
      if (base.length <= MAX_ORIGINAL_SNAPSHOT_CHARS) {
        originals.set(s.node, { original: base, lastValue: next, key, partial: s.partial || s.fromSelection });
      } else if (wrote) {
        originals.delete(s.node);
        hasUncapturedWrite = true;
      }
    };

    const commit = (s: Snapshot, output: string) => {
      if (!unchanged(s)) return;
      const next = s.partial ? s.value.slice(0, s.start) + output + s.value.slice(s.end) : output;
      if (next !== s.value) {
        s.node.data = next;
        appliedConfig = key;
        count++;
        recordOriginal(s, next, true);
      } else if (!s.fromSelection) {
        recordOriginal(s, next, false);
      }
    };

    const commitSelection = () => {
      // Check every selected snapshot before the first synchronous write.
      if (expected !== generation || !stillValid() || !pending.every((x) => unchanged(x.s))) return;
      for (const { s, output } of pending) commit(s, output);
    };

    for (const { batch, more } of snapshotBatches(snapshots)) {
      if (expected !== generation || !stillValid()) return count;
      const output = await convertSnapshots(batch, options); // NOSONAR S9382: ordered batches bound memory and allow cancellation before writes.
      validateOutput(output, batch.length);
      if (expected !== generation || !stillValid()) return count;
      for (let j = 0; j < batch.length; j++) {
        const s = batch[j]!;
        if (atomic) pending.push({ s, output: output[j]! });
        else commit(s, output[j]!);
      }
      if (more) await yieldToMain(); // NOSONAR S9382: yield between ordered batches so cancellation can run.
    }
    // Selection endpoints move on text writes; validate once, then commit without awaits.
    if (atomic) commitSelection();
    return count;
  }

  const fullSnapshot = (node: Text): Snapshot => {
    const rec = originals.get(node);
    const source = rec && rec.lastValue === node.data ? rec.original : node.data;
    return {
      node,
      value: node.data,
      source,
      start: 0,
      end: source.length,
      parent: node.parentNode,
      partial: false,
      fromSelection: false,
    };
  };

  const selectionSnapshot = (item: TextSnapshot): Snapshot => ({
    ...item,
    source: item.value,
    partial: item.start > 0 || item.end < item.value.length,
    fromSelection: true,
  });

  const nodes = (root: Node) => {
    const found: Text[] = [];
    if (root.nodeType === 3) found.push(root as Text);
    const walker = root.ownerDocument!.createTreeWalker(root, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) found.push(n as Text);
    return found;
  };

  const hasConverted = (node: Text, options: ConversionOptions) => {
    const rec = originals.get(node);
    return rec !== undefined && !rec.partial && rec.key === configName(options) && rec.lastValue === node.data;
  };

  const reloadRequired = (options: ConversionOptions) =>
    hasUncapturedWrite && appliedConfig !== undefined && appliedConfig !== configName(options);

  const convert = async (root: Node | Node[], options: ConversionOptions, stillValid = () => true) => {
    const roots = Array.isArray(root) ? root : [root];
    const items = [...new Set(roots.flatMap(nodes))]
      .filter((n) => eligible(n) && !hasConverted(n, options))
      .map(fullSnapshot);
    return apply(items, options, generation, stillValid);
  };

  const selection = async (
    sel: Selection | null,
    options: ConversionOptions,
    stillCurrent = () => true,
    captured: CapturedSelection | null = captureSelection(sel),
  ) => {
    if (!captured?.matches()) return 0;
    return apply(
      captured.items.filter((s) => eligible(s.node)).map(selectionSnapshot),
      options,
      generation,
      () => stillCurrent() && captured.matches(),
      true,
    );
  };

  return {
    convert,
    selection,
    cancel,
    clearCache: () => cache.clear(),
    hasConverted,
    reloadRequired,
    get appliedConfig() {
      return appliedConfig;
    },
  };
}
