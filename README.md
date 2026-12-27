# OpenCC 瀏覽器擴充功能 / OpenCC Browser Extension

由 [cf5146](https://github.com/cf5146/opencc-extension) 獨立維護，源自 Tony Chan 的擴充功能，採用官方 BYVoid/OpenCC 1.4.2 與 WebAssembly Jieba。引擎、字典及模型皆隨擴充功能提供，文字在本機處理。
Independently maintained by [cf5146](https://github.com/cf5146/opencc-extension), based on Tony Chan’s extension, using official BYVoid/OpenCC 1.4.2 and WebAssembly Jieba. Engine, dictionaries, and models are bundled; text is processed locally.

## 取得與安裝 / Distribution and installation

從本儲存庫的 [Releases](https://github.com/cf5146/opencc-extension/releases) 取得產物，或依[貢獻指南](./CONTRIBUTING.md)自行建置。此獨立版本尚未提交或上架任何 Chrome、Edge 或 Firefox 商店；上架檢查清單與審查指引見[商店與 AMO 就緒指南](./docs/store-and-amo-readiness.md)。
Get artifacts from this repository’s [Releases](https://github.com/cf5146/opencc-extension/releases), or build using the [contributing guide](./CONTRIBUTING.md). No Chrome, Edge, or Firefox store listing is submitted or verified yet; see [store and AMO readiness](./docs/store-and-amo-readiness.md) for reviewer checklists.

Firefox ID 為 `opencc-extension@cf5146`，尚未經 AMO 提交或簽署。舊版安裝與設定不會跨 ID 自動移轉；ZIP 不代表一般 Firefox 可安裝的已簽署版本。詳細所有權與上架事項見[維護與發布識別](./docs/maintainer-and-release-identity.md)。
The Firefox ID is `opencc-extension@cf5146` and has not been submitted to AMO or signed. Old installations and settings do not migrate across IDs; a ZIP is not a signed package for ordinary Firefox installations. See [maintainer and release identity](./docs/maintainer-and-release-identity.md).

Chrome／Edge 需要 `runtime.getContexts`（116+）。本地實機驗證涵蓋 Microsoft Edge 冒煙檢查；Chrome 與 Firefox 在 CI 具建置與獨立 `browser-smoke.yml` 檢查，但正式上架前仍應依實際目標版本驗證。
Chrome/Edge require `runtime.getContexts` (116+). Local runtime checks cover Microsoft Edge smoke tests; Chrome and Firefox have CI builds and a dedicated `browser-smoke.yml` workflow, which remain separate from formal store approval.

## 轉換設定 / Conversion options

本專案定義 **11 種中文預設組態**（並對上游 OpenCC 1.4.2 未提供 `*_jieba.json` 的 5 種組態鎖定為 `mmseg`）。目前預設套件隨附前 5 種已鎖定雜湊之組態；待透過 [build-official-engine.yml](./.github/workflows/build-official-engine.yml) 重建並更新鎖定檔後，即可啟用完整 11 種組態：
The codebase defines **11 Chinese presets**, locking the 5 presets that lack upstream `*_jieba.json` in OpenCC 1.4.2 to `mmseg`. Currently bundled engine assets ship the hash-locked 5-preset set; staging the artifact from [build-official-engine.yml](./.github/workflows/build-official-engine.yml) activates all 11 presets:

| 預設組態 / Preset | 方向 / Direction                                                    | 上游 Jieba 支援 / Upstream Jieba |
| ----------------- | ------------------------------------------------------------------- | -------------------------------- |
| `s2t`             | 簡體 → 繁體 / Simplified → Traditional                              | 支援 / Supported                 |
| `s2tw`            | 簡體 → 臺灣正體 / Simplified → Taiwan standard                      | 支援 / Supported                 |
| `s2twp`           | 簡體 → 臺灣詞彙，預設 / Simplified → Taiwan vocabulary, default     | 支援 / Supported                 |
| `s2hk`            | 簡體 → 香港繁體 / Simplified → Hong Kong standard                   | 支援 / Supported                 |
| `tw2sp`           | 臺灣正體 → 簡體詞彙 / Taiwan Traditional → Simplified vocabulary    | 支援 / Supported                 |
| `t2s`             | 繁體 → 簡體 / Traditional → Simplified                              | 僅 `mmseg` / `mmseg`-locked      |
| `tw2s`            | 臺灣正體 → 簡體 / Taiwan Traditional → Simplified                   | 僅 `mmseg` / `mmseg`-locked      |
| `hk2s`            | 香港繁體 → 簡體 / Hong Kong Traditional → Simplified                | 僅 `mmseg` / `mmseg`-locked      |
| `hk2sp`           | 香港繁體 → 簡體詞彙 / Hong Kong Traditional → Simplified vocabulary | 支援 / Supported                 |
| `t2tw`            | 繁體 → 臺灣正體 / Traditional → Taiwan standard                     | 僅 `mmseg` / `mmseg`-locked      |
| `t2hk`            | 繁體 → 香港繁體 / Traditional → Hong Kong standard                  | 僅 `mmseg` / `mmseg`-locked      |

支援 Jieba 的預設組態預設使用 Jieba，也可手動選擇 `mmseg`；不支援者介面會鎖定為 `mmseg`。發生錯誤時絕不會自動切換分詞方式。
Jieba-supported presets default to Jieba with `mmseg` as an explicit alternative; presets without upstream Jieba lock to `mmseg`. Errors never switch modes automatically.

## 使用方式 / Usage

1. 在彈出視窗選擇預設組態與分詞方式，再按「轉換目前網頁」（將涵蓋頂層頁面與可存取的 HTTP/HTTPS `iframe`）。
   Choose a preset and segmentation mode in the popup, then select Convert Current Page (covering the top frame and accessible HTTP/HTTPS `iframe`s).
2. 切換組態後無需重新載入網頁即可再次按「轉換目前網頁」從原文重新轉換；已啟用自動轉換的網站在修改該站設定後亦會自動以原文重轉（超過單一 262,144 字元上限的極大節點例外）。
   After changing configuration, click Convert Current Page again to re-convert from captured originals without reloading; auto-enabled sites also re-convert automatically when their site configuration changes (except pages that converted a single node exceeding 262,144 UTF-16 chars).
3. 在「原文」欄輸入文字，預覽並複製「轉換結果」；原文保留，關閉視窗後文字清除。
   Enter text in Original to preview and copy Result. Original input stays intact; popup text is cleared on close.
4. 選取網頁或 `iframe` 內的文字後，使用右鍵選單轉換；既有元素及事件處理器會保留。
   Use the context menu to convert selected text in the page or an `iframe` while preserving existing elements and event handlers.
5. 勾選「對此主機名稱自動轉換」，儲存此網站的組態並處理後續動態內容。規則只適用於完全相同的主機名稱，子網域與跨源第三方 `iframe` 須另行啟用。
   Enable automatic conversion for the exact hostname to save its configuration and process dynamic content. Subdomains and cross-origin `iframe`s must be enabled separately.

目前使用 `officialOpenCC` 第 3 版設定（無縫升級並沿用第 2 版 `officialOpenCC` 規則）；舊代全域自動轉換、自由語言配對與正規表示式規則已完全移除且不套用。
Settings use `officialOpenCC` version 3 (seamlessly upgrading version-2 `officialOpenCC` rules); legacy global auto-conversion, arbitrary locale pairs, and regex rules are retired and not applied.

## 限制與疑難排解 / Limits and troubleshooting

- 停用自動轉換不會還原已替換的文字；若轉換後的文字已被網頁指令碼或使用者改寫，下次轉換將視新內容為新原文。曾轉換超過 262,144 UTF-16 字元單一節點的頁面，切換組態時仍須重新載入。
  Disabling automatic conversion does not restore replaced text. Externally edited nodes are treated as fresh originals; pages that converted a single node exceeding 262,144 UTF-16 chars still require a reload when switching configurations.
- 受保護頁面無法轉換；內容腳本於 HTTP/HTTPS 框架執行。`script`/`style`、`code`/`pre`、編輯區域及 `translate=no` 內容會略過。
  Protected pages are unavailable. Content scripts run across HTTP/HTTPS frames, skipping `script`/`style`, `code`/`pre`, editable regions, and `translate=no`.
- 每個 `Text` 節點獨立轉換，跨節點語境不會合併。內嵌 NUL 或不合法 UTF-16 會被拒絕。
  Each `Text` node is converted independently without joining linguistic context across nodes. Embedded NUL and malformed UTF-16 are rejected.
- 首次 Jieba 初始化可能需要數秒，WASM 記憶體可能隨大型輸入增長；`mmseg` 只會按需掛載所需詞典並略過 Jieba 模型。組態變更或錯誤會立即終止 Worker；一般記憶體下 `mmseg` 閒置 5 分鐘、Jieba 閒置 3 分鐘終止，若線性記憶體達 192 MiB 以上則於 15 秒後快速回收。
  Initial Jieba setup may take seconds while `mmseg` lazily skips Jieba models. Workers terminate immediately on configuration changes or errors; idle termination runs after 5 minutes (`mmseg`), 3 minutes (Jieba), or 15 seconds when linear memory reaches >= 192 MiB.
- 文字、選取範圍、網址或設定改變後，過時結果會丟棄。失敗時待處理原文保留，先前已完成的頁面批次仍維持轉換。
  Stale results are discarded after text, selection, URL, or settings changes. On failure, pending originals remain intact and earlier completed batches stay converted.

## 文件與授權 / Documentation and license

- [開發、驗證與發布 / Development, verification, and releases](./CONTRIBUTING.md)
- [執行架構 / Runtime architecture](./MV3_NOTES.md)
- [產品術語 / Product glossary](./GLOSSARY.md)
- [隱私政策 / Privacy policy](./PRIVACY.md)
- [商店與 AMO 就緒指南 / Store and AMO readiness](./docs/store-and-amo-readiness.md)
- [版本紀錄 / Changelog](./CHANGELOG.md)
- [官方引擎重建 / Official engine rebuild](./scripts/opencc-feasibility/README.md)
- [效能方法與歷史證據 / Performance methods and historical evidence](./docs/short-node-performance.md)

應用程式採用 [MIT 授權](./LICENSE.txt)，保留 Tony Chan 原始版權。官方 OpenCC 與封裝元件的授權見[第三方聲明](./public/opencc/THIRD_PARTY_NOTICES.md)。
The application uses the [MIT license](./LICENSE.txt), retaining Tony Chan’s original copyright. See [third-party notices](./public/opencc/THIRD_PARTY_NOTICES.md) for official OpenCC and bundled components.
