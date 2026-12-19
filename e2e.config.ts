// End-to-end tests (e2e.com), locators only: no AI model, same result every run.
// Runs against the local dev server: sign-in codes are read from the local D1 (tests/support/local.ts).
import type { E2EConfig } from 'e2e'
import { web } from '@e2e-dev/web'

export default {
  targets: [
    {
      engine: web({ viewport: { width: 390, height: 844 } }), // phone-first app
      app: {
        url: 'http://localhost:5173',
        command: { executable: 'npm', args: ['run', 'dev'], reuseExisting: true, log: '.e2e/logs/app.log' },
      },
    },
  ],
  // One at a time: the sign-in rate limit (3 codes/min) is shared by every test.
  workers: 1,
} satisfies E2EConfig
