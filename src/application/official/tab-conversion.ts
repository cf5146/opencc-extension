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

  try {
    return await platform.tabs.send(tab.id, convertPageMessage);
  } catch (error) {
    if (!(error instanceof PlatformError) || error.code !== "no-receiver") {
      return unavailable("protected-page");
    }
  }

  try {
    await platform.scripting.injectContentScript(tab.id);
  } catch (error) {
    return mapInjectionFailure(error);
  }

  try {
    return await platform.tabs.send(tab.id, convertPageMessage);
  } catch {
    return unavailable("protected-page");
  }
}
