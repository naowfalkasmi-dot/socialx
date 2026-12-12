import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { APPWRITE_PUBLIC_CONFIG, SHADOW_INTEGRATION_CONFIG } from '../appwrite/config.js';
import { createBrowserAppwriteClient } from '../appwrite/sdk/browser-client.js';
import { initAppwriteShadow } from '../appwrite/shadow-init.js';

const ROOT = process.cwd();

function createFakeAppwriteBrowserSdk({ shouldFailPing = false, pingError = null } = {}) {
  const calls = [];

  class FakeClient {
    setEndpoint(ep) {
      this.endpoint = ep;
      calls.push({ op: 'setEndpoint', ep });
      return this;
    }
    setProject(pid) {
      this.projectId = pid;
      calls.push({ op: 'setProject', pid });
      return this;
    }
    async ping() {
      calls.push({ op: 'ping', endpoint: this.endpoint, projectId: this.projectId });
      if (shouldFailPing) {
        throw pingError || new Error('Failed to fetch');
      }
      return '';
    }
  }
  class FakeAccount { constructor(c) { this.client = c; } }
  class FakeTablesDB { constructor(c) { this.client = c; } }
  class FakeStorage { constructor(c) { this.client = c; } }
  class FakeFunctions { constructor(c) { this.client = c; } }
  class FakeRealtime { constructor(c) { this.client = c; } subscribe() { return () => {}; } }

  return {
    sdk: {
      Client: FakeClient,
      Account: FakeAccount,
      TablesDB: FakeTablesDB,
      Storage: FakeStorage,
      Functions: FakeFunctions,
      Realtime: FakeRealtime,
      Channel: { tablesdb: () => ({ table: () => ({ row: () => 'ch' }) }) },
      Query: {},
      ID: { unique: () => 'uid_1' },
      Permission: { read: (r) => `read("${r}")`, delete: (r) => `delete("${r}")` },
      Role: { user: (id) => `user:${id}`, users: () => 'users', any: () => 'any' }
    },
    calls
  };
}

