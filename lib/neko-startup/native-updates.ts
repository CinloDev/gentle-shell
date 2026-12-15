import { DynamicBorder } from '@earendil-works/pi-coding-agent';
import { Container, Spacer, Text, stripTerminalSequences, visibleWidth, type Component, type TUI } from '@earendil-works/pi-tui';

type Notice = Text & Component & { build(): string };
type Group = { index: number; children: Component[]; notice: Notice; count: number };

function isThemedNotice(child: Component): child is Notice {
  return child instanceof Text && Object.getPrototypeOf(child) !== Text.prototype && !('setExpanded' in child) &&
    'build' in child && typeof child.build === 'function' && 'stale' in child && typeof child.stale === 'boolean';
}
// Startup notices precede the conversation. If the group is not in that
// prefix, leave it native instead of walking an arbitrarily long transcript.
const STARTUP_COMPONENTS = 64;

function findNotice(chat: Container): Group | undefined {
  let found: Group | undefined;
  const children = chat.children;
  for (let index = 0; index + 3 < Math.min(children.length, STARTUP_COMPONENTS); index++) {
    const [space, top, notice, bottom] = children.slice(index, index + 4);
    if (!(space instanceof Spacer && top instanceof DynamicBorder && bottom instanceof DynamicBorder && isThemedNotice(notice)) ||
      space.render(1).length !== 1) continue;
    // Read only the unwrapped body; leave unknown builds to the native renderer.
    let body: unknown;
    try { body = notice.build(); } catch { return; }
    if (typeof body !== 'string') return;
    const [title, command, heading, ...names] = body.split('\n');
    if (stripTerminalSequences(title) !== 'Package Updates Available' ||
      stripTerminalSequences(command ?? '') !== 'Package updates are available. Run pi update --extensions' ||
      stripTerminalSequences(heading ?? '') !== 'Packages:' || !names.length ||
      !names.every((name) => /^- \S[^\x00-\x1f\x7f-\x9f]*$/u.test(name))) continue;
    if (found) return; // Ambiguous: don't present either one as our startup notice.
    found = { index, children: [space, top, notice, bottom], notice, count: names.length };
  }
  return found;
}

/** The document owner lends one render pass; native chat remains the owner of the notice. */
export function nativeUpdateDisclosure(tui: TUI, chat: Container, live: () => boolean, format: (label: string, width: number) => string) {
  let active: { group: Group; open: boolean } | undefined;
  let hit: { width: number; height: number; left: number; right: number; rows: number; columns: number } | undefined;
  const sameGroup = (group: Group) => group.children.every((child, i) => chat.children[group.index + i] === child);
  const mouse: NonNullable<Component['handleMouse']> = (event) => {
    if (!active || !hit || !live() || !sameGroup(active.group) ||
      tui.terminal.rows !== hit.rows || tui.terminal.columns !== hit.columns ||
      event.width !== hit.width || event.height !== hit.height || event.y !== 0 || event.x < hit.left || event.x >= hit.right ||
      event.button !== 'left' || event.ctrl || event.alt || event.shift) return;
    if (event.type === 'press') return { handled: true, render: false };
    if (event.type === 'click') {
      active.open = !active.open;
      hit = undefined;
      return { handled: true, render: true };
    }
  };
  const reset = () => {
    if (active?.group.notice.handleMouse === mouse) Reflect.deleteProperty(active.group.notice, 'handleMouse');
    active = undefined;
    hit = undefined;
  };
  return {
    reset,
    prepare(width: number) {
      hit = undefined;
      if (chat.render !== Container.prototype.render) return reset();
      const group = findNotice(chat);
      if (!group || group.children.some((child) => Object.hasOwn(child, 'render') || !Object.isExtensible(child))) return reset();
      if (active?.group.notice !== group.notice || !sameGroup(active.group)) reset();
      const title = `Updates: ${group.count} package${group.count === 1 ? '' : 's'} available`;
      const label = format(`${active?.open === false ? '▸' : '▾'} ${title}`, width);
      const left = stripTerminalSequences(label).search(/\S/u);
      const right = visibleWidth(label);
      if (left < 0 || right > width || ('handleMouse' in group.notice && group.notice.handleMouse !== mouse)) return reset();
      // Fullscreen stores the press target and sends click directly to it.
      // Keep this handler on the exact notice until its owner or layout changes.
      if (!active) group.notice.handleMouse = mouse;
      const { open } = active ??= { group, open: true };
      const paints = group.children.map((child) => {
        const original = child.render;
        const render = (pane: number) => {
          if (width !== pane || !live() || !sameGroup(group)) return original.call(child, pane);
          if (child !== group.notice) return open ? original.call(child, pane) : [];
          const lines = [label, ...(open ? original.call(child, pane) : [])];
          hit = { width, height: lines.length, left, right, rows: tui.terminal.rows, columns: tui.terminal.columns };
          return lines;
        };
        return { child, render };
      });
      for (const { child, render } of paints) child.render = render;
      return () => {
        for (const { child, render } of paints) if (child.render === render) Reflect.deleteProperty(child, 'render');
        if (!hit) reset();
      };
    },
  };
}
