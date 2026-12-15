import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import { VERSION, type ExtensionAPI, type ExtensionContext, type Theme } from '@earendil-works/pi-coding-agent';
import { Container, Spacer, Text, isViewportTUI, sliceByColumn, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type TUI, type TuiMouseEvent } from '@earendil-works/pi-tui';
import { gentlePiConfigHome } from '../agent-home.ts';
import { resolveSessionProfile, sessionProfileLabel } from '../session-profile-freeze.ts';
import { worktreeGitEnvironment } from '../session-worktree-registry.ts';
import { sanitizeTerminalText } from '../terminal-theme.ts';
import { COMPACT_FRAME, FRAME_ZERO } from './frame-zero.ts';
import { nativeUpdateDisclosure } from './native-updates.ts';
import type { StartupConfirmation } from './startup-confirmation.ts';

// design/system.md: --text, --text-muted, --accent, --accent-soft,
// --border and --info. Pi owns the editor and theme.
const colors = {
  text: '246;239;243', muted: '167;142;155',
  accent: '240;149;200', soft: '255;177;221', border: '52;34;48', info: '169;199;238',
};
const fg = (role: keyof typeof colors, text: string) => `\x1b[38;2;${colors[role]}m${text}\x1b[39m`;
const bold = (text: string) => `\x1b[1m${text}\x1b[22m`;
const clean = (text: string) => sanitizeTerminalText(text.replace(/[\r\n\t]/g, ' '));
const fit = (text: string, width: number) => truncateToWidth(text, width);
const leftPad = (width: number, content: number) => ' '.repeat(Math.max(0, Math.floor((width - content) / 2)));
const center = (text: string, width: number) => leftPad(width, visibleWidth(text)) + text;
const git = promisify(execFile);
const originalWidth = Math.max(...FRAME_ZERO.map(visibleWidth));
const compactWidth = Math.max(...COMPACT_FRAME.map(visibleWidth));
// Pi's end-anchored transcript clips the start of the header when native
// resources follow it. Keep the toggle close to the end even on tall terminals.
const MAX_DETAIL_ROWS = 10; // Includes the scroll hint when details overflow.

async function readProject(cwd: string) {
  const run = async (...args: string[]) => (await git('git', ['--no-optional-locks', ...args], {
    cwd, encoding: 'utf8', env: worktreeGitEnvironment(), timeout: 1000, windowsHide: true,
  })).stdout.replace(/\r?\n$/, '');
  const root = await run('rev-parse', '--show-toplevel').catch(() => undefined);
  const branch = root ? await run('rev-parse', '--abbrev-ref', 'HEAD').catch(() =>
    run('symbolic-ref', '--quiet', '--short', 'HEAD').catch(() => undefined)) : undefined;
  return { project: clean(basename(root ?? cwd)) || 'Workspace', branch: branch && clean(branch === 'HEAD' ? 'detached HEAD' : branch) };
}

async function readSession(pi: ExtensionAPI, ctx: ExtensionContext) {
  const { project, branch } = await readProject(ctx.cwd);
  const sessionId = ctx.sessionManager.getSessionId();
  const selected = resolveSessionProfile({ cwd: ctx.cwd, sessionId, configHome: gentlePiConfigHome() }, 'read-only');
  const profile = sessionProfileLabel(selected);
  // Pi uses an all-unknown placeholder when the local model registry is empty.
  const model = ctx.model;
  const placeholder = model?.provider === 'unknown' && model.id === 'unknown' && model.api === 'unknown';
  const id = placeholder ? undefined : model?.id;
  const provider = model?.provider;
  const effort = id ? ctx.thinkingLevel ?? pi.getThinkingLevel() : undefined;
  const summaryModel = id && (id.split('/').at(-1) || id);
  const identity = selected.kind !== 'explicit' && selected.profile?.name;
  // Match raw authority, not the decorated profile label or shortened model ID.
  const confirmation: StartupConfirmation | undefined = identity && profile && profile === clean(profile) && provider && id &&
    summaryModel && summaryModel === clean(summaryModel) ? { sessionId, profile: identity, provider, modelId: id, effort } : undefined;
  return {
    project, branch, profile: profile && clean(profile), path: clean(ctx.cwd),
    model: summaryModel && clean(summaryModel),
    fullModel: id && clean(provider ? `${provider}/${id}` : id),
    effort: effort && clean(effort), confirmation,
  };
}
type Session = Awaited<ReturnType<typeof readSession>>;

