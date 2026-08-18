import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // Boo theme configs export a data object (BooThemeConfig) alongside private
    // SVG render helpers. They are consumed by the booThemes registry, never
    // hot-swapped as route components, so Fast Refresh's component-only rule
    // does not apply.
    files: ['src/components/themes/boo/booThemes/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
])
