import { expect, it } from 'vitest';
import { stepIds } from './markdown';

it('finds the runnable blocks of a document, as they are shown', () => {
  const markdown = [
    '# A\n\n```bash\necho 1\n```\n\n```js\nnot()\n```',
    '- in a list\n\n  ```sh\n  echo 2\n  ```',
    '> [!NOTE]\n> ```bash\n> echo 1\n> ```',
  ].join('\n\n');
  expect([...stepIds(markdown)].sort()).toEqual(['1/1:echo 2\n', '1/2:echo 1\n', '2/2:echo 1\n']);
  expect(stepIds('no blocks').size).toBe(0);
});
