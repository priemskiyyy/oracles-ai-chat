// The house style, as typescript-eslint rules: the subset of the Canon rules
// that this repository's code can break.
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

const readonlyMessage =
  "No readonly: types are mutable by convention, and code does not change what it is given.";

export default tseslint.config(
  { ignores: ["node_modules/", ".oracle-gaps/", "docs/"] },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        {
          assertionStyle: "as",
          objectLiteralTypeAssertions: "never",
          arrayLiteralTypeAssertions: "never",
        },
      ],
      "@typescript-eslint/no-unsafe-type-assertion": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      // An if-chain over a union checks its last variant too, so that the value
      // left for assertUnreachable is never. This rule calls that check always
      // true, so it's off, as in sc-platform.
      "@typescript-eslint/no-unnecessary-condition": "off",
      "@typescript-eslint/method-signature-style": ["error", "property"],
      "@typescript-eslint/naming-convention": [
        "error",
        {
          selector: "variable",
          modifiers: ["const", "global"],
          format: ["UPPER_CASE", "PascalCase"],
        },
        {
          selector: "variable",
          modifiers: ["const", "global"],
          types: ["function"],
          format: ["camelCase", "PascalCase"],
        },
        {
          selector: "variable",
          types: ["boolean"],
          format: ["PascalCase"],
          prefix: ["is", "has", "should", "can", "will", "did", "was"],
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["../*"],
              message:
                "Import from src with an absolute path, such as utils/assertUnreachable.",
            },
          ],
        },
      ],
      "arrow-body-style": ["error", "as-needed"],
      curly: ["error", "all"],
      eqeqeq: ["error", "always"],
      "func-style": ["error", "expression"],
      "no-else-return": ["error", { allowElseIf: false }],
      "no-lonely-if": "error",
      "no-nested-ternary": "error",
      "no-param-reassign": "error",
      "no-plusplus": "error",
      "no-unneeded-ternary": "error",
      "object-shorthand": "error",
      "prefer-arrow-callback": "error",
      "prefer-const": "error",
      "prefer-template": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSTypeOperator[operator='readonly']",
          message: readonlyMessage,
        },
        { selector: "[readonly=true]", message: readonlyMessage },
        {
          selector:
            "TSTypeReference > Identifier[name=/^Readonly(Array|Map|Set)?$/]",
          message: readonlyMessage,
        },
        {
          selector: "TSEnumDeclaration",
          message: "No enums: a union of UPPER_CASE string literals.",
        },
        {
          selector: "TSUnionType > TSLiteralType > Literal[value=/[a-z]/]",
          message: "Union and discriminant values are UPPER_CASE.",
        },
        {
          selector:
            "TSPropertySignature > TSTypeAnnotation > TSLiteralType > Literal[value=/[a-z]/]",
          message: "Union and discriminant values are UPPER_CASE.",
        },
        {
          selector: "SwitchStatement",
          message:
            "No switch: an exhaustive ts-pattern match, a satisfies-checked Record, or if statements with early returns.",
        },
        {
          selector:
            "CallExpression[callee.property.name=/^(otherwise|run|when)$/]",
          message: "Every match ends in .exhaustive().",
        },
        {
          selector: "AssignmentExpression[operator=/^(\\?\\?|\\|\\||&&)=$/]",
          message: "No logical assignment: an explicit if and assignment.",
        },
        {
          selector:
            "CallExpression[callee.property.name=/^(sort|reverse|splice)$/]",
          message:
            "Use toSorted, toReversed or toSpliced: never mutate in place.",
        },
      ],
    },
  },
  {
    files: ["**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  }
);
