import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const REQUIRED_CHECKS = [
  "popup-preview",
  "strict-csp-page-conversion",
  "reload-free-config-switching",
  "iframe-manual-and-cross-origin-auto",
  "selection-conversion-preserves-element",
  "mmseg-on-demand-resource-loading",
];

const FIREFOX_EXT_UUID = "11111111-2222-4333-8444-555555555555";
const SMOKE_DEBUG = process.env.SMOKE_DEBUG === "1";

function logSmoke(message) {
  if (SMOKE_DEBUG) console.error(`[smoke] ${message}`);
}

export function validateSmokeReport(report) {
  assert.ok(report && typeof report === "object", "Smoke report must be an object");
  assert.equal(report.allPass, true, "Smoke report failed");
  assert.ok(Array.isArray(report.checks), "Smoke checks array missing");
  const expected = new Set(REQUIRED_CHECKS);
  assert.equal(report.checks.length, expected.size, `Expected ${expected.size} unique smoke checks`);
  for (const check of report.checks) {
    assert.equal(check?.pass, true, `Smoke check failed: ${check?.name}`);
    assert.ok(expected.delete(check.name), `Unexpected or duplicate smoke check: ${check?.name}`);
  }
}

function createFixtureServers() {
  const samePages = {
    "/parent.html": `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>软件测试母页</title></head>
<body>
  <p id="main-text">开发人员在软件开发中心使用鼠标。</p>
  <p id="sel-host">前软件<b>字</b>後</p>
  <iframe id="same-frame" src="/child-same.html"></iframe>
  <iframe id="cross-frame" src="CROSS_ORIGIN_URL/child-cross.html"></iframe>
</body></html>`,
    "/child-same.html": `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>同源子頁</title></head>
<body><p id="same-text">开发人员在软件开发中心使用鼠标。</p></body></html>`,
  };
  const crossPages = {
    "/child-cross.html": `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>跨源子頁</title></head>
<body><p id="cross-text">开发人员在软件开发中心使用鼠标。</p></body></html>`,
  };

  let crossOriginUrl = "";
  const makeServer = (pages, hostBind) =>
    new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const pathname = (req.url || "/").split("?")[0];
        const raw = pages[pathname];
        if (!raw) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const html = raw.replaceAll("CROSS_ORIGIN_URL", crossOriginUrl);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; script-src 'none'; style-src 'self'; frame-src *;",
        });
        res.end(html);
      });
      server.on("error", reject);
      server.listen(0, hostBind, () => {
        const addr = server.address();
        resolve({ server, port: addr.port });
      });
    });

  return (async () => {
    const cross = await makeServer(crossPages, "127.0.0.1");
    crossOriginUrl = `http://localhost:${cross.port}`;
    const main = await makeServer(samePages, "127.0.0.1");
    return {
      parentUrl: `http://127.0.0.1:${main.port}/parent.html`,
      crossHost: "localhost",
      mainHost: "127.0.0.1",
      close: async () => {
        await Promise.all([
          new Promise((r) => {
            main.server.closeAllConnections?.();
            main.server.close(r);
          }),
          new Promise((r) => {
            cross.server.closeAllConnections?.();
            cross.server.close(r);
          }),
        ]);
      },
    };
  })();
}

