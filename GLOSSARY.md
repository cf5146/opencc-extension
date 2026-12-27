# OpenCC 產品術語 / OpenCC Product Glossary

統一目前官方引擎產品路徑的用語。
Terms used by the current official-engine product.

## 用語 / Language

**預設組態 / Preset**：
指定中文轉換方向與用詞規則的官方命名設定（完整目錄含 11 組：`s2t`、`s2tw`、`s2twp`、`s2hk`、`tw2sp`、`t2s`、`tw2s`、`hk2s`、`hk2sp`、`t2tw`、`t2hk`；目前隨附資產包含前 5 組，其餘 6 組將於遠端 11 組態 WASM 套件更新後提供）。
An officially named configuration specifying conversion direction and vocabulary rules (11 presets cataloged: `s2t`, `s2tw`, `s2twp`, `s2hk`, `tw2sp`, `t2s`, `tw2s`, `hk2s`, `hk2sp`, `t2tw`, `t2hk`; the first 5 are currently bundled until the 11-preset remote WASM build is staged).
_避免 / Avoid_：任意來源／目標配對 / Arbitrary source/target pair.

**分詞方式 / Segmentation mode**：
轉換使用的文字切分方式，可選 Jieba 或 mmseg；上游 OpenCC 1.4.2 未提供 `*_jieba.json` 的預設組態會明確鎖定為 `mmseg`。
The text segmentation method used for conversion: Jieba or mmseg; presets without an official upstream `*_jieba.json` in OpenCC 1.4.2 lock explicitly to `mmseg`.

**轉換組態 / Conversion configuration**：
預設組態與分詞方式的組合。
The combination of a preset and segmentation mode.

**網站規則 / Site rule**：
為完全相同的主機名稱啟用自動轉換並保存其轉換組態的設定（同源 `iframe` 依自身主機套用，跨源第三方 `iframe` 各自獨立）。
An opt-in automatic-conversion setting and saved configuration for an exact hostname (same-origin `iframe`s match automatically; cross-origin `iframe`s remain independent).
_避免 / Avoid_：網域萬用規則、全域自動轉換 / Wildcard domain rule, global automatic conversion.

**自動轉換 / Automatic conversion**：
在已啟用的網站，依其組態轉換網頁及後續變動文字的模式；變更該網站組態時會自動以原文重新轉換。
A mode that converts page text and subsequent mutations on enabled sites using their saved configurations, automatically re-converting from captured originals when the site configuration changes.

**手動轉換 / Manual conversion**：
由使用者明確要求的目前網頁（含可存取之 HTTP/HTTPS `iframe`）或選取範圍轉換；變更設定後無需重載即可再次轉換（單一節點超過 262,144 字元上限者除外）。
Conversion of the current page (including accessible HTTP/HTTPS `iframe`s) or selection explicitly requested by the user, supporting reload-free re-conversion on setting changes (except pages with converted nodes exceeding 262,144 UTF-16 chars).

**第 2 版／第 3 版設定 / v2 / v3 settings**：
現行 `officialOpenCC` 第 3 版結構無縫沿用第 2 版的預設與逐站規則；更早代的舊版同步引擎與無版本設定結構已退役移除。
Version-3 `officialOpenCC` settings seamlessly upgrade version-2 rules; earlier legacy synchronous engine settings have been retired and removed.
