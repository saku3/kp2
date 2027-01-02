import { block, expect, test } from './kp2';

test('a command in a terminal of its own goes on while others run, until the terminal is closed', async ({ kp2 }) => {
  await kp2.open({ 'a.md': '```bash {term=observe}\nwhile :; do echo tick >> ticks; sleep 0.1; done\n```\n\n' + block('A') });
  const ticks = async () => (await kp2.read('ticks')).length;
  await expect(kp2.terminal('observe')).toHaveCount(0); // opening a runbook opens nothing

  await kp2.runButton('tick').click();
  await expect(kp2.terminal('observe')).toBeVisible();
  await expect.poll(ticks).toBeGreaterThan(0);
  await kp2.runButton('echo A').click();
  await kp2.expectRan('A');
  const before = await ticks();
  await expect.poll(ticks).toBeGreaterThan(before);

  await kp2.button('Close terminal observe').click();
  await expect(kp2.terminal('observe')).toHaveCount(0);
  await expect
    .poll(async () => {
      const now = await ticks();
      await kp2.page.waitForTimeout(500);
      return (await ticks()) - now;
    })
    .toBe(0);
  await kp2.expectRanOnly('A');
});

test('Copy output is on the blocks that were run, with their own output', async ({ kp2 }) => {
  await kp2.open({
    'a.md': '```bash {term=observe}\necho one; echo two\n```\n\n```bash\necho other\n```\n\n[B](b.md)\n',
    'b.md': '```bash {term=observe}\necho three\n```\n\n[A](a.md)\n',
  });
  const copy = kp2.button('Copy output');
  await kp2.runButton('echo one').click();
  await expect(copy).toHaveCount(1);
  await expect(kp2.terminal('observe')).toContainText('two$'); // its prompt is back
  await kp2.link('B').click();
  await expect(kp2.block('echo three')).toBeVisible();
  await expect(copy).toHaveCount(0);
  await kp2.runButton('echo three').click();
  await expect(copy).toHaveCount(1);
  await expect(kp2.terminal('observe')).toContainText('three$');
  const copied = async (text: string) => {
    await kp2.block(text).getByRole('button', { name: 'Copy output' }).click();
    await expect(kp2.button('Copied')).toBeVisible();
    return kp2.page.evaluate(() => navigator.clipboard.readText());
  };
  expect(await copied('echo three')).toBe('$ echo three\nthree');
  await kp2.link('A').click();
  expect(await copied('echo one')).toBe('$ echo one; echo two\none\ntwo');
});

test('a block whose term cannot be read is sent nowhere', async ({ kp2 }) => {
  const bad = ['{term={{HOST}}}', '{term=${OBSERVE}}', '{term=observe {1,3}}', '{term="observe"2}', '{term=""main}', '{title="x"term=observe}', 'term=observe'];
  await kp2.open({ 'a.md': bad.map((info, i) => block(`bad${i}`, info)).join('') + block('A') });
  for (const i of bad.keys()) {
    await expect(kp2.block(`bad${i}`)).toContainText('Bad terminal');
    await expect(kp2.runButton(`bad${i}`)).toBeDisabled();
    await kp2.block(`bad${i}`).locator('pre').dblclick(); // runs a block that can be
  }
  await kp2.runButton('echo A').click();
  await kp2.expectRanOnly('A');
});

test('a command is not taken as sent when the connection is closing', async ({ kp2 }) => {
  await kp2.page.addInitScript(() => {
    const sockets: WebSocket[] = [];
    Object.assign(window, { sockets });
    window.WebSocket = class extends WebSocket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        sockets.push(this);
      }
    };
  });
  await kp2.open({ 'a.md': block('A') + block('B') + block('C') });
  await kp2.button('Step').click();
  await kp2.runButton('echo A').click();
  await kp2.expectRan('A');
  await expect(kp2.runButton('echo B')).toBeFocused();

  // In one go, so that the page does not know yet that the connection is going.
  const state = await kp2.page.evaluate(() => {
    const socket = (window as unknown as { sockets: WebSocket[] }).sockets.at(-1)!;
    socket.close();
    (document.activeElement as HTMLElement).click();
    return socket.readyState;
  });
  expect(state).toBe(2); // CLOSING
  await expect(kp2.terminal('main')).toContainText('[not sent: the terminal is disconnected]');
  await kp2.expectStep('echo B');
  await expect(kp2.block('echo B').getByRole('button', { name: 'Copy output' })).toHaveCount(0);
  expect(await kp2.ran()).toEqual(['A']);
});