function findEdgeExecutable() {
  const candidates = [
    process.env.EDGE_EXECUTABLE,
    String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
    String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Microsoft Edge executable not found; set EDGE_EXECUTABLE");
}

function rejectMapPending(pending, message) {
  for (const [id, entry] of pending) {
    pending.delete(id);
    entry.rej(new Error(typeof message === "function" ? message(entry) : message));
  }
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();

    const api = {
      send(method, params = {}, sessionId = undefined, timeoutMs = 30000) {
        const id = nextId++;
        const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            rej(new Error(`CDP timeout (${timeoutMs}ms) on ${method}`));
          }, timeoutMs);
          pending.set(id, {
            res: (val) => {
              clearTimeout(timer);
              res(val);
            },
            rej: (err) => {
              clearTimeout(timer);
              rej(err);
            },
            method,
          });
          ws.send(JSON.stringify(payload));
        });
      },
      on(method, fn) {
        if (!listeners.has(method)) listeners.set(method, new Set());
        listeners.get(method).add(fn);
        return () => listeners.get(method)?.delete(fn);
      },
      close() {
        rejectMapPending(pending, (entry) => `CDP closed while waiting for ${entry.method}`);
        ws.close();
      },
    };

    ws.addEventListener("open", () => resolve(api));
    ws.addEventListener("error", (event) => reject(new Error(`CDP WebSocket error: ${event.message || "failed"}`)));
    ws.addEventListener("close", () => {
      rejectMapPending(pending, (entry) => `CDP WebSocket disconnected during ${entry.method}`);
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id) {
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.error) entry.rej(new Error(`${entry.method}: ${msg.error.message}`));
        else entry.res(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params, msg.sessionId);
      }
    });
  });
}