function item(label: string, value: string, accent = false) {
  return fg('muted', label) + ' ' + fg(accent ? 'soft' : 'text', value);
}

type NativeRows = (width: number) => string[];
type Hit = { x: number; y: number; width: number };
const paneWidth = (width: number) => Math.max(0, width - (width >= 16 ? 4 : 0));
const summaryWidth = (width: number) => Math.min(77, paneWidth(width));
const within = (hit: Hit, x: number) => x >= hit.x && x < hit.x + hit.width;

export function createNekoStartupHeader(tui: TUI, { session, inventory, sessionDetails, previewInventory }: NekoStartupSnapshot, guideReminder?: string) {
  const sections = [
    { title: 'Session details', open: false, offset: 0 },
    { title: 'Inventory', open: false, offset: 0 },
  ];
  let cache: {
    width: number; rows: number; fullscreen: boolean; native: boolean; lines: string[]; completeSummaryRow?: number;
    toggles: (Hit & { section: typeof sections[number] })[];
    bodies: (Hit & { section: typeof sections[number]; height: number; maxOffset: number })[];
  } | undefined;
  // Reserve the native editor/footer, notice space and the stock guide tip.
  const rowBudget = () => Math.max(0, tui.terminal.rows - 6 - Number(Boolean(guideReminder)));
  // Title, summary, two toggles and room for both bodies (divider, content, wheel hint).
  const canDisclose = (width: number) => tui.mode === 'fullscreen' && paneWidth(width) >= visibleWidth('▸ Session details') && rowBudget() >= 11;
  const wrap = (lines: string[], width: number) => lines.flatMap((line) => wrapTextWithAnsi(line, width));
  return {
    canDisclose,
    invalidate() { cache = undefined; },
    confirmationRow(offer: StartupConfirmation) {
      const identity = session.confirmation;
      return identity && identity.sessionId === offer.sessionId && identity.profile === offer.profile &&
        identity.provider === offer.provider && identity.modelId === offer.modelId &&
        (offer.effort === undefined || identity.effort === offer.effort) ? cache?.completeSummaryRow : undefined;
    },
    render(width: number, nativeRows?: NativeRows) {
      const rows = tui.terminal.rows;
      const fullscreen = tui.mode === 'fullscreen';
      const native = Boolean(nativeRows);
      if (!(sections[1].open && native) && cache?.width === width && cache.rows === rows && cache.fullscreen === fullscreen && cache.native === native) return cache.lines;
      const budget = rowBudget();
      const pane = paneWidth(width);
      const inner = summaryWidth(width);
      const indent = leftPad(width, inner);
      const content = (text: string) => indent + fit(text, inner);
      const identity = bold(fg('text', session.project)) + (session.branch ? '  ' + item('branch', session.branch, true) : '');
      const meta = [session.profile && item('profile', session.profile), item('model', session.model || 'unavailable'),
        session.effort && item('effort', session.effort)].filter(Boolean).join('  ');
      const interactive = canDisclose(width);
      const canShowInventory = interactive && Boolean(nativeRows || previewInventory);
      const details = [
        interactive && sections[0].open ? wrap(sessionDetails, pane) : [],
        canShowInventory && sections[1].open ? (nativeRows ? nativeRows(pane) : wrap(previewInventory ?? [], pane)) : [],
      ];
      const chrome = interactive ? 4 : 3; // Project, model, session toggle, inventory summary.
      let bodyBudget = budget - chrome;
      const costs = details.map((lines) => lines.length ? 1 + Math.min(MAX_DETAIL_ROWS, lines.length) : 0);
      const reserve = costs[0] + costs[1];
      const full = width >= 70 && width >= originalWidth + 2 && rows >= 36 && bodyBudget >= FRAME_ZERO.length + 4 + reserve;
      const compact = width >= compactWidth + 4 && rows >= 21 && bodyBudget >= COMPACT_FRAME.length + 2 + reserve;
      const frame = full ? FRAME_ZERO : compact ? COMPACT_FRAME : [];
      const artWidth = full ? originalWidth : compactWidth;
      const art = frame.map((line) => leftPad(width, artWidth) + line);
      const prefix = [...(full ? [''] : []), ...art,
        ...(art.length ? [center(fg('muted', 'Neko-pi'), width)] : []),
        ...(full ? [''] : []),
        ...(art.length ? [content(fg('border', '─'.repeat(inner)))] : []), content(identity)];
      const lines = width <= 0 ? [] : [...prefix, content(meta)].slice(0, budget);
      const completeSummaryRow = prefix.length < lines.length && visibleWidth(meta) <= inner ? prefix.length : undefined;
      bodyBudget = budget - Math.max(0, lines.length - 3) - chrome;
      const toggles: NonNullable<typeof cache>['toggles'] = [];
      const bodies: NonNullable<typeof cache>['bodies'] = [];
      for (const [index, section] of sections.entries()) {
        if (!(index === 0 ? interactive : canShowInventory)) {
          if (index === 1 && lines.length < budget && width > 0) lines.push(content(fg('muted', `Inventory · ${inventory}`)));
          continue;
        }
        const label = `${section.open ? '▾' : '▸'} ${section.title}`;
        const suffix = index === 1 ? fg('muted', ` · ${inventory}`) : '';
        const hitWidth = Math.min(inner, visibleWidth(label + suffix));
        toggles.push({ x: indent.length, y: lines.length, width: hitWidth, section });
        lines.push(content(fg('accent', label) + suffix));
        const detailLines = details[index];
        if (!detailLines.length) continue;
        const padding = leftPad(width, pane);
        lines.push(padding + fg('border', '─'.repeat(pane)));
        // Keep at least one row of content visible in every open section.
        const nextMinimum = Math.min(3, costs[index + 1] ?? 0);
        const room = Math.min(MAX_DETAIL_ROWS, bodyBudget - nextMinimum - 1);
        const overflow = detailLines.length > room;
        const height = Math.min(detailLines.length, room - Number(overflow));
        const maxOffset = detailLines.length - height;
        section.offset = Math.min(section.offset, maxOffset);
        bodies.push({ x: padding.length, y: lines.length, width: pane, height, maxOffset, section });
        for (const line of detailLines.slice(section.offset, section.offset + height)) lines.push(padding + fit(line, pane));
        if (overflow) lines.push(padding + fit(fg('muted', `Wheel · ${section.offset + 1}–${section.offset + height}/${detailLines.length}`), pane));
        bodyBudget -= 1 + height + Number(overflow);
      }
      if (guideReminder && budget > 0 && width > 0) lines.push(center(fit(fg('muted', guideReminder), width), width));
      cache = { width, rows, fullscreen, native, lines, toggles, bodies, completeSummaryRow };
      return lines;
    },
    handleMouse(event: TuiMouseEvent) {
      if (tui.mode !== 'fullscreen' || !cache?.fullscreen || cache.rows !== tui.terminal.rows ||
        cache.width !== event.width || cache.lines.length !== event.height || event.shift || event.alt || event.ctrl) return;
      const { x, y } = event;
      if (event.type === 'wheel') {
        const body = cache.bodies.find((hit) => within(hit, x) && y >= hit.y && y < hit.y + hit.height);
        if (!body) return;
        const next = Math.max(0, Math.min(body.maxOffset, body.section.offset + (event.wheelDelta ?? 0)));
        const render = next !== body.section.offset;
        body.section.offset = next;
        if (render) cache = undefined;
        return { handled: true, render };
      }
      if (event.button !== 'left') return;
      const toggle = cache.toggles.find((hit) => y === hit.y && within(hit, x));
      if (!toggle) return;
      if (event.type === 'press') return { handled: true, render: false };
      if (event.type === 'click') {
        toggle.section.open = !toggle.section.open;
        if (!toggle.section.open) toggle.section.offset = 0;
        cache = undefined;
        return { handled: true, render: true };
      }
    },
  };
}

