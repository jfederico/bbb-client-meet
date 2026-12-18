/**
 * Meet against a live server, once per target (playwright.config.ts). Each test makes its own
 * meeting and ends it. The browser's fake devices stand in for the microphone and camera.
 */
import { test, expect, meetState, joinMeet, joinHtml5, openLobby } from './fixtures';
import { meetingId } from './bbb';

test('joins with audio and camera', async ({ browser, api }) => {
  const id = meetingId('join');
  await api.create(id);
  try {
    const page = await joinMeet(browser, api.join(id, 'Alice (meet)', 'MODERATOR', 'meet'));
    const me = (await meetState(page)).me!;
    expect(me.joined).toBe(true);
    await expect.poll(async () => (await meetState(page)).users.map((u) => u.userId)).toContain(me.userId);
    // Audio: the server sees the user in the voice conference.
    await expect.poll(async () => (await meetState(page)).me?.voice?.joined, { timeout: 30_000 }).toBe(true);
    // Video: the camera is broadcast under the user's id.
    await expect
      .poll(async () => (await meetState(page)).cameras.some((c) => c.userId === me.userId), { timeout: 30_000 })
      .toBe(true);
  } finally {
    await api.end(id);
  }
});

test('chat and raise hand between two Meet users', async ({ browser, api }) => {
  const id = meetingId('two');
  await api.create(id);
  try {
    const alice = await joinMeet(browser, api.join(id, 'Alice (meet)', 'MODERATOR', 'meet'));
    const carol = await joinMeet(browser, api.join(id, 'Carol (meet)', 'VIEWER', 'meet'));
    const carolId = (await meetState(carol)).me!.userId;
    await expect.poll(async () => (await meetState(alice)).users.length).toBe(2);

    // Media flows between them: each page plays its own camera and the other's.
    const playing = (p: typeof alice) =>
      p.evaluate(() => [...document.querySelectorAll('video')].filter((v) => v.videoWidth > 0 && !v.paused).length);
    await expect.poll(() => playing(carol), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => playing(alice), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

    const text = `hello from alice ${Date.now()}`;
    await alice.getByTitle('Chat').click();
    await alice.getByPlaceholder('Message everyone').fill(text);
    await alice.getByTitle('Send').click();
    await carol.getByTitle('Chat').click();
    await expect(carol.locator('.chat .msg .body', { hasText: text })).toBeVisible();

    await carol.getByTitle('Raise hand').click();
    await expect
      .poll(async () => (await meetState(alice)).users.find((u) => u.userId === carolId)?.raiseHand)
      .toBe(true);
  } finally {
    await api.end(id);
  }
});

test('chat both ways with html5', async ({ browser, api, serverApi }) => {
  const id = meetingId('html5');
  await api.create(id);
  try {
    const meet = await joinMeet(browser, api.join(id, 'Alice (meet)', 'MODERATOR', 'meet'));
    const html5 = await joinHtml5(browser, serverApi.join(id, 'Bob (html5)', 'VIEWER'));
    await expect.poll(async () => (await meetState(meet)).users.some((u) => u.name === 'Bob (html5)')).toBe(true);

    const fromMeet = `meet to html5 ${Date.now()}`;
    await meet.getByTitle('Chat').click();
    await meet.getByPlaceholder('Message everyone').fill(fromMeet);
    await meet.getByTitle('Send').click();
    await expect(html5.locator('div[data-test="chatMessages"]', { hasText: fromMeet })).toBeVisible();

    const fromHtml5 = `html5 to meet ${Date.now()}`;
    await html5.locator('textarea[id="message-input"]').fill(fromHtml5);
    await html5.locator('textarea[id="message-input"]').press('Enter');
    await expect(meet.locator('.chat .msg .body', { hasText: fromHtml5 })).toBeVisible();
  } finally {
    await api.end(id);
  }
});

test('leaving, then reopening the page, says you left', async ({ browser, api }) => {
  const id = meetingId('leave');
  await api.create(id);
  try {
    // Two users, so the meeting does not end when the first one leaves.
    await joinMeet(browser, api.join(id, 'Alice (meet)', 'MODERATOR', 'meet'));
    const carol = await joinMeet(browser, api.join(id, 'Carol (meet)', 'VIEWER', 'meet'));
    await carol.getByTitle('Leave').click();
    await expect(carol.getByText('You left the meeting.')).toBeVisible();

    await carol.reload();
    await carol.getByRole('button', { name: 'Join now' }).click();
    await expect(carol.getByText('You left the meeting.')).toBeVisible();
  } finally {
    await api.end(id);
  }
});

test('an end through the API reaches Meet', async ({ browser, api }) => {
  const id = meetingId('end');
  await api.create(id);
  const page = await joinMeet(browser, api.join(id, 'Alice (meet)', 'MODERATOR', 'meet'));
  await api.end(id);
  await expect(page.getByText('The meeting has ended')).toBeVisible();
});

test('a meeting that expired before anyone joined says so', async ({ browser, api }) => {
  test.setTimeout(240_000);
  const id = meetingId('expire');
  await api.create(id, { meetingExpireIfNoUserJoinedInMinutes: '1' });
  // Get through the join redirect while the meeting exists, then let it expire in the lobby.
  const page = await openLobby(browser, api.join(id, 'Alice (meet)', 'MODERATOR', 'meet'));
  await expect
    .poll(async () => (await api.info(id)).messageKey, { timeout: 180_000, intervals: [10_000] })
    .toBe('notFound');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByText('The meeting has ended: nobody joined it in time.')).toBeVisible();
});
