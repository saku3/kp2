import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BINARY = join(import.meta.dirname, '../server/target/debug/kp2');

/** A code block that leaves `name` in the file `ran` when a shell runs it: what was sent, and how often. */
export const block = (name: string, info = '') => `\`\`\`bash ${info}\necho ${name} >> ran\n\`\`\`\n\n`;

/** The page of a kp2 of its own, with its own folders. */
export class Kp2 {
  private hold: Promise<void> | null = null;

  constructor(
    readonly page: Page,
    private readonly url: string,
    private readonly docs: string,
    private readonly workspace: string,
  ) {}

  /** Write these documents and open the first. */
  async open(docs: Record<string, string>): Promise<void> {
    for (const [name, text] of Object.entries(docs)) await writeFile(join(this.docs, name), text);
    const query = new URLSearchParams({ dir: this.docs, doc: Object.keys(docs)[0] });
    await this.page.goto(`${this.url}/?${query}`);
    await expect(this.terminal('main')).toContainText('$');
  }

  /** From now on terminals do not get connected, until the function it returns is called. Call it before `open`, then `start` it. */
  async holdTerminals(): Promise<{ start(): void; release(): void }> {
    await this.page.routeWebSocket(/\/ws$/, async (ws) => {
      await this.hold;
      ws.connectToServer();
    });
    let release = () => {};
    return {
      start: () => {
        this.hold = new Promise((resolve) => (release = resolve));
      },
      release: () => release(),
    };
  }

  /** What the shells ran, in order. */
  async ran(): Promise<string[]> {
    return (await this.read('ran')).split('\n').filter(Boolean);
  }

  /** A file the commands wrote, empty if there is none. */
  read(name: string): Promise<string> {
    return readFile(join(this.workspace, name), 'utf8').catch(() => '');
  }

  async expectRan(...names: string[]): Promise<void> {
    await expect.poll(() => this.ran()).toEqual(names);
  }

  terminal(name: string): Locator {
    return this.page.getByRole('group', { name: `Terminal ${name}`, exact: true });
  }

  /** The code block with this text. */
  block(text: string): Locator {
    return this.page.locator('.code-block').filter({ hasText: text });
  }

  runButton(text: string): Locator {
    return this.block(text).locator('.btn-run');
  }

  button(name: string): Locator {
    return this.page.getByRole('button', { name, exact: true });
  }

  link(name: string): Locator {
    return this.page.getByRole('link', { name, exact: true });
  }

  async expectStep(text: string): Promise<void> {
    await expect(this.page.locator('[aria-current="step"]')).toContainText(text);
  }

  /** Let the page do what it put off to the next frame. */
  async nextFrame(): Promise<void> {
    await this.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

export const test = base.extend<{ kp2: Kp2 }>({
  kp2: async ({ page }, use) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'kp2-e2e-')));
    const [docs, workspace] = [join(dir, 'docs'), join(dir, 'workspace')];
    await mkdir(docs);
    await mkdir(workspace);
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const token = randomBytes(16).toString('hex');
    const server = spawn(BINARY, ['--port', String(port), '--docs', docs, '--workspace', workspace, '--no-editor'], {
      env: { PATH: process.env.PATH, HOME: dir, KP2_CONFIG_DIR: dir, KP2_TOKEN: token, SHELL: join(import.meta.dirname, 'shell.sh') },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const exited = once(server, 'exit');
    try {
      await expect(async () => {
        expect(server.exitCode).toBeNull();
        await page.goto(`${url}/auth`);
      }).toPass({ timeout: 10_000 });
      await page.getByLabel('Access token').fill(token);
      await page.keyboard.press('Enter');
      await page.waitForURL((u) => u.pathname === '/');
      await use(new Kp2(page, url, docs, workspace));
    } finally {
      await page.close(); // ends its shells
      server.kill();
      await exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
});

export { expect };
