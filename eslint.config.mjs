import js from "@eslint/js";
import globals from "globals";
import tsParser from "@typescript-eslint/parser";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import prettier from "eslint-config-prettier";

export default [
  {
    ignores: [
      "build/**",
      "node_modules/**",
      "*.zip",
      ".output/**",
      ".wxt/**",
      "public/opencc/engine/opencc.mjs",
      "scripts/opencc-feasibility/node_modules/**",
      "scripts/opencc-feasibility/dist/**",
    ],
  },

  // Base recommended rules for JavaScript.
  js.configs.recommended,

  // Node-oriented ESM files (build, tooling, and scripts).
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
      },
    },
  },

  // Node-oriented CommonJS scripts.
  {
    files: ["scripts/**/*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: {
        ...globals.node,
      },
    },
  },

  // Handwritten browser/offscreen OpenCC host & probe modules.
  {
    files: ["public/opencc/host.mjs", "public/opencc/offscreen.mjs", "scripts/opencc-feasibility/probe/probe.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.webextensions,
      },
    },
  },

  // Handwritten Web Worker modules.
  {
    files: ["public/opencc/worker.mjs", "scripts/opencc-feasibility/probe/worker.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.worker,
      },
    },
  },

  // Dual-runtime OpenCC engine bootstrap (supports browser Worker and Node).
  {
    files: ["public/opencc/engine/runtime.mjs", "scripts/opencc-feasibility/adapter/runtime.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.worker,
        ...globals.node,
      },
    },
  },

  // Shared TypeScript rules for extension source and build configuration.
  {
    files: ["src/**/*.ts", "entrypoints/**/*.ts", "wxt.config.ts"],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: "latest",
      sourceType: "module",
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
    },
    rules: {
      ...tsPlugin.configs.recommended.rules,
    },
  },

  // Extension source and WXT entrypoints run in the browser.
  {
    files: ["src/**/*.ts", "entrypoints/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.webextensions,
      },
    },
  },

  // WXT configuration runs in the Node-based build process.
  {
    files: ["wxt.config.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },

  // Disable formatting-related rules that conflict with Prettier.
  prettier,
];
