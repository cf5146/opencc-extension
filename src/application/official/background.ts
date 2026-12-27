import { MAX_BATCH_TEXTS } from "./protocol.js";
import { browser } from "wxt/browser";
import { createBrowserPlatform, isOwnExtensionPage } from "../../platform/browser-platform.js";
import { PlatformError } from "../../platform/types.js";
import { convertActiveTab } from "./tab-conversion.js";
import { loadSettings } from "./store.js";
import { SETTINGS_KEY, isRecord, isOptions, normalizeSiteHostname, type OfficialSettings } from "./settings.js";
import { runEngine } from "./engine.js";

function settingsHostname(value: unknown) {
  const host = typeof value === "string" ? normalizeSiteHostname(value) : undefined;
  if (!host) throw new Error("無效的網站名稱。");
  return host;
}

function applySettingsChange(settings: OfficialSettings, message: Record<string, unknown>) {
  if (message.action === "defaults") {
    if (!isOptions(message.options)) throw new Error("無效的官方設定。");
    settings.preset = message.options.preset;
    settings.mode = message.options.mode;
    if (message.hostname !== undefined) {
      const host = settingsHostname(message.hostname);
      settings.sites[host] = { preset: settings.preset, mode: settings.mode };
    }
  } else if (message.action === "site") {
    const host = settingsHostname(message.hostname);
    if (message.options === null) delete settings.sites[host];
    else if (isOptions(message.options))
      settings.sites[host] = { preset: message.options.preset, mode: message.options.mode };
    else throw new Error("無效的網站設定。");
  } else throw new Error("未知的設定要求。");
}

function isValidConversionConfig(cfg: unknown): boolean {
  if (typeof cfg !== "string") return false;
  const jieba = cfg.endsWith("_jieba");
  const preset = jieba ? cfg.slice(0, -"_jieba".length) : cfg;
  return isOptions({ preset, mode: jieba ? "jieba" : "mmseg" });
}

export function startOfficialBackground() {
  const platform = createBrowserPlatform();
  let writes: Promise<unknown> = Promise.resolve();
  void platform.contextMenus.ensureSelectionMenu().catch(() => {});
  platform.contextMenus.subscribe((info) => {
    if (info.menuItemId !== "convert-selection" || info.tabId === undefined) return;
    const tabId = info.tabId;
    const sendOptions = typeof info.frameId === "number" ? { frameId: info.frameId } : undefined;
    void platform.tabs.send(tabId, { type: "convert-selection" }, sendOptions).catch(async (error) => {
      if (!(error instanceof PlatformError) || error.code !== "no-receiver") return;
      try {
        await platform.scripting.injectContentScript(
          tabId,
          sendOptions?.frameId !== undefined ? { frameIds: [sendOptions.frameId] } : undefined,
        );
        await platform.tabs.send(tabId, { type: "convert-selection" }, sendOptions);
      } catch {
        /* Ignore protected or closed frame failures for context-menu selection triggers. */
      }
    });
  });
  const handleMessage = (message: unknown, sender: { url?: string; tab?: { id?: number } }) => {
    if (!isRecord(message) || message.target === "opencc-offscreen") return false;
    if (message.type === "convert-active-tab") return convertActiveTab(platform);
    if (message.type === "official-convert") {
      if (
        !isValidConversionConfig(message.config) ||
        !Array.isArray(message.texts) ||
        message.texts.length > MAX_BATCH_TEXTS ||
        message.texts.some((v) => typeof v !== "string")
      )
        return Promise.resolve({ error: "無效的轉換要求。" });
      return runEngine(message.config as string, message.texts as string[]).then(
        (texts) => ({ texts }),
        (e) => ({ error: e instanceof Error ? e.message : "轉換失敗；原文保留。" }),
      );
    }
    if (message.type !== "official-settings") return false;
    if (!isOwnExtensionPage(browser, sender.url)) return Promise.resolve({ error: "只有擴充功能設定頁可修改設定。" });
    const job = writes
      .catch(() => {})
      .then(async () => {
        const settings = await loadSettings();
        applySettingsChange(settings, message);
        await browser.storage.local.set({ [SETTINGS_KEY]: settings });
        return { settings };
      });
    writes = job;
    return job.catch((e) => ({ error: e.message }));
  };
  browser.runtime.onMessage.addListener(
    (message: unknown, sender: { url?: string; tab?: { id?: number } }, sendResponse: (response: unknown) => void) => {
      const response = handleMessage(message, sender);
      if (response === false) return false;
      // Callback responses also work on Chromium versions without Promise listeners.
      void response.then(sendResponse, (e) =>
        sendResponse({ error: e instanceof Error ? e.message : "轉換失敗；原文保留。" }),
      );
      return true;
    },
  );
}
