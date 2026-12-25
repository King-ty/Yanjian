// jsdom environment + minimal React 19 harness for component tests.
// Imported FIRST by tests/component/*.test.mjs before any component/react-dom import.
import { JSDOM, VirtualConsole } from 'jsdom';

const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (err) => {
  const msg = String(err?.message || "");
  if (msg.includes("Not implemented: navigation") || msg.includes("Not implemented: HTMLFormElement.prototype.submit")) return;
  // Surface other jsdom errors without crashing component tests.
  if (process.env.DEBUG_JSDOM) console.error(err);
});

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/Yanjian/',
  pretendToBeVisual: true,
  virtualConsole,
});

const { window } = dom;

function defineGlobal(name, value) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

defineGlobal('window', window);
defineGlobal('document', window.document);
defineGlobal('navigator', window.navigator);
defineGlobal('location', window.location);
defineGlobal('HTMLElement', window.HTMLElement);
defineGlobal('HTMLInputElement', window.HTMLInputElement);
defineGlobal('HTMLTextAreaElement', window.HTMLTextAreaElement);
defineGlobal('HTMLSelectElement', window.HTMLSelectElement);
defineGlobal('HTMLButtonElement', window.HTMLButtonElement);
defineGlobal('HTMLFormElement', window.HTMLFormElement);
defineGlobal('Element', window.Element);
defineGlobal('Node', window.Node);
defineGlobal('NodeFilter', window.NodeFilter);
defineGlobal('DocumentFragment', window.DocumentFragment);
defineGlobal('Event', window.Event);
defineGlobal('CustomEvent', window.CustomEvent);
defineGlobal('MouseEvent', window.MouseEvent);
defineGlobal('KeyboardEvent', window.KeyboardEvent);
defineGlobal('FocusEvent', window.FocusEvent);
defineGlobal('InputEvent', window.InputEvent);
defineGlobal('MutationObserver', window.MutationObserver);
defineGlobal('getComputedStyle', window.getComputedStyle.bind(window));
defineGlobal('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 16));
defineGlobal('cancelAnimationFrame', (id) => clearTimeout(id));

window.requestAnimationFrame = globalThis.requestAnimationFrame;
window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
window.matchMedia = window.matchMedia || (() => ({
  matches: false,
  media: '',
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class IntersectionObserverStub {
  constructor() {}
  observe() {}
  unobserve() {}
  disconnect() {}
}
defineGlobal('ResizeObserver', ResizeObserverStub);
defineGlobal('IntersectionObserver', IntersectionObserverStub);
window.ResizeObserver = ResizeObserverStub;
window.IntersectionObserver = IntersectionObserverStub;

if (!window.Element.prototype.scrollIntoView) {
  window.Element.prototype.scrollIntoView = () => {};
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted = new Set();

export function resetHash(hash = '') {
  window.location.hash = hash;
}

export async function renderInDom(element) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const handle = {
    container,
    async rerender(next) {
      await act(async () => {
        root.render(next);
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      mounted.delete(handle);
    },
  };
  mounted.add(handle);
  await act(async () => {
    root.render(element);
  });
  return handle;
}

export async function actFlush(fn) {
  const { act } = await import('react');
  let out;
  await act(async () => {
    out = fn ? fn() : undefined;
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 4));
  });
  return out;
}

// Deterministic async DOM polling: check immediately (zero delay when already committed),
// otherwise flush full React act() cycles until condition holds or timeout.
export async function waitFor(condFn, timeoutMs = 2500, label = 'async condition') {
  const { act } = await import('react');
  const check = () => {
    try { return Boolean(condFn()); } catch { return false; }
  };
  if (check()) return;
  let ok = false;
  await act(async () => {
    const deadline = Date.now() + timeoutMs;
    while (!check() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    ok = check();
  });
  if (!ok && !check()) throw new Error('waitFor timed out (' + timeoutMs + 'ms): ' + label);
}

export async function settleAct(ms = 25) {
  const { act } = await import('react');
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

export async function cleanupDom() {
  await settleAct(30);
  for (const h of [...mounted]) await h.unmount();
  document.body.innerHTML = '';
}

export function setInputValue(el, value) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT'
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  desc.set.call(el, String(value));
}

export async function typeInto(el, value) {
  await actFlush(() => {
    setInputValue(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

export async function changeSelect(el, value) {
  await actFlush(() => {
    setInputValue(el, value);
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}

export async function blur(el) {
  await actFlush(() => {
    el.dispatchEvent(new window.FocusEvent('blur', { bubbles: true }));
    el.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));
  });
}

export async function clickEl(el) {
  if (!el) throw new Error('clickEl: element not found');
  await actFlush(() => {
    el.click();
  });
}

export function findButton(text, scope = document.body) {
  const buttons = [...scope.querySelectorAll('button')];
  return buttons.find((b) => (b.textContent || '').replace(/\s+/g, ' ').trim().includes(text));
}

export function textOf(scope = document.body) {
  return (scope.textContent || '').replace(/\s+/g, ' ');
}
