# 執行架構 / Runtime Architecture

本文件說明目前官方 OpenCC 執行路徑；開發與發布指令見[貢獻指南](./CONTRIBUTING.md)，產品用語見[術語表](./GLOSSARY.md)。
This document describes the current official OpenCC runtime. See the [contributing guide](./CONTRIBUTING.md) for commands and the [glossary](./GLOSSARY.md) for product terms.

## 模組責任 / Responsibilities

| 位置 / Location               | 責任 / Responsibility                                                                                                                                                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entrypoints/`                | WXT 背景、內容腳本（`allFrames: true`）、彈出視窗及設定頁。/ WXT background, content (`allFrames: true`), popup, and options entrypoints.                                                                                  |
| `src/application/official/`   | 正式產品的預設組態清單、設定、主機驗證、多框架分派、訊息、DOM 原文快照、批次及引擎橋接。/ Production presets, settings, hostname helpers, multi-frame tab conversion, DOM original snapshots, batching, and engine bridge. |
| `public/opencc/`              | 隨套件提供的 Worker、記憶體感知 Host、WASM、模型與聲明。/ Bundled Worker, memory-aware host, WASM, models, and notices.                                                                                                    |
| `src/platform/`               | 共用瀏覽器 API 邊界與 `frameId`／`listHttpFrameIds` 包裝。/ Shared browser API boundary with `frameId` and `listHttpFrameIds` helpers.                                                                                     |
| `src/runtime/messages.ts`     | 正式執行期訊息與回應型別定義。/ Typed official runtime request and response contracts.                                                                                                                                     |
| `src/build/manifest.ts`       | 瀏覽器 Manifest 與權限。/ Browser manifests and permissions.                                                                                                                                                               |
| `scripts/opencc-feasibility/` | 固定來源重建、優化等級評估、參考實作及驗證工具。/ Pinned-source rebuild, optimization comparator, reference implementation, and verification tools.                                                                        |
| `scripts/browser-smoke/`      | 跨瀏覽器（Edge／Chromium／Firefox）實機冒煙測試工具。/ Cross-browser live smoke runner for Edge, Chromium, and Firefox.                                                                                                    |

舊版同步轉換引擎與控制器模組已全面退役移除。
Legacy synchronous conversion modules and controllers have been fully retired and removed.

## 執行路徑與 Manifest / Runtime path and manifest

彈出視窗或內容腳本透過背景送出批次；Chromium 在 offscreen document 中管理序列化 Worker（具直發快速路徑，僅於尚未建立或接收端遺失時查詢 `runtime.getContexts`），Firefox 使用背景頁面。Worker 每次保留一組有效組態，並在需要時依組態按需掛載設定檔與字典（`mmseg` 完全略過 13.99 MiB Jieba 模型與詞典）。
Popup or content code sends batches through the background. Chromium hosts the serialized Worker in an offscreen document (with a direct-send fast path that only checks `runtime.getContexts` on cold start or receiver loss); Firefox uses its background page. The Worker holds one active configuration and mounts only the resources referenced by that configuration (`mmseg` skips the 13.99 MiB Jieba files completely).

Worker 依模式與記憶體狀態自動回收：`mmseg` 閒置 5 分鐘、正常 `Jieba` 閒置 3 分鐘終止，若 `memoryBytes >= 192 MiB` 則於 15 秒後快速回收；組態變更、錯誤或 120 秒逾時立即終止。
Workers reclaim memory via mode- and memory-aware idle timeouts: 5 minutes for `mmseg`, 3 minutes for normal Jieba, or 15 seconds when `memoryBytes >= 192 MiB`; configuration switches, errors, or 120 s timeouts terminate immediately.

Chrome／Edge 使用 module service worker，Firefox 使用 module `background.scripts`。靜態內容腳本於 `document_idle` 在 HTTP/HTTPS 頂層網頁與內嵌 `iframe`（`all_frames: true`）啟動。手動整頁轉換透過 `scripting.listHttpFrameIds` 彙總可存取框架並僅對缺漏框架補注入一次；右鍵選取轉換則依 `info.frameId` 精準送往目標框架。
Chrome/Edge use a module service worker; Firefox uses module `background.scripts`. Static content scripts run at `document_idle` across HTTP/HTTPS top-level pages and embedded `iframe`s (`all_frames: true`). Manual active-tab conversion discovers accessible HTTP frames via `scripting.listHttpFrameIds` and injects missing frames at most once; selection context menus target the clicked `info.frameId`.

共用權限為 `storage`、`contextMenus`、`scripting`、`activeTab` 及 HTTP/HTTPS 主機存取；Chromium 額外使用 `offscreen`。CSP 允許本機 WASM 編譯，Firefox ID 為 `opencc-extension@cf5146`。
Shared permissions are `storage`, `contextMenus`, `scripting`, `activeTab`, and HTTP/HTTPS host access; Chromium adds `offscreen`. CSP permits local WASM compilation, and the Firefox ID is `opencc-extension@cf5146`.

## 設定、DOM 與快取 / Settings, DOM, and caching

`officialOpenCC` 第 3 版設定保存預設組態、分詞方式及逐主機組態（無縫沿用第 2 版設定，不再包含移轉提示欄位）。網站自動轉換必須逐個完全相同的主機名稱啟用；同源 `iframe` 會依自身主機名稱自動套用，跨源第三方 `iframe` 須個別啟用。
Version-3 `officialOpenCC` settings store default preset/mode and per-host configurations (upgrading v2 settings seamlessly without a migration notice). Automatic conversion must be enabled per exact hostname; same-origin `iframe`s match their own hostname automatically while cross-origin `iframe`s remain isolated unless individually enabled.

DOM 轉換以 `WeakMap` 追蹤最高 `262,144` UTF-16 字元（512 KiB）的節點原文快照與部分選取基準，支援免重載切換轉換組態；若轉換後節點遭外部程式或使用者修改，則以新文字作為新原文。唯有已轉換過超過 `262,144` 字元節點的頁面在切換組態時才退回要求重新載入。
DOM conversion tracks node originals up to `262,144` UTF-16 chars (512 KiB) in a `WeakMap`, enabling reload-free configuration switching across full-node and selection edits; externally mutated nodes reset to the mutated text as a fresh original. Only pages that converted an oversized (`> 262,144`-char) node require reload when switching configuration.

批間讓出改採無 4 ms 夾制的 `scheduler.yield()`／`MessageChannel`，自動轉換根節點採雙向祖先／後代去重合併。頁面本機 LRU 快取依組態與原文索引，最多 2,048 筆及約 512 KiB UTF-16 估計大小，不跨分頁共用。
Inter-batch yields use `scheduler.yield()`/`MessageChannel` to avoid 4 ms nested timer clamping, and `enqueue()` deduplicates dynamic roots bidirectionally. The page-local LRU cache holds up to 2,048 entries / ~512 KiB UTF-16 key+value storage per frame.

## 引擎維護與驗證 / Engine maintenance and verification

引擎及模型受 `scripts/opencc-feasibility/artifact-lock.json` 與 `engine-resources.json` 雜湊約束（目前隨附來自 GitHub Actions run `52127211557` 之 11 組態／17 設定檔、16 MiB `-O2` WASM 產物，共 42 個鎖定檔案）。透過 [.github/workflows/build-official-engine.yml](./.github/workflows/build-official-engine.yml) 可於 GitHub Actions Linux 上以 `INITIAL_MEMORY=16 MiB` 建置 `-O2`／`-O3` 候選並比對原生 parity 與速度，或於本機執行 `npm run update:official`、`verify:official` 與 `verify:official:parity`。
Engine binaries and models are pin-locked via `scripts/opencc-feasibility/artifact-lock.json` and `engine-resources.json` (currently bundling the 11-preset / 17-config, 16 MiB `-O2` WASM build from GitHub Actions run `52127211557`, 42 locked files total). [.github/workflows/build-official-engine.yml](./.github/workflows/build-official-engine.yml) builds and compares `-O2` vs `-O3` candidates alongside local `update:official`, `verify:official`, and `verify:official:parity`.
