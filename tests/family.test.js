/* Testes das regras de família que rodam sem banco de dados (sync-core.js
   e finance-core.js). As regras que dependem do Supabase (RPCs, RLS e
   políticas) NÃO rodam aqui: são testes de integração, fora do CI.
   Rode com: node --test tests/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {roleLabel, localToRemote, resolveActiveFamily, familyWarningText} = require("../sync-core.js");
const {isViewerBlocked, recordIsShared} = require("../finance-core.js");

test("roleLabel traduz os papéis do banco", () => {
  assert.equal(roleLabel("admin"), "Administrador");
  assert.equal(roleLabel("member"), "Editor");
  assert.equal(roleLabel("viewer"), "Somente leitura");
  assert.equal(roleLabel("qualquer-outro"), "Editor");
  assert.equal(roleLabel(undefined), "Editor");
  assert.equal(roleLabel(null), "Editor");
});

test("matriz de bloqueio do somente leitura", () => {
  const cases = [
    // [registro, acesso, bloqueia?]
    [{familyId: "f1"}, {role: "viewer"}, true],
    [{familyId: "f1"}, {role: "member"}, false],
    [{familyId: "f1"}, {role: "admin"}, false],
    [{familyId: "f1"}, {role: ""}, false],
    [{familyId: "f1"}, null, false],
    [{}, {role: "viewer"}, false],
    [{isPrivate: true}, {role: "viewer"}, false],
    [{familyId: "f1", isPrivate: true}, {role: "viewer"}, true],
    [null, {role: "viewer"}, false],
  ];
  for (const [rec, access, expected] of cases) {
    assert.equal(isViewerBlocked(rec, access), expected, JSON.stringify({rec, access}));
  }
});

test("registro privado nunca é compartilhado com a família", () => {
  assert.equal(recordIsShared({isPrivate: true}), false);
  assert.equal(recordIsShared({familyId: "f1"}), true);
  const db = {
    events: [{id: "e1", title: "Só meu", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", isPrivate: true, ownerId: "u1"}],
    cards: [], bills: [], incomes: [], budgets: {}, debts: [],
  };
  const out = localToRemote(db, {}, "fam1", "u1", "member");
  // S-C1: family_id null explícito (não omitido) para o privado não herdar
  // um family_id antigo no banco.
  assert.equal(out.events[0].family_id, null);
  assert.equal(out.events[0].is_private, true);
  // E o somente leitura também só cria registros privados.
  const viewerDb = {
    events: [{id: "e2", title: "Do leitor", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", isPrivate: true, ownerId: "u2"}],
    cards: [], bills: [], incomes: [], budgets: {}, debts: [],
  };
  const viewerOut = localToRemote(viewerDb, {}, "fam1", "u2", "viewer");
  assert.equal(viewerOut.events[0].family_id, null);
  assert.equal(viewerOut.events[0].is_private, true);
});

test("editor compartilha com a família ativa; sem família ativa, fica pessoal", () => {
  const db = {
    events: [{id: "e1", title: "Evento", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}],
    cards: [], bills: [], incomes: [], budgets: {}, debts: [],
  };
  const shared = localToRemote(db, {}, "fam1", "u1", "member");
  assert.equal(shared.events[0].family_id, "fam1");
  assert.equal(shared.events[0].is_private, false);
  const personal = localToRemote(db, {}, null, "u1", "member");
  // S-C1: sem família ativa, family_id null explícito (não omitido).
  assert.equal(personal.events[0].family_id, null);
  assert.equal(personal.events[0].is_private, false);
});

test("H2: escolha da família ativa com duas famílias de mesmo nome", () => {
  const maviA = {family_id: "a1", sharing_enabled: true, member_role: "admin"};
  const maviB = {family_id: "b2", sharing_enabled: false, member_role: "admin"};
  // Sem escolha salva, a única com compartilhamento ativado vence.
  assert.deepEqual(resolveActiveFamily([maviA, maviB], null), {active: maviA, warning: ""});
  assert.deepEqual(resolveActiveFamily([maviB, maviA], null), {active: maviA, warning: ""});
  // A escolha salva vale, mesmo sem compartilhamento — mas com aviso.
  const maviC = {family_id: "c3", sharing_enabled: true, member_role: "member"};
  assert.deepEqual(resolveActiveFamily([maviA, maviC, maviB], "b2"), {active: maviB, warning: "stored-not-sharing"});
  // Escolha salva sem compartilhamento + uma única outra com: fallback.
  assert.deepEqual(resolveActiveFamily([maviA, maviB], "b2"), {active: maviA, warning: "fallback"});
  // Duas com compartilhamento e nenhuma escolha salva: o usuário escolhe.
  assert.deepEqual(resolveActiveFamily([maviA, maviC], null), {active: null, warning: "multiple-sharing"});
  // Nenhuma com compartilhamento: nada ativo, com aviso.
  assert.deepEqual(resolveActiveFamily([maviB, {family_id: "d4", sharing_enabled: false}], null), {active: null, warning: "none-sharing"});
  // Uma só família sem compartilhar continua ativa (papel conhecido), com aviso.
  assert.deepEqual(resolveActiveFamily([maviB], null), {active: maviB, warning: "none-sharing"});
  // Uma só família com compartilhar: ativa, sem aviso.
  assert.deepEqual(resolveActiveFamily([maviA], null), {active: maviA, warning: ""});
  // Escolha salva de família que não existe mais é ignorada.
  assert.deepEqual(resolveActiveFamily([maviA, maviB], "inexistente"), {active: maviA, warning: ""});
  // Sem famílias: nada ativo, sem aviso.
  assert.deepEqual(resolveActiveFamily([], null), {active: null, warning: ""});
});

test("H2: textos de aviso da família ativa", () => {
  for (const code of ["fallback", "stored-not-sharing", "multiple-sharing", "none-sharing"]) {
    assert.ok(familyWarningText(code, "Mavi").length > 0);
    assert.ok(familyWarningText(code, null).length > 0);
  }
  assert.match(familyWarningText("fallback", "Mavi"), /Mavi/);
  assert.match(familyWarningText("stored-not-sharing", "Mavi"), /Mavi/);
  assert.equal(familyWarningText("", "Mavi"), "");
  assert.equal(familyWarningText("desconhecido", "Mavi"), "");
});
