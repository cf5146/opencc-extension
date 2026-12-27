# 瀏覽器商店與 Firefox AMO 上架就緒指南 / Browser Store and Firefox AMO Readiness

本文件整理 Chrome Web Store、Microsoft Edge Add-ons 與 Mozilla Add-ons（AMO）審查與上架所需的清單、權限說明、可重現建置指引與雙語商店文案。**本文件僅提供就緒資料，不代表目前已在任何商店提交、審核通過或完成 Firefox XPI 簽署。**
This document organizes checklists, permission justifications, reproducible build instructions, and bilingual store copy for Chrome Web Store, Microsoft Edge Add-ons, and Mozilla Add-ons (AMO). **This readiness package does not imply prior submission, store approval, or Firefox XPI signing.**

---

## 1. 商店識別與目前狀態 / Store Identity & Status

| 通路 / Channel         | 目前狀態 / Status                                                                                                                    | 關鍵設定 / Configuration                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Chrome Web Store       | 尚未建立或連結已驗證商店上架頁 / No verified listing configured                                                                      | MV3 `service_worker` + `offscreen`（Chrome 116+）                           |
| Microsoft Edge Add-ons | 尚未建立或連結已驗證商店上架頁 / No verified listing configured                                                                      | MV3 `service_worker` + `offscreen`（Edge 116+）                             |
| Firefox Add-ons (AMO)  | 已設定獨立 ID `opencc-extension@cf5146`，尚未提交、註冊或簽署 XPI / Configured ID `opencc-extension@cf5146`; not submitted or signed | MV3 `background.scripts` + `data_collection_permissions.required: ["none"]` |
| GitHub Releases        | 透過 `prepare-release.yml` → `release.yml` 發布三個 ZIP 與 `SHA256SUMS` / Publishes three ZIPs and `SHA256SUMS`                      | [release.yml](../.github/workflows/release.yml)                             |

---

## 2. Manifest 與圖示稽核 / Manifest & Icon Audit

由 [src/build/manifest.ts](../src/build/manifest.ts) 與 [entrypoints/content.ts](../entrypoints/content.ts) 產生的最終 MV3 Manifest 經 `scripts/verify-build-output.mjs` 驗證：
The final MV3 manifest generated from [src/build/manifest.ts](../src/build/manifest.ts) and [entrypoints/content.ts](../entrypoints/content.ts) is verified by `scripts/verify-build-output.mjs`:

- **圖示 / Icons**：原始碼位於 [public/icon.png](../public/icon.png)（128×128 px，3,056 bytes），建置後輸出至各瀏覽器套件根目錄 `icon.png`，同時用於 `icons["128"]` 與 `action.default_icon["128"]`；商店上架表單另需準備高解析宣傳圖與截圖。
  Source asset [public/icon.png](../public/icon.png) (128×128 px, 3,056 bytes) is emitted to bundle root `icon.png` for `icons["128"]` and `action.default_icon["128"]`; store dashboards additionally require promotional tiles and screenshots.
- **內容安全政策 / CSP**：`script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`（不使用 `'unsafe-eval'`、不載入遠端指令碼或 CDN）。
  `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'` (no `'unsafe-eval'`, remote scripts, or CDNs).
- **Web Accessible Resources**：不宣告（WASM 與詞典只在擴充來源的 Offscreen 或背景頁面執行）。
  Omitted (WASM and dictionaries execute solely within extension-origin offscreen or background contexts).
- **Firefox 資料蒐集聲明 / Firefox data collection declaration**：`browser_specific_settings.gecko.data_collection_permissions.required = ["none"]`，符合本機轉換且無遙測或伺服器傳輸。
  Declares `["none"]`, matching local conversion without telemetry or server transmission.

---

## 3. 權限審查說明模板 / Permission Justification Templates

提交各平台審查表單時可直接引用的單一用途說明（詳見 [PRIVACY.md](../PRIVACY.md)）：
Single-purpose justifications ready for store and AMO review forms (see [PRIVACY.md](../PRIVACY.md) for policy details):

