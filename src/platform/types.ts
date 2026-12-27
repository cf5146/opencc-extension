import type { ContentRequest, ConversionResponse, RuntimeMessage, RuntimeResponse } from "../runtime/messages.js";

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

export interface StoragePort {
  get(defaults: Record<string, unknown>): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  subscribe(listener: (changes: Record<string, StorageChange>, areaName: string) => void): () => void;
}

export interface MessageSender {
  tabId?: number;
  url?: string;
  isExtensionPage?: boolean;
}

export type RuntimeMessageListener = (
  message: RuntimeMessage,
  sender: MessageSender,
) => Promise<RuntimeResponse | undefined>;

export interface RuntimePort {
  send<TResponse extends RuntimeResponse>(message: RuntimeMessage): Promise<TResponse>;
  subscribe(listener: RuntimeMessageListener): () => void;
}

export interface ActiveTab {
  id: number;
  url?: string;
}

export interface TabsSendOptions {
  frameId?: number;
}

export interface TabsPort {
  getActive(): Promise<ActiveTab | undefined>;
  send<TResponse extends ConversionResponse>(
    tabId: number,
    message: ContentRequest,
    options?: TabsSendOptions,
  ): Promise<TResponse>;
}

export interface InjectContentScriptOptions {
  frameIds?: number[];
  allFrames?: boolean;
}

export interface ScriptingPort {
  listHttpFrameIds(tabId: number): Promise<number[]>;
  injectContentScript(tabId: number, options?: InjectContentScriptOptions): Promise<void>;
}

export interface ContextMenuClickInfo {
  menuItemId: string | number;
  tabId?: number;
  frameId?: number;
}

export interface ContextMenusPort {
  ensureSelectionMenu(): Promise<void>;
  subscribe(listener: (info: ContextMenuClickInfo) => void): () => void;
}

export interface RuntimeManifest {
  version?: string;
  content_scripts?: Array<{ js?: string[] }>;
}

export type PlatformErrorCode = "no-receiver" | "unsupported-capability" | "request-failed" | "permission-denied";

export class PlatformError extends Error {
  constructor(
    public readonly code: PlatformErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

export interface ExtensionPlatform {
  storage: StoragePort;
  runtime: RuntimePort;
  tabs: TabsPort;
  scripting: ScriptingPort;
  contextMenus: ContextMenusPort;
  getManifest(): RuntimeManifest;
}
