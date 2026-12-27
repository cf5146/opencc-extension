export type UnavailableReason =
  | "no-active-tab"
  | "unsupported-scheme"
  | "missing-content-script"
  | "injection-denied"
  | "protected-page"
  | "unsupported-capability";

export type ConversionResponse =
  | { kind: "success"; count: number; time: number }
  | { kind: "no-op"; count: 0; time: number }
  | { kind: "reload-required" }
  | { kind: "unavailable"; reason: UnavailableReason }
  | { kind: "invalid-settings" }
  | { kind: "internal-failure"; message?: string };

export type ContentRequest = { type: "convert-page" } | { type: "convert-selection" };

export interface OfficialConvertRequest {
  type: "official-convert";
  config: string;
  texts: string[];
}

export type OfficialConvertResponse = { texts: string[] } | { error: string };

export type OfficialSettingsAction =
  | { action: "defaults"; options: { preset: string; mode: string }; hostname?: string }
  | { action: "site"; hostname: string; options: { preset: string; mode: string } | null };

export type OfficialSettingsRequest = { type: "official-settings" } & OfficialSettingsAction;

export type OfficialSettingsResponse = { settings: unknown } | { error: string };

export interface OffscreenConvertRequest {
  target: "opencc-offscreen";
  config: string;
  texts: string[];
}

export type BackgroundRequest = { type: "convert-active-tab" } | OfficialConvertRequest | OfficialSettingsRequest;

export type RuntimeMessage = BackgroundRequest | ContentRequest | OffscreenConvertRequest;

export type RuntimeResponse = ConversionResponse | OfficialConvertResponse | OfficialSettingsResponse;
