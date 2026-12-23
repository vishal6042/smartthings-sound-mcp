import js from "@eslint/js";
import globals from "globals";
import security from "eslint-plugin-security";
import sonarjs from "eslint-plugin-sonarjs";

export default [
  { ignores: ["dist/", ".stryker-tmp/", "coverage/", "reports/", ".claude/", "find-speaker.mjs"] },
  js.configs.recommended,
  security.configs.recommended,
  sonarjs.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: { complexity: ["error", 10], "max-depth": ["error", 4], "max-params": ["error", 5], "max-lines-per-function": ["error", { max: 80, skipBlankLines: true, skipComments: true }] },
  },
  {
    // These run only on a developer's or GitHub's machine, with paths and names that are written in the code.
    // The rules stay on for everything that people install.
    files: ["scripts/**", "test/**", "test-support/**", "test-widget/**"],
    rules: { "security/detect-non-literal-fs-filename": "off", "security/detect-object-injection": "off", "security/detect-non-literal-regexp": "off", "sonarjs/no-clear-text-protocols": "off" },
  },
];