| 權限 / Permission                                                      | 審查說明（繁體中文）                                                                                                                                                                                                                            | Reviewer Justification (English)                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                                              | 以 `storage.local` 的 `officialOpenCC` 第 3 版結構在本機儲存使用者偏好的預設組態、分詞方式與精確主機網站規則。                                                                                                                                  | Stores user default preset, segmentation mode, and exact-host automatic-conversion rules locally under `storage.local` (`officialOpenCC` v3).                                                                                                                                           |
| `activeTab`                                                            | 僅於使用者點擊「轉換目前網頁」時取得目前分頁網址與 ID，用以發送頁面轉換要求。                                                                                                                                                                   | Reads the active tab ID and URL only upon explicit user action ("Convert Current Page") to trigger page conversion.                                                                                                                                                                     |
| `scripting`                                                            | (1) 探索分頁內可存取的 HTTP/HTTPS 框架 ID 以執行一致的框架轉換；(2) 若目標框架尚未載入內容腳本（例如剛安裝尚未重新整理），補注入一次內容腳本。不執行遠端程式碼。                                                                                | (1) Lists accessible HTTP/HTTPS frame IDs when converting the active tab; (2) injects the bundled content script at most once when missing (e.g., before tab reload after install). Never executes remote code.                                                                         |
| `contextMenus`                                                         | 提供「轉換選取的中文字」右鍵選單，並依 `frameId` 精準轉換使用者在主頁或內嵌框架中選取的文字。                                                                                                                                                   | Provides the "Convert Selected Chinese Text" context menu entry, targeting the exact `frameId` of the user's selection.                                                                                                                                                                 |
| `offscreen`（僅 Chromium）                                             | 依 MV3 規範在擴充來源的 Offscreen 文件中承載單一序列化 WebAssembly Worker 執行環境，避免在 Service Worker 或網頁環境載入大型字典。                                                                                                              | Hosts the bundled single serialized WebAssembly Worker inside an extension-origin offscreen document per Chromium MV3 requirements.                                                                                                                                                     |
| `host_permissions`（`http://*/*`, `https://*/*`）＋ `all_frames: true` | 在使用者手動轉換或明確 opt-in 啟用精確主機名稱自動轉換時，於頂層網頁及其內嵌 HTTP/HTTPS `iframe` 讀取並替換文字節點；跨源第三方 `iframe` 僅在使用者手動轉換該分頁或為該第三方主機個別啟用規則時才會自動轉換。不將任何頁面內容傳送至外部伺服器。 | Enables static content-script execution across HTTP/HTTPS top-level pages and embedded `iframe`s for manual requests or opt-in exact-host automatic conversion. Cross-origin third-party `iframe`s never inherit the parent host rule automatically. No page content leaves the device. |

---

## 4. AMO / 商店審查者可重現建置指引 / Reviewer Reproducible Build Instructions

本擴充功能**沒有執行期 npm 相依套件**，所有建置工具固定於 `package-lock.json`，C++／WASM 引擎與詞典固定於 `scripts/opencc-feasibility/artifact-lock.json`：
This extension has **zero runtime npm dependencies**. All build tooling is pinned in `package-lock.json`, and the bundled C++/WASM engine and dictionaries are pinned in `scripts/opencc-feasibility/artifact-lock.json`:

```sh
# 1. 需要 Node.js 24（或 package.json engines 所列版本）
#    Requires Node.js 24 (or a version matching package.json engines)
node --version

# 2. 依鎖定檔離線安裝開發建置依賴（停用任意 install 腳本）
#    Install pinned build dependencies offline without lifecycle scripts and prepare WXT types
npm ci --ignore-scripts
node_modules/.bin/wxt prepare

# 3. 驗證官方 WASM 與資源 SHA-256、品質與所有測試
#    Verify official WASM/resource SHA-256 hashes, linting, types, and all unit/integration tests
npm run verify:official
npm run lint
npm run typecheck
npm test

# 4. 建置目標套件並驗證 Manifest 與雜湊
#    Build target extension package and verify manifest and bundled hashes
npm run build:firefox
node scripts/verify-build-output.mjs firefox
node scripts/verify-official-assets.mjs firefox

# 5. 產生可比對的發佈壓縮包（與 Release ZIP 結構相同）
#    Produce reproducible distribution ZIP archives matching release packaging
npm run dist
```

- 針對 Firefox AMO 原始碼審查，目前隨附之 `public/opencc/engine/opencc.wasm`（`653,187` bytes，16 MiB 初始記憶體，`-O2`）由 GitHub Actions workflow [build-official-engine.yml](../.github/workflows/build-official-engine.yml) run `52127211557` 以未修改的 `BYVoid/OpenCC ver.1.4.2`（`025f371dc76b598d77384fbdab90c937471844d8`）、`emsdk 4.0.22` 與 `artifact-lock.json` 內記錄之鎖定 `adapter/` 雜湊重現建置，詳細步驟見 [scripts/opencc-feasibility/README.md](../scripts/opencc-feasibility/README.md)。
  For Firefox AMO source review, the bundled `public/opencc/engine/opencc.wasm` (`653,187` bytes, 16 MiB initial memory, `-O2`) was built cleanly from unmodified `BYVoid/OpenCC ver.1.4.2` (`025f371dc76b598d77384fbdab90c937471844d8`), `emsdk 4.0.22`, and the exact pinned `adapter/` hashes in `artifact-lock.json` via [build-official-engine.yml](../.github/workflows/build-official-engine.yml) (run `52127211557`); see [scripts/opencc-feasibility/README.md](../scripts/opencc-feasibility/README.md).

