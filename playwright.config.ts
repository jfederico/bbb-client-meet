import { defineConfig, devices } from '@playwright/test';
import { bbbOrigin } from './tests/e2e/bbb';

/**
 * End-to-end tests of Meet against live BigBlueButton servers. One project per target:
 *
 *   MEET_TARGETS='direct=https://bbb.example.org,adapter=https://bbb.example.org:3443'
 *
 * A target is the origin Meet's joins go through: the server itself when it serves Meet (the loco
 * branch, nginx at /meet/), or bbb-client-adapter in front of it (stock 4.0). Every target must
 * accept `client=meet` joins. Without MEET_TARGETS the one target is the server from BBB_URL.
 * html5, for the interop tests, always joins on the server itself (BBB_URL).
 */
const targets = (process.env.MEET_TARGETS ?? `direct=${bbbOrigin}`)
  .split(',')
  .map((t) => t.trim())
  .filter(Boolean)
  .map((t) => {
    const [name, origin] = t.includes('=') ? (t.split('=', 2) as [string, string]) : ['direct', t];
    return { name, origin: origin.replace(/\/+$/, '') };
  });

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    ignoreHTTPSErrors: true,
    permissions: ['camera', 'microphone'],
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
    },
    trace: 'retain-on-failure',
  },
  projects: targets.map((t) => ({ name: t.name, use: { meetOrigin: t.origin } })),
});
