# OpenCC Browser Extension

[繁體中文](#繁體中文) | [English](#english)

## 繁體中文

源自 Tony Chan 的擴充功能，採用官方 BYVoid/OpenCC 1.4.2 與 WebAssembly Jieba。引擎、字典及模型皆隨擴充功能提供，文字在本機處理。

### 取得與安裝

- Microsoft Edge（116 以上版本）：可自 [OpenCC - Microsoft Edge Addons](https://microsoftedge.microsoft.com/addons/detail/opencc/mdbpbkojhmbbeepkhehdllcjdefbahnh) 安裝。
- Chrome 與 Firefox：尚未於 Chrome Web Store 或 Firefox AMO 上架；Chrome（116 以上版本）或 Firefox 使用者可從 GitHub Releases 下載產物，或依[貢獻指南](./CONTRIBUTING.md)自行建置（Firefox 壓縮包尚未經 AMO 簽署）。

### 轉換設定

本擴充功能隨附 **11 種官方中文預設組態（共 17 組設定檔）**：

| 預設組態 | 方向                    | 分詞方式                 |
| -------- | ----------------------- | ------------------------ |
| `s2t`    | 簡體 → 繁體             | 支援 Jieba（可選 mmseg） |
| `s2tw`   | 簡體 → 臺灣正體         | 支援 Jieba（可選 mmseg） |
| `s2twp`  | 簡體 → 臺灣詞彙（預設） | 支援 Jieba（可選 mmseg） |
| `s2hk`   | 簡體 → 香港繁體         | 支援 Jieba（可選 mmseg） |
| `tw2sp`  | 臺灣正體 → 簡體詞彙     | 支援 Jieba（可選 mmseg） |
| `t2s`    | 繁體 → 簡體             | 僅支援 `mmseg`           |
| `tw2s`   | 臺灣正體 → 簡體         | 僅支援 `mmseg`           |
| `hk2s`   | 香港繁體 → 簡體         | 僅支援 `mmseg`           |
| `hk2sp`  | 香港繁體 → 簡體詞彙     | 支援 Jieba（可選 mmseg） |
| `t2tw`   | 繁體 → 臺灣正體         | 僅支援 `mmseg`           |
| `t2hk`   | 繁體 → 香港繁體         | 僅支援 `mmseg`           |

支援 Jieba 的組態預設使用 Jieba，也可手動切換為 `mmseg`；其餘 5 種組態於介面鎖定為 `mmseg`。發生錯誤時不會自動切換分詞方式。

### 使用方式

1. 在彈出視窗選擇預設組態與分詞方式，點擊「轉換目前網頁」（涵蓋頂層頁面與可存取的 HTTP/HTTPS `iframe`）。
2. 切換組態後無需重新載入網頁即可再次點擊「轉換目前網頁」從原文重轉；已啟用自動轉換的網站於修改設定後亦會自動以原文重轉。
3. 在「原文」欄輸入文字即可預覽並複製「轉換結果」；原文保留，關閉視窗後內容清除。
4. 選取網頁或 `iframe` 內的文字後，使用右鍵選單轉換選取範圍，同時保留既有元素與事件處理器。
5. 勾選「對此主機名稱自動轉換」，儲存該網站的組態並自動轉換後續動態內容。規則僅適用於完全相同的主機名稱，子網域與跨源第三方 `iframe` 須個別啟用。

目前使用 `officialOpenCC` 第 3 版設定。

### 限制與疑難排解

- 停用自動轉換不會還原已替換的文字；若轉換後的文字已被網頁腳本或使用者改寫，下次轉換將視新內容為新原文。曾轉換超過 `262,144` 個 UTF-16 字元單一節點的頁面，切換組態時仍須重新載入。
- 受保護頁面無法轉換；內容腳本於 HTTP/HTTPS 框架執行，並略過 `script`、`style`、`pre`、`code`、編輯區域及 `translate=no` 內容。
- 每個 `Text` 節點獨立轉換，不會跨節點合併語境。
- 首次使用 Jieba 初始化可能需要數秒；`mmseg` 只會按需載入所需詞典並略過 Jieba 模型。

### 文件與授權

- [開發、驗證與發布](./CONTRIBUTING.md)
- [執行架構](./MV3_NOTES.md)
- [產品術語](./GLOSSARY.md)
- [隱私政策](./PRIVACY.md)
- [商店與 AMO 就緒指南](./docs/store-and-amo-readiness.md)
- [版本紀錄](./CHANGELOG.md)
- [官方引擎重建](./scripts/opencc-feasibility/README.md)
- [效能方法與歷史證據](./docs/short-node-performance.md)

應用程式採用 [MIT 授權](./LICENSE.txt)，保留 Tony Chan 原始版權。官方 OpenCC 與封裝元件的授權見[第三方聲明](./public/opencc/THIRD_PARTY_NOTICES.md)。

---

## English

Based on Tony Chan’s extension, using official BYVoid/OpenCC 1.4.2 and WebAssembly Jieba. Engine, dictionaries, and models are bundled; text is processed locally.

### Installation

- Microsoft Edge (116+): Install from [OpenCC - Microsoft Edge Addons](https://microsoftedge.microsoft.com/addons/detail/opencc/mdbpbkojhmbbeepkhehdllcjdefbahnh).
- Chrome and Firefox: Store listings on Chrome Web Store and Firefox AMO are not yet published. Chrome (116+) and Firefox users can download artifacts from GitHub Releases or build from source using the [contributing guide](./CONTRIBUTING.md) (the Firefox ZIP is unsigned).

### Conversion Options

The extension bundles **11 official Chinese presets (17 configurations)**:

| Preset  | Direction                                     | Segmentation       |
| ------- | --------------------------------------------- | ------------------ |
| `s2t`   | Simplified → Traditional                      | Jieba (or `mmseg`) |
| `s2tw`  | Simplified → Taiwan standard                  | Jieba (or `mmseg`) |
| `s2twp` | Simplified → Taiwan vocabulary (default)      | Jieba (or `mmseg`) |
| `s2hk`  | Simplified → Hong Kong standard               | Jieba (or `mmseg`) |
| `tw2sp` | Taiwan Traditional → Simplified vocabulary    | Jieba (or `mmseg`) |
| `t2s`   | Traditional → Simplified                      | `mmseg` only       |
| `tw2s`  | Taiwan Traditional → Simplified               | `mmseg` only       |
| `hk2s`  | Hong Kong Traditional → Simplified            | `mmseg` only       |
| `hk2sp` | Hong Kong Traditional → Simplified vocabulary | Jieba (or `mmseg`) |
| `t2tw`  | Traditional → Taiwan standard                 | `mmseg` only       |
| `t2hk`  | Traditional → Hong Kong standard              | `mmseg` only       |

Presets with upstream Jieba support default to Jieba with `mmseg` as an explicit alternative; the remaining 5 presets lock to `mmseg` in the UI. Errors never switch segmentation modes automatically.

### Usage

1. Choose a preset and segmentation mode in the popup, then click Convert Current Page (covering the top frame and accessible HTTP/HTTPS `iframe`s).
2. After changing configuration, click Convert Current Page again to re-convert from originals without reloading; auto-enabled sites also re-convert automatically when their site configuration changes.
3. Enter text in Original to preview and copy Result. Original input stays intact; popup text is cleared on close.
4. Select text inside a page or `iframe` and use the context menu to convert the selection while preserving existing elements and event handlers.
5. Enable automatic conversion for the exact hostname to save its configuration and process dynamic content. Subdomains and cross-origin `iframe`s must be enabled separately.

Settings use `officialOpenCC` version 3.

### Limits and Troubleshooting

- Disabling automatic conversion does not restore replaced text. Externally edited nodes are treated as fresh originals; pages that converted a single node exceeding `262,144` UTF-16 characters still require a reload when switching configurations.
- Protected pages are unavailable. Content scripts run across HTTP/HTTPS frames, skipping `script`, `style`, `pre`, `code`, editable regions, and `translate=no`.
- Each `Text` node is converted independently without joining linguistic context across nodes.
- Initial Jieba setup may take a few seconds, whereas `mmseg` lazily loads only its required dictionaries and skips Jieba models.

### Documentation and License

- [Development, verification, and releases](./CONTRIBUTING.md)
- [Runtime architecture](./MV3_NOTES.md)
- [Product glossary](./GLOSSARY.md)
- [Privacy policy](./PRIVACY.md)
- [Store and AMO readiness](./docs/store-and-amo-readiness.md)
- [Changelog](./CHANGELOG.md)
- [Official engine rebuild](./scripts/opencc-feasibility/README.md)
- [Performance methods and historical evidence](./docs/short-node-performance.md)

The application uses the [MIT license](./LICENSE.txt), retaining Tony Chan’s original copyright. See [third-party notices](./public/opencc/THIRD_PARTY_NOTICES.md) for official OpenCC and bundled components.
