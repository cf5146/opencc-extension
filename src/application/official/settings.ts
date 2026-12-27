import { normalizeHostname, normalizeSiteHostname } from "./hostname.js";
import {
  ALL_PRESETS,
  BUNDLED_PRESETS,
  JIEBA_PRESETS,
  PRESETS,
  isBundledPreset,
  isPreset,
  supportsJieba,
  type Mode,
  type Preset,
} from "./presets.js";

export interface ConversionOptions {
  preset: Preset;
  mode: Mode;
}

export interface OfficialSettings extends ConversionOptions {
  version: 3;
  sites: Record<string, ConversionOptions>;
}

export const SETTINGS_KEY = "officialOpenCC";
export const DEFAULT_OPTIONS: ConversionOptions = { preset: "s2twp", mode: "jieba" };

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function isOptions(v: unknown): v is ConversionOptions {
  return (
    isRecord(v) &&
    typeof v.preset === "string" &&
    isBundledPreset(v.preset) &&
    (v.mode === "mmseg" || (v.mode === "jieba" && supportsJieba(v.preset)))
  );
}

function normalizeOptions(v: unknown): ConversionOptions | undefined {
  if (!isRecord(v) || typeof v.preset !== "string" || !isBundledPreset(v.preset)) return undefined;
  if (v.mode !== "jieba" && v.mode !== "mmseg") return undefined;
  return { preset: v.preset, mode: supportsJieba(v.preset) ? v.mode : "mmseg" };
}

export const configName = (v: ConversionOptions) =>
  v.preset + (v.mode === "jieba" && supportsJieba(v.preset) ? "_jieba" : "");

export function normalizeOfficialSettings(raw: unknown): OfficialSettings {
  const r = isRecord(raw) ? raw : {};
  const supportedVersion = r.version === 2 || r.version === 3;
  const sites: Record<string, ConversionOptions> = Object.create(null);
  if (supportedVersion && isRecord(r.sites)) {
    for (const [key, value] of Object.entries(r.sites)) {
      const host = normalizeSiteHostname(key);
      const normalized = normalizeOptions(value);
      if (host && normalized) sites[host] = normalized;
    }
  }
  const base = supportedVersion ? normalizeOptions(r) : undefined;
  return {
    version: 3,
    ...(base ?? DEFAULT_OPTIONS),
    sites,
  };
}

export function effectiveOptions(s: OfficialSettings, url: string): ConversionOptions | undefined {
  const host = normalizeHostname(url);
  return host && Object.hasOwn(s.sites, host) ? s.sites[host] : undefined;
}

export {
  ALL_PRESETS,
  BUNDLED_PRESETS,
  JIEBA_PRESETS,
  PRESETS,
  isBundledPreset,
  isPreset,
  normalizeHostname,
  normalizeSiteHostname,
  supportsJieba,
  type Mode,
  type Preset,
};
