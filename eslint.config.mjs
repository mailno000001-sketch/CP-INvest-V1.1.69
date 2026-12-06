import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const eslintConfig = [...nextCoreWebVitals, ...nextTypescript, {
  rules: {

    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    "@typescript-eslint/prefer-as-const": "error",
    "@typescript-eslint/no-unused-disable-directive": "off",

    "@typescript-eslint/no-non-null-assertion": "off",

    "@typescript-eslint/ban-ts-comment": "error",
    "no-redeclare": "off",
    "no-empty": ["error", { allowEmptyCatch: true }],

    "react-hooks/exhaustive-deps": "off",
    "react-hooks/purity": "off",
    "react/no-unescaped-entities": "off",
    "react/display-name": "off",
    "react/prop-types": "off",
    "react-compiler/react-compiler": "off",

    "@next/next/no-img-element": "off",
    "@next/next/no-html-link-for-pages": "off",

    "prefer-const": "error",
    "no-unused-vars": "off",
    "no-console": "off",
    "no-debugger": "error",

    "no-irregular-whitespace": "error",
    "no-case-declarations": "error",
    "no-fallthrough": "error",
    "no-mixed-spaces-and-tabs": "error",
    "no-undef": "off",
    "no-unreachable": "error",
    "no-useless-escape": "error",
  },
}, {

  ignores: ["node_modules/**", ".next/**", ".next.stale-*/**", "out/**", "build/**", "next-env.d.ts", "skills", "examples/**", "mini-services/**", ".zip-staging/**", ".ui-review/**", "backups/**", "src-tauri/target/**", "src-tauri/gen/**", "upload/**", ".tmp-research/**", "tool-results/**", "download/**", "log/**"]
}];

export default eslintConfig;
