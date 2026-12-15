import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import { VERSION, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type TUI, type TuiMouseEvent } from '@earendil-works/pi-tui';
import { gentlePiConfigHome } from '../agent-home.ts';
import { resolveSessionProfile, sessionProfileLabel } from '../session-profile-freeze.ts';
import { worktreeGitEnvironment } from '../session-worktree-registry.ts';
import { sanitizeTerminalText } from '../terminal-theme.ts';
import { COMPACT_FRAME, FRAME_ZERO } from './frame-zero.ts';

// design/system.md: --surface, --text, --text-muted, --accent, --accent-soft,
// --border and --info. Pi owns the editor and theme.
const colors = {
  surface: '32;22;30', text: '246;239;243', muted: '167;142;155',
  accent: '240;149;200', soft: '255;177;221', border: '52;34;48', info: '169;199;238',
};
const fg = (role: Exclude<keyof typeof colors, 'surface'>, text: string) => `\x1b[38;2;${colors[role]}m${text}\x1b[39m`;
const surface = (text: string) => `\x1b[48;2;${colors.surface}m${text}\x1b[49m`;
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
  const selected = resolveSessionProfile({
    cwd: ctx.cwd, sessionId: ctx.sessionManager.getSessionId(), configHome: gentlePiConfigHome(),
  }, 'read-only');
  const profile = sessionProfileLabel(selected);
  // Pi uses an all-unknown placeholder when the local model registry is empty.
  const model = ctx.model;
  const placeholder = model?.provider === 'unknown' && model.id === 'unknown' && model.api === 'unknown';
  const id = placeholder ? undefined : model?.id;
  const provider = model?.provider;
  return {
    project, branch, profile: profile && clean(profile), path: clean(ctx.cwd),
    model: id && clean(id.split('/').at(-1) || id),
    fullModel: id && clean(provider ? `${provider}/${id}` : id),
    effort: id ? clean(ctx.thinkingLevel ?? pi.getThinkingLevel()) : undefined,
  };
}
type Session = Awaited<ReturnType<typeof readSession>>;

function item(label: string, value: string, accent = false) {
  return fg('muted', label) + ' ' + fg(accent ? 'soft' : 'text', value);
}

function titlebar(width: number) {
  const name = bold(fg('text', 'el Gentleman'));
  const version = fg('muted', `Startup snapshot · v${VERSION}`);
  const gap = width - visibleWidth(name) - visibleWidth(version) - 4;
  const text = gap >= 2 ? `  ${name}${' '.repeat(gap)}${version}  ` : fit(`${name}  ${fg('muted', `v${VERSION}`)}`, width);
  return surface(text + ' '.repeat(width - visibleWidth(text)));
}

