import { PlatformError, type ActiveTab, type ExtensionPlatform } from "../../platform/types.js";
import type { ConversionResponse } from "../../runtime/messages.js";
import { supportsContentScriptUrl } from "./hostname.js";

const convertPageMessage = { type: "convert-page" } as const;

function hasUsableTabId(tab: Awaited<ReturnType<ExtensionPlatform["tabs"]["getActive"]>>): tab is ActiveTab {
  return tab !== undefined && Number.isFinite(tab.id);
}

function unavailable(
  reason: "no-active-tab" | "unsupported-scheme" | "injection-denied" | "protected-page" | "unsupported-capability",
): ConversionResponse {
  return { kind: "unavailable", reason };
}

function mapInjectionFailure(error: unknown): ConversionResponse {
  if (error instanceof PlatformError) {
    if (error.code === "permission-denied") return unavailable("injection-denied");
    if (error.code === "unsupported-capability") return unavailable("unsupported-capability");
  }
  return unavailable("protected-page");
}

async function discoverFrameIds(platform: ExtensionPlatform, tabId: number): Promise<number[] | ConversionResponse> {
  try {
    const discovered = await platform.scripting.listHttpFrameIds(tabId);
    return discovered.length > 0 ? discovered : [0];
  } catch (error) {
    if (error instanceof PlatformError && error.code === "permission-denied") {
      return unavailable("injection-denied");
    }
    return [0];
  }
}

interface FrameResult {
  frameId: number;
  response: ConversionResponse;
}

function aggregateFrameResults(results: FrameResult[], failures: ConversionResponse[]): ConversionResponse {
  const topFrame = results.find((entry) => entry.frameId === 0)?.response;
  if (topFrame && (topFrame.kind === "reload-required" || topFrame.kind === "internal-failure")) {
    return topFrame;
  }

  let converted = 0;
  let maxSuccessTime = 0;
  let maxNoOpTime = 0;
  let sawNoOp = false;

  for (const { response } of results) {
    if (response.kind === "success") {
      converted += response.count;
      maxSuccessTime = Math.max(maxSuccessTime, response.time);
    } else if (response.kind === "no-op") {
      sawNoOp = true;
      maxNoOpTime = Math.max(maxNoOpTime, response.time);
    }
  }

  if (converted > 0) return { kind: "success", count: converted, time: maxSuccessTime };
  const reloadRequired = results.find((entry) => entry.response.kind === "reload-required")?.response;
  if (reloadRequired) return reloadRequired;
  const internalFailure = results.find((entry) => entry.response.kind === "internal-failure")?.response;
  if (internalFailure) return internalFailure;
  if (sawNoOp) return { kind: "no-op", count: 0, time: maxNoOpTime };
  return failures[0] ?? { kind: "no-op", count: 0, time: 0 };
}

export async function convertActiveTab(platform: ExtensionPlatform): Promise<ConversionResponse> {
  let tab: Awaited<ReturnType<ExtensionPlatform["tabs"]["getActive"]>>;
  try {
    tab = await platform.tabs.getActive();
  } catch {
    return { kind: "internal-failure" };
  }

  if (!hasUsableTabId(tab)) return unavailable("no-active-tab");
  if (typeof tab.url !== "string" || tab.url.length === 0) return unavailable("unsupported-capability");
  if (!supportsContentScriptUrl(tab.url)) {
    return unavailable("unsupported-scheme");
  }

  const discovered = await discoverFrameIds(platform, tab.id);
  if (!Array.isArray(discovered)) return discovered;

  const results: FrameResult[] = [];
  const failures: ConversionResponse[] = [];
  const missingFrameIds: number[] = [];

  await Promise.all(
    discovered.map(async (frameId) => {
      try {
        results.push({ frameId, response: await platform.tabs.send(tab.id, convertPageMessage, { frameId }) });
      } catch (error) {
        if (error instanceof PlatformError && error.code === "no-receiver") {
          missingFrameIds.push(frameId);
        } else {
          failures.push(unavailable("protected-page"));
        }
      }
    }),
  );

  if (missingFrameIds.length > 0) {
    missingFrameIds.sort((left, right) => left - right);
    const sendAfterInject = async (frameIds: number[]) => {
      await Promise.all(
        frameIds.map(async (frameId) => {
          try {
            results.push({ frameId, response: await platform.tabs.send(tab.id, convertPageMessage, { frameId }) });
          } catch {
            failures.push(unavailable("protected-page"));
          }
        }),
      );
    };

    try {
      await platform.scripting.injectContentScript(tab.id, { frameIds: missingFrameIds });
      await sendAfterInject(missingFrameIds);
    } catch (error) {
      const mapped = mapInjectionFailure(error);
      if (missingFrameIds.length > 1 && mapped.kind === "unavailable" && mapped.reason === "protected-page") {
        // Isolate a single inaccessible/sandboxed subframe so top frame 0 still converts.
        await Promise.all(
          missingFrameIds.map(async (frameId) => {
            try {
              await platform.scripting.injectContentScript(tab.id, { frameIds: [frameId] });
              results.push({ frameId, response: await platform.tabs.send(tab.id, convertPageMessage, { frameId }) });
            } catch (frameError) {
              failures.push(mapInjectionFailure(frameError));
            }
          }),
        );
      } else {
        failures.push(mapped);
      }
    }
  }

  return aggregateFrameResults(results, failures);
}
