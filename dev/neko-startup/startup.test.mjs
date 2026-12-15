import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { DefaultPackageManager, SettingsManager, VERSION } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences as plain, visibleWidth } from '@earendil-works/pi-tui';

const load = async () => (await import('./neko-startup.ts')).default;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'gentle-neko-test-'));
  const original = process.env.GENTLE_PI_CONFIG_HOME;
  const configHome = join(root, 'config');
  mkdirSync(configHome);
  process.env.GENTLE_PI_CONFIG_HOME = configHome;
  t.after(() => {
    if (original === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
    else process.env.GENTLE_PI_CONFIG_HOME = original;
    rmSync(root, { recursive: true, force: true });
  });
  return { root, configHome };
}

async function start(ctx, { commands = [], tools = [], mode = 'fullscreen' } = {}) {
  const events = new Map();
  const registered = [];
  const terminal = { rows: 50, columns: 180 };
  const notifications = [];
  let header, customCalls = 0, requests = 0;
  const tui = { mode, terminal, requestRender: () => requests++ };
  const context = {
    hasUI: true,
    mode: 'tui',
    sessionManager: { getSessionId: () => 'neko-test' },
    getSystemPrompt: () => '',
    ui: {
      setHeader: (factory) => { header = factory(tui); },
      custom: () => { customCalls++; },
      notify: (...args) => notifications.push(args),
    },
    ...ctx,
  };
  (await load())({
    on: (name, handler) => events.set(name, handler),
    registerCommand: (name) => registered.push(name),
    getCommands: () => commands,
    getAllTools: () => tools,
    getThinkingLevel: () => 'off',
  });
  await events.get('session_start')({ type: 'session_start', reason: 'startup' }, context);
  return {
    terminal, notifications, registered,
    get header() { return header; },
    get customCalls() { return customCalls; },
    get requests() { return requests; },
  };
}

const pixel = /[█▄▀▖▟▌▘▝▞▚▛▗▙▜▐]/u;
const art = (lines) => lines.filter((line) => pixel.test(plain(line)));
const screen = (lines) => lines.map(plain).join('\n');
const mouse = (header, lines, width, x, y, type, overrides = {}) => header.handleMouse?.({
  type, button: type === 'wheel' ? 'none' : 'left', x, y, screenX: x, screenY: y + 3,
  width, height: lines.length, shift: false, alt: false, ctrl: false, ...overrides,
});
function disclosure(lines, title = 'Session details') {
  const y = lines.findIndex((line) => new RegExp(`[▸▾] ${title}`).test(plain(line)));
  assert.notEqual(y, -1, `the native header has a ${title} disclosure row`);
  return [plain(lines[y]).search(/[▸▾]/u), y];
}

await test('native startup header centers static art and reports real project, session and inventory', async (t) => {
  const { root, configHome } = fixture(t);
  const repo = join(root, 'real-project');
  git(root, 'init', '-q', '-b', 'local/real-branch', repo);
  const cwd = join(repo, 'nested');
  mkdirSync(cwd);
  const profileFile = join(configHome, 'profiles.json');
  const profile = JSON.stringify({ kind: 'gentle-pi.agent_model_profiles', version: 1, active: 'studio', profiles: { studio: {} } });
  writeFileSync(profileFile, profile);
  const app = await start({ cwd, model: { provider: 'actual-provider', id: 'nested/model-one' }, thinkingLevel: 'high' }, {
    commands: [{ name: 'actual-skill', source: 'skill' }, { name: 'actual-command', source: 'extension' }],
    tools: [{ name: 'actual-tool' }],
  });
  assert.ok(app.header, 'Pi got its replacement header');
  const lines = app.header.render(180);
  assert.equal(app.header.render(180), lines, 'static render is cached');
  assert.deepEqual(app.notifications, []);
  assert.equal(app.requests, 0);
  assert.equal(art(lines).length, 21);
  const bounds = art(lines).map((line) => {
    const row = plain(line);
    return [row.search(pixel), row.trimEnd().length - 1];
  });
  assert.ok(Math.abs(Math.min(...bounds.map(([left]) => left)) + Math.max(...bounds.map(([, right]) => right)) - 179) <= 1);
  const visible = screen(lines);
  assert.ok(visible.includes(`Startup snapshot · v${VERSION}`));
  assert.match(visible, /real-project\s+branch local\/real-branch/);
  assert.match(visible, /profile studio\s+model model-one\s+effort high/);
  assert.match(visible, /▸ Session details\s*▸ Inventory · 1 tool · 1 skill/);
  assert.doesNotMatch(visible, /Startup details/);
  assert.ok(visible.indexOf('Neko-pi') < visible.indexOf('real-project'));
  assert.doesNotMatch(visible, /actual-(tool|command|skill)|Prompt ready|Quotas:/);
  const closedRows = lines.map((line) => plain(line).trim());
  assert.deepEqual(mouse(app.header, lines, 180, ...disclosure(lines), 'click'), { handled: true, render: true });
  const open = app.header.render(180);
  const detailRows = open.slice(disclosure(open)[1] + 1).map((line) => plain(line).trim());
  for (const detail of [`path ${cwd}`, 'model ID actual-provider/nested/model-one']) {
    assert.ok(!closedRows.includes(detail), `${detail} is hidden when closed`);
    assert.ok(detailRows.includes(detail), `${detail} is shown when open`);
  }
  const fields = [/\bbranch local\/real-branch\b/g, /\bprofile studio\b/g, /\bmodel model-one\b/g, /\beffort high\b/g];
  assert.deepEqual(fields.map((field) => [...screen(open).matchAll(field)].length), [1, 1, 1, 1],
    'branch, profile, compact model and effort each appear once when open');
  assert.equal(readFileSync(profileFile, 'utf8'), profile);
});

