/* Testes das regras de família que rodam sem banco de dados (sync-core.js
   e finance-core.js). As regras que dependem do Supabase (RPCs, RLS e
   políticas) NÃO rodam aqui: são testes de integração, fora do CI.
   Rode com: node --test tests/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {roleLabel, localToRemote} = require("../sync-core.js");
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