---

## 5. 上架檢查清單 / Pre-Submission Checklists

### Firefox AMO

- [ ] 使用維護者 AMO 帳號確認並保留獨立識別碼 `opencc-extension@cf5146`（若被佔用須更新 `src/build/manifest.ts` 與測試後再建置）。
      Verify and claim the configured extension ID `opencc-extension@cf5146` under the maintainer's AMO account (update `src/build/manifest.ts` and tests before rebuilding if taken).
- [ ] 確認表單中「Does your extension transmit or collect data?」選擇 **No**，與 `data_collection_permissions.required: ["none"]` 一致。
      Select **No** for "Does your extension transmit or collect data?" in AMO submission metadata to match `data_collection_permissions.required: ["none"]`.
- [ ] 檢附上述「第 4 節可重現建置指引」作為 Source Code Upload 審查說明（因包含打包與 WASM 產物）。
      Attach Section 4 ("Reviewer Reproducible Build Instructions") in the AMO Source Code Upload notes for bundled JS and WASM review.
- [ ] 於目標版號之實際 Firefox 瀏覽器完成手動與 `browser-smoke.yml` 驗證後再發布簽署版本。
      Complete manual checks and `browser-smoke.yml` verification on the target Firefox release before publishing the signed XPI.

### Chrome Web Store / Microsoft Edge Add-ons

- [ ] 確認 Single Purpose（單一用途）描述聚焦於「離線中文繁簡與區域詞彙網頁轉換」。
      Confirm the Single Purpose declaration focuses strictly on offline Chinese script and regional-vocabulary conversion.
- [ ] 填入第 3 節之權限與廣域主機存取（`http://*/*`、`https://*/*`、`all_frames: true`）合理性說明，並附上 [PRIVACY.md](../PRIVACY.md) 公開隱私政策連結。
      Provide the Section 3 permission and broad host-access (`http://*/*`, `https://*/*`, `all_frames: true`) justifications together with a public link to [PRIVACY.md](../PRIVACY.md).
- [ ] 上傳 128×128 圖示、440×280 / 1400×560 宣傳圖及實際擴充功能操作截圖（需顯示彈出視窗與頁面轉換效果）。
      Upload the 128×128 icon, 440×280 / 1400×560 promotional tiles, and real screenshots showing popup preview and webpage conversion.

---

## 6. 雙語商店上架文案草稿 / Bilingual Listing Copy Draft

### 繁體中文（台灣）

- **簡短描述**：使用官方 OpenCC 1.4.2 與 WebAssembly Jieba，在本機離線轉換網頁、內嵌框架、選取文字與輸入內容之繁簡中文與區域詞彙。
- **詳細說明**：
  - 採用官方 BYVoid/OpenCC 1.4.2 引擎、離線詞典與 WASM Jieba 分詞，所有轉換完全在本機瀏覽器執行，不連接外部伺服器、不追蹤瀏覽紀錄。
  - 提供 11 組官方中文轉換組態（包含 `s2twp`、`s2tw`、`s2t`、`s2hk`、`tw2sp`、`t2s`、`tw2s`、`hk2s`、`hk2sp`、`t2tw`、`t2hk`；支援分詞的 6 組預設使用 Jieba 並可切換 mmseg，其餘 5 組介面鎖定為 mmseg）。
  - 支援「轉換目前網頁」（含網頁內嵌 HTTP/HTTPS `iframe`）、右鍵選單「轉換選取的中文字」（保留原有標籤與事件處理器）以及彈出視窗即時預覽。
  - 支援免重載頁面切換轉換組態（超過單一 262,144 字元上限的極大節點例外）。
  - 提供逐網站精確主機名稱的 opt-in 自動轉換：子網域與跨源第三方 `iframe` 各自獨立管理。

### English

- **Short Summary**: Convert Chinese webpages, embedded frames, selections, and pasted text offline using official OpenCC 1.4.2 and WebAssembly Jieba.
- **Detailed Description**:
  - Powered by official BYVoid/OpenCC 1.4.2 with bundled dictionaries and WASM Jieba segmentation. All conversion runs 100% locally in your browser with zero external requests, CDNs, or telemetry.
  - Offers official OpenCC Chinese presets (defaulting to `s2twp` with Jieba; `mmseg` is selectable or explicitly locked for presets without official upstream Jieba configs).
  - Supports full-page conversion (including accessible HTTP/HTTPS `iframe`s), context-menu selection conversion (preserving DOM elements and event handlers), and live popup text preview.
  - Allows reload-free configuration switching on converted pages (with a 262,144 UTF-16 char per-node snapshot cap).
  - Supports opt-in exact-hostname automatic conversion: subdomains and cross-origin `iframe`s never inherit rules automatically.