await test('Session details omit a full model ID identical to the compact model', async (t) => {
  const { root } = fixture(t);
  const { header } = await start({ cwd: root, model: { id: 'standalone-model' } });
  const width = 127;
  const closed = header.render(width);
  assert.deepEqual(mouse(header, closed, width, ...disclosure(closed), 'click'), { handled: true, render: true });
  const open = screen(header.render(width));
  assert.match(open, /▾ Session details/);
  assert.match(open, /\bmodel standalone-model\b/);
  assert.doesNotMatch(open, /\bmodel ID\b/);
});

await test('resizing adapts to both width and height; missing context is honest', async (t) => {
  const { root } = fixture(t);
  const app = await start({ cwd: root, model: { provider: 'unknown', id: 'unknown', api: 'unknown' } });
  assert.ok(app.header, 'Pi got its replacement header');
  const full = app.header.render(180);
  assert.equal(art(full).length, 21);
  const narrow = app.header.render(40);
  assert.ok(art(narrow).length > 0 && art(narrow).length < art(full).length);
  app.terminal.rows = 24;
  assert.ok(art(app.header.render(180)).length < 21, 'height alone changes the frame');
  const compact = app.header.render(80);
  assert.ok(art(compact).length > 0 && compact.length <= 16);
  assert.match(screen(compact), /model unavailable/);
  assert.doesNotMatch(screen(compact), /profile |branch |effort |undefined|current/);
  app.terminal.rows = 12;
  assert.equal(art(app.header.render(80)).length, 0);
  for (const width of [1, 13, 40, 80, 139, 180]) {
    for (const height of [8, 12, 24, 40, 50]) {
      app.terminal.rows = height;
      const lines = app.header.render(width);
      assert.ok(lines.length <= Math.max(0, height - 6), `${width}x${height}: too many lines`);
      assert.ok(lines.every((line) => visibleWidth(line) <= width), `${width}x${height}: overflow`);
    }
  }
});

