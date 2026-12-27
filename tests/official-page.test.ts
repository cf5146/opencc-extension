import { it, expect, vi } from "vitest";
import { createDocumentConverter } from "../src/application/official/document-converter.js";
import { createPageController } from "../src/application/official/page-controller.js";
import { normalizeOfficialSettings } from "../src/application/official/settings.js";
it("stops a pending automatic conversion when a site is disabled", async () => {
  document.body.innerHTML = "<p>汉字</p>";
  let resolve!: (x: string[]) => void;
  const c = createPageController(
    document,
    () => new Promise((r) => (resolve = r)),
    () => "https://example.com",
  );
  c.update(normalizeOfficialSettings({ version: 2, sites: { "example.com": { preset: "s2twp", mode: "jieba" } } }));
  await new Promise((r) => setTimeout(r, 20));
  c.update(normalizeOfficialSettings({ version: 2, sites: {} }));
  resolve(["漢字"]);
  await new Promise((r) => setTimeout(r, 20));
  expect(document.querySelector("p")!.textContent).toBe("汉字");
  c.dispose();
});
it("re-converts a manually converted page without reload using true originals", async () => {
  document.body.innerHTML = "<p>软件鼠标</p>";
  const seen: Array<{ config: string; texts: string[] }> = [];
  const c = createPageController(
    document,
    async (xs, options) => {
      seen.push({ config: options.preset, texts: xs });
      return xs.map((x) =>
        options.preset === "s2twp" ? x.replace("软件鼠标", "軟體滑鼠") : x.replace("软件鼠标", "軟件滑鼠"),
      );
    },
    () => "https://example.com",
  );
  c.update(normalizeOfficialSettings({ version: 3, preset: "s2twp", mode: "jieba" }));
  expect(await c.manual(false)).toMatchObject({ kind: "success", count: 1 });
  expect(document.querySelector("p")!.textContent).toBe("軟體滑鼠");

  c.update(normalizeOfficialSettings({ version: 3, preset: "s2hk", mode: "jieba" }));
  expect(await c.manual(false)).toMatchObject({ kind: "success", count: 1 });
  expect(document.querySelector("p")!.textContent).toBe("軟件滑鼠");
  expect(seen).toEqual([
    { config: "s2twp", texts: ["软件鼠标"] },
    { config: "s2hk", texts: ["软件鼠标"] },
  ]);
  c.dispose();
});
it("automatically re-converts an auto-enabled page from true originals when site config changes", async () => {
  document.body.innerHTML = "<p>软件鼠标</p>";
  const c = createPageController(
    document,
    async (xs, options) =>
      xs.map((x) =>
        options.preset === "s2twp" ? x.replace("软件鼠标", "軟體滑鼠") : x.replace("软件鼠标", "軟件滑鼠"),
      ),
    () => "https://example.com",
  );
  c.update(normalizeOfficialSettings({ version: 3, sites: { "example.com": { preset: "s2twp", mode: "jieba" } } }));
  await vi.waitFor(() => expect(document.querySelector("p")!.textContent).toBe("軟體滑鼠"));

  c.update(normalizeOfficialSettings({ version: 3, sites: { "example.com": { preset: "s2hk", mode: "jieba" } } }));
  await vi.waitFor(() => expect(document.querySelector("p")!.textContent).toBe("軟件滑鼠"));

  // Disabling auto-conversion stops future updates without reverting already replaced text.
  c.update(normalizeOfficialSettings({ version: 3, sites: {} }));
  expect(document.querySelector("p")!.textContent).toBe("軟件滑鼠");
  c.dispose();
});
it("still requires reload when switching config after converting an oversized node above 262144 chars", async () => {
  const huge = "汉".repeat(262145);
  document.body.innerHTML = `<p>${huge}</p>`;
  const c = createPageController(
    document,
    async (xs) => xs.map((x) => x.replaceAll("汉", "漢")),
    () => "https://example.com",
  );
  c.update(normalizeOfficialSettings({ version: 3, preset: "s2twp", mode: "jieba" }));
  expect((await c.manual(false)).kind).toBe("success");
  c.update(normalizeOfficialSettings({ version: 3, preset: "s2hk", mode: "jieba" }));
  expect((await c.manual(false)).kind).toBe("reload-required");
  c.dispose();
});
it("does not continue from title to body using old settings after an await", async () => {
  document.head.innerHTML = "<title>汉</title>";
  document.body.innerHTML = "<p>汉字</p>";
  let resolve!: (x: string[]) => void;
  let calls = 0;
  const c = createPageController(
    document,
    async (xs) => {
      calls++;
      if (calls === 1) return new Promise((r) => (resolve = r));
      return xs.map((x) => x.replace("汉", "漢"));
    },
    () => "https://example.com",
  );
  c.update(normalizeOfficialSettings({ version: 2, preset: "s2twp", mode: "jieba" }));
  const pending = c.manual(false);
  await Promise.resolve();
  await Promise.resolve();
  c.update(normalizeOfficialSettings({ version: 2, preset: "s2hk", mode: "jieba" }));
  resolve(["漢"]);
  await pending;
  expect(document.querySelector("p")!.textContent).toBe("汉字");
  expect(calls).toBe(1);
  c.dispose();
});
it("does not convert a later selection while the requested selection waits in the queue", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = '<p id="a">汉甲</p><p id="b">汉乙</p>';
  let resolve!: (v: string[]) => void;
  let calls = 0;
  const c = createPageController(
    document,
    async (xs) => {
      if (++calls === 1) return new Promise((r) => (resolve = r));
      return xs.map((x) => x.replace("汉", "漢"));
    },
    () => "https://example.com",
  );
  c.update(normalizeOfficialSettings({ version: 2 }));
  const first = c.manual(false);
  await Promise.resolve();
  await Promise.resolve();
  const select = (id: string) => {
    const r = document.createRange();
    r.selectNodeContents(document.getElementById(id)!);
    const s = window.getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  };
  select("a");
  const queued = c.manual(true);
  select("b");
  resolve(["汉甲", "汉乙"]);
  await first;
  await queued;
  expect(document.getElementById("b")!.textContent).toBe("汉乙");
  expect(calls).toBe(1);
  c.dispose();
});

