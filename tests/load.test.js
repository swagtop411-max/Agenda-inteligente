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
    const _cls = new Set();
    this.classList = {
      toggle(c, force) { if (force === undefined) { if (_cls.has(c)) _cls.delete(c); else _cls.add(c); } else if (force) _cls.add(c); else _cls.delete(c); return _cls.has(c); },
      add(c) { _cls.add(c); },
      remove(c) { _cls.delete(c); },
      contains(c) { return _cls.has(c); },
    };
    this._handlers = {};
    this._queryCache = new Map();
    this._moneyInput = null;
    // Formulários expõem `elements` por nome, como no DOM.
    this.elements = new Proxy({}, {get: (target, name) => {
      if (!(name in target)) target[name] = new StubElement();
      return target[name];
    }});
  }
  // Como no DOM, o mesmo seletor devolve o mesmo elemento.
  querySelector(sel) {
    if (!this._queryCache.has(sel)) this._queryCache.set(sel, new StubElement());
    return this._queryCache.get(sel);
  }
  querySelectorAll(sel) {
    // bindMoneyInputs precisa de ao menos um [data-money] para ser exercitado.
    if (sel === "[data-money]") {
      if (!this._moneyInput) this._moneyInput = new StubElement();
      return [this._moneyInput];
    }
    return [];
  }
  addEventListener(type, fn) { (this._handlers[type] = this._handlers[type] || []).push(fn); }
  fire(type, event) { (this._handlers[type] || []).forEach((fn) => fn(event || {})); }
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
    getElementById: (id) => elementFor("id:" + id),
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
    history: {replaceState() {}, pushState() { this._pushed = (this._pushed || 0) + 1; }, back() { this._backed = (this._backed || 0) + 1; }, go(delta) { this._went = delta; }, length: 1, _pushed: 0, _backed: 0},
    navigator: {onLine: true},
    MutationObserver: class { constructor() {} observe() {} disconnect() {} },
    Event: class { constructor(type) { this.type = type; } },
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    crypto: {randomUUID},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = (type, fn) => { (sandbox._listeners = sandbox._listeners || {})[type] = fn; };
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

/* M23 (regressão do bug #1, PR #13): os botões do Financeiro precisam
   ganhar um onclick ao renderizar — sem ele, "+ Receita", "+ Despesa" e
   "+ Definir limite" são botões mortos. E openForm("bill") precisa deixar
   o formulário com onsubmit, o que só acontece se bindMoneyInputs rodar
   sem erro sobre os [data-money] do formulário.
   Nota: app.js usa $("#addIncome") (querySelector), por isso as chaves são
   "q:#addIncome" etc., e não "id:addIncome".
   Limite honesto: isto não é um teste unitário puro — app.js não pode ser
   require()d (toca document/localStorage no topo e não exporta nada). O
   harness vm é o mais próximo viável. */
test("a tela Financeiro liga os botões e o formulário abre com submit", () => {
  const {ctx, elements} = loadApp();
  vm.runInContext('setView("finance")', ctx);
  assert.equal(typeof elements.get("q:#addIncome").onclick, "function", "+ Receita sem onclick");
  assert.equal(typeof elements.get("q:#addBill").onclick, "function", "+ Despesa sem onclick");
  assert.equal(typeof elements.get("q:#addBudget").onclick, "function", "+ Definir limite sem onclick");
  vm.runInContext('openForm("bill")', ctx);
  const modal = elements.get("q:#modalRoot");
  // bindMoneyInputs foi exercitado: o stub devolve um [data-money].
  assert.equal(modal.querySelectorAll("[data-money]").length, 1);
  const form = modal.querySelector("#recordForm");
  assert.equal(typeof form.onsubmit, "function", "o formulário de conta não ganhou onsubmit");
});

/* Gaveta do menu + guarda do botão voltar (2026-12-07): na carga, uma
   entrada de guarda é empurrada no histórico; o primeiro voltar abre o
   diálogo "Quer sair do aplicativo?"; o segundo voltar (com o diálogo
   aberto) fecha o diálogo; "Sim" desarma a guarda e volta além dela
   (history.go(-history.length) no PWA, com 2 entradas; um único back()
   numa aba com páginas anteriores). setDrawer(true/false) abre e fecha a
   gaveta. Limite honesto: o harness não testa a animação CSS nem o fechar
   real do PWA — isso precisa de teste no aparelho. */
