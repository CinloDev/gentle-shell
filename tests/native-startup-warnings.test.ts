import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventBus, createExtensionRuntime, ExtensionRunner, initTheme, InteractiveMode, SessionManager, VERSION, type ExtensionAPI, type ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { Container, Spacer, Text, type Component } from '@earendil-works/pi-tui';
import { loadExtensionFromFactory } from '../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js';
import { installStartupWarningCapture, startupWarningPairs } from '../lib/neko-startup/native-startup-warnings.ts';
import { stripAnsi } from '../lib/terminal-theme.ts';

// Exercise Pi's actual ExtensionRunner, UI-context factory and notification
// methods, without starting a TUI, provider, or filesystem-backed session.
async function runner(...factories: ((pi: ExtensionAPI) => void)[]) {
  const cwd = process.cwd();
  const runtime = createExtensionRuntime();
  const bus = createEventBus();
  const extensions = await Promise.all(factories.map((factory) => loadExtensionFromFactory(factory, cwd, bus, runtime)));
  return new ExtensionRunner(extensions, runtime, cwd, SessionManager.inMemory(cwd), {} as never);
}

function interactive(sessionRunner: ExtensionRunner) {
  const chat = new Container();
  let renders = 0;
  const session = { extensionRunner: sessionRunner };
  const mode: {
    createExtensionUIContext(): ExtensionUIContext;
    showWarning(message: string): void;
  } = Object.assign(Object.create(InteractiveMode.prototype), {
    chatContainer: chat,
    runtimeHost: { session },
    ui: { requestRender: () => { renders++; } },
    outputPad: 1,
  });
  const ui = mode.createExtensionUIContext();
  sessionRunner.setUIContext(ui, 'tui');
  return { mode, chat, ui, session, renders: () => renders };
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { open, wait };
}

const captureSupported = VERSION === '1.5.2' || VERSION === '1.10.0';

test('leaves the interactive factory and native notifications untouched outside the supported Pi versions', {
  skip: captureSupported,
}, async () => {
  initTheme('dark');
  const factory = Object.getOwnPropertyDescriptor(InteractiveMode.prototype, 'createExtensionUIContext');
  assert.equal(typeof factory?.value, 'function');
  const sessionRunner = await runner((pi) => {
    pi.on('session_start', (_event, ctx) => ctx.ui.notify('Native fallback', 'warning'));
  });
  installStartupWarningCapture();
  const { chat } = interactive(sessionRunner);
  await sessionRunner.emit({ type: 'session_start', reason: 'startup' });
  assert.deepEqual(Object.getOwnPropertyDescriptor(InteractiveMode.prototype, 'createExtensionUIContext'), factory);
  assert.equal(Object.hasOwn(sessionRunner, 'emit'), false);
  assert.deepEqual(rows(chat), ['', 'Warning: Native fallback']);
  pairsAre(chat, []);
});

function pairsAre(chat: Container, expected: readonly (readonly Component[])[]) {
  const actual = startupWarningPairs(chat);
  assert.equal(actual.length, expected.length, 'only the eligible native warning pairs are returned');
  expected.forEach(([spacer, text], index) => {
    assert.ok(spacer instanceof Spacer);
    assert.ok(text instanceof Text);
    assert.equal(actual[index][0], spacer);
    assert.equal(actual[index][1], text);
  });
}

const rows = (chat: Container) => chat.render(90).map((row) => stripAnsi(row).trim());

