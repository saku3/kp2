import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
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

  /** The shells have run these by now. One of them may still come again: end the test with `expectRanOnly`. */
  async expectRan(...names: string[]): Promise<void> {
    await expect.poll(() => this.ran()).toEqual(names);
  }

  /** The shells ran these and nothing else, now that each open terminal is done with all it was sent. Moves the focus. */
  async expectRanOnly(...names: string[]): Promise<void> {
    await this.nextFrame();
    const terminals = await this.page.getByRole('group', { name: /^Terminal / }).all();
    expect(terminals.length).toBeGreaterThan(0);
    for (const [i, terminal] of terminals.entries()) {
      await terminal.locator('.xterm-screen').click();
      await this.page.keyboard.type(`echo done >> done${i}`); // runs after what the shell still has to do
      await this.page.keyboard.press('Enter');
    }
    for (const i of terminals.keys()) await expect.poll(() => this.read(`done${i}`)).toBe('done\n');
    expect(await this.ran()).toEqual(names);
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

/**
 * Start kp2 on a free port. Another program can take the port before kp2 does; only then it is
 * started again, on another one.
 */
async function startKp2(args: string[], env: NodeJS.ProcessEnv): Promise<{ server: ChildProcess; url: string }> {
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    const server = spawn(BINARY, ['--port', String(port), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const started = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => server.kill(), 10_000);
      const end = (then: () => void) => {
        clearTimeout(timer);
        then();
      };
      // kp2 says so once the port is its own. An answer on the port could be from another kp2.
      const read = (data: Buffer) => {
        log += data;
        if (log.includes('kp2 on http://')) end(() => resolve(true));
      };
      server.stdout.on('data', read);
      server.stderr.on('data', read);
      server.on('error', (e) => end(() => reject(e)));
      server.on('close', () => end(() => resolve(false)));
    });
    if (started) {
      server.stderr.pipe(process.stderr);
      return { server, url: `http://127.0.0.1:${port}` };
    }
    if (attempt === 5 || !/cannot bind .*in use/.test(log)) throw new Error(`kp2 did not start:\n${log}`);
  }
}

export const test = base.extend<{ kp2: Kp2 }>({
  kp2: async ({ page }, use) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'kp2-e2e-')));
    try {
      const [docs, workspace] = [join(dir, 'docs'), join(dir, 'workspace')];
      await mkdir(docs);
      await mkdir(workspace);
      const token = randomBytes(16).toString('hex');
      const { server, url } = await startKp2(['--docs', docs, '--workspace', workspace, '--no-editor'], {
        PATH: process.env.PATH,
        HOME: dir,
        KP2_CONFIG_DIR: dir,
        KP2_TOKEN: token,
        SHELL: join(import.meta.dirname, 'shell.sh'),
      });
      const exited = once(server, 'exit');
      try {
        await page.goto(`${url}/auth`);
        await page.getByLabel('Access token').fill(token);
        await page.keyboard.press('Enter');
        await page.waitForURL((u) => u.pathname === '/');
        await use(new Kp2(page, url, docs, workspace));
      } finally {
        await page.close(); // ends its shells
        server.kill();
        await exited;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
});

export { expect };
