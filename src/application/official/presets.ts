export const ALL_PRESETS = {
  s2t: "簡體 → 繁體",
  s2tw: "簡體 → 臺灣正體",
  s2twp: "簡體 → 臺灣詞彙",
  s2hk: "簡體 → 香港繁體",
  tw2sp: "臺灣正體 → 簡體詞彙",
  t2s: "繁體 → 簡體",
  tw2s: "臺灣正體 → 簡體",
  hk2s: "香港繁體 → 簡體",
  hk2sp: "香港繁體 → 簡體詞彙",
  t2tw: "繁體 → 臺灣正體",
  t2hk: "繁體 → 香港繁體",
} as const;

export type Preset = keyof typeof ALL_PRESETS;
export type Mode = "jieba" | "mmseg";

// Verified against upstream BYVoid/OpenCC ver.1.4.2 (plugins/jieba/data/config).
export const JIEBA_PRESETS: ReadonlySet<Preset> = new Set<Preset>(["s2t", "s2tw", "s2twp", "s2hk", "tw2sp", "hk2sp"]);

export const BUNDLED_PRESETS = [
  "s2t",
  "s2tw",
  "s2twp",
  "s2hk",
  "tw2sp",
  "t2s",
  "tw2s",
  "hk2s",
  "hk2sp",
  "t2tw",
  "t2hk",
] as const satisfies readonly Preset[];

export type BundledPreset = (typeof BUNDLED_PRESETS)[number];

export const PRESETS = Object.fromEntries(BUNDLED_PRESETS.map((preset) => [preset, ALL_PRESETS[preset]])) as Record<
  BundledPreset,
  string
>;

export const supportsJieba = (preset: Preset): boolean => JIEBA_PRESETS.has(preset);

export const isPreset = (value: string): value is Preset => Object.hasOwn(ALL_PRESETS, value);

export const isBundledPreset = (value: string): value is BundledPreset =>
  isPreset(value) && (BUNDLED_PRESETS as readonly Preset[]).includes(value);
