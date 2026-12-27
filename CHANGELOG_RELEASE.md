## v0.6.3 - 2026-12-27
[Compare changes](https://github.com/cf5146/opencc-extension/compare/v0.6.2...v0.6.3)


### CI
- add remote 11-preset WASM build matrix, browser smoke workflow, and store readiness docs
- reorganize validation and automate release publication

### Chores
- bump vitest from 5.1.1 to 5.1.2
- bump eslint from 10.15.0 to 10.17.0
- bump @typescript-eslint/eslint-plugin from 8.73.0 to 8.77.0
- bump the npm_and_yarn group across 1 directory with 2 updates
- bump @wxt-dev/browser from 0.3.7 to 0.3.9
- bump actions/setup-node from 7.1.0 to 7.2.0
- bump the npm_and_yarn group across 1 directory with 2 updates
- bump vitest from 5.1.0 to 5.1.1
- bump minimatch
- bump eslint from 10.14.0 to 10.15.0
- bump @typescript-eslint/eslint-plugin from 8.72.1 to 8.72.2
- bump @typescript-eslint/parser from 8.72.1 to 8.72.2
- bump prettier from 3.9.10 to 3.10.1
- bump eslint from 10.13.0 to 10.14.0
- bump globals from 17.13.0 to 17.14.0
- bump jsdom from 30.1.3 to 31.0.1
- bump vitest from 5.0.5 to 5.1.0
- bump wxt from 0.21.4 to 0.21.5
- bump @typescript-eslint/eslint-plugin from 8.72.0 to 8.72.1
- bump @wxt-dev/browser from 0.3.6 to 0.3.7
- bump @typescript-eslint/parser from 8.72.0 to 8.72.1
- bump @types/node from 26.6.5 to 26.6.6
- bump @wxt-dev/browser from 0.3.5 to 0.3.6

### Documentation
- update README for clarity and structure, enhance installation and usage sections

### Features
- stage 11-preset 16 MiB -O2 WASM bundle and enable all 11 presets
- add reload-free switching, iframe support, and runtime/worker/DOM performance optimizations

### Fixes
- switch Firefox smoke to GeckoDriver WebDriver, extend Chromium timeout, and clear last Sonar issue
- upgrade Playwright to 1.66.1 for Ubuntu 26.04 and resolve 18 SonarCloud issues
- resolve code-review bugs in reload-free switching, iframes, CI matrix, and docs
- handle Edge unpacked CDP loading, iframe sessions, and CSP-safe Playwright eval
- pin shared checkouts to the event SHA

### Refactoring
- retire legacy engine, migrate to officialOpenCC v3, and tighten types/lint
- separate release source validation

