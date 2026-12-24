// A very small React, so a test can run the portal's own screens without a browser or a new dependency: hooks, effects
// (children first, as React runs them), context and refs, over the files in src as they are. A test reads the words on
// the screen, types and presses buttons; the service is one function that answers each request.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = fileURLToPath(new URL('../src/', import.meta.url)), need = createRequire(import.meta.url);
globalThis.document ??= { visibilityState: 'visible' };

let now = null; // the component that is running
const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const slot = make => now.slots[now.at++] ??= make();
const useMemo = (make, deps) => { const s = slot(() => ({})); if (!same(s.deps, deps)) { s.deps = deps; s.value = make(); } return s.value; };
const useEffect = (run, deps) => { const s = slot(() => ({ effect: true })); if (!deps || !same(s.deps, deps)) { s.deps = deps; now.due.push({ s, run }); } };
const react = { Fragment: 'fragment',
  useMemo, useEffect, useLayoutEffect: useEffect, useCallback: (f, deps) => useMemo(() => f, deps), useRef: value => slot(() => ({ current: value })), useId: () => 'id',
  useState: first => { const { app } = now, s = slot(() => ({ value: typeof first === 'function' ? first() : first }));
    s.set ??= next => { const value = typeof next === 'function' ? next(s.value) : next; if (!Object.is(value, s.value)) { s.value = value; app.dirty = true; } }; return [s.value, s.set]; },
  createContext: value => { const context = { value }; context.Provider = { context }; return context; },
  useContext: context => now.given.has(context) ? now.given.get(context) : context.value, useSyncExternalStore: (watch, read) => read(),
};
const jsx = (type, props, key) => ({ type, props: props ?? {}, key });

const compiled = new Map();
function compile(file) {
  if (!compiled.has(file)) compiled.set(file, ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: 'commonjs', target: 'es2022', jsx: 'react-jsx', esModuleInterop: true } }).outputText);
  return compiled.get(file);
}
/** Loads one file of src with its own imports; `.mjs` helpers are the real modules, so ApiError is the same class. */
function loader(stubs) {
  const modules = new Map();
  const load = file => {
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    new Function('require', 'module', 'exports', compile(file))(name => {
      const stub = Object.keys(stubs).find(key => name === key || name.endsWith(`/${key}`));
      if (stub && stubs[stub]) return { __esModule: true, ...stubs[stub] };
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (name.endsWith('.css')) return {};
      const path = resolve(dirname(file), name);
      if (name.endsWith('.mjs')) return need(path);
      for (const end of ['.tsx', '.ts']) if (ts.sys.fileExists(path + end)) return load(path + end);
      throw new Error(`No stub for ${name} in ${file}`);
    }, module, module.exports);
    return module.exports;
  };
  return load;
}

/** Enough of a CSS selector for what the screens ask: `tag`, `[name=value]` and `:not([name=value])`. */
const fits = (node, one) => { const [found, tag, no, name, value] = one.trim().match(/^(\w*)(:not\()?\[?(\w*)=?(\w*)\]?\)?$/) ?? []; return !!found && (!tag || node.type === tag) && (!name || (node.props[name] === value) !== !!no); };
/** An element answers the few calls that screens make on one. The app remembers what came into view and what has the focus. */
const element = (type, app) => ({ type, scrollIntoView() { app.shown.push(wordsOf([this])); }, focus() { app.focused = this; }, reset() {}, close() {}, showModal() {},
  querySelector(list) { return every(this.children).find(node => list.split(',').some(one => fits(node, one))) ?? null; } });

function drop(it) {
  for (const s of it.slots) if (s.effect) s.clean?.();
  for (const kid of it.kids.values()) drop(kid);
  const ref = it.node?.props.ref; if (typeof ref === 'function') ref(null); else if (ref && ref.current === it.node) ref.current = null;
}
/** Runs the components under one place of the tree and returns its elements; `it.kids` keeps their state by position and key. */
function expand(value, it, path, given, app) {
  if (value === null || value === undefined || typeof value === 'boolean') return [];
  if (typeof value !== 'object') return [String(value)];
  if (Array.isArray(value)) return value.flatMap((child, i) => expand(child, it, `${path}.${child?.key ?? i}`, given, app));
  const { type, props, key } = value;
  if (type === 'fragment') return expand(props.children, it, `${path}:${key ?? ''}`, given, app);
  if (type.context) return expand(props.children, it, `${path}:`, new Map(given).set(type.context, props.value), app);
  const id = `${path}/${key ?? ''}`; let kid = it.kids.get(id);
  if (kid && kid.type !== type) { drop(kid); kid = null; }
  if (!kid) it.kids.set(id, kid = { type, slots: [], kids: new Map(), due: [], app });
  it.seen.add(id); kid.seen = new Set();
  let out;
  if (typeof type === 'function') {
    Object.assign(kid, { at: 0, given }); const before = now; now = kid;
    let shown; try { shown = type(props); } finally { now = before; }
    out = expand(shown, kid, '', given, app);
  } else {
    const node = kid.node ??= element(type, app); node.props = props; node.children = expand(props.children, kid, '', given, app);
    for (const child of node.children) if (typeof child === 'object') child.parent = node;
    if (typeof props.ref === 'function') { if (kid.ref !== props.ref) { kid.ref = props.ref; kid.due.push({ s: {}, run: () => props.ref(node) }); } } else if (props.ref) props.ref.current = node;
    out = [node];
  }
  for (const [old, gone] of kid.kids) if (!kid.seen.has(old)) { drop(gone); kid.kids.delete(old); }
  app.due.push(...kid.due.splice(0));
  return out;
}

