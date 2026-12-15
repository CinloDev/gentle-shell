import { AsyncLocalStorage } from 'node:async_hooks';
import { ExtensionRunner, InteractiveMode, VERSION, type ExtensionContext, type ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { Container, Spacer, Text, type Component } from '@earendil-works/pi-tui';

type Pair = readonly [Component, Component];
type Mode = {
  readonly chatContainer: Container;
  readonly session: { readonly extensionRunner: ExtensionRunner };
  readonly showExtensionNotify: ExtensionUIContext['notify'];
  readonly showWarning: (message: string) => void;
};
type Scope = { runner: ExtensionRunner; open: boolean; awaitingContext: boolean };
type ChatWarnings = {
  owner: WeakRef<Mode>;
  runner: WeakRef<ExtensionRunner>;
  pairs: WeakMap<Component, Component>;
};
type Emit = ExtensionRunner['emit'];
type ContextFactory = (this: ExtensionRunner) => ExtensionContext;

// Pi loads extensions through separate Jiti evaluations. Own the registry on
// the installed host hook, not in a module singleton (or a process-global map).
const captureKey = Symbol.for('gentle-pi.neko-startup-warning-capture.v1');
type UIFactory = ((this: Mode) => ExtensionUIContext) & { readonly [captureKey]?: WeakMap<Container, ChatWarnings> };
const factoryName = 'createExtensionUIContext';

function method(prototype: object, name: string, arity: number) {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
  if (descriptor?.configurable && descriptor.writable && !descriptor.enumerable &&
    typeof descriptor.value === 'function' && descriptor.value.length === arity) return descriptor;
}

/** Install before interactive session_start dispatch, normally from the extension factory. */
export function installStartupWarningCapture(): void {
  // This is not an SDK hook. Only these Pi builds are known to bind a fresh
  // native UI context before emitting session_start and append this exact pair
  // synchronously from showExtensionNotify(message, 'warning'). Fail open.
  if (VERSION !== '1.5.2' && VERSION !== '1.10.0') return;
  const prototype = InteractiveMode.prototype as unknown as Mode;
  const factory = method(prototype, factoryName, 0);
  const notify = method(prototype, 'showExtensionNotify', 2);
  const warning = method(prototype, 'showWarning', 1);
  const emit = method(ExtensionRunner.prototype, 'emit', 1);
  const context = method(ExtensionRunner.prototype, 'createContext', 0);
  if (!factory || !notify || !warning || !emit || !context || (factory.value as UIFactory)[captureKey]) return;

  const originalFactory: UIFactory = factory.value;
  const originalEmit: Emit = emit.value;
  const originalContext: ContextFactory = context.value;
  const scope = new AsyncLocalStorage<Scope>();
  const attached = new WeakSet<ExtensionRunner>();
  const contextHooks = new WeakMap<ExtensionRunner, ContextFactory>();
  const byChat = new WeakMap<Container, ChatWarnings>();

  const emitWithScope: Emit = function (this: ExtensionRunner, event) {
    // `new`, `resume`, `fork`, and `reload` are in-process transitions, not launch.
    if (event.type !== 'session_start' || event.reason !== 'startup') return originalEmit.call(this, event);
    const active = { runner: this, open: true, awaitingContext: true };
    return scope.run(active, async () => {
      try {
        return await originalEmit.call(this, event);
      } finally {
        // Unawaited descendants can inherit ALS, but not outlive dispatch.
        active.open = false;
      }
    });
  } as Emit;

  const createUI: UIFactory = function (this: Mode) {
    const ui = originalFactory.call(this);
    if (Object.getPrototypeOf(this) !== prototype || this.showExtensionNotify !== notify.value || this.showWarning !== warning.value) return ui;
    const mode = this;
    const runner = mode.session.extensionRunner;
    const chat = mode.chatContainer;
    if (!(chat instanceof Container) || !(runner instanceof ExtensionRunner)) return ui;
    const original = Object.getOwnPropertyDescriptor(ui, 'notify');
    if (!original?.writable || !original.enumerable || typeof original.value !== 'function') return ui;
    // Only known interactive runners with untouched dispatch and context
    // methods get the adapter. On rebind, update this runner's current hook.
    const api = runner as unknown as { createContext: ContextFactory };
    const previous = contextHooks.get(runner);
    if (attached.has(runner) ? runner.emit !== emitWithScope || api.createContext !== previous :
      !Object.isExtensible(runner) || Object.hasOwn(runner, 'emit') || Object.hasOwn(runner, 'createContext') ||
      runner.emit !== originalEmit || api.createContext !== originalContext) return ui;
    const stockNotify: ExtensionUIContext['notify'] = original.value;
    // Only extension notifications have both typed severity and this bounded
    // provenance. Direct Pi warnings and resource diagnostics stay separate.
    const captureNotify = (active: Scope, receiver: ExtensionUIContext, message: string, type?: Parameters<ExtensionUIContext['notify']>[1]) => {
      if (type !== 'warning' || !active.open || runner.getUIContext() !== receiver ||
        mode.session.extensionRunner !== runner || mode.chatContainer !== chat || mode.showExtensionNotify !== notify.value || mode.showWarning !== warning.value) {
        return stockNotify.call(receiver, message, type);
      }
      const children = chat.children;
      const before = children.length;
      // Let Pi append and schedule its own render exactly once. No text parsing,
      // monkeypatching components, or marking earlier rows with the same text.
      const result = stockNotify.call(receiver, message, type);
      if (chat.children === children && children.length === before + 2) {
        const spacer = children[before];
        const text = children[before + 1];
        if (spacer instanceof Spacer && Object.getPrototypeOf(spacer) === Spacer.prototype && text instanceof Text &&
          Object.getPrototypeOf(Object.getPrototypeOf(text)) === Text.prototype && 'build' in text &&
          typeof text.build === 'function' && 'stale' in text && typeof text.stale === 'boolean') {
          let entry = byChat.get(chat);
          if (entry?.owner.deref() !== mode || entry.runner.deref() !== runner) {
            entry = { owner: new WeakRef(mode), runner: new WeakRef(runner), pairs: new WeakMap() };
            byChat.set(chat, entry);
          }
          entry.pairs.set(spacer, text);
        }
      }
      return result;
    };
    const createContext: ContextFactory = function (this: ExtensionRunner) {
      const ctx = originalContext.call(this);
      const active = scope.getStore();
      if (!active?.open || active.runner !== this || !active.awaitingContext) return ctx;
      // The stock emit creates this context synchronously before invoking any
      // handlers. Nested dispatches create their own context, even in the same
      // async scope: they must keep the unmodified native notify.
      active.awaitingContext = false;
      const descriptor = Object.getOwnPropertyDescriptor(ctx, 'ui');
      if (!descriptor?.configurable || !descriptor.get) return ctx;
      const getUI = descriptor.get;
      Object.defineProperty(ctx, 'ui', { ...descriptor, get() {
        const native = getUI.call(ctx) as ExtensionUIContext;
        if (!active.open || native.notify !== stockNotify) return native;
        return Object.defineProperties(Object.create(Object.getPrototypeOf(native)), {
          ...Object.getOwnPropertyDescriptors(native),
          notify: { ...original, value: (message: string, type?: Parameters<ExtensionUIContext['notify']>[1]) =>
            captureNotify(active, native, message, type) },
        });
      } });
      return ctx;
    };
    Object.defineProperty(runner, 'createContext', { ...context, value: createContext });
    contextHooks.set(runner, createContext);
    if (!attached.has(runner)) Object.defineProperty(runner, 'emit', { ...emit, value: emitWithScope });
    attached.add(runner);
    return ui;
  };
  Object.defineProperty(createUI, captureKey, { value: byChat });
  Object.defineProperty(prototype, factoryName, { ...factory, value: createUI });
}

/** Return stock leading Spacer/Text identities in current chat order, never move or render them. */
export function startupWarningPairs(chat: Container): readonly Pair[] {
  const factory: UIFactory | undefined = Object.getOwnPropertyDescriptor(InteractiveMode.prototype, factoryName)?.value;
  const entry = factory?.[captureKey]?.get(chat);
  const owner = entry?.owner.deref();
  const runner = entry?.runner.deref();
  if (!entry || !owner || !runner || owner.chatContainer !== chat || owner.session.extensionRunner !== runner) return [];
  const { children } = chat;
  const pairs: Pair[] = [];
  for (let index = 0; index + 1 < children.length; index++) {
    const spacer = children[index];
    const text = entry.pairs.get(spacer);
    if (text && children[index + 1] === text && children.indexOf(spacer) === children.lastIndexOf(spacer) &&
      children.indexOf(text) === children.lastIndexOf(text)) pairs.push([spacer, text]);
  }
  return pairs;
}
