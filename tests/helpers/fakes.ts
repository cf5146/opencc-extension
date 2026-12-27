import type {
  ContextMenuClickInfo,
  ExtensionPlatform,
  RuntimePort,
  ScriptingPort,
  StoragePort,
  TabsPort,
} from "../../src/platform/types.js";

export type FakePlatformOverrides = {
  storage?: Partial<StoragePort>;
  runtime?: Partial<RuntimePort>;
  tabs?: Partial<TabsPort>;
  scripting?: Partial<ScriptingPort>;
  contextMenus?: Partial<ExtensionPlatform["contextMenus"]>;
  getManifest?: ExtensionPlatform["getManifest"];
};

export function createFakePlatform(overrides: FakePlatformOverrides = {}): ExtensionPlatform {
  const noOpResponse = { kind: "no-op" as const, count: 0 as const, time: 0 };
  return {
    storage: {
      get: async (defaults) => defaults,
      set: async () => {},
      subscribe: () => () => {},
      ...overrides.storage,
    } as StoragePort,
    runtime: {
      send: async <TResponse>() => noOpResponse as TResponse,
      subscribe: () => () => {},
      ...overrides.runtime,
    } as RuntimePort,
    tabs: {
      getActive: async () => undefined,
      send: async <TResponse>() => noOpResponse as TResponse,
      ...overrides.tabs,
    } as TabsPort,
    scripting: {
      listHttpFrameIds: async () => [0],
      injectContentScript: async () => {},
      ...overrides.scripting,
    } as ScriptingPort,
    contextMenus: {
      ensureSelectionMenu: async () => {},
      subscribe: () => () => {},
      ...overrides.contextMenus,
    } as ExtensionPlatform["contextMenus"],
    getManifest: overrides.getManifest ?? (() => ({})),
  };
}

export function createContextMenuDispatcher() {
  let listener: ((info: ContextMenuClickInfo) => void) | undefined;
  return {
    subscribe: (candidate: (info: ContextMenuClickInfo) => void) => {
      listener = candidate;
      return () => {
        listener = undefined;
      };
    },
    emit: (info: ContextMenuClickInfo) => listener?.(info),
  };
}
