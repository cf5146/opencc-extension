import { describe, it, expect } from "vitest";
import { normalizeOfficialSettings, effectiveOptions, isOptions } from "../src/application/official/settings.js";
import { ALL_PRESETS, BUNDLED_PRESETS, JIEBA_PRESETS, supportsJieba } from "../src/application/official/presets.js";
import { createDocumentConverter } from "../src/application/official/document-converter.js";
describe("official settings", () => {
  it("defaults to v3 s2twp Jieba and does not inherit global/regex auto", () => {
    const s = normalizeOfficialSettings({ auto: true, siteRules: { "example.com": "always" }, whitelist: [".*"] });
    expect(s.version).toBe(3);
    expect(s.preset).toBe("s2twp");
    expect(s.mode).toBe("jieba");
    expect("migrationNotice" in s).toBe(false);
    expect(effectiveOptions(s, "https://example.com")).toBeUndefined();
  });
  it("seamlessly migrates v2 settings to v3 without keeping migrationNotice", () => {
    const s = normalizeOfficialSettings({
      version: 2,
      preset: "s2t",
      mode: "mmseg",
      sites: { "EXAMPLE.com.": { preset: "s2hk", mode: "jieba" } },
      migrationNotice: true,
    });
    expect(s).toEqual({
      version: 3,
      preset: "s2t",
      mode: "mmseg",
      sites: { "example.com": { preset: "s2hk", mode: "jieba" } },
    });
    expect(effectiveOptions(s, "https://example.com/a")).toEqual({ preset: "s2hk", mode: "jieba" });
    expect(effectiveOptions(s, "https://sub.example.com")).toBeUndefined();
  });
  it("defines all 11 presets and restricts Jieba to verified upstream OpenCC 1.4.2 configs", () => {
    expect(Object.keys(ALL_PRESETS)).toEqual([
      "s2t",
      "s2tw",
      "s2twp",
      "s2hk",
      "tw2sp",
      "t2s",
      "tw2s",
      "hk2s",
      "hk2sp",
      "t2tw",
      "t2hk",
    ]);
    expect(BUNDLED_PRESETS).toHaveLength(11);
    expect([...JIEBA_PRESETS].sort()).toEqual(["hk2sp", "s2hk", "s2t", "s2tw", "s2twp", "tw2sp"]);
    expect(supportsJieba("hk2sp")).toBe(true);
    expect(isOptions({ preset: "hk2sp", mode: "jieba" })).toBe(true);
    expect(supportsJieba("t2s")).toBe(false);
    expect(isOptions({ preset: "t2s", mode: "mmseg" })).toBe(true);
    expect(supportsJieba("tw2s")).toBe(false);
    expect(supportsJieba("hk2s")).toBe(false);
    expect(supportsJieba("t2tw")).toBe(false);
    expect(supportsJieba("t2hk")).toBe(false);
    expect(isOptions({ preset: "t2s" as never, mode: "jieba" })).toBe(false);
  });
  it("drops invalid imported configs and prototype host tricks", () => {
    const s = normalizeOfficialSettings({
      version: 3,
      preset: "evil",
      mode: "bad",
      sites: { bad: { preset: "evil", mode: "jieba" } },
    });
    expect(s.preset).toBe("s2twp");
    expect(effectiveOptions(s, "https://bad")).toBeUndefined();
  });
});
describe("async DOM conversion", () => {
  const options = { preset: "s2twp" as const, mode: "jieba" as const };
  it("does not overwrite a changed node while awaiting conversion", async () => {
    let resolve!: (v: string[]) => void;
    const c = createDocumentConverter(() => new Promise((r) => (resolve = r)));
    document.body.innerHTML = "<p>汉字</p>";
    const pending = c.convert(document.body, options);
    await Promise.resolve();
    document.querySelector("p")!.textContent = "新內容";
    resolve(["漢字"]);
    await pending;
    expect(document.body.textContent).toBe("新內容");
  });
  it("cancels stale results after settings change", async () => {
    let resolve!: (v: string[]) => void;
    const c = createDocumentConverter(() => new Promise((r) => (resolve = r)));
    document.body.innerHTML = "<p>汉字</p>";
    const pending = c.convert(document.body, options);
    await Promise.resolve();
    c.cancel();
    resolve(["漢字"]);
    await pending;
    expect(document.body.textContent).toBe("汉字");
  });
  it("retains originals on failure and skips editable/code/translate-no text", async () => {
    document.body.innerHTML =
      '<p>汉</p><pre>汉</pre><div contenteditable="true">汉</div><span translate="no">汉</span>';
    const c = createDocumentConverter(async () => {
      throw Error("engine unavailable");
    });
    await expect(c.convert(document.body, options)).rejects.toThrow("engine unavailable");
    expect(document.querySelector("p")!.textContent).toBe("汉");
  });
  it("keeps DOM boundaries and element identity when converting a selection", async () => {
    document.body.innerHTML = "<p>前汉<b>字</b>後</p>";
    const b = document.querySelector("b")!;
    const first = document.querySelector("p")!.firstChild!;
    const last = b.firstChild!;
    const range = document.createRange();
    range.setStart(first, 1);
    range.setEnd(last, 1);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    const seen: string[][] = [];
    const c = createDocumentConverter(async (texts) => {
      seen.push(texts);
      return texts.map((x) => x.replaceAll("汉", "漢"));
    });
    await c.selection(sel, options);
    expect(document.querySelector("b")).toBe(b);
    expect(document.body.textContent).toBe("前漢字後");
    expect(seen[0]).toEqual(["汉", "字"]);
  });
});
it("converts a selection spanning multiple batches without losing later selected nodes", async () => {
  document.body.innerHTML = Array.from(
    { length: 1030 },
    (_, i) => "<span>" + (i === 0 ? "前汉" : "汉") + "</span>",
  ).join("");
  const range = document.createRange();
  range.setStart(document.body.firstChild!.firstChild!, 1);
  range.setEnd(document.body.lastChild!.firstChild!, 1);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const c = createDocumentConverter(async (xs) => xs.map((x) => x.replaceAll("汉", "漢")));
  await c.selection(selection, { preset: "s2twp", mode: "jieba" });
  expect(document.body.textContent).toBe("前" + "漢".repeat(1030));
});
it.each(["move-out", "insert", "reorder"])(
  "discards a selection when its text membership changes by %s",
  async (mutation) => {
    document.body.innerHTML =
      '<p><span id="a">汉甲</span><span id="m">汉中</span><span id="n">汉新</span><span id="b">汉乙</span></p>';
    const parent = document.querySelector("p")!,
      first = document.getElementById("a")!,
      middle = document.getElementById("m")!,
      next = document.getElementById("n")!,
      last = document.getElementById("b")!;
    const range = document.createRange();
    range.setStart(first.firstChild!, 0);
    range.setEnd(last.firstChild!, 2);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    let complete!: () => void;
    const c = createDocumentConverter(
      (texts) =>
        new Promise((resolve) => {
          complete = () => resolve(texts.map((text) => text.replaceAll("汉", "漢")));
        }),
    );
    const pending = c.selection(selection, { preset: "s2twp", mode: "jieba" });
    if (mutation === "move-out") parent.append(middle);
    else if (mutation === "reorder") parent.insertBefore(next, middle);
    else {
      const inserted = document.createElement("span");
      inserted.textContent = "汉加";
      parent.insertBefore(inserted, last);
    }
    const before = parent.textContent;
    complete();
    expect(await pending).toBe(0);
    expect(parent.textContent).toBe(before);
  },
);
it("treats externally edited converted nodes as fresh originals and finishes partial selections on full-page re-convert", async () => {
  const seen: Array<{ config: string; texts: string[] }> = [];
  const c = createDocumentConverter(async (texts, opts) => {
    seen.push({ config: opts.preset, texts });
    return texts.map((t) =>
      opts.preset === "s2twp" ? t.replaceAll("软件", "軟體") : t.replaceAll("软件", "軟件").replaceAll("新", "NEW"),
    );
  });
  document.body.innerHTML = "<p>前软件後</p>";
  const p = document.querySelector("p")!;
  const textNode = p.firstChild as Text;
  const range = document.createRange();
  range.setStart(textNode, 1);
  range.setEnd(textNode, 3);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);

  expect(await c.selection(sel, { preset: "s2twp", mode: "jieba" })).toBe(1);
  expect(p.textContent).toBe("前軟體後");

  // Full conversion under s2hk must use the true original "前软件後", not "前軟體後".
  expect(await c.convert(document.body, { preset: "s2hk", mode: "jieba" })).toBe(1);
  expect(p.textContent).toBe("前軟件後");

  // External DOM edit resets the node's baseline to the mutated string.
  textNode.data = "新软件";
  expect(await c.convert(document.body, { preset: "s2hk", mode: "jieba" })).toBe(1);
  expect(p.textContent).toBe("NEW軟件");
  expect(seen).toEqual([
    { config: "s2twp", texts: ["软件"] },
    { config: "s2hk", texts: ["前软件後"] },
    { config: "s2hk", texts: ["新软件"] },
  ]);
});
it("tracks reloadRequired only after converting a node exceeding MAX_ORIGINAL_SNAPSHOT_CHARS", async () => {
  const c = createDocumentConverter(async (texts) => texts.map((t) => t.replaceAll("汉", "漢")));
  document.body.innerHTML = `<p>${"汉".repeat(100)}</p>`;
  await c.convert(document.body, { preset: "s2twp", mode: "jieba" });
  expect(c.reloadRequired({ preset: "s2hk", mode: "jieba" })).toBe(false);

  document.body.innerHTML = `<p>${"汉".repeat(262145)}</p>`;
  await c.convert(document.body, { preset: "s2twp", mode: "jieba" });
  expect(c.reloadRequired({ preset: "s2twp", mode: "jieba" })).toBe(false);
  expect(c.reloadRequired({ preset: "s2hk", mode: "jieba" })).toBe(true);
});
