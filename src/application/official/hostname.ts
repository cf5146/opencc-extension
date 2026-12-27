export function normalizeHostname(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.hostname.toLowerCase().replace(/\.+$/, "") || undefined;
  } catch {
    return undefined;
  }
}

export function normalizeSiteHostname(hostname: string): string | undefined {
  if (!hostname || /[\s/?#@\\:]/.test(hostname.replace(/^\[[\da-f:]+\]$/i, "ipv6"))) return undefined;
  return normalizeHostname(`https://${hostname}`);
}

export function supportsContentScriptUrl(url: string): boolean {
  return normalizeHostname(url) !== undefined;
}