async function waitFor(fn, timeoutMs = 30000, stepMs = 50) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
      lastErr = undefined;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw lastErr ?? new Error("Timed out waiting for condition");
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function findGeckoDriver() {
  const binName = process.platform === "win32" ? "geckodriver.exe" : "geckodriver";
  const envPath = process.env.GECKOWEBDRIVER;
  if (envPath && fs.existsSync(envPath)) {
    return fs.statSync(envPath).isDirectory() ? path.join(envPath, binName) : envPath;
  }
  for (const dir of ["/usr/local/share/gecko_driver", "/usr/local/bin", "/usr/bin"]) {
    const candidate = path.join(dir, binName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return binName;
}

async function wdRequest(baseUrl, method, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    throw new Error(`WebDriver ${method} ${route}: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  if (!res.ok || data?.value?.error) {
    const err = data?.value;
    throw new Error(`WebDriver ${method} ${route}: ${err?.error || res.status} ${err?.message || ""}`.trim());
  }
  return data?.value;
}

async function waitWebDriverReady(baseUrl, getSpawnError, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    const spawnErr = getSpawnError();
    if (spawnErr) throw spawnErr;
    try {
      const status = await wdRequest(baseUrl, "GET", "/status");
      if (status?.ready === true) return;
    } catch (error) {
      lastErr = error;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw lastErr ?? new Error("Timed out waiting for geckodriver /status");
}

async function wdExecuteAsync(baseUrl, sid, expression, args = []) {
  const script = `const done = arguments[arguments.length - 1];
Promise.resolve().then(() => (${expression})).then(
  (value) => done({ ok: true, value }),
  (error) => done({ ok: false, error: String(error?.stack || error) })
);`;
  const res = await wdRequest(baseUrl, "POST", `/session/${sid}/execute/async`, { script, args });
  if (!res?.ok) throw new Error(res?.error || "WebDriver async script failed");
  return res.value;
}

async function setupFirefoxExtension(baseUrl, sid, addonId, hostPermissions, extDir, popupUrl) {
  logSmoke("firefox: install temporary addon");
  await wdRequest(baseUrl, "POST", `/session/${sid}/moz/addon/install`, {
    path: extDir,
    temporary: true,
  });
  logSmoke("firefox: grant host permissions and open popup tab");
  await wdRequest(baseUrl, "POST", `/session/${sid}/moz/context`, { context: "chrome" });
  try {
    const grantScript = `const [id, origins, url, done] = arguments;
(async () => {
  const { ExtensionPermissions } = ChromeUtils.importESModule(
    "resource://gre/modules/ExtensionPermissions.sys.mjs"
  );
  const policy = globalThis.WebExtensionPolicy?.getByID(id);
  await ExtensionPermissions.add(id, { permissions: [], origins }, policy?.extension);
  const win = globalThis.gBrowser ? globalThis : Services.wm.getMostRecentBrowserWindow();
  const tab = win.gBrowser.addTab(url, {
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
  });
  win.gBrowser.selectedTab = tab;
  return true;
})().then(
  (value) => done({ ok: true, value }),
  (error) => done({ ok: false, error: String(error?.stack || error) })
);`;
    const grantRes = await wdRequest(baseUrl, "POST", `/session/${sid}/execute/async`, {
      script: grantScript,
      args: [addonId, hostPermissions, popupUrl],
    });
    if (!grantRes?.ok) throw new Error(grantRes?.error || "Failed to initialize Firefox addon");
  } finally {
    await wdRequest(baseUrl, "POST", `/session/${sid}/moz/context`, { context: "content" });
  }
}

async function findFirefoxPopupHandle(baseUrl, sid, popupUrl) {
  return waitFor(async () => {
    const handles = await wdRequest(baseUrl, "GET", `/session/${sid}/window/handles`);
    for (const handle of handles) {
      await wdRequest(baseUrl, "POST", `/session/${sid}/window`, { handle });
      const url = await wdRequest(baseUrl, "GET", `/session/${sid}/url`);
      if (typeof url === "string" && url.startsWith(popupUrl)) return handle;
    }
    return undefined;
  });
}

async function evalGeckoFramesInHandle(baseUrl, sid, urlFragment, expression) {
  await wdRequest(baseUrl, "POST", `/session/${sid}/frame`, { id: null });
  const topUrl = await wdRequest(baseUrl, "GET", `/session/${sid}/url`);
  if (typeof topUrl !== "string" || !topUrl.startsWith("http://")) return { found: false };
  if (topUrl.includes(urlFragment)) {
    return { found: true, value: await wdExecuteAsync(baseUrl, sid, expression) };
  }
  const frameCount = await wdExecuteAsync(baseUrl, sid, "document.querySelectorAll('iframe').length");
  for (let i = 0; i < frameCount; i++) {
    await wdRequest(baseUrl, "POST", `/session/${sid}/frame`, { id: null });
    await wdRequest(baseUrl, "POST", `/session/${sid}/frame`, { id: i });
    const frameUrl = await wdExecuteAsync(baseUrl, sid, "location.href");
    if (typeof frameUrl === "string" && frameUrl.includes(urlFragment)) {
      return { found: true, value: await wdExecuteAsync(baseUrl, sid, expression) };
    }
  }
  return { found: false };
}

async function evalGeckoFrame(baseUrl, sid, popupHandle, urlFragment, expression) {
  const handles = await wdRequest(baseUrl, "GET", `/session/${sid}/window/handles`);
  try {
    for (const handle of handles) {
      if (handle === popupHandle) continue;
      await wdRequest(baseUrl, "POST", `/session/${sid}/window`, { handle });
      const res = await evalGeckoFramesInHandle(baseUrl, sid, urlFragment, expression);
      if (res.found) return res.value;
    }
    throw new Error(`No Firefox frame matching ${urlFragment}`);
  } finally {
    await wdRequest(baseUrl, "POST", `/session/${sid}/window`, { handle: popupHandle }).catch(() => {});
    await wdRequest(baseUrl, "POST", `/session/${sid}/frame`, { id: null }).catch(() => {});
  }
}

async function runFirefoxWebDriver(extDir, fixtures) {
  const manifest = JSON.parse(await fsp.readFile(path.join(extDir, "manifest.json"), "utf8"));
  const addonId = manifest.browser_specific_settings?.gecko?.id;
  assert.ok(addonId, "Firefox manifest missing browser_specific_settings.gecko.id");
  const hostPermissions = manifest.host_permissions ?? ["http://*/*", "https://*/*"];
  const expectedPresetCount = await countBundledPresets(extDir);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const driverBin = findGeckoDriver();
  logSmoke(`firefox: starting ${driverBin} on port ${port}`);
  const driverProc = spawn(driverBin, ["--port", String(port), "--allow-system-access"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let spawnError;
  let driverLog = "";
  driverProc.on("error", (err) => {
    spawnError = err;
  });
  driverProc.stderr?.on("data", (chunk) => {
    driverLog = (driverLog + chunk.toString("utf8")).slice(-4000);
  });
  let sid = "";

  const cleanupFirefox = async () => {
    if (sid) await wdRequest(baseUrl, "DELETE", `/session/${sid}`).catch(() => {});
    if (!driverProc.killed) driverProc.kill();
  };

  try {
    await waitWebDriverReady(baseUrl, () => spawnError);
    const session = await wdRequest(baseUrl, "POST", "/session", {
      capabilities: {
        alwaysMatch: {
          browserName: "firefox",
          timeouts: { script: 60000 },
          "moz:firefoxOptions": {
            args: ["-headless"],
            prefs: {
              "xpinstall.signatures.required": false,
              "extensions.webextensions.uuids": JSON.stringify({ [addonId]: FIREFOX_EXT_UUID }),
            },
          },
        },
      },
    });
    sid = session.sessionId;
    const popupUrl = `moz-extension://${FIREFOX_EXT_UUID}/popup.html`;
    await setupFirefoxExtension(baseUrl, sid, addonId, hostPermissions, extDir, popupUrl);
    const popupHandle = await findFirefoxPopupHandle(baseUrl, sid, popupUrl);
    const waitPopupReady = () =>
      waitFor(() =>
        wdExecuteAsync(
          baseUrl,
          sid,
          `location.href.startsWith(${JSON.stringify(popupUrl)}) && document.readyState === "complete" && Boolean((globalThis.browser ?? globalThis.chrome)?.storage?.local)`,
        ),
      );
    await waitPopupReady();

    const report = await runExtensionChecks({
      fixtures,
      expectedPresetCount,
      reloadPopup: async () => {
        await wdRequest(baseUrl, "POST", `/session/${sid}/window`, { handle: popupHandle });
        await wdRequest(baseUrl, "POST", `/session/${sid}/frame`, { id: null });
        await wdRequest(baseUrl, "POST", `/session/${sid}/refresh`, {});
        await waitPopupReady();
      },
      evalInPopup: (expression) => wdExecuteAsync(baseUrl, sid, expression),
      evalInFrameByUrl: (urlFragment, expression) => evalGeckoFrame(baseUrl, sid, popupHandle, urlFragment, expression),
      close: cleanupFirefox,
    });
    return { browser: "firefox", driver: "webdriver", ...report };
  } catch (error) {
    await cleanupFirefox();
    if (driverLog) error.message += `\n[geckodriver stderr]\n${driverLog}`;
    throw error;
  }
}

async function countBundledPresets(extDir) {
  const manifest = JSON.parse(await fsp.readFile(path.join(extDir, "opencc/engine/engine-resources.json"), "utf8"));
  const basePresets = new Set(
    (manifest.resources || [])
      .map((resource) => /^\/data\/config\/([^/]+)\.json$/.exec(resource.virtualPath)?.[1])
      .filter(Boolean)
      .map((cfg) => (cfg.endsWith("_jieba") ? cfg.slice(0, -"_jieba".length) : cfg)),
  );
  return basePresets.size;
}

async function runExtensionChecks({
  fixtures,
  expectedPresetCount,
  reloadPopup,
  evalInPopup,
  evalInFrameByUrl,
  close,
}) {
  const checks = [];
  const dbg = process.env.SMOKE_DEBUG === "1" ? (...args) => console.error("[smoke]", ...args) : () => {};
  try {
    // Wait for extension context readiness and clear storage.
    dbg("clear storage");
    await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.storage.local.clear();
      return true;
    })()`);

    // Open a clean target tab and wait for all frames to finish loading.
    dbg("create target tab", fixtures.parentUrl);
    const tabInfo = await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      const tab = await api.tabs.create({ url: ${JSON.stringify(fixtures.parentUrl)}, active: true });
      return { id: tab.id };
    })()`);
    const tabId = tabInfo.id;

    dbg("wait frames ready", tabId);
    await waitFor(async () => {
      const parentReady = await evalInFrameByUrl(
        fixtures.parentUrl,
        "document.readyState === 'complete' && !!document.getElementById('main-text')",
      );
      const sameReady = await evalInFrameByUrl(
        "/child-same.html",
        "document.readyState === 'complete' && !!document.getElementById('same-text')",
      );
      const crossReady = await evalInFrameByUrl(
        "/child-cross.html",
        "document.readyState === 'complete' && !!document.getElementById('cross-text')",
      );
      return parentReady && sameReady && crossReady;
    });

    // Wait for active tab query to target the fixture tab on reload.
    dbg("activate tab and reload popup");
    await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.tabs.update(${tabId}, { active: true });
      return true;
    })()`);
    await reloadPopup();
    dbg("wait popup UI ready");
    await waitFor(() =>
      evalInPopup(
        `document.querySelectorAll('#preset option').length === ${expectedPresetCount} && !document.getElementById('textbox').disabled`,
      ),
    );

    // 1. Popup preview
    dbg("check 1: popup-preview");
    const previewResult = await evalInPopup(`(async () => {
      const input = document.getElementById('textbox');
      const result = document.getElementById('result');
      input.value = '汉字';
      input.dispatchEvent(new Event('input'));
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        if (result.value === '漢字') {
          return { value: result.value, status: document.getElementById('status')?.textContent || '' };
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      return { value: result.value, status: document.getElementById('status')?.textContent || '' };
    })()`);
    checks.push({ name: "popup-preview", pass: previewResult?.value === "漢字", output: previewResult });

    // 2. Strict-CSP page conversion (includes <title>, main frame, and both iframes via convert-active-tab)
    dbg("check 2: strict-csp-page-conversion");
    const convertResp = await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.tabs.update(${tabId}, { active: true });
      return await api.runtime.sendMessage({ type: 'convert-active-tab' });
    })()`);
    const strictTitle = await evalInFrameByUrl(fixtures.parentUrl, "document.title");
    const strictText = await evalInFrameByUrl(fixtures.parentUrl, "document.getElementById('main-text').textContent");
    const sameManualText = await evalInFrameByUrl(
      "/child-same.html",
      "document.getElementById('same-text').textContent",
    );
    const crossManualText = await evalInFrameByUrl(
      "/child-cross.html",
      "document.getElementById('cross-text').textContent",
    );
    checks.push({
      name: "strict-csp-page-conversion",
      pass:
        convertResp?.kind === "success" &&
        strictTitle === "軟體測試母頁" &&
        strictText === "開發人員在軟體開發中心使用滑鼠。",
      response: convertResp,
      strictTitle,
      strictText,
    });

    // 3. Reload-free config switching (switch s2twp_jieba -> s2t mmseg without reloading target page!)
    dbg("check 3: reload-free-config-switching");
    await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.runtime.sendMessage({ type: 'official-settings', action: 'defaults', options: { preset: 's2t', mode: 'mmseg' } });
      return true;
    })()`);
    const switchResp = await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.tabs.update(${tabId}, { active: true });
      return await api.runtime.sendMessage({ type: 'convert-active-tab' });
    })()`);
    const switchedText = await evalInFrameByUrl(fixtures.parentUrl, "document.getElementById('main-text').textContent");
    checks.push({
      name: "reload-free-config-switching",
      pass: switchResp?.kind === "success" && switchedText === "開發人員在軟件開發中心使用鼠標。",
      response: switchResp,
      switchedText,
    });

    // 4. Iframe manual conversion + cross-origin auto isolation
    dbg("check 4: iframe-manual-and-cross-origin-auto");
    const manualFramesPass =
      sameManualText === "開發人員在軟體開發中心使用滑鼠。" && crossManualText === "開發人員在軟體開發中心使用滑鼠。";

    await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.runtime.sendMessage({
        type: 'official-settings',
        action: 'site',
        hostname: ${JSON.stringify(fixtures.mainHost)},
        options: { preset: 's2twp', mode: 'mmseg' }
      });
      await api.tabs.reload(${tabId});
      return true;
    })()`);

    await waitFor(async () => {
      const p = await evalInFrameByUrl(fixtures.parentUrl, "document.getElementById('main-text')?.textContent");
      const s = await evalInFrameByUrl("/child-same.html", "document.getElementById('same-text')?.textContent");
      const c = await evalInFrameByUrl("/child-cross.html", "document.getElementById('cross-text')?.textContent");
      return (
        p === "開發人員在軟體開發中心使用滑鼠。" &&
        s === "開發人員在軟體開發中心使用滑鼠。" &&
        c === "开发人员在软件开发中心使用鼠标。"
      );
    });
    const autoParent = await evalInFrameByUrl(fixtures.parentUrl, "document.getElementById('main-text').textContent");
    const autoSame = await evalInFrameByUrl("/child-same.html", "document.getElementById('same-text').textContent");
    const autoCross = await evalInFrameByUrl("/child-cross.html", "document.getElementById('cross-text').textContent");
    checks.push({
      name: "iframe-manual-and-cross-origin-auto",
      pass:
        manualFramesPass &&
        autoParent === "開發人員在軟體開發中心使用滑鼠。" &&
        autoSame === "開發人員在軟體開發中心使用滑鼠。" &&
        autoCross === "开发人员在软件开发中心使用鼠标。",
      manualFramesPass,
      autoParent,
      autoSame,
      autoCross,
    });

    // 5. Selection conversion preserves element identity
    dbg("check 5: selection-conversion-preserves-element");
    await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      await api.runtime.sendMessage({ type: 'official-settings', action: 'site', hostname: ${JSON.stringify(fixtures.mainHost)}, options: null });
      await api.runtime.sendMessage({ type: 'official-settings', action: 'defaults', options: { preset: 's2twp', mode: 'mmseg' } });
      await api.tabs.reload(${tabId});
      return true;
    })()`);
    await waitFor(() =>
      evalInFrameByUrl(fixtures.parentUrl, "document.getElementById('sel-host')?.textContent === '前软件字後'"),
    );
    await evalInFrameByUrl(
      fixtures.parentUrl,
      `(() => {
        const host = document.getElementById('sel-host');
        const b = host.querySelector('b');
        document.__smokeB = b;
        const range = document.createRange();
        range.setStart(host.firstChild, 1);
        range.setEnd(b.firstChild, 1);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`,
    );
    const selResp = await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      return await api.tabs.sendMessage(${tabId}, { type: 'convert-selection' }, { frameId: 0 });
    })()`);
    const selVerified = await evalInFrameByUrl(
      fixtures.parentUrl,
      `({
        text: document.getElementById('sel-host').textContent,
        sameElement: document.getElementById('sel-host').querySelector('b') === document.__smokeB
      })`,
    );
    checks.push({
      name: "selection-conversion-preserves-element",
      pass: selResp?.kind === "success" && selVerified?.text === "前軟體字後" && selVerified?.sameElement === true,
      selResp,
      selVerified,
    });

    // 6. mmseg on-demand resource loading & direct conversion
    dbg("check 6: mmseg-on-demand-resource-loading");
    const t0 = Date.now();
    const mmsegResp = await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      return await api.runtime.sendMessage({ type: 'official-convert', config: 's2twp', texts: ['软件鼠标'] });
    })()`);
    const mmsegElapsedMs = Date.now() - t0;
    checks.push({
      name: "mmseg-on-demand-resource-loading",
      pass: mmsegResp?.texts?.[0] === "軟體滑鼠",
      mmsegElapsedMs,
      output: mmsegResp?.texts?.[0],
    });

    return {
      allPass: checks.every((c) => c.pass),
      checks,
    };
  } finally {
    dbg("closing browser");
    await close();
  }
}

