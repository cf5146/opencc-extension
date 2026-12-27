export function normalizeHostname(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    let end = parsed.hostname.length;
    while (end > 0 && parsed.hostname.charCodeAt(end - 1) === 46) end--;
    return parsed.hostname.slice(0, end).toLowerCase() || undefined;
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