function createMinimalDomHarness() {
  const byId = new Map();

  class FakeClassList {
    constructor() { this.set = new Set(); }
    add(...names) { names.forEach((n) => this.set.add(n)); }
    remove(...names) { names.forEach((n) => this.set.delete(n)); }
    toggle(name, force) {
      if (force === undefined) {
        if (this.set.has(name)) this.set.delete(name);
        else this.set.add(name);
      } else if (force) this.set.add(name);
      else this.set.delete(name);
    }
    contains(name) { return this.set.has(name); }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.children = [];
      this.parent = null;
      this.attrs = new Map();
      this.dataset = {};
      this.style = {};
      this.classList = new FakeClassList();
      this._id = '';
      this.textContent = '';
      this._innerHTML = '';
      this.disabled = false;
      this.onclick = null;
      this.listeners = new Map();
    }
    set id(v) { this._id = String(v || ''); if (this._id) byId.set(this._id, this); }
    get id() { return this._id; }
    set className(v) { this.classList.set = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get className() { return Array.from(this.classList.set).join(' '); }
    set innerHTML(v) { this._innerHTML = String(v || ''); }
    get innerHTML() { return this._innerHTML; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = v; }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          n.parent = this;
          this.children.push(n);
        }
      }
    }
    insertBefore(newNode, refNode) {
      newNode.parent = this;
      const idx = this.children.indexOf(refNode);
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
    }
    closest(sel) {
      if (sel === 'button') {
        let cur = this;
        while (cur) {
          if (cur.tagName === 'BUTTON') return cur;
          cur = cur.parent;
        }
      }
      return null;
    }
    querySelector(sel) {
      const match = (el) => {
        if (sel.startsWith('[data-page="') && sel.endsWith('"]')) {
          const val = sel.slice(12, -2);
          return el.getAttribute('data-page') === val;
        }
        return false;
      };
      const walk = (node) => {
        for (const ch of node.children) {
          if (match(ch)) return ch;
          const found = walk(ch);
          if (found) return found;
        }
        return null;
      };
      return walk(this);
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    click() {
      if (typeof this.onclick === 'function') this.onclick({ target: this });
      let cur = this;
      while (cur) {
        for (const fn of (cur.listeners.get('click') || [])) {
          fn({ target: this });
        }
        cur = cur.parent;
      }
    }
  }

  const body = new FakeElement('body');
  const footer = new FakeElement('footer');
  body.append(footer);

  for (const [id, tag] of [
    ['home', 'section'],
    ['profile', 'section'],
    ['about', 'section'],
    ['people', 'section'],
    ['datingPage', 'section'],
    ['inbox', 'section'],
    ['settings', 'section'],
    ['settingsEdit', 'section'],
    ['newPost', 'button'],
    ['appwriteSdkStatus', 'p'],
    ['appwriteEndpointText', 'strong'],
    ['appwriteProjectText', 'strong'],
    ['appwriteDatabaseText', 'strong'],
    ['appwriteBucketText', 'strong'],
    ['testAppwriteBtn', 'button'],
    ['appwriteTestResult', 'p']
  ]) {
    const el = new FakeElement(tag);
    el.id = id;
    if (tag === 'section' && id !== 'home') el.classList.add('hidden');
    body.append(el);
  }
  byId.get('testAppwriteBtn').textContent = 'اختبار اتصال Appwrite';

  const footerButtons = [];
  for (const [page, text] of [['home', '⌂ الرئيسية'], ['profile', '♙ حسابي'], ['about', 'ⓘ معلومات']]) {
    const b = new FakeElement('button');
    b.setAttribute('data-page', page);
    b.textContent = text;
    b.onclick = () => {
      for (const sid of ['home', 'profile', 'about', 'people', 'datingPage', 'inbox', 'settings', 'settingsEdit']) {
        byId.get(sid).classList.toggle('hidden', sid !== page);
      }
    };
    footer.append(b);
    footerButtons.push(b);
  }

  // Extra feature buttons added by follows/match/inbox
  const peopleBtn = new FakeElement('button');
  peopleBtn.textContent = '👥 أشخاص';
  peopleBtn.onclick = () => {
    for (const sid of ['home', 'profile', 'about', 'datingPage', 'inbox', 'settings', 'settingsEdit']) {
      byId.get(sid).classList.add('hidden');
    }
    byId.get('people').classList.remove('hidden');
  };
  footer.append(peopleBtn);

  const matchBtn = new FakeElement('button');
  matchBtn.textContent = '💜 تعارف';
  matchBtn.onclick = () => {
    for (const sid of ['home', 'profile', 'about', 'people', 'inbox', 'settings', 'settingsEdit']) {
      byId.get(sid).classList.add('hidden');
    }
    byId.get('datingPage').classList.remove('hidden');
  };
  footer.append(matchBtn);

  const chatBtn = new FakeElement('button');
  chatBtn.textContent = '💬 دردشة';
  chatBtn.onclick = () => {
    for (const sid of ['home', 'profile', 'about', 'people', 'datingPage', 'settings', 'settingsEdit']) {
      byId.get(sid).classList.add('hidden');
    }
    byId.get('inbox').classList.remove('hidden');
  };
  footer.append(chatBtn);

  const document = {
    body,
    readyState: 'complete',
    createElement: (t) => new FakeElement(t),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => {
      if (sel === 'footer') return footer;
      if (sel === '#profile .avatar img') return null;
      return null;
    },
    addEventListener: () => {}
  };

  return { document, byId, body, footer };
}

test('1. Public Appwrite config identifies the Appwrite runtime bridge and separate shadow ping', () => {
  assert.equal(APPWRITE_PUBLIC_CONFIG.endpoint, 'https://fra.cloud.appwrite.io/v1');
  assert.equal(APPWRITE_PUBLIC_CONFIG.projectId, '6b12205b003a632dc9f6');
  assert.equal(APPWRITE_PUBLIC_CONFIG.databaseId, '6b1223940018bf1d501d');
  assert.equal(APPWRITE_PUBLIC_CONFIG.storageBucketId, 'socialx_media');
  assert.equal(SHADOW_INTEGRATION_CONFIG.authProvider, 'appwrite');
  assert.equal(SHADOW_INTEGRATION_CONFIG.dataProvider, 'appwrite');
  assert.equal(SHADOW_INTEGRATION_CONFIG.appwriteMode, 'shadow_sdk');

  const authJs = fs.readFileSync(path.join(ROOT, 'auth.js'), 'utf8');
  assert.match(authJs, /window\.SocialXAppwriteBridge/);
  assert.match(authJs, /window\.SOCIALX_ALLOW_SUPABASE_FALLBACK !== true/);
  assert.match(authJs, /supabase\.createClient/);
  assert.match(authJs, /persistSession:\s*true/);
  assert.match(authJs, /window\.sb\s*=\s*sb/);
});