// Pi's themed diagnostic blocks may contain errors even when their title says
// “warnings”. Only fold the stock warning-colored suffix, never a mixed block.
const diagnosticNames = ['[Skill warnings]', '[Prompt conflicts]', '[Extension issues]', '[Theme conflicts]'];
const isThemedDiagnostic = (child: Component): child is Text & { build(): string } => child instanceof Text &&
  !('setExpanded' in child) && 'build' in child && typeof child.build === 'function' &&
  'stale' in child && typeof child.stale === 'boolean' && child.render !== Text.prototype.render;

function captureNativeResources(resources: Container) {
  const children = [...resources.children];
  const names = ['[Context]', '[Skills]', '[Prompts]', '[Extensions]'];
  const sections: Component[] = [];
  const targets: Component[] = [];
  let previous = -1;
  for (const [index, child] of children.entries()) {
    // Pi's separate diagnostics are Text without setExpanded. Do not route them.
    if (!(child instanceof Text && 'setExpanded' in child && typeof child.setExpanded === 'function')) continue;
    const name = names.indexOf(stripTerminalSequences(child.render(20)[0] ?? '').trim());
    const spacer = children[index + 1];
    if (name <= previous || !(spacer instanceof Spacer) || spacer.render(1).length !== 1) return;
    previous = name;
    if (name === 0 && index === 1 && children[0] instanceof Spacer && children[0].render(1).length === 1) targets.push(children[0]);
    sections.push(child);
    targets.push(child, spacer);
  }
  if (targets.some((child) => Object.hasOwn(child, 'render') || !Object.isExtensible(child))) return;
  const tail = children.slice(targets.length);
  // Leave the entire diagnostics suffix stock if any component isn't a known
  // warning-only block. This preserves its ordering relative to errors.
  const [warning] = tail;
  const warningTargets = warning && !('handleMouse' in warning) && targets.every((child, index) => child === children[index]) &&
    tail.length % 2 === 0 && tail.every((child, index) => !Object.hasOwn(child, 'render') && Object.isExtensible(child) &&
      (index % 2 === 0 ? isThemedDiagnostic(child) : child instanceof Spacer && child.render(1).length === 1)) ? tail : [];
  return { children, sections, targets, warning: warningTargets.length ? warning : undefined, warningTargets };
}

