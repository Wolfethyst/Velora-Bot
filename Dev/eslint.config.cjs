// ESLint 9 flat config (legacy .eslintrc.cjs is no longer supported in v9).
//
// Rule policy (pre-alpha): correctness rules stay errors; bulk hygiene rules
// (any-usage, unused vars) are warnings so lint passes while surfacing debt
// for gradual cleanup.
const tseslint = require("typescript-eslint");

module.exports = tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/agent-bundle/**"] },
  ...tseslint.configs.recommended.map((cfg) => ({
    ...cfg,
    files: ["**/*.ts", "**/*.tsx"]
  })),
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "prefer-const": "error"
    }
  }
);
