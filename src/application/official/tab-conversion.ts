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

function aggregateFrameResults(responses: ConversionResponse[], failures: ConversionResponse[]): ConversionResponse {
  let converted = 0;
  let maxSuccessTime = 0;
  let maxNoOpTime = 0;
  let sawNoOp = false;

  for (const response of responses) {
    if (response.kind === "success") {
      converted += response.count;
      maxSuccessTime = Math.max(maxSuccessTime, response.time);
    } else if (response.kind === "no-op") {
      sawNoOp = true;
      maxNoOpTime = Math.max(maxNoOpTime, response.time);
    }
  }

  if (converted > 0) return { kind: "success", count: converted, time: maxSuccessTime };
  const reloadRequired = responses.find((r) => r.kind === "reload-required");
  if (reloadRequired) return reloadRequired;
  const internalFailure = responses.find((r) => r.kind === "internal-failure");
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

  const responses: ConversionResponse[] = [];
  const failures: ConversionResponse[] = [];
  const missingFrameIds: number[] = [];

  await Promise.all(
    discovered.map(async (frameId) => {
      try {
        responses.push(await platform.tabs.send(tab.id, convertPageMessage, { frameId }));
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
    try {
      await platform.scripting.injectContentScript(tab.id, { frameIds: missingFrameIds });
      await Promise.all(
        missingFrameIds.map(async (frameId) => {
          try {
            responses.push(await platform.tabs.send(tab.id, convertPageMessage, { frameId }));
          } catch {
            failures.push(unavailable("protected-page"));
          }
        }),
      );
    } catch (error) {
      failures.push(mapInjectionFailure(error));
    }
  }

  return aggregateFrameResults(responses, failures);
}
