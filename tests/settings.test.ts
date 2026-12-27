import { describe, expect, it } from "vitest";
import {
  normalizeHostname,
  normalizeSiteHostname,
  supportsContentScriptUrl,
} from "../src/application/official/hostname.js";

describe("hostname utilities", () => {
  it("normalizes only HTTP and HTTPS URL hostnames", () => {
    expect(normalizeHostname("https://EXAMPLE.com.:8443/path")).toBe("example.com");
    expect(normalizeHostname("http://[::1]:8080/test")).toBe("[::1]");
    expect(normalizeHostname("file:///tmp/example")).toBeUndefined();
    expect(normalizeHostname("not a url")).toBeUndefined();
  });

  it("normalizes valid site hostnames and rejects path/port/whitespace tricks", () => {
    expect(normalizeSiteHostname("EXAMPLE.com.")).toBe("example.com");
    expect(normalizeSiteHostname("bad/path")).toBeUndefined();
    expect(normalizeSiteHostname("example.com:8443")).toBeUndefined();
    expect(normalizeSiteHostname("[::1]")).toBe("[::1]");
  });

  it("identifies HTTP and HTTPS URLs as content-script eligible", () => {
    expect(supportsContentScriptUrl("https://example.com")).toBe(true);
    expect(supportsContentScriptUrl("http://example.com")).toBe(true);
    expect(supportsContentScriptUrl("chrome://settings")).toBe(false);
    expect(supportsContentScriptUrl("about:blank")).toBe(false);
  });
});
