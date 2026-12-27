import { describe, expect, it, vi } from "vitest";
import { convertActiveTab } from "../src/application/official/tab-conversion.js";
import { PlatformError, type ActiveTab } from "../src/platform/types.js";
import { createFakePlatform } from "./helpers/fakes.js";

describe("convertActiveTab", () => {
  it("injects once and retries when the content script is missing", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"))
      .mockResolvedValueOnce({ kind: "success", count: 3, time: 12 });
    const inject = vi.fn().mockResolvedValue(undefined);
    const platform = createFakePlatform({
      tabs: {
        getActive: vi.fn().mockResolvedValue({ id: 11, url: "https://example.com" }),
        send,
      },
      scripting: { injectContentScript: inject },
    });

    const result = await convertActiveTab(platform);

    expect(inject).toHaveBeenCalledOnce();
    expect(inject).toHaveBeenCalledWith(11, { frameIds: [0] });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, 11, { type: "convert-page" }, { frameId: 0 });
    expect(send).toHaveBeenNthCalledWith(2, 11, { type: "convert-page" }, { frameId: 0 });
    expect(result).toEqual({ kind: "success", count: 3, time: 12 });
  });

  it("fans out across multiple HTTP frames, injects only missing frames, and sums converted counts", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ kind: "success", count: 4, time: 10 })
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"))
      .mockResolvedValueOnce({ kind: "success", count: 5, time: 15 });
    const inject = vi.fn().mockResolvedValue(undefined);
    const listHttpFrameIds = vi.fn().mockResolvedValue([0, 12]);
    const platform = createFakePlatform({
      tabs: {
        getActive: vi.fn().mockResolvedValue({ id: 21, url: "https://example.com" }),
        send,
      },
      scripting: { listHttpFrameIds, injectContentScript: inject },
    });

    const result = await convertActiveTab(platform);

    expect(listHttpFrameIds).toHaveBeenCalledWith(21);
    expect(inject).toHaveBeenCalledOnce();
    expect(inject).toHaveBeenCalledWith(21, { frameIds: [12] });
    expect(send).toHaveBeenCalledWith(21, { type: "convert-page" }, { frameId: 0 });
    expect(send).toHaveBeenCalledWith(21, { type: "convert-page" }, { frameId: 12 });
    expect(result).toEqual({ kind: "success", count: 9, time: 15 });
  });

  it("keeps top-frame success even if a sandboxed iframe refuses injection", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ kind: "success", count: 6, time: 12 })
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"));
    const inject = vi.fn().mockRejectedValue(new PlatformError("permission-denied", "sandboxed frame"));
    const platform = createFakePlatform({
      tabs: {
        getActive: vi.fn().mockResolvedValue({ id: 22, url: "https://example.com" }),
        send,
      },
      scripting: { listHttpFrameIds: vi.fn().mockResolvedValue([0, 99]), injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "success", count: 6, time: 12 });
  });

  it("prioritizes top-frame reload-required over subframe success", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ kind: "reload-required" })
      .mockResolvedValueOnce({ kind: "success", count: 2, time: 8 });
    const platform = createFakePlatform({
      tabs: {
        getActive: vi.fn().mockResolvedValue({ id: 23, url: "https://example.com" }),
        send,
      },
      scripting: { listHttpFrameIds: vi.fn().mockResolvedValue([0, 12]), injectContentScript: vi.fn() },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "reload-required" });
  });

  it("isolates a failing frame during batched missing-frame injection so top frame still converts", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"))
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"))
      .mockResolvedValueOnce({ kind: "success", count: 7, time: 11 });
    const inject = vi
      .fn()
      .mockRejectedValueOnce(new PlatformError("request-failed", "Frame 99 closed"))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new PlatformError("request-failed", "Frame 99 closed"));
    const platform = createFakePlatform({
      tabs: {
        getActive: vi.fn().mockResolvedValue({ id: 24, url: "https://example.com" }),
        send,
      },
      scripting: { listHttpFrameIds: vi.fn().mockResolvedValue([0, 99]), injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "success", count: 7, time: 11 });
    expect(inject).toHaveBeenNthCalledWith(1, 24, { frameIds: [0, 99] });
    expect(inject).toHaveBeenNthCalledWith(2, 24, { frameIds: [0] });
    expect(inject).toHaveBeenNthCalledWith(3, 24, { frameIds: [99] });
  });

  it("returns no-active-tab without messaging or injection", async () => {
    const getActive = vi.fn().mockResolvedValue(undefined);
    const send = vi.fn();
    const inject = vi.fn();
    const platform = createFakePlatform({ tabs: { getActive, send }, scripting: { injectContentScript: inject } });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "no-active-tab" });
    expect(send).not.toHaveBeenCalled();
    expect(inject).not.toHaveBeenCalled();
  });

  it("returns unsupported-scheme without messaging or injection", async () => {
    const send = vi.fn();
    const inject = vi.fn();
    const platform = createFakePlatform({
      tabs: {
        getActive: vi.fn().mockResolvedValue({ id: 7, url: "chrome://settings" }),
        send,
      },
      scripting: { injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "unsupported-scheme" });
    expect(send).not.toHaveBeenCalled();
    expect(inject).not.toHaveBeenCalled();
  });

  it("returns no-active-tab for a non-finite tab ID", async () => {
    const getActive = vi.fn().mockResolvedValue({ id: Number.NaN } as ActiveTab);
    const send = vi.fn();
    const inject = vi.fn();
    const platform = createFakePlatform({ tabs: { getActive, send }, scripting: { injectContentScript: inject } });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "no-active-tab" });
    expect(send).not.toHaveBeenCalled();
    expect(inject).not.toHaveBeenCalled();
  });

  it("returns unsupported-capability when the active tab URL is unavailable", async () => {
    const getActive = vi.fn().mockResolvedValue({ id: 7 } as ActiveTab);
    const send = vi.fn();
    const inject = vi.fn();
    const platform = createFakePlatform({ tabs: { getActive, send }, scripting: { injectContentScript: inject } });

    await expect(convertActiveTab(platform)).resolves.toEqual({
      kind: "unavailable",
      reason: "unsupported-capability",
    });
    expect(send).not.toHaveBeenCalled();
    expect(inject).not.toHaveBeenCalled();
  });

  it("maps injection permission failures to injection-denied", async () => {
    const send = vi.fn().mockRejectedValue(new PlatformError("no-receiver", "Receiving end does not exist"));
    const inject = vi.fn().mockRejectedValue(new PlatformError("permission-denied", "Page access denied"));
    const platform = createFakePlatform({
      tabs: { getActive: vi.fn().mockResolvedValue({ id: 8, url: "https://example.com" }), send },
      scripting: { injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "injection-denied" });
    expect(send).toHaveBeenCalledOnce();
    expect(inject).toHaveBeenCalledOnce();
  });

  it("maps unsupported scripting to unsupported-capability", async () => {
    const send = vi.fn().mockRejectedValue(new PlatformError("no-receiver", "Receiving end does not exist"));
    const inject = vi.fn().mockRejectedValue(new PlatformError("unsupported-capability", "Injection unavailable"));
    const platform = createFakePlatform({
      tabs: { getActive: vi.fn().mockResolvedValue({ id: 9, url: "https://example.com" }), send },
      scripting: { injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({
      kind: "unavailable",
      reason: "unsupported-capability",
    });
  });

  it("maps unexpected injection failures to protected-page", async () => {
    const send = vi.fn().mockRejectedValue(new PlatformError("no-receiver", "Receiving end does not exist"));
    const inject = vi.fn().mockRejectedValue(new PlatformError("request-failed", "execution failed"));
    const platform = createFakePlatform({
      tabs: { getActive: vi.fn().mockResolvedValue({ id: 12, url: "https://example.com" }), send },
      scripting: { injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "protected-page" });
  });

  it("maps protected-page send failures without retrying", async () => {
    const send = vi.fn().mockRejectedValue(new PlatformError("request-failed", "Cannot access contents of the page"));
    const inject = vi.fn();
    const platform = createFakePlatform({
      tabs: { getActive: vi.fn().mockResolvedValue({ id: 10, url: "https://example.com" }), send },
      scripting: { injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "protected-page" });
    expect(send).toHaveBeenCalledOnce();
    expect(inject).not.toHaveBeenCalled();
  });

  it("maps a failed retry to protected-page after one injection", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"))
      .mockRejectedValueOnce(new PlatformError("no-receiver", "Receiving end does not exist"));
    const inject = vi.fn().mockResolvedValue(undefined);
    const platform = createFakePlatform({
      tabs: { getActive: vi.fn().mockResolvedValue({ id: 11, url: "https://example.com" }), send },
      scripting: { injectContentScript: inject },
    });

    await expect(convertActiveTab(platform)).resolves.toEqual({ kind: "unavailable", reason: "protected-page" });
    expect(inject).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
  });
});