function findCdpFrameId(node, urlFragment) {
  if (node.frame?.url?.includes(urlFragment)) return node.frame.id;
  for (const child of node.childFrames || []) {
    const match = findCdpFrameId(child, urlFragment);
    if (match) return match;
  }
  return undefined;
}

async function evalCdpTarget(cdp, sessionId, expression, contextId = undefined) {
  const res = await cdp.send(
    "Runtime.evaluate",
    {
      expression,
      ...(contextId !== undefined ? { contextId } : {}),
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "CDP eval error");
  }
  return res.result?.value;
}

async function evalEdgeTargetOrFrame(cdp, target, sid, urlFragment, expression) {
  if (target.url.includes(urlFragment)) {
    return { found: true, value: await evalCdpTarget(cdp, sid, expression) };
  }
  if (target.type !== "page") return { found: false };
  const tree = await cdp.send("Page.getFrameTree", {}, sid);
  const frameId = findCdpFrameId(tree.frameTree, urlFragment);
  if (!frameId) return { found: false };
  const { executionContextId } = await cdp.send(
    "Page.createIsolatedWorld",
    { frameId, worldName: "smoke-inspect", grantUniversalAccess: true },
    sid,
  );
  return { found: true, value: await evalCdpTarget(cdp, sid, expression, executionContextId) };
}

