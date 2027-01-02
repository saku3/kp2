import { block, expect, test } from './kp2';

test('a step that cannot be run is kept when its document is shown again', async ({ kp2 }) => {
  const names = ['one', 'two', 'three', 'four']; // with the main terminal, one too many
  await kp2.open({
    'a.md': names.map((name) => block(name, `{term=${name}}`)).join('') + '[other](b.md)\n',
    'b.md': block('B') + '[back](a.md)\n',
  });
  await kp2.button('Step').click();
  for (const name of names.slice(0, 3)) {
    await expect(kp2.runButton(`echo ${name}`)).toBeFocused();
    await kp2.page.keyboard.press('Enter');
    await expect(kp2.terminal(name)).toBeVisible();
  }
  await kp2.expectRan('one', 'two', 'three');
  await kp2.expectStep('echo four');
  await expect(kp2.runButton('echo four')).toBeDisabled();

  await kp2.link('other').click();
  await expect(kp2.runButton('echo B')).toBeFocused();
  await kp2.link('back').click();
  await expect(kp2.block('echo four')).toBeVisible();
  await kp2.nextFrame(); // the focus is moved then
  await kp2.expectStep('echo four');
  await kp2.page.keyboard.press('Enter');
  await kp2.page.waitForTimeout(500);
  expect(await kp2.ran()).toEqual(['one', 'two', 'three']);
});
