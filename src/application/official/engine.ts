import { browser } from "wxt/browser";
import { isNoReceiverError } from "../../platform/browser-platform.js";
import type {
  OfficialConvertRequest,
  OfficialConvertResponse,
  OffscreenConvertRequest,
} from "../../runtime/messages.js";
import { configName, type ConversionOptions } from "./settings.js";

export async function convertTexts(texts: string[], options: ConversionOptions): Promise<string[]> {
  const request: OfficialConvertRequest = { type: "official-convert", config: configName(options), texts };
  const response = (await browser.runtime.sendMessage(request)) as OfficialConvertResponse | undefined;
  if (response && "error" in response) throw new Error(response.error);
  if (
    !response ||
    !("texts" in response) ||
    !Array.isArray(response.texts) ||
    response.texts.length !== texts.length ||
    response.texts.some((v: unknown) => typeof v !== "string")
  )
    throw new Error("轉換引擎回應無效；原文保留。");
  return response.texts;
}

interface Engine {
  convert(config: string, texts: string[]): Promise<string[]>;
}

let direct: Promise<Engine> | undefined;
let creating: Promise<void> | undefined;
let offscreenReady = false;

async function ensureOffscreen() {
  creating ??= (async () => {
    const contexts = await browser.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [browser.runtime.getURL("/opencc-offscreen.html")],
    });
    if (!contexts.length) {
      await browser.offscreen.createDocument({
        url: "opencc-offscreen.html",
        reasons: ["WORKERS"],
        justification: "Run the bundled official OpenCC engine outside the page and service worker.",
      });
    }
    offscreenReady = true;
  })().finally(() => {
    creating = undefined;
  });
  await creating;
}

export async function runEngine(config: string, texts: string[]): Promise<string[]> {
  if (typeof Worker !== "undefined") {
    direct ??= (async () => {
      const url = browser.runtime.getURL("/opencc/host.mjs");
      const mod = await import(/* @vite-ignore */ url);
      return mod.createWorkerEngine() as Engine;
    })();
    return (await direct).convert(config, texts);
  }
  if (!browser.offscreen) throw new Error("此瀏覽器無法建立離線轉換 Worker。");
  if (!offscreenReady) await ensureOffscreen();
  const request: OffscreenConvertRequest = { target: "opencc-offscreen", config, texts };
  const send = () => browser.runtime.sendMessage(request) as Promise<OfficialConvertResponse | undefined>;
  let r: OfficialConvertResponse | undefined;
  try {
    r = await send();
  } catch (error) {
    if (!isNoReceiverError(error)) throw error;
    offscreenReady = false;
    await ensureOffscreen();
    r = await send();
  }
  if (r && "error" in r) throw new Error(r.error);
  if (!r || !("texts" in r) || !Array.isArray(r.texts)) throw new Error("離線轉換 Worker 無回應。");
  return r.texts;
}