type Rect = { x: number; y: number; width: number; height: number };
type FrameBox = { component: Component; rect: Rect; clip: Rect; lineOffset?: number; children: FrameBox[] };

function documentRowWasPainted(tui: TUI, document: Component, row: number, width: number, summary: string) {
  const screen = tui as TUI & { currentLayout?: { root: FrameBox }; getScreenLines?: () => string[] };
  const root = screen.currentLayout?.root;
  if (!root || typeof screen.getScreenLines !== 'function') return false;
  const find = (box: FrameBox): FrameBox | undefined => {
    if (box.component === document) return box;
    for (const child of box.children) {
      const found = find(child);
      if (found) return found;
    }
  };
  const box = find(root);
  if (!box || box.rect.width !== width) return false;
  const { rect, clip } = box;
  const y = rect.y + row - (box.lineOffset ?? 0);
  if (y < clip.y || y >= clip.y + clip.height || rect.x < clip.x || rect.x + width > clip.x + clip.width) return false;
  const line = screen.getScreenLines()[y];
  return line !== undefined && stripTerminalSequences(sliceByColumn(line, rect.x, width)).trimEnd() === stripTerminalSequences(summary).trimEnd();
}

// The bundled Pi versions below render a plain document Container with header,
// loaded resources, and chat as its three children. Only route a listing while
// that very document is rendering the committed header. No prototype or TUI
// global changes: the stock components and their expansion state stay in place.
export function routeNativeStartup(tui: TUI, owner: Component, theme: Pick<Theme, 'fg'>, startupUpdates = false, newSession = false) {
  if ((VERSION !== '1.5.2' && VERSION !== '1.10.0') || !isViewportTUI(tui)) return;
  const rendererChildren = tui.children;
  const document = rendererChildren?.[0];
  const stockRender = Container.prototype.render;
  if (!(document instanceof Container) || document.render !== stockRender || Object.hasOwn(document, 'render') || !Object.isExtensible(document)) return;
  const [headers, resources, chat] = document.children;
  if (document.children.length !== 3 || !(headers instanceof Container && resources instanceof Container && chat instanceof Container) ||
    headers.render !== stockRender || resources.render !== stockRender || !headers.children.includes(owner)) return;

  const initial = captureNativeResources(resources);
  if (!initial || (!initial.sections.length && !initial.warningTargets.length && !startupUpdates && !newSession)) return;
  let pass: { width: number; claimed: boolean; warnings?: Map<Component, string[]>; finishUpdates?: () => void;
    confirmation?: { summary?: string; settle: (painted: boolean) => void } } | undefined;
  let confirmationPaint = 0;
  let warningsOpen = true;
  let warningHit: (Hit & { pane: number; height: number }) | undefined;
  const label = () => `${warningsOpen ? '▾' : '▸'} Warnings`;
  const paint = (child: Component, inventory: boolean, warning: Component | undefined) => {
    const original = child.render.bind(child);
    return { child, original, routed: (width: number) => {
      if (pass?.width !== width || !pass.claimed) return original(width);
      if (inventory) return [];
      const rows = pass.warnings?.get(child);
      if (!rows) return original(width);
      if (child !== warning) return warningsOpen ? rows : [];
      const title = label();
      const indent = leftPad(width, summaryWidth(width));
      const lines = [indent + fg('accent', title), ...(warningsOpen ? rows : [])];
      warningHit = { x: indent.length, y: 0, width: visibleWidth(title), pane: width, height: lines.length };
      return lines;
    } };
  };
  const documentLive = () => tui.mode === 'fullscreen' && tui.children === rendererChildren && rendererChildren[0] === document &&
    document.children.length === 3 && document.children[0] === headers && document.children[1] === resources && document.children[2] === chat &&
    headers.render === stockRender && resources.render === stockRender && headers.children.includes(owner);
  const live = () => documentLive() && !!binding && resources.children.length === binding.children.length &&
    binding.children.every((child, index) => resources.children[index] === child);
  const updates = startupUpdates ? nativeUpdateDisclosure(tui, chat, live,
    (label, width) => leftPad(width, summaryWidth(width)) + fg('accent', label)) : undefined;
  const handleWarning: NonNullable<Component['handleMouse']> = (event) => {
    if (!warningHit || !live() || event.width !== warningHit.pane || event.height !== warningHit.height || event.y !== warningHit.y ||
      !within(warningHit, event.x) || event.shift || event.alt || event.ctrl || event.button !== 'left') return;
    if (event.type === 'press') return { handled: true, render: false };
    if (event.type === 'click') {
      warningsOpen = !warningsOpen;
      warningHit = undefined;
      return { handled: true, render: true };
    }
  };
  const bind = ({ children, sections, targets, warning, warningTargets }: NonNullable<ReturnType<typeof captureNativeResources>>) => {
    const inventoryPaints = targets.map((child) => paint(child, true, warning));
    const warningPaints = warningTargets.map((child) => paint(child, false, warning));
    const originals = sections.map((section) => inventoryPaints.find(({ child }) => child === section)!.original);
    if (warning) warning.handleMouse = handleWarning;
    return { children, warning, warningPaints, paints: [...inventoryPaints, ...warningPaints], originals };
  };
  let binding: ReturnType<typeof bind> | undefined = bind(initial);
  const warningRows = (width: number, { warning, warningPaints }: ReturnType<typeof bind>) => {
    if (!warning || warning.handleMouse !== handleWarning || !warningPaints.length) return;
    // If the active theme does not distinguish errors, there is no safe fold.
    const prefix = (role: 'error' | 'warning') => theme.fg(role, '\0').split('\0')[0];
    if (typeof theme?.fg !== 'function') return;
    const error = prefix('error');
    const warn = prefix('warning');
    if (!error || !warn || error === warn) return;
    let last = -1;
    for (const [index, { child }] of warningPaints.entries()) {
      if (index % 2 !== 0) continue;
      if (!isThemedDiagnostic(child)) return;
      // Check the unwrapped native styled text; wrapping can re-encode ANSI.
      const text = child.build();
      const endOfTitle = text.indexOf('\n');
      if (endOfTitle < 0 || !text.startsWith(warn) || text.includes(error)) return;
      const title = diagnosticNames.indexOf(stripTerminalSequences(text.slice(0, endOfTitle)).trim());
      if (title <= last) return;
      last = title;
    }
    return new Map(warningPaints.map(({ child, original }) => [child, original(width)]));
  };
  const render = (width: number) => {
    if (pass) return stockRender.call(document, width);
    warningHit = undefined;
    // Pi can populate the initially empty container after setHeader. Adopt its
    // first populated snapshot only; later mutations still fall back to stock.
    if (binding?.children.length === 0 && resources.children.length && documentLive()) {
      const populated = captureNativeResources(resources);
      binding = populated && bind(populated);
    }
    const paints = binding?.paints;
    if (!live() || !paints || paints.some(({ child }) => Object.hasOwn(child, 'render') || !Object.isExtensible(child))) {
      updates?.reset();
      return stockRender.call(document, width);
    }
    pass = { width, claimed: false };
    try {
      for (const { child, routed } of paints) child.render = routed;
      const lines = stockRender.call(document, width);
      const confirmation = pass.confirmation;
      if (confirmation) {
        // Locate the exact styled row offered by this owner in the stock
        // document. If another component paints the same row, don't claim it.
        const summary = confirmation.summary;
        const documentRow = summary ? lines.indexOf(summary) : -1;
        const unique = summary !== undefined && documentRow >= 0 && lines.lastIndexOf(summary) === documentRow;
        // Layout can measure the document at other widths before it paints.
        // Use only the last pass and check its exact row in the committed frame.
        const paint = ++confirmationPaint;
        queueMicrotask(() => {
          if (paint !== confirmationPaint) return;
          confirmation.settle(!!summary && unique && live() && document.render === render &&
            documentRowWasPainted(tui, document, documentRow, width, summary));
        });
      }
      return lines;
    } finally {
      if (pass.finishUpdates) pass.finishUpdates();
      else updates?.reset();
      pass = undefined;
      for (const { child, routed } of paints) if (child.render === routed) Reflect.deleteProperty(child, 'render');
    }
  };
  document.render = render;
  return {
    claim(width: number): NativeRows | undefined {
      if (pass?.width !== width || !binding || !live()) return;
      const { originals } = binding;
      pass.warnings = warningRows(width, binding);
      pass.finishUpdates = updates?.prepare(width);
      pass.claimed = true;
      return originals.length ? (pane) => originals.flatMap((original) => original(pane)) : undefined;
    },
    confirmOnPaint(width: number, summary: string | undefined, settle: (painted: boolean) => void) {
      if (pass?.width === width && live()) pass.confirmation = { summary, settle };
    },
    dispose() {
      updates?.reset();
      if (document.render === render) Reflect.deleteProperty(document, 'render');
      const warning = binding?.warning;
      if (warning?.handleMouse === handleWarning) Reflect.deleteProperty(warning, 'handleMouse');
    },
  };
}