async function runEdgeCdp(extDir, fixtures) {
  const exe = findEdgeExecutable();
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), "opencc-edge-smoke-"));
  const proc = spawn(
    exe,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--remote-debugging-port=0",
      "--enable-unsafe-extension-debugging",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );

  let stderr = "";
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Edge CDP startup timed out: ${stderr}`)), 20000);
    const onData = (chunk) => {
      stderr += chunk.toString("utf8");
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    proc.stderr.on("data", onData);
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Edge exited early (${code}): ${stderr}`));
    });
  });

  const cdp = await connectCdp(wsUrl);
  let popupTargetId;
  let popupSessionId;
  const frameSessions = new Map();

  const attachTarget = async (targetId) => {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Runtime.enable", {}, sessionId);
    return sessionId;
  };

  const cleanupEdge = async () => {
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();
    proc.kill();
    await fsp.rm(profileDir, { recursive: true, force: true }).catch(() => {});
  };

  try {
    const expectedPresetCount = await countBundledPresets(extDir);
    cdp.on("Target.detachedFromTarget", ({ targetId, sessionId }) => {
      if (targetId) frameSessions.delete(targetId);
      if (!sessionId) return;
      for (const [id, sid] of frameSessions) {
        if (sid === sessionId) frameSessions.delete(id);
      }
    });
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    const { id: extId } = await cdp.send("Extensions.loadUnpacked", { path: extDir });
    const popupUrl = `chrome-extension://${extId}/popup.html`;
    const created = await cdp.send("Target.createTarget", { url: popupUrl });
    popupTargetId = created.targetId;
    popupSessionId = await attachTarget(popupTargetId);
    await cdp.send("Page.enable", {}, popupSessionId);

    const waitPopupReady = () =>
      waitFor(() =>
        evalCdpTarget(
          cdp,
          popupSessionId,
          `location.href.startsWith(${JSON.stringify(popupUrl)}) && document.readyState === "complete" && Boolean((globalThis.browser ?? globalThis.chrome)?.storage?.local)`,
        ),
      );
    await waitPopupReady();

    const evalInFrameByUrl = async (urlFragment, expression) => {
      const { targetInfos } = await cdp.send("Target.getTargets");
      let lastError;
      for (const t of targetInfos) {
        if ((t.type !== "page" && t.type !== "iframe") || !t.url.startsWith("http://")) continue;
        try {
          if (!frameSessions.has(t.targetId)) {
            const sid = await attachTarget(t.targetId);
            frameSessions.set(t.targetId, sid);
            await cdp.send("Page.enable", {}, sid);
          }
          const result = await evalEdgeTargetOrFrame(cdp, t, frameSessions.get(t.targetId), urlFragment, expression);
          if (result.found) return result.value;
        } catch (error) {
          lastError = error;
          frameSessions.delete(t.targetId);
        }
      }
      throw lastError ?? new Error(`No CDP target or frame matching ${urlFragment}`);
    };

    const report = await runExtensionChecks({
      fixtures,
      expectedPresetCount,
      reloadPopup: async () => {
        await cdp.send("Page.reload", {}, popupSessionId);
        await waitPopupReady();
      },
      evalInPopup: (expression) => evalCdpTarget(cdp, popupSessionId, expression),
      evalInFrameByUrl,
      close: cleanupEdge,
    });
    return { browser: "edge", driver: "cdp", ...report };
  } catch (error) {
    await cleanupEdge();
    throw error;
  }
}

