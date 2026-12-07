/* Teste de carregamento: carrega os scripts do aplicativo em ordem (a mesma
   do index.html) num contexto com os globais do navegador simulados e
   confirma que nada quebra na carga e que as funções puras e os módulos
   globais ficam disponíveis. Isso protege a refatoração para finance-core.js
   e sync-core.js: se algum arquivo esquecer de mover uma função, a carga
   falha aqui antes de chegar ao usuário.
   Rode com: node --test tests/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {randomUUID} = require("node:crypto");

class StubElement {
  constructor() {
    this.innerHTML = "";
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.classList = {toggle() {}, add() {}, remove() {}, contains() { return false; }};
  }
  querySelector() { return new StubElement(); }
  querySelectorAll() { return []; }
  addEventListener() {}
  removeEventListener() {}
  appendChild() {}
  insertAdjacentElement() {}
  setAttribute() {}
  getAttribute() { return null; }
  closest() { return null; }
  click() {}
  focus() {}
  scrollIntoView() {}
  remove() {}
}

function createSandbox() {
  const elements = new Map();
  const elementFor = (key) => {
    if (!elements.has(key)) elements.set(key, new StubElement());
    return elements.get(key);
  };
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const document = {
    querySelector: (sel) => elementFor("q:" + sel),
    querySelectorAll: () => [],
    getElementById: (id) => (id === "menuToggle" ? null : elementFor("id:" + id)),
    createElement: () => new StubElement(),
    addEventListener() {},
    removeEventListener() {},
    body: new StubElement(),
  };
  const sandbox = {
    console,
    setTimeout, clearTimeout,
    URL,
    alert() {},
    confirm() { return true; },
    localStorage,
    document,
    location: {hash: "", href: "http://localhost/"},
    history: {replaceState() {}},
    navigator: {onLine: true},
    MutationObserver: class { constructor() {} observe() {} disconnect() {} },
    Event: class { constructor(type) { this.type = type; } },
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    crypto: {randomUUID},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = () => true;
  sandbox.globalThis = sandbox;
  return {sandbox, elements, storage};
}

function loadApp() {
  const {sandbox, elements, storage} = createSandbox();
  const ctx = vm.createContext(sandbox);
  const root = path.resolve(__dirname, "..");
  const files = ["finance-core.js", "sync-core.js", "app.js", "cloud.js", "family.js", "push.js", "sw.js"];
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), ctx, {filename: file});
  }
  return {ctx, sandbox, elements, storage};
}

test("os scripts carregam em ordem sem erro e a tela inicial renderiza", () => {
  const {ctx, sandbox, elements} = loadApp();
  assert.equal(typeof sandbox.parseMoney, "function");
  assert.equal(typeof sandbox.invoiceDatesFor, "function");
  assert.equal(typeof sandbox.simulateDebtStrategy, "function");
  assert.equal(typeof sandbox.mergeVersioned, "function");
  assert.equal(typeof sandbox.detectConflicts, "function");
  assert.equal(typeof sandbox.mergeBudgets, "function");
  assert.equal(typeof sandbox.roleLabel, "function");
  assert.equal(typeof sandbox.save, "function");
  assert.equal(typeof sandbox.render, "function");
  assert.ok(sandbox.AgendaInteligenteCloud, "cloud.js expõe AgendaInteligenteCloud");
  assert.equal(typeof sandbox.AgendaInteligenteCloud.getStatus, "function");
  assert.ok(sandbox.AgendaInteligenteFamily, "family.js expõe AgendaInteligenteFamily");
  assert.equal(typeof sandbox.AgendaInteligenteFamily.open, "function");
  // `db` é `let` no app.js: não vira propriedade do global; lê dentro do contexto.
  const db = vm.runInContext("db", ctx);
  assert.equal(db.events.length, 0);
  assert.equal(db.bills.length, 0);
  const main = elements.get("q:#mainContent");
  assert.ok(main, "a tela principal existe");
  assert.match(main.innerHTML, /PAINEL PESSOAL/);
  assert.match(main.innerHTML, /Próximos compromissos/);
});

test("as funções puras funcionam no contexto do navegador simulado", () => {
  const {sandbox} = loadApp();
  assert.equal(sandbox.parseMoney("1.234,56"), 1234.56);
  // Os objetos vêm de outro contexto do vm: comparar campos, não o protótipo.
  const dates = sandbox.invoiceDatesFor({closing: 10, due: 20}, "2026-12-20");
  assert.equal(dates.closing, "2026-12-10");
  assert.equal(dates.due, "2026-12-20");
  assert.equal(sandbox.roleLabel("viewer"), "Somente leitura");
  const merged = sandbox.mergeVersioned(
    [{id: "1", title: "Local", updatedAt: "2026-12-07T12:00:00.000Z"}],
    [{id: "1", title: "Remoto", updatedAt: "2026-12-07T10:00:00.000Z"}],
  );
  assert.equal(merged[0].title, "Local");
});
