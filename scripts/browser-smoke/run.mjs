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
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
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

async function waitFor(fn, timeoutMs = 15000, stepMs = 50) {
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

async function connectRdpSocket(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = net.connect(port, "127.0.0.1");
        const onConnect = () => {
          socket.off("error", onError);
          resolve(socket);
        };
        const onError = (err) => {
          socket.off("connect", onConnect);
          socket.destroy();
          reject(err);
        };
        socket.once("connect", onConnect);
        socket.once("error", onError);
      });
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw lastError ?? new Error(`Firefox RDP port ${port} unavailable`);
}

async function installFirefoxTempAddon(port, addonPath) {
  const socket = await connectRdpSocket(port);
  let buffer = Buffer.alloc(0);
  const queue = [];
  let notify;

  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const colon = buffer.indexOf(58);
      if (colon === -1) break;
      const len = Number(buffer.subarray(0, colon).toString("utf8"));
      const start = colon + 1;
      if (buffer.length < start + len) break;
      const packet = JSON.parse(buffer.subarray(start, start + len).toString("utf8"));
      buffer = buffer.subarray(start + len);
      queue.push(packet);
      notify?.();
    }
  });

  const nextPacket = (expectedFrom) =>
    new Promise((res, rej) => {
      const deadline = Date.now() + 15000;
      const takeMatching = () => {
        const idx = queue.findIndex((p) => !expectedFrom || (p.from === expectedFrom && !p.type));
        if (idx === -1) return undefined;
        return queue.splice(idx, 1)[0];
      };
      const immediate = takeMatching();
      if (immediate) return res(immediate);
      const timer = setTimeout(() => {
        notify = undefined;
        rej(new Error("Firefox RDP timeout"));
      }, deadline - Date.now());
      notify = () => {
        const match = takeMatching();
        if (!match) return;
        clearTimeout(timer);
        notify = undefined;
        res(match);
      };
    });

  const sendPacket = async (obj) => {
    const body = Buffer.from(JSON.stringify(obj), "utf8");
    socket.write(`${body.length}:${body.toString("utf8")}`);
    return nextPacket(obj.to);
  };

  try {
    await nextPacket("root"); // greeting
    const rootResp = await sendPacket({ to: "root", type: "getRoot" });
    const addonsActor = rootResp.addonsActor;
    assert.ok(addonsActor, "Firefox RDP missing addonsActor");
    const installed = await sendPacket({ to: addonsActor, type: "installTemporaryAddon", addonPath });
    if (installed.error) throw new Error(`Firefox installTemporaryAddon: ${installed.message || installed.error}`);
    const listResp = await sendPacket({ to: "root", type: "listAddons" });
    const addon = (listResp.addons || []).find((a) => a.id === installed.addon.id);
    assert.ok(addon?.manifestURL, "Firefox temporary addon manifestURL missing");
    return new URL("popup.html", addon.manifestURL).href;
  } finally {
    socket.end();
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
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (result.value === '漢字') return result.value;
        await new Promise((r) => setTimeout(r, 40));
      }
      return result.value;
    })()`);
    checks.push({ name: "popup-preview", pass: previewResult === "漢字", output: previewResult });

    // 2. Strict-CSP page conversion (includes <title>, main frame, and both iframes via convert-active-tab)
    dbg("check 2: strict-csp-page-conversion");
    const convertResp = await evalInPopup(`(async () => {
      const api = globalThis.browser ?? globalThis.chrome;
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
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
        window.__smokeB = b;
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
        sameElement: document.getElementById('sel-host').querySelector('b') === window.__smokeB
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

    const report = {
      allPass: checks.every((c) => c.pass),
      checks,
    };
    validateSmokeReport(report);
    return report;
  } finally {
    dbg("closing browser");
    await close();
  }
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
      if (sessionId) {
        for (const [id, sid] of frameSessions) {
          if (sid === sessionId) frameSessions.delete(id);
        }
      }
    });
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    const { id: extId } = await cdp.send("Extensions.loadUnpacked", { path: extDir });
    const popupUrl = `chrome-extension://${extId}/popup.html`;
    const created = await cdp.send("Target.createTarget", { url: popupUrl });
    popupTargetId = created.targetId;
    popupSessionId = await attachTarget(popupTargetId);
    await cdp.send("Page.enable", {}, popupSessionId);

    const evalInTarget = async (sessionId, expression) => {
      const res = await cdp.send(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true,
        },
        sessionId,
      );
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "CDP eval error");
      }
      return res.result?.value;
    };

    const waitPopupReady = () =>
      waitFor(() =>
        evalInTarget(
          popupSessionId,
          `location.href.startsWith(${JSON.stringify(popupUrl)}) && document.readyState === "complete" && Boolean((globalThis.browser ?? globalThis.chrome)?.storage?.local)`,
        ),
      );
    await waitPopupReady();

    const evalInFrameByUrl = async (urlFragment, expression) => {
      const { targetInfos } = await cdp.send("Target.getTargets");
      // For same-origin/cross-origin iframes in CDP, pages and OOPiFs appear as page/iframe targets,
      // while same-origin iframes live inside the parent target's Page.getFrameTree.
      let lastError;
      for (const t of targetInfos.filter((x) => x.type === "page" || x.type === "iframe")) {
        if (!t.url.startsWith("http://")) continue;
        try {
          if (!frameSessions.has(t.targetId)) {
            frameSessions.set(t.targetId, await attachTarget(t.targetId));
            await cdp.send("Page.enable", {}, frameSessions.get(t.targetId));
          }
          const sid = frameSessions.get(t.targetId);
          if (t.url.includes(urlFragment)) {
            return await evalInTarget(sid, expression);
          }
          if (t.type !== "page") continue;
          const tree = await cdp.send("Page.getFrameTree", {}, sid);
          const findFrame = (node) => {
            if (node.frame?.url?.includes(urlFragment)) return node.frame.id;
            for (const child of node.childFrames || []) {
              const match = findFrame(child);
              if (match) return match;
            }
            return undefined;
          };
          const frameId = findFrame(tree.frameTree);
          if (frameId) {
            const { executionContextId } = await cdp.send(
              "Page.createIsolatedWorld",
              { frameId, worldName: "smoke-inspect", grantUniversalAccess: true },
              sid,
            );
            const res = await cdp.send(
              "Runtime.evaluate",
              { expression, contextId: executionContextId, awaitPromise: true, returnByValue: true },
              sid,
            );
            if (res.exceptionDetails) {
              throw new Error(res.exceptionDetails.exception?.description || "CDP frame eval failed");
            }
            return res.result?.value;
          }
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
      evalInPopup: (expression) => evalInTarget(popupSessionId, expression),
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
  const pwPackage = "playwright";
  const pwModule = process.env.PLAYWRIGHT_PATH
    ? await import(/* @vite-ignore */ pathToFileURL(process.env.PLAYWRIGHT_PATH).href)
    : await import(/* @vite-ignore */ pwPackage);
  const pw = pwModule.default ?? pwModule;
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), `opencc-${browser}-smoke-`));

  if (browser === "chromium" || browser === "edge") {
    const expectedName = JSON.parse(await fsp.readFile(path.join(extDir, "manifest.json"), "utf8")).name;
    const context = await pw.chromium.launchPersistentContext(profileDir, {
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
    return runPlaywrightSession({ browser, context, popupUrl, extDir, fixtures, profileDir });
  }

  if (browser === "firefox") {
    const rdpPort = await getFreePort();
    const context = await pw.firefox.launchPersistentContext(profileDir, {
      headless: true,
      args: ["-start-debugger-server", String(rdpPort)],
      firefoxUserPrefs: {
        "devtools.debugger.remote-enabled": true,
        "devtools.debugger.prompt-connection": false,
        "xpinstall.signatures.required": false,
      },
    });
    const popupUrl = await installFirefoxTempAddon(rdpPort, extDir);
    return runPlaywrightSession({ browser: "firefox", context, popupUrl, extDir, fixtures, profileDir });
  }

  throw new Error(`Unsupported browser: ${browser}`);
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
    } else {
      result = await runPlaywrightBrowser(browser, extDir, fixtures);
    }
    if (outPath) {
      await fsp.mkdir(path.dirname(outPath), { recursive: true });
      await fsp.writeFile(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
    }
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await fixtures.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