function count(value: number, label: string) { return `${value} ${label}${value === 1 ? '' : 's'}`; }

type NekoStartupSnapshot = { session: Session; inventory: string; sessionDetails: string[]; previewInventory?: string[] };

export async function prepareNekoStartup(pi: ExtensionAPI, ctx: ExtensionContext, stockResources = false): Promise<NekoStartupSnapshot> {
  const session = await readSession(pi, ctx);
  const commands = pi.getCommands();
  const names = (source: (typeof commands)[number]['source']) => commands.filter((entry) => entry.source === source).map(({ name }) => `/${name}`);
  const skills = names('skill');
  const tools = pi.getAllTools().map(({ name }) => name);
  const inventory = `${count(tools.length, 'tool')} · ${count(skills.length, 'skill')}`;
  const sessionDetails = [item('path', session.path),
    ...(session.fullModel && session.fullModel !== session.model ? [item('model ID', session.fullModel)] : [])];
  if (stockResources) return { session, inventory, sessionDetails };

  // The standalone preview has no stock listing when run with quietStartup.
  const category = (title: string, entries: string[]) => bold(fg('info', title)) + ' ' + fg('muted', `(${entries.length})`) + '  ' +
    (entries.length ? entries.map(clean).sort((a, b) => a.localeCompare(b)).join('  ') : fg('muted', 'None loaded'));
  const projectContext = /^<project_context>\n([\s\S]*?)^<\/project_context>$/m.exec(ctx.getSystemPrompt())?.[1] ?? '';
  const contextPaths = Array.from(projectContext.matchAll(/^<project_instructions path="([^\n]+)">$/gm), ([, path]) => path);
  const previewInventory = [category('Context files', contextPaths), category('Prompt templates', names('prompt')), category('Skills', skills), category('Tools', tools)];
  return { session, inventory, sessionDetails, previewInventory };
}