it.each(["init-failure", "no-op", "stale-result"])(
  "allows another mode after %s without any DOM write",
  async (scenario) => {
    document.head.innerHTML = "";
    document.body.innerHTML = scenario === "no-op" ? "<p>English</p>" : "<p>汉字</p>";
    let calls = 0,
      resolve!: (xs: string[]) => void;
    const c = createPageController(document, async (xs) => {
      calls++;
      if (calls === 1 && scenario === "init-failure") throw Error("Jieba init failed");
      if (calls === 1 && scenario === "stale-result")
        return new Promise((r) => {
          resolve = r;
        });
      return xs.map((x) => x.replaceAll("汉", "漢"));
    });
    const initial = normalizeOfficialSettings({ version: 2, preset: "s2twp", mode: "jieba" });
    try {
      c.update(initial);
      const first = c.manual(false);
      if (scenario === "stale-result") {
        await Promise.resolve();
        await Promise.resolve();
        document.querySelector("p")!.firstChild!.nodeValue = "汉新";
        resolve(["漢字"]);
      }
      await first;
      c.update({ ...initial, mode: "mmseg" });
      const retry = await c.manual(false);
      expect(retry.kind).toBe(scenario === "no-op" ? "no-op" : "success");
      expect(document.body.textContent).toBe(
        scenario === "no-op" ? "English" : scenario === "stale-result" ? "漢新" : "漢字",
      );
    } finally {
      c.dispose();
    }
  },
);
it("allows switching mode cleanly after an earlier batch wrote before a later failure", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = Array.from({ length: 1025 }, (_, i) => `<span>汉${i}</span>`).join("");
  let calls = 0;
  const c = createPageController(document, async (xs) => {
    if (++calls === 2) throw Error("later batch failed");
    return xs.map((x) => x.replaceAll("汉", "漢"));
  });
  const initial = normalizeOfficialSettings({ version: 3, preset: "s2twp", mode: "jieba" });
  try {
    c.update(initial);
    expect((await c.manual(false)).kind).toBe("internal-failure");
    expect(document.body.firstChild!.textContent).toBe("漢0");
    expect(document.body.lastChild!.textContent).toBe("汉1024");
    c.update({ ...initial, mode: "mmseg" });
    expect((await c.manual(false)).kind).toBe("success");
    expect(document.body.firstChild!.textContent).toBe("漢0");
    expect(document.body.lastChild!.textContent).toBe("漢1024");
    expect(calls).toBe(4);
  } finally {
    c.dispose();
  }
});