test('2. index.html contains SocialX Info section, Appwrite test button, shadow-init.js, and zero dead 404 scripts', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<section id="about" class="hidden">/);
  assert.match(html, /<h2>معلومات SocialX<\/h2>/);
  assert.match(html, /id="testAppwriteBtn"/);
  assert.match(html, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/appwrite@29\.5\.0"><\/script>/);
  assert.match(html, /<script src="appwrite\/auth-v1\.js"><\/script>/);
  assert.match(html, /<script src="appwrite\/sb-adapter\.js"><\/script>/);
  assert.match(html, /<script type="module" src="appwrite\/shadow-init\.js"><\/script>/);
  assert.doesNotMatch(html, /userprofile\.js/);
});

test('3. shadow-init.js initializes browser-client cleanly without API keys and runs non-destructive ping()', async () => {
  const { sdk, calls } = createFakeAppwriteBrowserSdk();
  const dom = createMinimalDomHarness();
  const win = {};

  const direct = createBrowserAppwriteClient(sdk);
  const directPing = await direct.ping();
  assert.equal(directPing.ok, true);
  assert.equal(directPing.projectId, '6b12205b003a632dc9f6');

  const shadow = initAppwriteShadow({ appwriteSdk: sdk, win, doc: dom.document });
  assert.equal(shadow.initialized, true);
  assert.equal(shadow.authProvider, 'appwrite');
  assert.equal(win.SocialXAppwrite, shadow);
  assert.equal(dom.byId.get('appwriteEndpointText').textContent, 'https://fra.cloud.appwrite.io/v1');
  assert.equal(dom.byId.get('appwriteProjectText').textContent, '6b12205b003a632dc9f6');
  assert.equal(dom.byId.get('appwriteDatabaseText').textContent, '6b1223940018bf1d501d');
  assert.equal(dom.byId.get('appwriteBucketText').textContent, 'socialx_media');

  await dom.byId.get('testAppwriteBtn').onclick();
  assert.match(dom.byId.get('appwriteTestResult').textContent, /✅/);
  assert.equal(calls.filter((c) => c.op === 'ping').length, 2);
  // Confirm zero users/tables/rows calls happened
  assert.equal(calls.some((c) => /create|insert|row|user/i.test(c.op)), false);
});

test('4. shadow-init.js reports clear diagnostic message on network/CORS ping failure without crashing', async () => {
  const { sdk } = createFakeAppwriteBrowserSdk({ shouldFailPing: true, pingError: new Error('Failed to fetch') });
  const dom = createMinimalDomHarness();
  const shadow = initAppwriteShadow({ appwriteSdk: sdk, win: {}, doc: dom.document });

  const res = await shadow.testConnection();
  assert.equal(res.ok, false);
  assert.equal(res.initialized, true);
  assert.match(res.message, /مهيّأ بنجاح/);
  assert.match(res.message, /Platforms/);
});

test('5. nav.js exposes "معلومات SocialX" button and switches sections cleanly without overlapping pages', () => {
  const dom = createMinimalDomHarness();
  const navCode = fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8');
  const timers = [];

  const sandbox = {
    document: dom.document,
    setTimeout: () => 0,
    setInterval: (fn) => { timers.push(fn); return timers.length; },
    console
  };
  vm.runInNewContext(navCode, sandbox);

  const navEl = dom.body.children.find((c) => c.id === 'sxBottomNav');
  assert.ok(navEl, 'Bottom navigation bar should be mounted');
  const navButtons = navEl.children;
  const aboutNavBtn = navButtons.find((b) => b.dataset.navKey === 'about');
  assert.ok(aboutNavBtn, 'nav.js must include an "about" button for معلومات SocialX');

  // Switch through Match -> People -> About and confirm no sections overlap
  const matchNavBtn = navButtons.find((b) => b.dataset.navKey === 'match');
  const peopleNavBtn = navButtons.find((b) => b.dataset.navKey === 'people');

  matchNavBtn.onclick();
  assert.equal(dom.byId.get('datingPage').classList.contains('hidden'), false);
  assert.equal(dom.byId.get('home').classList.contains('hidden'), true);

  peopleNavBtn.onclick();
  assert.equal(dom.byId.get('people').classList.contains('hidden'), false);
  assert.equal(dom.byId.get('datingPage').classList.contains('hidden'), true);

  aboutNavBtn.onclick();
  assert.equal(dom.byId.get('about').classList.contains('hidden'), false);
  assert.equal(dom.byId.get('people').classList.contains('hidden'), true);
  assert.equal(dom.byId.get('home').classList.contains('hidden'), true);
});