export function createNekoStartupHeader(tui: TUI, { session, inventory, details }: NekoStartupSnapshot, guideReminder?: string) {
  let open = false;
  let offset = 0;
  let wrapped: { width: number; lines: string[] } | undefined;
  let cache: {
    width: number; rows: number; fullscreen: boolean; open: boolean; offset: number; lines: string[];
    toggle?: { x: number; y: number; width: number };
    body?: { x: number; y: number; width: number; height: number; maxOffset: number };
  } | undefined;
  return {
    invalidate() { cache = undefined; },
    render(width: number) {
      const rows = tui.terminal.rows;
      const fullscreen = tui.mode === 'fullscreen';
      if (cache?.width === width && cache.rows === rows && cache.fullscreen === fullscreen && cache.open === open && cache.offset === offset) return cache.lines;
      // Reserve the native editor/footer, notice space and the stock guide tip.
      const budget = Math.max(0, rows - 6 - Number(Boolean(guideReminder)));
      const pane = Math.max(0, width - (width >= 16 ? 4 : 0));
      const inner = Math.min(77, pane);
      const indent = leftPad(width, inner);
      const content = (text: string) => indent + fit(text, inner);
      const identity = bold(fg('text', session.project)) + (session.branch ? '  ' + item('branch', session.branch, true) : '');
      const meta = [session.profile && item('profile', session.profile), item('model', session.model || 'unavailable'),
        session.effort && item('effort', session.effort)].filter(Boolean).join('  ');
      const label = fg('accent', `${open ? '▾' : '▸'} Startup details`);
      const labelWidth = visibleWidth(label);
      // Title, two summary rows, toggle, divider, one detail row, and scroll hint.
      const interactive = fullscreen && inner >= labelWidth && budget >= 7;
      const expanded = interactive && open;
      if (expanded && wrapped?.width !== pane) {
        wrapped = { width: pane, lines: details.flatMap((line) => wrapTextWithAnsi(line, pane)) };
      }
      const detailLines = expanded ? wrapped!.lines : [];
      const reserve = expanded ? 1 + Math.min(MAX_DETAIL_ROWS, detailLines.length) : 0;
      const chrome = interactive ? 4 : 3;
      const full = width >= 70 && width >= originalWidth + 2 && rows >= 36 && budget >= chrome + FRAME_ZERO.length + 4 + reserve;
      const compact = width >= compactWidth + 4 && rows >= 21 && budget >= chrome + COMPACT_FRAME.length + 2 + reserve;
      const frame = full ? FRAME_ZERO : compact ? COMPACT_FRAME : [];
      const artWidth = full ? originalWidth : compactWidth;
      const art = frame.map((line) => leftPad(width, artWidth) + line);
      const lines = width <= 0 ? [] : [titlebar(width), ...(full ? [''] : []), ...art,
        ...(art.length ? [center(fg('muted', 'Neko-pi'), width)] : []),
        ...(full ? [''] : []),
        ...(art.length ? [content(fg('border', '─'.repeat(inner)))] : []),
        content(identity), content(meta)].slice(0, budget);
      const toggle = interactive ? { x: indent.length, y: lines.length, width: labelWidth } : undefined;
      if (toggle) {
        const remaining = inner - labelWidth - 2;
        lines.push(indent + label + (remaining > 0 ? `  ${fit(fg('muted', inventory), remaining)}` : ''));
      } else if (lines.length < budget && width > 0) lines.push(content(fg('muted', inventory)));

      let body;
      if (expanded) {
        const padding = leftPad(width, pane);
        lines.push(padding + fg('border', '─'.repeat(pane)));
        const room = Math.min(MAX_DETAIL_ROWS, budget - lines.length);
        const overflow = detailLines.length > room;
        const height = Math.min(detailLines.length, room - Number(overflow));
        const maxOffset = detailLines.length - height;
        offset = Math.min(offset, maxOffset);
        body = { x: padding.length, y: lines.length, width: pane, height, maxOffset };
        for (const line of detailLines.slice(offset, offset + height)) lines.push(padding + fit(line, pane));
        if (overflow) lines.push(padding + fit(fg('muted', `Wheel · ${offset + 1}–${offset + height}/${detailLines.length}`), pane));
      }
      if (guideReminder && budget > 0 && width > 0) lines.push(center(fit(fg('muted', guideReminder), width), width));
      cache = { width, rows, fullscreen, open, offset, lines, toggle, body };
      return lines;
    },
    handleMouse(event: TuiMouseEvent) {
      if (tui.mode !== 'fullscreen' || !cache?.fullscreen || cache.open !== open || cache.rows !== tui.terminal.rows ||
        cache.width !== event.width || cache.lines.length !== event.height || event.shift || event.alt || event.ctrl) return;
      const { body, toggle } = cache;
      const { x, y } = event;
      if (event.type === 'wheel' && body && x >= body.x && x < body.x + body.width && y >= body.y && y < body.y + body.height) {
        const next = Math.max(0, Math.min(body.maxOffset, offset + (event.wheelDelta ?? 0)));
        const render = next !== offset;
        offset = next;
        return { handled: true, render };
      }
      if (event.button !== 'left' || !toggle || y !== toggle.y || x < toggle.x || x >= toggle.x + toggle.width) return;
      if (event.type === 'press') return { handled: true, render: false };
      if (event.type === 'click') {
        open = !open;
        if (!open) offset = 0;
        return { handled: true, render: true };
      }
    },
  };
}

function count(value: number, label: string) { return `${value} ${label}${value === 1 ? '' : 's'}`; }

type NekoStartupSnapshot = { session: Session; inventory: string; details: string[] };

export async function prepareNekoStartup(pi: ExtensionAPI, ctx: ExtensionContext): Promise<NekoStartupSnapshot> {
  const session = await readSession(pi, ctx);
  const commands = pi.getCommands();
  const names = (source: (typeof commands)[number]['source']) => commands.filter((entry) => entry.source === source).map(({ name }) => `/${name}`);
  const skills = names('skill');
  const tools = pi.getAllTools().map(({ name }) => name);
  const inventory = `${count(tools.length, 'tool')} · ${count(skills.length, 'skill')}`;
  const category = (title: string, entries: string[]) => bold(fg('info', title)) + ' ' + fg('muted', `(${entries.length})`) + '  ' +
    (entries.length ? entries.map(clean).sort((a, b) => a.localeCompare(b)).join('  ') : fg('muted', 'None loaded'));
  // session_start has no command context; use the paths Pi put in its loaded project context.
  const projectContext = /^<project_context>\n([\s\S]*?)^<\/project_context>$/m.exec(ctx.getSystemPrompt())?.[1] ?? '';
  const contextPaths = Array.from(projectContext.matchAll(/^<project_instructions path="([^\n]+)">$/gm), ([, path]) => path);
  const details = [item('path', session.path), item('model ID', session.fullModel || 'unavailable'),
    ...(session.branch ? [item('branch', session.branch)] : []),
    ...(session.profile ? [item('profile', session.profile)] : []),
    ...(session.effort ? [item('effort', session.effort)] : []),
    category('Context files', contextPaths), category('Commands', names('extension')),
    category('Prompt templates', names('prompt')), category('Skills', skills), category('Tools', tools)];
  return { session, inventory, details };
}
