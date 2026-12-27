# 隱私政策 / Privacy Policy

## 本機處理 / Local processing

擴充功能使用隨套件提供的官方 OpenCC 引擎、字典及模型，在本機 Worker 轉換網頁、內嵌框架、選取範圍及彈出視窗文字。轉換不下載模型或使用 CDN，也不將文字或瀏覽紀錄傳送至伺服器；沒有分析追蹤或廣告服務。
The extension converts pages, embedded frames, selections, and popup text in a local Worker using bundled official OpenCC engine files, dictionaries, and models. Conversion downloads no models, uses no CDN, and sends no text or browsing history to servers. It includes no analytics, tracking, or advertising services.

## 儲存資料 / Stored data

設定使用 `storage.local` 中的 `officialOpenCC` 第 3 版資料（無縫沿用第 2 版資料），包括預設組態、分詞方式與已啟用的精確主機網站規則。
Settings use version-3 `officialOpenCC` data in `storage.local` (upgrading v2 seamlessly): default preset, segmentation mode, and enabled exact-host site rules.

彈出視窗輸入與結果不持久儲存，關閉後即清除。頁面原文快照（`WeakMap`，上限單節點 262,144 UTF-16 字元）與結果快取僅存於頁面執行期記憶體中，不跨分頁共用；Worker 在組態變更、錯誤或記憶體感知閒置後終止。「複製結果」會將文字寫入系統剪貼簿。
Popup input and results are not persisted and are cleared on close. Per-node original snapshots (`WeakMap`, capped at 262,144 UTF-16 chars) and result caches live strictly in page memory and are never shared across tabs; the Worker terminates on configuration changes, errors, or memory-aware idle timeouts. Copy Result writes text to the system clipboard.

## 權限 / Permissions

| 權限 / Permission                                              | 用途 / Purpose                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `storage`                                                      | 儲存本機設定與逐站規則。/ Store local settings and per-site rules.                                                                                                                                                                                                                                           |
| `activeTab`                                                    | 處理使用者要求的目前分頁操作。/ Handle user-requested active-tab operations.                                                                                                                                                                                                                                 |
| `scripting`                                                    | 探索目前分頁的 HTTP/HTTPS 框架 ID，並於內容腳本未就緒時補注入一次。/ Discover accessible HTTP/HTTPS frame IDs in the active tab and attempt one fallback content-script injection when missing.                                                                                                              |
| `contextMenus`                                                 | 轉換選取文字的右鍵選單（依 `frameId` 鎖定對應框架）。/ Provide selection conversion in the context menu targeting the clicked `frameId`.                                                                                                                                                                     |
| `offscreen`（Chromium）                                        | 在背景承載本機轉換 Worker。/ Host the local conversion Worker in the background.                                                                                                                                                                                                                             |
| HTTP/HTTPS 主機存取＋`all_frames` / Host access & `all_frames` | 在 HTTP/HTTPS 頂層網頁與可存取的 `iframe` 執行內容腳本及使用者授權的轉換（跨源第三方 `iframe` 不自動繼承父站規則）。/ Run content scripts across HTTP/HTTPS top-level pages and accessible `iframe`s for user-requested or exact-host opt-in conversion (cross-origin `iframe`s never inherit parent rules). |

不要求廣泛的 `tabs` 權限。Firefox manifest 宣告不蒐集資料；主機存取不代表將網頁上傳。
The broad `tabs` permission is not requested. The Firefox manifest declares no data collection; host access does not upload pages.

## 聯絡 / Contact

一般問題請使用[此維護版本的問題追蹤](https://github.com/cf5146/opencc-extension/issues)；敏感漏洞請使用[私人漏洞回報](https://github.com/cf5146/opencc-extension/security/advisories/new)。
Use [this fork’s issue tracker](https://github.com/cf5146/opencc-extension/issues) for ordinary questions and [private vulnerability reporting](https://github.com/cf5146/opencc-extension/security/advisories/new) for sensitive issues.
