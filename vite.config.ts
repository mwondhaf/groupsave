/// <reference types="vitest/config" />
import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // Tests run the pure modules in Node; the Worker plugins are only for dev/build.
  plugins: process.env.VITEST
    ? []
    : [
        cloudflare({ viteEnvironment: { name: 'ssr' } }),
        // SPA mode: one cached shell renders every page offline (research R11).
        tanstackStart({ spa: { enabled: true } }),
        react(),
      ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    alias: { 'cloudflare:workers': new URL('./tests/d1-stub.ts', import.meta.url).pathname },
  },
})
