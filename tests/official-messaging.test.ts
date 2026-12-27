import { beforeEach, it, expect, vi } from "vitest";
const fake = vi.hoisted(() => ({
  addListener: vi.fn(),
  removeListener: vi.fn(),
  set: vi.fn(),
  runEngine: vi.fn(),
  convertTexts: vi.fn(),
  loadSettings: vi.fn(),
  convertActiveTab: vi.fn(),
  platform: {
    contextMenus: { ensureSelectionMenu: vi.fn(async () => {}), subscribe: vi.fn() },
    tabs: { send: vi.fn(async () => ({ kind: "no-op", count: 0, time: 0 })) },
    scripting: { injectContentScript: vi.fn(async () => {}) },
  },
}));
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      getURL: (p: string) => "chrome-extension://test" + p,
      onMessage: { addListener: fake.addListener, removeListener: fake.removeListener },
    },
    storage: { local: { set: fake.set } },
  },
}));
vi.mock("wxt/utils/define-content-script", () => ({ defineContentScript: (options: unknown) => options }));
vi.mock("../src/platform/browser-platform.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/platform/browser-platform.js")>();
  return {
    ...actual,
    createBrowserPlatform: () => fake.platform,
  };
});
vi.mock("../src/application/official/tab-conversion.js", () => ({ convertActiveTab: fake.convertActiveTab }));
vi.mock("../src/application/official/engine.js", () => ({
  runEngine: fake.runEngine,
  convertTexts: fake.convertTexts,
}));
vi.mock("../src/application/official/store.js", () => ({
  loadSettings: fake.loadSettings,
  subscribeSettings: () => () => {},
}));
import { startOfficialBackground } from "../src/application/official/background.js";
import content from "../entrypoints/content.js";
beforeEach(() => {
  vi.clearAllMocks();
  document.head.innerHTML = "";
  document.body.innerHTML = "<p>汉字</p>";
  fake.loadSettings.mockImplementation(async () => ({
    version: 3,
    preset: "s2twp",
    mode: "jieba",
    sites: {},
  }));
  fake.runEngine.mockResolvedValue(["漢字"]);
  fake.convertTexts.mockResolvedValue(["漢字"]);
  fake.convertActiveTab.mockResolvedValue({ kind: "success", count: 1 });
  fake.set.mockResolvedValue(undefined);
});
it.each([
  [{ type: "official-convert", config: "s2twp_jieba", texts: ["汉字"] }, { texts: ["漢字"] }],
  [
    { type: "official-settings", action: "defaults", options: { preset: "s2hk", mode: "mmseg" } },
    { settings: { version: 3, preset: "s2hk", mode: "mmseg", sites: {} } },
  ],
  [{ type: "convert-active-tab" }, { kind: "success", count: 1 }],
])("background keeps a callback-only channel open for %j", async (message, expected) => {
  startOfficialBackground();
  const listener = fake.addListener.mock.calls[0]![0],
    respond = vi.fn();
  expect(listener(message, { url: "chrome-extension://test/popup.html" }, respond)).toBe(true);
  await vi.waitFor(() => expect(respond).toHaveBeenCalledExactlyOnceWith(expected));
});
it("background returns engine failures through the callback", async () => {
  fake.runEngine.mockRejectedValueOnce(Error("init failed"));
  startOfficialBackground();
  const respond = vi.fn();
  expect(
    fake.addListener.mock.calls[0]![0](
      { type: "official-convert", config: "s2twp_jieba", texts: ["汉字"] },
      {},
      respond,
    ),
  ).toBe(true);
  await vi.waitFor(() => expect(respond).toHaveBeenCalledExactlyOnceWith({ error: "init failed" }));
});
it("background leaves offscreen and unrelated messages unanswered", () => {
  startOfficialBackground();
  const listener = fake.addListener.mock.calls[0]![0],
    respond = vi.fn();
  expect(listener({ target: "opencc-offscreen" }, {}, respond)).toBe(false);
  expect(listener({ type: "unrelated" }, {}, respond)).toBe(false);
  expect(respond).not.toHaveBeenCalled();
});
it("background rejects obsolete dismiss settings actions", async () => {
  startOfficialBackground();
  const listener = fake.addListener.mock.calls[0]![0],
    respond = vi.fn();
  expect(
    listener({ type: "official-settings", action: "dismiss" }, { url: "chrome-extension://test/popup.html" }, respond),
  ).toBe(true);
  await vi.waitFor(() => expect(respond).toHaveBeenCalledExactlyOnceWith({ error: "未知的設定要求。" }));
});
it("background targets context-menu selection to exact frameId and retries once after fallback inject", async () => {
  const { PlatformError } = await import("../src/platform/types.js");
  let menuHandler!: (info: { menuItemId: string | number; tabId?: number; frameId?: number }) => void;
  fake.platform.contextMenus.subscribe.mockImplementation((fn: typeof menuHandler) => {
    menuHandler = fn;
    return () => {};
  });
  fake.platform.tabs.send
    .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"))
    .mockResolvedValueOnce({ kind: "success", count: 1, time: 1 });
  startOfficialBackground();
  menuHandler({ menuItemId: "convert-selection", tabId: 7, frameId: 14 });
  await vi.waitFor(() => expect(fake.platform.tabs.send).toHaveBeenCalledTimes(2));
  expect(fake.platform.scripting.injectContentScript).toHaveBeenCalledWith(7, { frameIds: [14] });
  expect(fake.platform.tabs.send).toHaveBeenNthCalledWith(1, 7, { type: "convert-selection" }, { frameId: 14 });
  expect(fake.platform.tabs.send).toHaveBeenNthCalledWith(2, 7, { type: "convert-selection" }, { frameId: 14 });
});
it("content returns page results through a callback-only channel and ignores unrelated messages", async () => {
  let cleanup = () => {};
  content.main!({
    onInvalidated: (fn: () => void) => {
      cleanup = fn;
    },
  } as never);
  try {
    const listener = fake.addListener.mock.calls[0]![0],
      respond = vi.fn();
    expect(listener({ type: "unrelated" }, {}, respond)).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(listener({ type: "convert-page" }, {}, respond)).toBe(true);
    await vi.waitFor(() =>
      expect(respond).toHaveBeenCalledWith(expect.objectContaining({ kind: "success", count: 1 })),
    );
    expect(document.querySelector("p")!.textContent).toBe("漢字");
  } finally {
    cleanup();
  }
});
it("accepts a bounded larger batch and rejects an oversized request", async () => {
  fake.runEngine.mockImplementation(async (_config: string, texts: string[]) => texts.map((text) => text + "!"));
  startOfficialBackground();
  const listener = fake.addListener.mock.calls[0]![0];
  for (const length of [1024, 1025]) {
    const respond = vi.fn();
    listener({ type: "official-convert", config: "s2twp", texts: Array(length).fill("汉") }, {}, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledOnce());
    expect(respond.mock.calls[0]![0]).toEqual(
      length === 1024 ? { texts: Array(length).fill("汉!") } : { error: "無效的轉換要求。" },
    );
  }
});
