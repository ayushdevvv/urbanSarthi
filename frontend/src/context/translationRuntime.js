// Shows the site in Hindi by replacing whole phrases on the page (see hindi.js) and puts the
// English back when the language is switched. Elements marked data-no-translate are skipped.
import { PATTERNS, PHRASES } from './hindi.js';

const ATTRIBUTES = ['placeholder', 'aria-label', 'title'];
const originals = new WeakMap();           // text node -> { english, hindi }
const attributeOriginals = new WeakMap();  // element -> { attribute: { english, hindi } }

export function toHindi(text) {
  const core = text.replace(/\s+/g, ' ').trim();
  if (!/[A-Za-z]/.test(core)) return null;
  let result = Object.hasOwn(PHRASES, core) ? PHRASES[core] : null;
  if (result == null) {
    for (const [pattern, template] of PATTERNS) {
      const match = pattern.exec(core);
      if (match) { result = template.replace(/\$(\d)/g, (_, i) => (Object.hasOwn(PHRASES, match[i]) ? PHRASES[match[i]] : match[i])); break; }
    }
  }
  return result == null ? null : `${/^\s/.test(text) ? ' ' : ''}${result}${/\s$/.test(text) ? ' ' : ''}`;
}

const skip = (element) => !element || element.closest('[data-no-translate],script,style,textarea,code,.leaflet-control-attribution');

function translateText(node) {
  const known = originals.get(node);
  if (known && node.nodeValue === known.hindi) return;      // our own change
  if (skip(node.parentElement)) return;
  const hindi = toHindi(node.nodeValue);
  if (hindi == null) { originals.delete(node); return; }
  originals.set(node, { english: node.nodeValue, hindi });
  node.nodeValue = hindi;
}
function translateAttributes(element) {
  if (skip(element)) return;
  ATTRIBUTES.forEach((name) => {
    const value = element.getAttribute(name);
    if (!value) return;
    const store = attributeOriginals.get(element) || {};
    if (store[name]?.hindi === value) return;
    const hindi = toHindi(value);
    if (hindi == null) return;
    store[name] = { english: value, hindi };
    attributeOriginals.set(element, store);
    element.setAttribute(name, hindi);
  });
}
function walk(root, onText, onElement) {
  if (root.nodeType === Node.TEXT_NODE) { onText(root); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  onElement(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) (walker.currentNode.nodeType === Node.TEXT_NODE ? onText : onElement)(walker.currentNode);
}

export function installSiteTranslation(language) {
  if (language !== 'HI') return undefined;
  const root = document.getElementById('root');
  walk(root, translateText, translateAttributes);
  const observer = new MutationObserver((changes) => changes.forEach((change) => {
    if (change.type === 'characterData') translateText(change.target);
    else if (change.type === 'attributes') translateAttributes(change.target);
    else change.addedNodes.forEach((node) => walk(node, translateText, translateAttributes));
  }));
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  return () => {
    observer.disconnect();
    walk(root, (node) => { const known = originals.get(node); if (known && node.nodeValue === known.hindi) node.nodeValue = known.english; originals.delete(node); }, (element) => {
      const store = attributeOriginals.get(element);
      if (store) Object.entries(store).forEach(([name, value]) => { if (element.getAttribute(name) === value.hindi) element.setAttribute(name, value.english); });
      attributeOriginals.delete(element);
    });
  };
}