await test('native header clicks toggle each disclosure independently; regular mode is not clickable', async (t) => {
  const { root } = fixture(t);
  const context = {
    cwd: root, model: { provider: 'real-provider', id: 'model-ns/new-model' }, thinkingLevel: 'medium',
    getSystemPrompt: () => '<project_context>\n<project_instructions path="/real/AGENTS.md">\nnot exposed\n</project_instructions>\n</project_context>',
  };
  const inventory = {
    tools: [{ name: 'actual-tool' }],
    commands: [{ name: 'actual-skill', source: 'skill' }, { name: 'actual-prompt', source: 'prompt' }, { name: 'actual-command', source: 'extension' }],
  };
  const app = await start(context, inventory);
  const { header, registered } = app;
  const width = 127; // 180 terminal columns minus the Gentle Shell rail.
  assert.equal(mouse(header, [], width, 0, 0, 'click'), undefined, 'no hit area before render');
  const closed = header.render(width);
  const [x, y] = disclosure(closed);
  for (const [type, px, py, overrides] of [
    ['click', x - 1, y], ['click', width, y], ['click', x, y - 1], ['click', x, y, { ctrl: true }],
    ['click', x, y, { button: 'right' }], ['wheel', x, y, { wheelDelta: 1 }], ['drag', x, y], ['release', x, y],
  ]) assert.equal(mouse(header, closed, width, px, py, type, overrides), undefined, type);
  assert.deepEqual(mouse(header, closed, width, x, y, 'press'), { handled: true, render: false });
  assert.equal(header.render(width), closed);
  const privateRows = /real-provider\/model-ns\/new-model|\/real\/AGENTS\.md|actual-(command|prompt|skill|tool)/;
  assert.doesNotMatch(screen(closed), privateRows);
  assert.deepEqual(mouse(header, closed, width, x, y, 'click'), { handled: true, render: true });
  const open = header.render(width);
  assert.match(screen(open), /▾ Session details/);
  const divider = open[disclosure(open)[1] + 1];
  assert.match(plain(divider), /^  ─+$/);
  assert.equal(visibleWidth(divider), width - 2, 'the divider follows the expanded pane');
  assert.match(divider, /\x1b\[38;2;52;34;48m/);
  assert.ok(!closed.includes(divider), 'the added divider belongs only to the expanded view');
  assert.match(screen(open), /real-provider\/model-ns\/new-model/);
  assert.match(screen(open), /effort\s+medium/);
  assert.ok(screen(open).includes(root));
  assert.doesNotMatch(screen(open), /\/real\/AGENTS\.md|actual-(command|prompt|skill|tool)/);
  assert.deepEqual(mouse(header, open, width, ...disclosure(open, 'Inventory'), 'click'), { handled: true, render: true });
  const both = header.render(width);
  const skillsRow = both.find((line) => plain(line).includes('Skills (1)'));
  assert.match(skillsRow, /\x1b\[38;2;169;199;238mSkills\x1b\[39m/);
  assert.match(skillsRow, /\x1b\[38;2;167;142;155m\(1\)\x1b\[39m/);
  for (const name of [root, '/real/AGENTS.md', '/actual-skill', '/actual-prompt', 'actual-tool']) assert.ok(screen(both).includes(name), name);
  assert.doesNotMatch(screen(both), /Commands \(\d+\)|\/actual-command|not exposed/);
  assert.deepEqual(mouse(header, both, width, ...disclosure(both, 'Inventory'), 'click'), { handled: true, render: true });
  assert.deepEqual(header.render(width), open, 'closing Inventory leaves Session details open');
  assert.deepEqual(mouse(header, open, width, ...disclosure(open), 'click'), { handled: true, render: true });
  assert.deepEqual(header.render(width), closed);
  assert.deepEqual(registered, []);
  assert.equal(app.customCalls, 0);
  assert.equal(app.requests, 0);
  assert.equal(header.handleInput, undefined);
  assert.deepEqual(app.notifications, []);

  const regular = await start(context, { ...inventory, mode: 'regular' });
  const main = regular.header.render(width);
  assert.doesNotMatch(screen(main), /Session details|[▸▾] Inventory|\/neko:startup/);
  assert.doesNotMatch(screen(main), privateRows);
  assert.equal(mouse(regular.header, main, width, x, y, 'click'), undefined);
});

await test('the open inventory uses pane width and stays reachable when resized or scrolled', async (t) => {
  const { root } = fixture(t);
  const tools = Array.from({ length: 55 }, (_, index) => ({ name: `tool-${String(index).padStart(2, '0')}` }));
  const longPath = '/real/' + 'deeply-nested-澄'.repeat(12) + '/AGENTS.md';
  const app = await start({
    cwd: root,
    getSystemPrompt: () => `<project_context>\n<project_instructions path="${longPath}">\n</project_instructions>\n</project_context>`,
  }, { tools });
  const width = 127;
  const closed = app.header.render(width);
  assert.deepEqual(mouse(app.header, closed, width, ...disclosure(closed, 'Inventory'), 'click'), { handled: true, render: true });
  const wide = app.header.render(width);
  const toolRow = wide.find((line) => plain(line).includes('tool-00'));
  assert.ok(toolRow && visibleWidth(toolRow) > 90, 'a large category uses the full left pane, not the old 77-column cap');
  assert.match(plain(toolRow), /tool-00.*tool-01.*tool-02/);
  assert.ok(wide.every((line) => visibleWidth(line) <= width));

  app.terminal.rows = 24;
  const tightWidth = visibleWidth('▸ Session details') + 4;
  assert.match(screen(app.header.render(tightWidth)), /▾ Inventory/, 'the narrow row keeps the Inventory label visible');
  const narrow = 40;
  const first = app.header.render(narrow);
  const [x, y] = disclosure(first, 'Inventory');
  const across = (lines, wheelDelta) => mouse(app.header, lines, narrow, 2, y + 2, 'wheel', { wheelDelta });
  assert.match(screen(first), /▾ Inventory/);
  assert.match(screen(first), /wheel/i);
  assert.match(screen(first), /\/real\/deeply-nested-澄/);
  assert.doesNotMatch(screen(first), /tool-54/);
  assert.equal(mouse(app.header, first, narrow, x, y, 'wheel', { wheelDelta: 1 }), undefined);
  assert.equal(mouse(app.header, first, narrow, narrow, y + 1, 'wheel', { wheelDelta: 1 }), undefined);
  assert.deepEqual(across(first, -1), { handled: true, render: false });
  assert.deepEqual(across(first, 1), { handled: true, render: true });
  assert.notEqual(screen(app.header.render(narrow)), screen(first));
  assert.deepEqual(across(app.header.render(narrow), 100), { handled: true, render: true });
  const end = app.header.render(narrow);
  assert.match(screen(end), /tool-54/);
  assert.doesNotMatch(screen(end), /\/real\/deeply-nested-澄/);
  for (const lines of [first, end]) {
    assert.ok(lines.length <= 18);
    assert.ok(lines.every((line) => visibleWidth(line) <= narrow));
  }
  assert.deepEqual(across(end, 1), { handled: true, render: false });
  assert.deepEqual(across(end, -100), { handled: true, render: true });
  assert.deepEqual(app.header.render(narrow), first);
});

await test('an end-anchored transcript keeps the expanded toggle and first details reachable', async (t) => {
  const { root } = fixture(t);
  const tools = Array.from({ length: 80 }, (_, index) => ({ name: `fixture-resource-tool-${index}` }));
  const { header, terminal } = await start({ cwd: root }, { tools });
  terminal.rows = 60;
  const width = 127; // The normal sidebar shares the terminal width.
  const closed = header.render(width);
  const [x, y] = disclosure(closed);
  assert.match(screen(closed), /Neko-pi/);
  assert.deepEqual(mouse(header, closed, width, x, y, 'click'), { handled: true, render: true });
  const open = header.render(width);
  // Pi's native resources and warnings come after the header. In the packed
  // 180×60 fixture only the end of the header fits above those rows.
  const visibleStart = Math.max(0, open.length - 15);
  const visible = open.slice(visibleStart);
  assert.match(screen(visible), /▾ Session details/);
  assert.ok(visible.some((line) => plain(line).trim() === `path ${root}`));
  assert.match(screen(open), /\bmodel unavailable\b/);
  assert.doesNotMatch(screen(visible), /\bmodel ID unavailable\b/);
  const [openX, openY] = disclosure(visible);
  assert.deepEqual(mouse(header, open, width, openX, openY + visibleStart, 'click'), { handled: true, render: true });
  assert.deepEqual(header.render(width), closed);
});

await test('explicit extension load leaves noninteractive sessions alone', async (t) => {
  const { root } = fixture(t);
  const app = await start({ cwd: root, mode: 'rpc', hasUI: true });
  assert.equal(app.header, undefined);
  assert.deepEqual(app.registered, []);
  assert.equal(app.customCalls, 0);
  assert.deepEqual(app.notifications, []);
  assert.equal(app.requests, 0);
});

await test('documented opt-in filters only the package header; discovery never loads the dev extension', async (t) => {
  const { root } = fixture(t);
  const checkout = fileURLToPath(new URL('../../', import.meta.url));
  const spec = JSON.parse(readFileSync(new URL('./README.md', import.meta.url), 'utf8').match(/```json\n([\s\S]*?)\n\s*```/)[1]);
  spec.packages[0].source = checkout;
  const agentDir = join(root, 'agent');
  const settingsManager = SettingsManager.inMemory(spec);
  const pi = new DefaultPackageManager({ cwd: root, agentDir, settingsManager });
  const activePaths = (resolved) => resolved.extensions.filter(({ enabled }) => enabled).map(({ path }) => path);
  const stock = join(checkout, 'extensions', 'startup-banner.ts');
  const neko = join(checkout, 'dev', 'neko-startup', 'neko-startup.ts');
  const sibling = join(checkout, 'extensions', 'gentle-ai.ts');
  const baseline = new DefaultPackageManager({ cwd: root, agentDir, settingsManager: SettingsManager.inMemory({ packages: [checkout] }) });
  const defaultResult = await baseline.resolve();
  const optedInResult = await pi.resolve();
  assert.deepEqual(defaultResult.installFailures, []);
  assert.deepEqual(optedInResult.installFailures, []);
  const ordinary = activePaths(defaultResult);
  assert.ok(ordinary.includes(stock));
  assert.ok(ordinary.includes(sibling));
  assert.ok(!ordinary.includes(neko));
  assert.equal(settingsManager.getQuietStartup(), true);
  assert.deepEqual(activePaths(optedInResult), ordinary.filter((path) => path !== stock));
  assert.deepEqual(activePaths(await pi.resolveExtensionSources([neko], { temporary: true })), [neko]);
});
