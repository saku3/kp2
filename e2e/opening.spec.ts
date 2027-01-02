// What the reader does while a terminal opens for a command that waits to be sent.
import { block, expect, test } from './kp2';

const ABC = block('A', '{term=observe}') + block('B') + block('C') + '[other](b.md)\n';

test('commands run once, in the order they were asked for', async ({ kp2 }) => {
  const terminals = await kp2.holdTerminals();
  await kp2.open({ 'a.md': ABC });
  terminals.start();
  await kp2.runButton('echo A').click();
  await expect(kp2.runButton('echo A')).toHaveText('Opening…');
  // `force`, as the buttons say they are disabled.
  await kp2.runButton('echo A').click({ force: true });
  await kp2.block('echo A').locator('pre').dblclick();
  await kp2.runButton('echo B').click({ force: true });
  terminals.release();
  await kp2.expectRan('A');
  await expect(kp2.runButton('echo A')).toHaveText('Run');
  await kp2.runButton('echo B').click();
  await kp2.expectRanOnly('A', 'B');
});

test('a dry run cannot be started, in which the command would be sent', async ({ kp2 }) => {
  const terminals = await kp2.holdTerminals();
  await kp2.open({ 'a.md': ABC });
  await kp2.button('Step').click();
  terminals.start();
  await kp2.runButton('echo A').click();
  const dryRun = kp2.page.locator('.dry-run-toggle');
  await dryRun.click({ force: true });
  await expect(dryRun).toHaveAttribute('aria-pressed', 'false');
  terminals.release();
  await kp2.expectRan('A');
  await expect(kp2.runButton('echo B')).toBeFocused();
  await dryRun.click();
  await expect(dryRun).toHaveAttribute('aria-pressed', 'true');
  await kp2.expectRanOnly('A');
});

test('a step picked meanwhile is the one Enter runs', async ({ kp2 }) => {
  const terminals = await kp2.holdTerminals();
  await kp2.open({ 'a.md': ABC });
  await kp2.button('Step').click();
  terminals.start();
  await kp2.runButton('echo A').click();
  await kp2.block('echo C').locator('pre').click();
  terminals.release();
  await kp2.expectRan('A');
  await expect(kp2.runButton('echo A')).toHaveText('Run');
  await kp2.expectStep('echo C');
  await kp2.page.keyboard.press('Enter');
  await kp2.expectRanOnly('A', 'C');
});

test('going to another document and back does not run the command again', async ({ kp2 }) => {
  const terminals = await kp2.holdTerminals();
  await kp2.open({ 'a.md': ABC, 'b.md': block('D') + '[back](a.md)\n' });
  await kp2.button('Step').click();
  terminals.start();
  await kp2.runButton('echo A').click();
  await kp2.link('other').click();
  await expect(kp2.runButton('echo D')).toBeFocused();
  await kp2.link('back').click();
  await expect(kp2.runButton('echo A')).toBeFocused();
  terminals.release();
  await kp2.expectRan('A');
  await kp2.expectStep('echo B');
  await kp2.page.keyboard.press('Enter');
  await kp2.expectRanOnly('A', 'B');
});

test('turning step mode on does not run the command again', async ({ kp2 }) => {
  const terminals = await kp2.holdTerminals();
  await kp2.open({ 'a.md': ABC });
  terminals.start();
  await kp2.block('echo A').locator('pre').dblclick();
  await kp2.button('Step').click();
  await expect(kp2.runButton('echo A')).toBeFocused();
  terminals.release();
  await kp2.expectRan('A');
  await kp2.expectStep('echo B');
  await kp2.page.keyboard.press('Enter');
  await kp2.expectRanOnly('A', 'B');
});

test('what is typed before the terminal is connected goes after the command', async ({ kp2 }) => {
  const terminals = await kp2.holdTerminals();
  await kp2.open({ 'a.md': '```bash {term=observe}\necho first\n```\n' });
  terminals.start();
  await kp2.block('echo first').getByRole('button', { name: 'Insert' }).click();
  await kp2.terminal('observe').locator('.xterm-screen').click();
  await kp2.page.keyboard.type('-then >> ran');
  await kp2.page.keyboard.press('Enter');
  terminals.release();
  await kp2.expectRanOnly('first-then');
});
