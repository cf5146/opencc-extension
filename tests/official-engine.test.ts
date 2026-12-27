import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  getURL: vi.fn((p: string) => "chrome-extension://id" + p),
  getContexts: vi.fn(),
  createDocument: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      getURL: fake.getURL,
      getContexts: fake.getContexts,
      sendMessage: fake.sendMessage,
    },
    offscreen: {
      createDocument: fake.createDocument,
    },
  },
}));

describe("runEngine Chromium offscreen fast-path", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    delete (globalThis as { Worker?: unknown }).Worker;
  });

  it("calls getContexts once on cold start, skips it on hot batches, and recovers if offscreen closes", async () => {
    fake.getContexts.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    fake.createDocument.mockResolvedValue(undefined);
    fake.sendMessage
      .mockResolvedValueOnce({ texts: ["漢1"] })
      .mockResolvedValueOnce({ texts: ["漢2"] })
      .mockRejectedValueOnce(new Error("Could not establish connection. Receiving end does not exist."))
      .mockResolvedValueOnce({ texts: ["漢3"] });

    const { runEngine } = await import("../src/application/official/engine.js");

    expect(await runEngine("s2twp", ["汉1"])).toEqual(["漢1"]);
    expect(fake.getContexts).toHaveBeenCalledTimes(1);
    expect(fake.createDocument).toHaveBeenCalledTimes(1);

    // Hot subsequent batch bypasses getContexts completely.
    expect(await runEngine("s2twp", ["汉2"])).toEqual(["漢2"]);
    expect(fake.getContexts).toHaveBeenCalledTimes(1);

    // If offscreen document was closed by the browser, recovers via getContexts + createDocument and retries once.
    expect(await runEngine("s2twp", ["汉3"])).toEqual(["漢3"]);
    expect(fake.getContexts).toHaveBeenCalledTimes(2);
    expect(fake.createDocument).toHaveBeenCalledTimes(2);
  });
});