test('captures native warning identities across the exact awaited startup dispatch, not messages that resemble warnings', { skip: !captureSupported }, async () => {
  initTheme('dark');
  installStartupWarningCapture();
  installStartupWarningCapture();
  const otherCopy = await import(new URL('../lib/neko-startup/native-startup-warnings.ts?other-copy', import.meta.url).href) as typeof import('../lib/neko-startup/native-startup-warnings.ts');
  otherCopy.installStartupWarningCapture();
  const paused = gate();
  const resume = gate();
  const drain = gate();
  const drained = gate();
  const message = 'Arbitrary fixture — not a known warning string';
  const unrelated = await runner((pi) => { pi.on('session_start', (_event, ctx) => ctx.ui.notify('Other chat startup', 'warning')); });
  const other = interactive(unrelated);
  const sessionRunner = await runner(
    (pi) => {
      pi.on('agent_start', (_event, ctx) => ctx.ui.notify('Nested runtime event', 'warning'));
      pi.on('session_start', async (event, ctx) => {
        if (event.reason !== 'startup') {
          ctx.ui.notify(event.reason, 'warning');
          return;
        }
        ctx.ui.notify(message, 'warning');
        ctx.ui.notify('Startup failure', 'error');
        ctx.ui.notify(`Warning: ${message}`, 'info');
        fixture.mode.showWarning('Direct Pi warning');
        await sessionRunner.emit({ type: 'agent_start' });
        other.ui.notify('Wrong runner', 'warning');
        void drain.wait.then(() => { ctx.ui.notify(message, 'warning'); drained.open(); });
        paused.open();
        await resume.wait;
        ctx.ui.notify('Delayed warning', 'warning');
      });
    },
    (pi) => { pi.on('session_start', (event, ctx) => { if (event.reason === 'startup') ctx.ui.notify('Last startup handler', 'warning'); }); },
  );
  const fixture = interactive(sessionRunner);
  const { chat } = fixture;
  const start = sessionRunner.emit({ type: 'session_start', reason: 'startup' });
  await paused.wait;
  try {
    // Runtime activity can arrive while startup is still awaiting a handler.
    fixture.ui.notify(message, 'warning');
    pairsAre(chat, [chat.children.slice(0, 2)]);
    assert.equal(otherCopy.startupWarningPairs(chat)[0]?.[1], chat.children[1]);
    pairsAre(other.chat, []);
    await unrelated.emit({ type: 'session_start', reason: 'startup' });
    pairsAre(other.chat, [other.chat.children.slice(2, 4)]);
  } finally {
    resume.open();
    await start;
    drain.open();
    await drained.wait;
  }
  for (const reason of ['new', 'reload', 'resume', 'fork'] as const) {
    await sessionRunner.emit({ type: 'session_start', reason });
  }
  fixture.ui.notify(message, 'warning');

  pairsAre(chat, [chat.children.slice(0, 2), chat.children.slice(12, 14), chat.children.slice(14, 16)]);
  assert.equal(fixture.renders(), 14, 'stock notifications continue to request one render each');
  assert.deepEqual(rows(chat), [
    '', `Warning: ${message}`, '', 'Error: Startup failure', '', `Warning: ${message}`,
    '', 'Warning: Direct Pi warning', '', 'Warning: Nested runtime event', '', `Warning: ${message}`,
    '', 'Warning: Delayed warning', '', 'Warning: Last startup handler', '', `Warning: ${message}`,
    '', 'Warning: new', '', 'Warning: reload', '', 'Warning: resume', '', 'Warning: fork', '', `Warning: ${message}`,
  ]);
  assert.deepEqual(rows(other.chat), ['', 'Warning: Wrong runner', '', 'Warning: Other chat startup']);
});

test('an input handler dispatched during startup leaves its warning native', { skip: !captureSupported }, async () => {
  initTheme('dark');
  installStartupWarningCapture();
  const sessionRunner = await runner((pi) => {
    pi.on('input', (_event, ctx) => {
      ctx.ui.notify('Runtime input warning', 'warning');
      return { action: 'handled' };
    });
    pi.on('session_start', async (_event, ctx) => {
      ctx.ui.notify('Startup warning', 'warning');
      await sessionRunner.emitInput('fixture input', undefined, 'extension');
    });
  });
  const { chat } = interactive(sessionRunner);
  await sessionRunner.emit({ type: 'session_start', reason: 'startup' });
  assert.deepEqual(rows(chat), ['', 'Warning: Startup warning', '', 'Warning: Runtime input warning']);
  pairsAre(chat, [chat.children.slice(0, 2)]);
});

test('returns only adjacent surviving members of the originating session and chat, without modifying rendering', { skip: !captureSupported }, async () => {
  initTheme('dark');
  const sessionRunner = await runner((pi) => {
    pi.on('session_start', (_event, ctx) => ctx.ui.notify('Retain native rows', 'warning'));
  });
  const baseline = interactive(sessionRunner);
  baseline.mode.showWarning('Retain native rows');
  installStartupWarningCapture();
  const fixture = interactive(sessionRunner);
  await sessionRunner.emit({ type: 'session_start', reason: 'startup' });
  const { chat } = fixture;
  const [spacer, text] = chat.children;
  const width = 90;
  assert.deepEqual(chat.render(width), baseline.chat.render(width));
  pairsAre(chat, [[spacer, text]]);
  assert.deepEqual(chat.children, [spacer, text]);
  assert.deepEqual(chat.render(width), baseline.chat.render(width), 'query leaves stock rendering intact');
  assert.equal(Object.hasOwn(spacer, 'render'), false);
  assert.equal(Object.hasOwn(text, 'render'), false);

  const differentChat = new Container();
  differentChat.addChild(spacer);
  differentChat.addChild(text);
  pairsAre(differentChat, []);

  chat.children.splice(0, 1);
  pairsAre(chat, []);
  chat.children.unshift(new Spacer(1));
  pairsAre(chat, []);
  chat.children.unshift(spacer);
  pairsAre(chat, []);
  chat.children.splice(1, 1);
  pairsAre(chat, [[spacer, text]]);
  fixture.session.extensionRunner = await runner();
  pairsAre(chat, []);
});
