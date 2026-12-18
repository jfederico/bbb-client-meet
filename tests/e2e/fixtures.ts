import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { Api, bbbOrigin } from './bbb';

/** Meet's session snapshot, read through the window.__meet debugging aid (src/bbb/session.ts). */
export interface MeetState {
  phase: string;
  error?: string;
  me?: {
    userId: string;
    joined: boolean | null;
    loggedOut: boolean | null;
    raiseHand: boolean | null;
    voice: { joined: boolean | null; muted: boolean | null } | null;
  };
  users: Array<{ userId: string; name: string | null; raiseHand: boolean | null }>;
  cameras: Array<{ streamId: string; userId: string }>;
  chat: Array<{ message: string | null; senderName: string | null }>;
}

export const meetState = (page: Page) =>
  page.evaluate(() => {
    const m = (globalThis as { __meet?: { state: unknown } }).__meet;
    return (m ? JSON.parse(JSON.stringify(m.state)) : { phase: 'none', users: [], cameras: [], chat: [] }) as MeetState;
  });

/** Open a join URL in a new page and get through the lobby; resolves once Meet shows the meeting. */
export async function openLobby(browser: Browser, joinUrl: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(joinUrl);
  await expect(page).toHaveURL(/\/meet\/\?sessionToken=/);
  await expect(page.getByRole('button', { name: 'Join now' })).toBeVisible();
  return page;
}

export async function joinMeet(browser: Browser, joinUrl: string): Promise<Page> {
  const page = await openLobby(browser, joinUrl);
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect.poll(async () => (await meetState(page)).phase).toBe('joined');
  const welcome = page.getByRole('button', { name: 'Got it' });
  if (await welcome.isVisible().catch(() => false)) await welcome.click();
  return page;
}

/** html5 in the same meeting, always on the server itself (it cannot run behind the adapter's port). */
export async function joinHtml5(browser: Browser, joinUrl: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(joinUrl);
  // The audio modal: take listen-only when offered, else close it.
  const listenOnly = page.locator('button[data-test="listenOnlyBtn"]');
  const close = page.locator('button[data-test="closeModal"]');
  await expect(listenOnly.or(close).first()).toBeVisible({ timeout: 45_000 });
  if (await listenOnly.isVisible()) await listenOnly.click();
  else await close.click();
  await expect(page.locator('textarea[id="message-input"]')).toBeVisible({ timeout: 30_000 });
  return page;
}

export const test = base.extend<{ api: Api; serverApi: Api }, { meetOrigin: string }>({
  meetOrigin: [bbbOrigin, { option: true, scope: 'worker' }],
  /** API calls through the target (the adapter, when there is one). */
  api: async ({ meetOrigin }, use) => use(new Api(meetOrigin)),
  /** API calls to the server itself, for html5 joins. */
  serverApi: async ({}, use) => use(new Api(bbbOrigin)),
});

export { expect };