it.each(["auto", "manual"])("a stale %s failure cannot stop newer automatic settings", async (source) => {
  document.head.innerHTML = "";
  document.documentElement.lang = "zh";
  document.body.innerHTML = "<p>汉字</p>";
  let rejectFirst!: (error: Error) => void;
  const calls: string[] = [],
    errors: string[] = [];
  const c = createPageController(
    document,
    (texts, options) => {
      calls.push(options.mode);
      if (calls.length === 1)
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      return Promise.resolve(texts.map((text) => text.replaceAll("汉", "漢")));
    },
    () => "https://example.com",
    (message) => errors.push(message),
  );
  const initial = normalizeOfficialSettings({
    version: 2,
    sites: source === "auto" ? { "example.com": { preset: "s2twp", mode: "jieba" } } : {},
  });
  try {
    c.update(initial);
    const first = source === "manual" ? c.manual(false) : undefined;
    await vi.waitFor(() => expect(calls).toEqual(["jieba"]));
    c.update(normalizeOfficialSettings({ version: 2, sites: { "example.com": { preset: "s2twp", mode: "mmseg" } } }));
    rejectFirst(Error("obsolete Jieba failure"));
    await first;
    await vi.waitFor(() => expect(document.querySelector("p")!.textContent).toBe("漢字"));
    const added = document.createElement("p");
    added.textContent = "汉新";
    document.body.append(added);
    await vi.waitFor(() => expect(added.textContent).toBe("漢新"));
    expect(calls.slice(1)).toEqual(["mmseg", "mmseg"]);
    expect(errors).toEqual([]);
  } finally {
    c.dispose();
  }
});
it("batches independent automatically inserted roots without joining their text", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.lang = "zh";
  const requests: string[][] = [];
  const controller = createPageController(
    document,
    async (texts) => {
      requests.push(texts);
      return texts.map((text) => text.replaceAll("汉", "漢").replaceAll("简", "簡"));
    },
    () => "https://example.com",
  );
  try {
    controller.update(
      normalizeOfficialSettings({ version: 2, sites: { "example.com": { preset: "s2twp", mode: "jieba" } } }),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < 100; i++) {
      const p = document.createElement("p");
      p.textContent = "汉" + i;
      fragment.append(p);
    }
    document.body.append(fragment);
    await vi.waitFor(() => expect(document.body.lastChild!.textContent).toBe("漢99"));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toHaveLength(100);
    expect(requests[0]![0]).toBe("汉0");
  } finally {
    controller.dispose();
  }
});
it("retains nodes added while an automatic batch is in flight", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.lang = "zh";
  let finish!: () => void;
  let calls = 0;
  const controller = createPageController(
    document,
    async (texts) => {
      calls++;
      if (calls === 1)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      return texts.map((text) => text.replaceAll("汉", "漢"));
    },
    () => "https://example.com",
  );
  try {
    controller.update(
      normalizeOfficialSettings({ version: 2, sites: { "example.com": { preset: "s2twp", mode: "jieba" } } }),
    );
    document.body.innerHTML = "<p>汉甲</p>";
    await vi.waitFor(() => expect(calls).toBe(1));
    const added = document.createElement("p");
    added.textContent = "汉乙";
    document.body.append(added);
    finish();
    await vi.waitFor(() => expect(added.textContent).toBe("漢乙"));
    expect(document.body.textContent).toBe("漢甲漢乙");
    expect(calls).toBe(2);
  } finally {
    controller.dispose();
  }
});
it("deduplicates child roots when an ancestor is queued later and handles 5000 overlapping dynamic roots", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.lang = "zh";
  const requests: string[][] = [];
  const controller = createPageController(
    document,
    async (texts) => {
      requests.push(texts);
      return texts.map((text) => text.replaceAll("汉", "漢").replaceAll("简", "簡"));
    },
    () => "https://example.com",
  );
  try {
    controller.update(
      normalizeOfficialSettings({ version: 3, sites: { "example.com": { preset: "s2twp", mode: "jieba" } } }),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));

    // Nested child inserted first, then parent container inserted via inner replacement in same turn.
    const parent = document.createElement("div");
    const child = document.createElement("span");
    child.textContent = "汉子";
    parent.append(child);
    document.body.append(child);
    parent.append(child);
    document.body.append(parent);
    await vi.waitFor(() => expect(child.textContent).toBe("漢子"));
    expect(requests.flat()).toEqual(["汉子"]);

    // Verify 5000 overlapping child-before-parent dynamic roots deduplicate and convert once.
    requests.length = 0;
    const childFrag = document.createDocumentFragment();
    const wrapFrag = document.createDocumentFragment();
    const pairs: Array<{ wrap: HTMLDivElement; child: HTMLSpanElement; extra: HTMLElement }> = [];
    for (let i = 0; i < 2500; i++) {
      const child = document.createElement("span");
      child.textContent = `汉${i}`;
      childFrag.append(child);
      const wrap = document.createElement("div");
      const extra = document.createElement("b");
      extra.textContent = `简${i}`;
      pairs.push({ wrap, child, extra });
    }
    document.body.append(childFrag);
    await Promise.resolve();
    for (const pair of pairs) {
      pair.wrap.append(pair.child, pair.extra);
      wrapFrag.append(pair.wrap);
    }
    document.body.append(wrapFrag);
    await vi.waitFor(() => expect(pairs[2499]!.extra.textContent).toBe("簡2499"), { timeout: 5000 });
    expect(pairs[2499]!.child.textContent).toBe("漢2499");
    expect(requests.flat()).toHaveLength(5000);
  } finally {
    controller.dispose();
  }
});
it("preserves exact reload-free output when conversion length expands and shrinks across configs", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = "<p id='full'>互联网</p><p id='sel'>前内存後</p>";
  const fullNode = document.getElementById("full")!.firstChild as Text;
  const selNode = document.getElementById("sel")!.firstChild as Text;
  const converter = createDocumentConverter(async (texts, options) =>
    texts.map((text) => {
      if (options.preset === "s2twp") return text.replace("互联网", "網際網路").replace("内存", "記憶體");
      if (options.preset === "s2t") return text.replace("互联网", "互聯網").replace("内存", "內存");
      return text;
    }),
  );

  // Full node expands from 3 chars -> 4 chars, then switches cleanly back to 3 chars without splicing trailing chars.
  expect(await converter.convert(document.getElementById("full")!, { preset: "s2twp", mode: "jieba" })).toBe(1);
  expect(fullNode.data).toBe("網際網路");
  expect(converter.hasConverted(fullNode, { preset: "s2twp", mode: "jieba" })).toBe(true);
  expect(await converter.convert(document.getElementById("full")!, { preset: "s2t", mode: "mmseg" })).toBe(1);
  expect(fullNode.data).toBe("互聯網");
  expect(converter.hasConverted(fullNode, { preset: "s2t", mode: "mmseg" })).toBe(true);

  // Partial selection that expands length (2 -> 3) still allows subsequent full-node conversion of original substring.
  const range = document.createRange();
  range.setStart(selNode, 1);
  range.setEnd(selNode, 3);
  const sel = globalThis.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  expect(await converter.selection(sel, { preset: "s2twp", mode: "jieba" })).toBe(1);
  expect(selNode.data).toBe("前記憶體後");
  expect(await converter.convert(document.getElementById("sel")!, { preset: "s2t", mode: "mmseg" })).toBe(1);
  expect(selNode.data).toBe("前內存後");
});
it("does not flag reload-required for unmodified oversized nodes and preserves originals across full-node selection", async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = `<p id="small">软件</p><p id="huge-noop">${"字".repeat(262145)}</p><p id="sel-full">软件</p>`;
  const converter = createDocumentConverter(async (texts, options) =>
    texts.map((text) => {
      if (text.length > 262144) return text;
      if (options.preset === "s2twp") return text.replaceAll("软件", "軟體");
      if (options.preset === "s2t") return text.replaceAll("软件", "軟件");
      return text;
    }),
  );

  // Unmodified oversized node plus a small converted node must allow reload-free config switching.
  expect(await converter.convert(document.body, { preset: "s2twp", mode: "mmseg" })).toBe(2);
  expect(converter.reloadRequired({ preset: "s2t", mode: "mmseg" })).toBe(false);

  // Full-node selection on an already-converted node must not overwrite captured original ("软件").
  const selNode = document.getElementById("sel-full")!.firstChild as Text;
  const range = document.createRange();
  range.selectNodeContents(selNode);
  const sel = globalThis.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  expect(await converter.selection(sel, { preset: "s2twp", mode: "mmseg" })).toBe(0);

  expect(await converter.convert(document.getElementById("sel-full")!, { preset: "s2t", mode: "mmseg" })).toBe(1);
  expect(selNode.data).toBe("軟件");
});
