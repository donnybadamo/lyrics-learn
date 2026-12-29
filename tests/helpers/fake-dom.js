/**
 * Small in-memory DOM with only what content.js uses, so the content script can
 * be tested with plain Jest and no extra packages.
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const UNESCAPES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };

function matchesCompound(el, selector) {
  const parts = selector.match(/\*|^[a-z]+|\.[\w-]+|\[[^\]]+\]/g);
  if (!parts || parts.join('') !== selector) throw new Error(`fake-dom: unsupported selector ${selector}`);
  return parts.every((part) => {
    if (part === '*') return true;
    if (part[0] === '.') return el.classList.contains(part.slice(1));
    if (part[0] === '[') {
      const [, name, op, value] = part.match(/^\[([\w-]+)(\*?=)["']([^"']*)["']\]$/);
      const actual = el.getAttribute(name);
      if (actual === null) return false;
      return op === '=' ? actual === value : actual.includes(value);
    }
    return el.tagName === part.toUpperCase();
  });
}

function matchesSelector(el, selectors) {
  return selectors.split(',').some((selector) => {
    const chain = selector.trim().split(/\s*>\s*/);
    let node = el;
    while (chain.length) {
      if (!node || node.nodeType !== 1 || !matchesCompound(node, chain.pop())) return false;
      node = node.parentNode;
    }
    return true;
  });
}

function createWindow(path, html) {
  const observers = [];

  function record(target, addedNodes, removedNodes) {
    observers.forEach((o) => {
      if (!o.root.contains(target)) return;
      o.records.push({ target, addedNodes, removedNodes });
      if (o.records.length === 1) Promise.resolve().then(() => o.callback(o.records.splice(0)));
    });
  }

  class Text {
    constructor(data) {
      this.nodeType = 3;
      this.data = data;
      this.parentNode = null;
    }
    get textContent() { return this.data; }
    get outerHTML() { return this.data.replace(/[&<>]/g, (c) => ESCAPES[c]); }
  }

  class Element {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.attributes = {};
      this.childNodes = [];
      this.parentNode = null;
      this.listeners = {};
      this.style = {};
      const el = this;
      const classes = () => el.className.split(/\s+/).filter(Boolean);
      this.classList = {
        contains: (c) => classes().includes(c),
        add: (...cs) => { el.className = [...new Set([...classes(), ...cs])].join(' '); },
        remove: (...cs) => { el.className = classes().filter((c) => !cs.includes(c)).join(' '); },
        forEach: (cb) => classes().forEach(cb),
        [Symbol.iterator]: () => classes()[Symbol.iterator](),
      };
      const attr = (key) => 'data-' + key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
      this.dataset = new Proxy({}, {
        get: (_, key) => el.attributes[attr(key)],
        set: (_, key, value) => { el.attributes[attr(key)] = String(value); return true; },
        deleteProperty: (_, key) => { delete el.attributes[attr(key)]; return true; },
      });
    }
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
    get className() { return this.attributes.class || ''; }
    set className(value) { this.attributes.class = value; }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
    set textContent(value) { this.replaceAll(value === '' ? [] : [new Text(String(value))]); }
    get innerHTML() { return this.childNodes.map((n) => n.outerHTML).join(''); }
    set innerHTML(value) { this.replaceAll(parse(value)); }
    get outerHTML() {
      const attrs = Object.entries(this.attributes).map(([k, v]) => ` ${k}="${v}"`).join('');
      const tag = this.tagName.toLowerCase();
      return `<${tag}${attrs}>${this.innerHTML}</${tag}>`;
    }
    replaceAll(nodes) {
      const removed = this.childNodes;
      removed.forEach((n) => { n.parentNode = null; });
      this.childNodes = nodes;
      nodes.forEach((n) => { n.parentNode = this; });
      record(this, nodes, removed);
    }
    appendChild(node) {
      if (node.parentNode) node.remove();
      this.childNodes.push(node);
      node.parentNode = this;
      record(this, [node], []);
      return node;
    }
    remove() {
      const parent = this.parentNode;
      if (!parent) return;
      parent.childNodes = parent.childNodes.filter((n) => n !== this);
      this.parentNode = null;
      record(parent, [], [this]);
    }
    contains(node) {
      for (let n = node; n; n = n.parentNode) if (n === this) return true;
      return false;
    }
    matches(selector) { return matchesSelector(this, selector); }
    closest(selector) {
      for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(selector)) return n;
      return null;
    }
    querySelectorAll(selector) {
      const found = [];
      const visit = (el) => el.children.forEach((child) => {
        if (child.matches(selector)) found.push(child);
        visit(child);
      });
      visit(this);
      return found;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    addEventListener(type, cb) { (this.listeners[type] = this.listeners[type] || []).push(cb); }
    removeEventListener(type, cb) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== cb); }
    click() {
      let stopped = false;
      const event = { target: this, stopPropagation: () => { stopped = true; } };
      for (let n = this; n && !stopped; n = n.parentNode) {
        if (n.onclick) n.onclick(event);
        [...(n.listeners.click || [])].forEach((cb) => cb(event));
      }
    }
    getBoundingClientRect() { return { width: 10, height: 10, left: 0, top: 0 }; }
    scrollIntoView() {}
  }

  function parse(source) {
    const root = { childNodes: [] };
    const stack = [root];
    for (const [token] of source.matchAll(/<[^>]+>|[^<]+/g)) {
      const parent = stack[stack.length - 1];
      if (token.startsWith('</')) {
        stack.pop();
        continue;
      }
      const isTag = token[0] === '<';
      const node = isTag
        ? new Element(token.match(/^<([a-z]+)/)[1])
        : new Text(token.replace(/&\w+;/g, (e) => UNESCAPES[e]));
      if (isTag) {
        for (const [, name, value] of token.matchAll(/([\w-]+)="([^"]*)"/g)) node.attributes[name] = value;
        stack.push(node);
      }
      parent.childNodes.push(node);
      node.parentNode = parent === root ? null : parent;
    }
    return root.childNodes;
  }

  const NodeFilter = { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  const location = { hostname: 'open.spotify.com', pathname: path };

  const document = new Element('html');
  document.readyState = 'complete';
  document.body = document.appendChild(new Element('body'));
  document.body.innerHTML = html;
  document.createElement = (tag) => new Element(tag);
  document.createTextNode = (data) => new Text(data);
  document.createTreeWalker = (root, _show, filter) => {
    const accepted = [];
    const visit = (el) => el.children.forEach((child) => {
      const result = filter.acceptNode(child);
      if (result === NodeFilter.FILTER_ACCEPT) accepted.push(child);
      if (result !== NodeFilter.FILTER_REJECT) visit(child);
    });
    visit(root);
    return { nextNode: () => accepted.shift() || null };
  };

  return {
    document,
    location,
    history: { pushState: (_state, _title, url) => { location.pathname = url; } },
    innerWidth: 1024,
    Element,
    Node: { ELEMENT_NODE: 1 },
    NodeFilter,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(root) { observers.push({ root, callback: this.callback, records: [] }); }
    },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
  };
}

module.exports = { createWindow };