async function runPlaywrightSession({
  browser,
  driver = "playwright",
  context,
  popupUrl,
  extDir,
  fixtures,
  profileDir,
}) {
  const expectedPresetCount = await countBundledPresets(extDir);
  const popupPage = await context.newPage();
  await popupPage.goto(popupUrl);

  const findFrame = (urlFragment) => {
    for (const page of context.pages()) {
      for (const frame of page.frames()) {
        if (frame.url().includes(urlFragment)) return frame;
      }
    }
    throw new Error(`No frame matching ${urlFragment}`);
  };

  const report = await runExtensionChecks({
    fixtures,
    expectedPresetCount,
    reloadPopup: () => popupPage.reload(),
    evalInPopup: (expr) => popupPage.evaluate(expr),
    evalInFrameByUrl: (urlFragment, expr) => findFrame(urlFragment).evaluate(expr),
    close: async () => {
      await context.close();
      await fsp.rm(profileDir, { recursive: true, force: true }).catch(() => {});
    },
  });
  return { browser, driver, ...report };
}

async function runPlaywrightBrowser(browser, extDir, fixtures) {
  if (browser !== "chromium" && browser !== "edge") {
    throw new Error(`Unsupported Playwright browser: ${browser}`);
  }
  const pwPackage = "playwright";
  const pwModule = process.env.PLAYWRIGHT_PATH
    ? await import(/* @vite-ignore */ pathToFileURL(process.env.PLAYWRIGHT_PATH).href)
    : await import(/* @vite-ignore */ pwPackage);
  const pw = pwModule.default ?? pwModule;
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), `opencc-${browser}-smoke-`));
  const expectedName = JSON.parse(await fsp.readFile(path.join(extDir, "manifest.json"), "utf8")).name;
  let context;

  try {
    context = await pw.chromium.launchPersistentContext(profileDir, {
      channel: browser === "edge" ? "msedge" : "chromium",
      headless: true,
      args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
    });
    const sw = await waitFor(async () => {
      for (const worker of context.serviceWorkers()) {
        if (new URL(worker.url()).pathname !== "/background.js") continue;
        const manifestName = await worker
          .evaluate(() => globalThis.chrome?.runtime?.getManifest?.()?.name)
          .catch(() => undefined);
        if (manifestName === expectedName) return worker;
      }
      return undefined;
    });
    const popupUrl = new URL("/popup.html", sw.url()).href;
    return await runPlaywrightSession({ browser, context, popupUrl, extDir, fixtures, profileDir });
  } catch (error) {
    await context?.close().catch(() => {});
    await fsp.rm(profileDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const browser = getArg("--browser", "edge");
  const driver = getArg("--driver", "auto");
  const outPath = getArg("--out", "");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const dirMap = { edge: ".output/edge-mv3", chromium: ".output/chrome-mv3", firefox: ".output/firefox-mv3" };
  const extDir = path.join(root, dirMap[browser] || "");
  if (!dirMap[browser] || !fs.existsSync(path.join(extDir, "manifest.json"))) {
    throw new Error(`Missing built extension for ${browser} at ${extDir}`);
  }

  const fixtures = await createFixtureServers();
  try {
    let result;
    if (browser === "edge" && (driver === "cdp" || (driver === "auto" && !process.env.PLAYWRIGHT_PATH))) {
      result = await runEdgeCdp(extDir, fixtures);
    } else if (browser === "firefox") {
      result = await runFirefoxWebDriver(extDir, fixtures);
    } else {
      result = await runPlaywrightBrowser(browser, extDir, fixtures);
    }
    if (outPath) {
      await fsp.mkdir(path.dirname(outPath), { recursive: true });
      await fsp.writeFile(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
    }
    console.log(JSON.stringify(result, null, 2));
    validateSmokeReport(result);
  } finally {
    await fixtures.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