const every = nodes => nodes.flatMap(n => typeof n === 'object' ? [n, ...every(n.children)] : []);
/** What a person meets: a part that is `hidden` has no words, buttons or fields for them. */
const visible = nodes => nodes.flatMap(n => typeof n === 'object' && !n.props.hidden ? [n, ...visible(n.children)] : []);
const wordsOf = nodes => nodes.map(n => typeof n !== 'object' ? n : n.props.hidden ? '' : wordsOf(n.children)).join(' ').replace(/\s+/g, ' ').trim();

/**
 * Opens a screen: `file` under src, its default export (or `part`) with `props`. SessionGate and RegionScope only hand
 * the session and the region on; `session` is what `service()` makes. A stub set to null opens the real file, and `around`
 * names a file whose default export is put around the screen.
 */
export async function open(file, { session, region = 'r1', props = {}, part = 'default', stubs = {}, locale = 'ar', around } = {}) {
  const expired = () => { app.expired = true; };
  const load = loader({ 'session-gate': { default: ({ children }) => children(session, expired) }, 'region-scope': { default: ({ children }) => children(app.region) }, select: { Select: 'select' },
    'next/link': { default: 'a' }, 'next/dynamic': { default: () => () => null }, 'react-dom': { createPortal: children => children }, ...stubs });
  const Screen = load(resolve(src, file))[part], Around = around ? load(resolve(src, around)).default : 'fragment', Provider = load(resolve(src, 'l10n/provider.tsx')).default, { TopbarSlot } = load(resolve(src, 'app/ui.tsx'));
  const app = { due: [], shown: [], focused: null, dirty: true, region, expired: false, props: { session, expired, ...props } }, root = { slots: [], kids: new Map() };
  const render = () => {
    for (let i = 0; app.dirty; i++) {
      if (i > 50) throw new Error('The screen never settles');
      app.dirty = false; root.seen = new Set();
      app.nodes = expand(jsx(Provider, { locale, theme: 'light', children: jsx(TopbarSlot.Provider, { value: 'top bar', children: jsx(Around, { children: jsx(Screen, app.props) }) }) }), root, '', new Map(), app);
      const due = app.due.splice(0);
      for (const { s } of due) { s.clean?.(); s.clean = undefined; }
      for (const { s, run } of due) s.clean = run() || undefined;
    }
  };
  const settle = async () => { for (let idle = 0; idle < 5; idle++) { if (app.dirty) { render(); idle = 0; } await new Promise(setImmediate); } };
  const all = () => every(app.nodes), here = () => visible(app.nodes);
  const button = label => here().find(n => n.type === 'button' && (wordsOf(n.children) === label || n.props['aria-label'] === label)) ?? here().find(n => n.type === 'button' && wordsOf(n.children).includes(label));
  const event = node => ({ preventDefault() {}, target: node, currentTarget: node });
  const field = label => { const holder = here().find(n => n.type === 'label' && wordsOf(n.children).includes(label)); const inside = holder && every(holder.children).find(n => ['input', 'textarea', 'select'].includes(n.type));
    const found = inside ?? here().find(n => holder && n.props.id === holder.props.htmlFor); if (!found) throw new Error(`No field ${label}`); return found; };
  await settle();
  return {
    settle, all, button, field, words: () => wordsOf(app.nodes), expired: () => app.expired,
    /** The words of every element the screen brought into view, the last one last, and the element that has the focus. */
    shown: () => app.shown, focused: () => app.focused,
    /** Presses a button as a person does: a disabled one does nothing, one without its own action sends its form. */
    async press(label) {
      const node = button(label); if (!node) throw new Error(`No button ${label}`); if (node.props.disabled) throw new Error(`${label} is disabled`);
      if (node.props.onClick) node.props.onClick(event(node)); else { let form = node; while (form && form.type !== 'form') form = form.parent; form.props.onSubmit(event(form)); }
      await settle();
    },
    async type(label, value) { const node = field(label); node.props.onChange({ target: { value }, currentTarget: { value } }); await settle(); },
    async change(next) { Object.assign(app.props, next.props); if (next.region) app.region = next.region; app.dirty = true; await settle(); },
    close() { for (const kid of root.kids.values()) drop(kid); root.kids.clear(); },
  };
}

/** A session whose requests are answered by `answer(path, { method, body, key })`; it keeps every call. */
export function service(answer, role = 'SUPER_ADMIN') {
  const calls = [];
  return { calls, revision: 0, actor: { id: 'me', role, displayName: 'Synthetic' }, sent: (path, method = 'POST') => calls.filter(c => c.method === method && c.path.includes(path)),
    async request(path, { method = 'GET', body, key, picture } = {}) { calls.push({ path, method, body, key, ...(picture && { picture }) }); return answer(path, { method, body, key, picture }); } };
}
/** A promise a test settles when it wants, for an answer that is still on its way. */
export function later() { const out = {}; out.promise = new Promise((done, fail) => Object.assign(out, { done, fail })); return out; }