test("a gaveta abre/fecha e o voltar pede confirmação antes de sair", () => {
  const {ctx, sandbox, elements} = loadApp();
  assert.equal(sandbox.history._pushed, 1, "a guarda do voltar não foi armada na carga");
  const popstate = sandbox._listeners && sandbox._listeners.popstate;
  assert.equal(typeof popstate, "function", "sem listener de popstate");
  const sidebar = elements.get("q:.sidebar");
  const backdrop = elements.get("id:drawerBackdrop");
  vm.runInContext("setDrawer(true)", ctx);
  assert.equal(sidebar.classList.contains("menu-open"), true, "a gaveta não abriu");
  assert.equal(backdrop.classList.contains("open"), true, "o fundo da gaveta não abriu");
  assert.equal(vm.runInContext("isDrawerOpen()", ctx), true);
  vm.runInContext("setDrawer(false)", ctx);
  assert.equal(sidebar.classList.contains("menu-open"), false, "a gaveta não fechou");
  assert.equal(backdrop.classList.contains("open"), false);
  // Voltar sem nada aberto: abre o diálogo de saída.
  popstate();
  const exitRoot = elements.get("id:exitRoot");
  assert.match(exitRoot.innerHTML, /Quer sair do aplicativo\?/);
  assert.match(exitRoot.innerHTML, /Sim, sair/);
  assert.equal(vm.runInContext("exitDialogOpen", ctx), true);
  // Voltar com o diálogo aberto: fecha o diálogo, sem sair.
  popstate();
  assert.equal(exitRoot.innerHTML, "", "o diálogo não fechou no segundo voltar");
  assert.equal(vm.runInContext("exitDialogOpen", ctx), false);
  assert.equal(sandbox.history._backed, 0, "não devia ter voltado no histórico ainda");
  // "Sim" num app novo (o stub reaproveita o botão entre diálogos e
  // acumularia listeners — no DOM real cada diálogo cria botões novos).
  const second = loadApp();
  const popstate2 = second.sandbox._listeners.popstate;
  popstate2();
  const exitRoot2 = second.elements.get("id:exitRoot");
  assert.match(exitRoot2.innerHTML, /Quer sair do aplicativo\?/);
  // Simulação do PWA: 1 entrada do app + 1 da guarda. O stub não acompanha
  // o length sozinho; na vida real ele é 2 nesse ponto.
  second.sandbox.history.length = 2;
  exitRoot2.querySelector("#exitYes").fire("click");
  assert.equal(vm.runInContext("exitConfirmed", second.ctx), true, "'Sim' não desarmou a guarda");
  assert.equal(exitRoot2.innerHTML, "", "o diálogo não fechou no 'Sim'");
  assert.equal(second.sandbox.history._went, -2, "'Sim' não voltou além da guarda no PWA");
  assert.equal(second.sandbox.history._backed, 0, "'Sim' não devia usar back() no PWA");
  // Com a guarda desarmada, outro voltar não reabre o diálogo.
  popstate2();
  assert.equal(exitRoot2.innerHTML, "");
});

/* "Sim" precisa sair de verdade (2026-12-07): a tela de adeus aparece
   IMEDIATAMENTE no "Sim" (sem espera de ~600ms — o atraso fazia o app
   voltar a mostrar o Financeiro e o "Sim" parecer que não fez nada). A
   guarda fica desarmada enquanto ela está na tela, então o próximo voltar
   fecha o app em vez de perguntar de novo; "Voltar ao app" fecha a tela
   e rearma a guarda. Limite honesto: o harness simula o histórico com
   contadores e a visibilidade com um campo no stub; o fechar real do PWA
   no Android só se prova no aparelho. */
test("a tela de adeus aparece na hora do 'Sim', e 'Voltar ao app' rearma a guarda", () => {
  const {ctx, sandbox, elements} = loadApp();
  sandbox.document.visibilityState = "visible";
  const popstate = sandbox._listeners.popstate;
  // Simulação do PWA: 1 entrada do app + 1 da guarda.
  sandbox.history.length = 2;
  popstate();
  const exitRoot = elements.get("id:exitRoot");
  assert.match(exitRoot.innerHTML, /Quer sair do aplicativo\?/);
  exitRoot.querySelector("#exitYes").fire("click");
  assert.equal(sandbox.history._went, -2, "'Sim' não voltou além da guarda no PWA");
  // Sem nenhuma espera: a página continuou visível e a tela de adeus já
  // está na tela, com o texto explicando o próximo voltar.
  assert.match(exitRoot.innerHTML, /Você saiu do aplicativo/);
  assert.match(exitRoot.innerHTML, /O aplicativo está fechado\. Para sair da tela, pressione o botão voltar do celular mais uma vez\./);
  assert.match(exitRoot.innerHTML, /Voltar ao app/);
  assert.equal(vm.runInContext("exitGoodbyeOpen", ctx), true);
  // Voltar do sistema com a tela de adeus: não reabre o diálogo.
  popstate();
  assert.doesNotMatch(exitRoot.innerHTML, /Quer sair do aplicativo\?/);
  assert.match(exitRoot.innerHTML, /Você saiu do aplicativo/);
  // "Voltar ao app" fecha a tela e rearma a guarda.
  exitRoot.querySelector("#exitBackToApp").fire("click");
  assert.equal(exitRoot.innerHTML, "");
  assert.equal(vm.runInContext("exitConfirmed", ctx), false, "a guarda não foi rearmada");
  assert.equal(vm.runInContext("exitGoodbyeOpen", ctx), false);
  assert.equal(sandbox.history._pushed, 3, "a guarda não foi rearmada no 'Voltar ao app'");
  // Com a guarda rearmada, o voltar volta a pedir confirmação.
  popstate();
  assert.match(exitRoot.innerHTML, /Quer sair do aplicativo\?/);
});

test("'Sim' numa aba com páginas anteriores volta só uma vez", () => {
  const {sandbox, elements} = loadApp();
  const popstate = sandbox._listeners.popstate;
  sandbox.history.length = 5;
  popstate();
  const exitRoot = elements.get("id:exitRoot");
  assert.match(exitRoot.innerHTML, /Quer sair do aplicativo\?/);
  exitRoot.querySelector("#exitYes").fire("click");
  assert.equal(sandbox.history._backed, 1, "'Sim' devia voltar uma vez na aba do navegador");
  assert.equal(sandbox.history._went, undefined, "'Sim' não devia usar go() na aba do navegador");
});
