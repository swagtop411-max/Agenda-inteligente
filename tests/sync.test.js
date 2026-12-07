/* Testes da lógica de sincronização pura (sync-core.js).
   Rode com: node --test tests/
   Estes testes recriam, no repositório, os casos que o item 5 validou
   com 17 testes em /tmp — agora eles vivem aqui e rodam no CI. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  recordSignature, stamp, mergeVersioned, detectConflicts, recordConflictsInto,
  budgetKey, budgetStamp, setBudgetStamp, mergeBudgets, applyTombstones,
  remoteToLocal, localToRemote, purgeOrphanFamilyRows,
} = require("../sync-core.js");

const rec = (id, title, updatedAt, extra = {}) => ({id, title, updatedAt, ...extra});
const clone = (x) => JSON.parse(JSON.stringify(x));

test("recordSignature ignora updatedAt e stamp ordena por data", () => {
  assert.equal(recordSignature({id: "1", title: "A", updatedAt: "2026-01-01"}), recordSignature({id: "1", title: "A", updatedAt: "2026-02-01"}));
  assert.notEqual(recordSignature({id: "1", title: "A"}), recordSignature({id: "1", title: "B"}));
  assert.ok(stamp({updatedAt: "2026-12-07T10:00:00.000Z"}) > stamp({updatedAt: "2026-12-06T10:00:00.000Z"}));
  assert.equal(stamp({}), 0);
  assert.equal(stamp(null), 0);
});

test("mergeVersioned: vence o updated_at mais recente", () => {
  const local = [rec("1", "Local novo", "2026-12-07T12:00:00.000Z")];
  const remote = [rec("1", "Remoto velho", "2026-12-07T10:00:00.000Z")];
  assert.equal(mergeVersioned(local, remote)[0].title, "Local novo");
  const local2 = [rec("1", "Local velho", "2026-12-07T10:00:00.000Z")];
  const remote2 = [rec("1", "Remoto novo", "2026-12-07T12:00:00.000Z")];
  assert.equal(mergeVersioned(local2, remote2)[0].title, "Remoto novo");
});

test("mergeVersioned: empate vence a nuvem e conteúdo igual adota o carimbo do servidor", () => {
  const local = [rec("1", "Mesmo título", "2026-12-07T12:00:00.000Z")];
  const remote = [rec("1", "Outro título", "2026-12-07T12:00:00.000Z")];
  const tied = mergeVersioned(local, remote);
  assert.equal(tied[0].title, "Outro título");
  const sameLocal = [rec("1", "Igual", "2026-12-07T12:00:00.000Z")];
  const sameRemote = [rec("1", "Igual", "2026-12-07T09:00:00.000Z")];
  const same = mergeVersioned(sameLocal, sameRemote);
  assert.equal(same[0].updatedAt, "2026-12-07T09:00:00.000Z");
});

test("mergeVersioned: registros de um lado só são mantidos", () => {
  const local = [rec("1", "Só local", "2026-12-07T10:00:00.000Z")];
  const remote = [rec("2", "Só remoto", "2026-12-07T10:00:00.000Z")];
  const merged = mergeVersioned(local, remote);
  assert.deepEqual(merged.map((x) => x.id).sort(), ["1", "2"]);
  assert.deepEqual(mergeVersioned([], []), []);
  assert.deepEqual(mergeVersioned(null, null), []);
});

test("detectConflicts: sem baseline não há conflito", () => {
  const db = {events: [rec("1", "A", "2026-12-07T10:00:00.000Z")]};
  assert.deepEqual(detectConflicts(null, db, db), []);
  assert.deepEqual(detectConflicts(undefined, db, db), []);
});

test("detectConflicts: só um lado mudou não é conflito", () => {
  const base = {events: [rec("1", "Base", "2026-12-01T10:00:00.000Z")]};
  const localOnly = {events: [rec("1", "Local", "2026-12-07T10:00:00.000Z")]};
  const remoteSame = {events: [rec("1", "Base", "2026-12-01T10:00:00.000Z")]};
  assert.deepEqual(detectConflicts(base, localOnly, remoteSame), []);
  assert.deepEqual(detectConflicts(base, remoteSame, localOnly), []);
});

test("detectConflicts: os dois lados mudaram para o mesmo conteúdo não é conflito", () => {
  const base = {events: [rec("1", "Base", "2026-12-01T10:00:00.000Z")]};
  const both = {events: [rec("1", "Novo", "2026-12-07T10:00:00.000Z")]};
  assert.deepEqual(detectConflicts(base, clone(both), clone(both)), []);
});

test("detectConflicts: os dois mudaram diferente registra o conflito com o vencedor certo", () => {
  const base = {events: [rec("1", "Base", "2026-12-01T10:00:00.000Z")]};
  const local = {events: [rec("1", "Local", "2026-12-07T12:00:00.000Z")]};
  const remote = {events: [rec("1", "Remoto", "2026-12-07T10:00:00.000Z")]};
  const [c1] = detectConflicts(base, local, remote);
  assert.equal(c1.table, "events");
  assert.equal(c1.recordId, "1");
  assert.equal(c1.winner, "local");
  assert.match(c1.local.summary, /Local/);
  assert.match(c1.remote.summary, /Remoto/);
  // Invertendo os lados: a versão da nuvem (12:00) continua vencendo.
  const [c2] = detectConflicts(base, remote, local);
  assert.equal(c2.winner, "remote");
  // Empate de carimbo: vence a nuvem.
  const tiedLocal = {events: [rec("1", "Local", "2026-12-07T10:00:00.000Z")]};
  const tiedRemote = {events: [rec("1", "Remoto", "2026-12-07T10:00:00.000Z")]};
  const [c3] = detectConflicts(base, tiedLocal, tiedRemote);
  assert.equal(c3.winner, "remote");
});

test("detectConflicts: registro apagado de um lado não é conflito", () => {
  const base = {events: [rec("1", "Base", "2026-12-01T10:00:00.000Z")]};
  assert.deepEqual(detectConflicts(base, {events: []}, {events: [rec("1", "Remoto", "2026-12-07T10:00:00.000Z")]}), []);
  assert.deepEqual(detectConflicts(base, {events: [rec("1", "Local", "2026-12-07T10:00:00.000Z")]}, {events: []}), []);
});

test("detectConflicts: renomear a dívida não marca os pagamentos como conflito", () => {
  const pay = {id: "p1", amount: 100, date: "2026-12-05"};
  const base = {debts: [{id: "d1", title: "Antiga", updatedAt: "2026-12-01T10:00:00.000Z", payments: [pay]}]};
  const local = {debts: [{id: "d1", title: "Nova", updatedAt: "2026-12-07T10:00:00.000Z", payments: [pay]}]};
  const remote = clone(base);
  assert.deepEqual(detectConflicts(base, local, remote), []);
  // Mas mudar o pagamento nos dois lados marca conflito em debt_payments.
  const payLocal = {id: "p1", amount: 150, date: "2026-12-05"};
  const payRemote = {id: "p1", amount: 200, date: "2026-12-05"};
  const base2 = {debts: [{id: "d1", title: "Dívida", updatedAt: "2026-12-01T10:00:00.000Z", payments: [pay]}]};
  const local2 = {debts: [{id: "d1", title: "Dívida", updatedAt: "2026-12-07T12:00:00.000Z", payments: [{...payLocal, updatedAt: "2026-12-07T12:00:00.000Z"}]}]};
  const remote2 = {debts: [{id: "d1", title: "Dívida", updatedAt: "2026-12-07T10:00:00.000Z", payments: [{...payRemote, updatedAt: "2026-12-07T10:00:00.000Z"}]}]};
  const conflicts = detectConflicts(base2, local2, remote2);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].table, "debt_payments");
  assert.equal(conflicts[0].winner, "local");
});

test("recordConflictsInto deduplica e limita a 20", () => {
  const c = (id, lu, ru) => ({table: "bills", recordId: id, title: "Conta", at: "2026-12-07T10:00:00.000Z", winner: "remote", local: {summary: "L", updatedAt: lu}, remote: {summary: "R", updatedAt: ru}});
  const first = recordConflictsInto([], [c("1", "2026-12-07T10:00:00.000Z", "2026-12-07T11:00:00.000Z")]);
  assert.equal(first.added, 1);
  assert.equal(first.rows.length, 1);
  const again = recordConflictsInto(first.rows, [c("1", "2026-12-07T10:00:00.000Z", "2026-12-07T11:00:00.000Z")]);
  assert.equal(again.added, 0);
  assert.equal(again.rows.length, 1);
  const different = recordConflictsInto(first.rows, [c("1", "2026-12-07T12:00:00.000Z", "2026-12-07T11:00:00.000Z")]);
  assert.equal(different.added, 1);
  const many = Array.from({length: 25}, (_, i) => c(String(i), `2026-12-07T10:${String(i).padStart(2, "0")}:00.000Z`, "2026-12-07T11:00:00.000Z"));
  const capped = recordConflictsInto([], many);
  assert.equal(capped.added, 25);
  assert.equal(capped.rows.length, 20);
  assert.equal(capped.rows[0].recordId, "24");
});

test("budgetKey e carimbos de orçamento", () => {
  assert.equal(budgetKey("2026-12", "Alimentação"), "2026-12|Alimentação");
  const db = {budgets: {}, budgetUpdatedAt: {}};
  assert.equal(budgetStamp(db, "2026-12", "Alimentação"), 0);
  setBudgetStamp(db, "2026-12", "Alimentação", "2026-12-07T10:00:00.000Z");
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], "2026-12-07T10:00:00.000Z");
  assert.equal(budgetStamp(db, "2026-12", "Alimentação"), Date.parse("2026-12-07T10:00:00.000Z"));
  setBudgetStamp(db, "2026-12", "Alimentação", null);
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], "2026-12-07T10:00:00.000Z");
});

function budgetDb(local, localStamps = {}) {
  return {budgets: clone(local), budgetUpdatedAt: clone(localStamps)};
}

test("mergeBudgets cenário 1: chave só na nuvem é adotada", () => {
  const db = budgetDb({});
  const conflicts = mergeBudgets({"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}}, {}, db);
  assert.deepEqual(conflicts, []);
  assert.equal(db.budgets["2026-12"].Alimentação, 500);
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], "2026-12-07T10:00:00.000Z");
});

test("mergeBudgets cenário 2: chave só local é mantida", () => {
  const db = budgetDb({"2026-12": {Alimentação: 400}}, {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z"});
  const conflicts = mergeBudgets({}, {}, {"2026-12": {Alimentação: 400}}, db);
  assert.deepEqual(conflicts, []);
  assert.equal(db.budgets["2026-12"].Alimentação, 400);
});

test("mergeBudgets cenário 3: valores iguais adotam o carimbo do servidor", () => {
  const db = budgetDb({"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z"});
  mergeBudgets({"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}}, {"2026-12": {Alimentação: 400}}, db);
  assert.equal(db.budgets["2026-12"].Alimentação, 500);
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], "2026-12-07T10:00:00.000Z");
});

test("mergeBudgets cenário 4: só o local mudou, vence o local", () => {
  const db = budgetDb({"2026-12": {Alimentação: 600}}, {"2026-12|Alimentação": "2026-12-07T12:00:00.000Z"});
  const conflicts = mergeBudgets(
    {"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}},
    {"2026-12": {Alimentação: 500}}, db,
  );
  assert.deepEqual(conflicts, []);
  assert.equal(db.budgets["2026-12"].Alimentação, 600);
});

test("mergeBudgets cenário 5: só o remoto mudou, vence o remoto", () => {
  const db = budgetDb({"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z"});
  const conflicts = mergeBudgets(
    {"2026-12": {Alimentação: 700}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}},
    {"2026-12": {Alimentação: 500}}, db,
  );
  assert.deepEqual(conflicts, []);
  assert.equal(db.budgets["2026-12"].Alimentação, 700);
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], "2026-12-07T10:00:00.000Z");
});

test("mergeBudgets cenário 6: os dois mudaram, vence o mais novo e registra conflito", () => {
  const db = budgetDb({"2026-12": {Alimentação: 600}}, {"2026-12|Alimentação": "2026-12-07T12:00:00.000Z"});
  const conflicts = mergeBudgets(
    {"2026-12": {Alimentação: 700}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}},
    {"2026-12": {Alimentação: 500}}, db,
  );
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].table, "budgets");
  assert.equal(conflicts[0].recordId, "2026-12|Alimentação");
  assert.equal(conflicts[0].winner, "local");
  assert.equal(db.budgets["2026-12"].Alimentação, 600);
  // Empate de carimbo: vence o remoto.
  const db2 = budgetDb({"2026-12": {Alimentação: 600}}, {"2026-12|Alimentação": "2026-12-07T10:00:00.000Z"});
  const conflicts2 = mergeBudgets(
    {"2026-12": {Alimentação: 700}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}},
    {"2026-12": {Alimentação: 500}}, db2,
  );
  assert.equal(conflicts2[0].winner, "remote");
  assert.equal(db2.budgets["2026-12"].Alimentação, 700);
});

test("applyTombstones remove os registros excluídos, incluindo pagamentos de dívida", () => {
  const db = {
    events: [{id: "e1"}, {id: "e2"}],
    cards: [], bills: [{id: "b1"}], incomes: [],
    debts: [{id: "d1", payments: [{id: "p1"}, {id: "p2"}]}, {id: "d2", payments: [{id: "p3"}]}],
  };
  applyTombstones([
    {table_name: "events", record_id: "e1", deleted_at: "2026-12-07T10:00:00.000Z"},
    {table_name: "bills", record_id: "b1", deleted_at: "2026-12-07T10:00:00.000Z"},
    {table_name: "debt_payments", record_id: "p1", deleted_at: "2026-12-07T10:00:00.000Z"},
    {table_name: "debts", record_id: "d2", deleted_at: "2026-12-07T10:00:00.000Z"},
  ], db);
  assert.deepEqual(db.events.map((x) => x.id), ["e2"]);
  assert.deepEqual(db.bills, []);
  assert.deepEqual(db.debts.map((x) => x.id), ["d1"]);
  assert.deepEqual(db.debts[0].payments.map((x) => x.id), ["p2"]);
});

test("remoteToLocal converte os nomes e aninha os pagamentos nas dívidas", () => {
  const rows = {
    events: [{id: "e1", title: "Reunião", date: "2026-12-10", time: "09:00", updated_at: "2026-12-07T10:00:00.000Z", family_id: "fam1", user_id: "u1", is_private: false}],
    cards: [], bills: [], incomes: [],
    budgets: [
      {id: "bg1", user_id: "outro", family_id: null, month: "2026-12-01", category: "Alimentação", amount: 100, updated_at: "2026-12-07T10:00:00.000Z"},
      {id: "bg2", user_id: "u1", family_id: "fam1", month: "2026-12-01", category: "Alimentação", amount: 500, updated_at: "2026-12-07T11:00:00.000Z"},
      {id: "bg3", user_id: "u1", family_id: null, month: "2026-12-01", category: "Alimentação", amount: 300, updated_at: "2026-12-07T09:00:00.000Z"},
    ],
    debts: [{id: "d1", title: "Empréstimo", type: "negotiable", balance: 1000, initial_balance: 1200, minimum: 100, interest: 2, date: "2026-12-20", risk: "medium", updated_at: "2026-12-07T10:00:00.000Z", family_id: null, user_id: "u1", is_private: true}],
    debt_payments: [{id: "p1", debt_id: "d1", amount: 200, date: "2026-12-05", note: "", include_in_finance: true, updated_at: "2026-12-07T10:00:00.000Z", family_id: null, user_id: "u1", is_private: true}],
  };
  const out = remoteToLocal(rows, "fam1", "u1");
  assert.equal(out.events[0].familyId, "fam1");
  assert.equal(out.events[0].ownerId, "u1");
  assert.equal(out.events[0].isPrivate, false);
  // Orçamento de outro usuário sem família é descartado; o da família ativa vence.
  assert.equal(out.budgets["2026-12"].Alimentação, 500);
  assert.equal(out.budgetMeta["2026-12|Alimentação"].id, "bg2");
  assert.equal(out.debts[0].initialBalance, 1200);
  assert.equal(out.debts[0].isPrivate, true);
  assert.equal(out.debts[0].payments[0].amount, 200);
  assert.equal(out.debts[0].payments[0].includeInFinance, true);
});

test("localToRemote preserva dono e privacidade e herda família nos pagamentos", () => {
  const db = {
    events: [
      {id: "e1", title: "Pessoal", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", isPrivate: true, ownerId: "u1"},
      {id: "e2", title: "Família", date: "2026-12-11", time: "", updatedAt: "2026-12-07T10:00:00.000Z", familyId: "fam1", ownerId: "u1"},
    ],
    cards: [], bills: [], incomes: [], budgets: {},
    debts: [{id: "d1", title: "Dívida", type: "negotiable", balance: 800, initialBalance: 1000, minimum: 100, interest: 0, date: "2026-12-20", risk: "medium", updatedAt: "2026-12-07T10:00:00.000Z", familyId: "fam1", ownerId: "u1", isPrivate: false, payments: [{id: "p1", amount: 200, date: "2026-12-05", note: "", includeInFinance: true, updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}]}],
  };
  const out = localToRemote(db, {}, "fam1", "u1", "member");
  // S-C1: os campos vão sempre explícitos — nunca omitidos.
  assert.equal(out.events[0].family_id, null);
  assert.equal(out.events[0].is_private, true);
  assert.equal(out.events[0].user_id, "u1");
  assert.equal(out.events[1].family_id, "fam1");
  assert.equal(out.events[1].is_private, false);
  // O pagamento herda família e privacidade da dívida, mas o dono é de quem pagou.
  assert.equal(out.debt_payments[0].family_id, "fam1");
  assert.equal(out.debt_payments[0].is_private, false);
  assert.equal(out.debt_payments[0].user_id, "u1");
  assert.equal(out.debt_payments[0].debt_id, "d1");
});

test("localToRemote: registro privado da dívida não leva family_id no pagamento", () => {
  const db = {
    events: [], cards: [], bills: [], incomes: [], budgets: {},
    debts: [{id: "d1", title: "Dívida", type: "negotiable", balance: 800, initialBalance: 800, minimum: 100, interest: 0, date: "2026-12-20", risk: "medium", updatedAt: "2026-12-07T10:00:00.000Z", isPrivate: true, ownerId: "u1", payments: [{id: "p1", amount: 100, date: "2026-12-05", note: "", includeInFinance: true, updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}]}],
  };
  const out = localToRemote(db, {}, "fam1", "u1", "member");
  // S-C1: os campos vão sempre explícitos — nunca omitidos.
  assert.equal(out.debts[0].family_id, null);
  assert.equal(out.debts[0].is_private, true);
  assert.equal(out.debt_payments[0].family_id, null);
  assert.equal(out.debt_payments[0].is_private, true);
});

// S-C1: trocar "Somente eu" num registro existente tem que limpar a família
// no banco: family_id null + is_private true explícitos, senão o valor antigo
// ficava no banco, o check de privacidade falhava e o push abortava o sync.
test("localToRemote S-C1: tornar privado um registro compartilhado limpa family_id explicitamente", () => {
  const db = {
    events: [
      {id: "e1", title: "Era da família", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", familyId: "fam1", isPrivate: true, ownerId: "u1"},
      {id: "e2", title: "Compartilhado", date: "2026-12-11", time: "", updatedAt: "2026-12-07T10:00:00.000Z", familyId: "fam1", isPrivate: false, ownerId: "u1"},
      {id: "e3", title: "Só meu", date: "2026-12-12", time: "", updatedAt: "2026-12-07T10:00:00.000Z", isPrivate: false, ownerId: "u1"},
    ],
    cards: [], bills: [], incomes: [], budgets: {},
    debts: [{id: "d1", title: "Dívida da família", type: "negotiable", balance: 500, initialBalance: 500, minimum: 50, interest: 0, date: "2026-12-20", risk: "medium", updatedAt: "2026-12-07T10:00:00.000Z", familyId: "fam1", isPrivate: false, ownerId: "u1", payments: [{id: "p1", amount: 50, date: "2026-12-05", note: "", includeInFinance: true, updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}]}],
  };
  const out = localToRemote(db, {}, "fam1", "u1", "member");
  assert.equal(out.events[0].family_id, null);
  assert.equal(out.events[0].is_private, true);
  assert.equal(out.events[1].family_id, "fam1");
  assert.equal(out.events[1].is_private, false);
  // Sem família local e sem privacidade: herda a família ativa, is_private false.
  assert.equal(out.events[2].family_id, "fam1");
  assert.equal(out.events[2].is_private, false);
  assert.equal(out.debt_payments[0].family_id, "fam1");
  assert.equal(out.debt_payments[0].is_private, false);
  // Nenhum campo pode sair omitido (undefined) — o upsert precisa ver o valor.
  for (const row of out.events) {
    assert.ok("family_id" in row, "family_id explícito em " + row.id);
    assert.ok("is_private" in row, "is_private explícito em " + row.id);
  }
  for (const row of out.debt_payments) {
    assert.ok("family_id" in row, "family_id explícito no pagamento");
    assert.ok("is_private" in row, "is_private explícito no pagamento");
  }
});

test("mergeBudgets H1: chave com lápide e sem valor remoto some do aparelho", () => {
  const db = budgetDb({"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z"});
  const tombstones = [{table_name: "budgets", record_id: "2026-12|Alimentação", deleted_at: "2026-12-07T10:00:00.000Z"}];
  const conflicts = mergeBudgets({}, {}, {"2026-12": {Alimentação: 500}}, db, tombstones);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(db.budgets, {});
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], undefined);
});

test("mergeBudgets H1: sem lápide, chave só local é mantida mesmo sem valor remoto", () => {
  const db = budgetDb({"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z"});
  mergeBudgets({}, {}, {"2026-12": {Alimentação: 500}}, db, []);
  assert.equal(db.budgets["2026-12"].Alimentação, 500);
});

test("mergeBudgets H1: chave com lápide não ressuscita do valor remoto", () => {
  const db = budgetDb({});
  const tombstones = [{table_name: "budgets", record_id: "2026-12|Alimentação", deleted_at: "2026-12-07T10:00:00.000Z"}];
  mergeBudgets(
    {"2026-12": {Alimentação: 500}}, {"2026-12|Alimentação": {updatedAt: "2026-12-07T10:00:00.000Z"}},
    {"2026-12": {Alimentação: 500}}, db, tombstones,
  );
  assert.deepEqual(db.budgets, {});
});

test("applyTombstones H1: remove o orçamento e o carimbo pela lápide", () => {
  const db = {events: [], cards: [], bills: [], incomes: [], debts: [], budgets: {"2026-12": {Alimentação: 500, Transporte: 200}}, budgetUpdatedAt: {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z", "2026-12|Transporte": "2026-12-06T10:00:00.000Z"}};
  applyTombstones([{table_name: "budgets", record_id: "2026-12|Alimentação", deleted_at: "2026-12-07T10:00:00.000Z"}], db);
  assert.deepEqual(db.budgets, {"2026-12": {Transporte: 200}});
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], undefined);
  assert.equal(db.budgetUpdatedAt["2026-12|Transporte"], "2026-12-06T10:00:00.000Z");
});

test("localToRemote H4: registro existente sem família não ganha a família ativa (member)", () => {
  const db = {
    events: [{id: "e1", title: "Antigo", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}],
    cards: [], bills: [], incomes: [], budgets: {},
    debts: [],
  };
  const remote = {events: [{id: "e1", user_id: "u1", family_id: null}]};
  const out = localToRemote(db, remote, "fam-ativa", "u1", "member");
  // Resolução do merge S-C1+H4: family_id vai sempre explícito — null, não
  // omitido — quando o registro não ganha família.
  assert.equal(out.events[0].family_id, null);
  // Registro novo (sem linha remota) recebe a família ativa.
  const db2 = {
    events: [{id: "e2", title: "Novo", date: "2026-12-10", time: "", updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}],
    cards: [], bills: [], incomes: [], budgets: {},
    debts: [],
  };
  assert.equal(localToRemote(db2, {}, "fam-ativa", "u1", "member").events[0].family_id, "fam-ativa");
  // Admin pode vincular um registro existente à família ativa.
  assert.equal(localToRemote(db, remote, "fam-ativa", "u1", "admin").events[0].family_id, "fam-ativa");
  // Registro existente mantém a família remota dele, não a ativa.
  const remoteFam = {events: [{id: "e1", user_id: "u1", family_id: "fam-outra"}]};
  assert.equal(localToRemote(db, remoteFam, "fam-ativa", "u1", "member").events[0].family_id, "fam-outra");
});

test("localToRemote H4: pagamento herda a família calculada da dívida, não a ativa", () => {
  const debt = {id: "d1", title: "Dívida", type: "negotiable", balance: 800, initialBalance: 800, minimum: 100, interest: 0, date: "2026-12-20", risk: "medium", updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1", payments: [{id: "p1", amount: 100, date: "2026-12-05", note: "", includeInFinance: true, updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}]};
  const db = {events: [], cards: [], bills: [], incomes: [], budgets: {}, debts: [debt]};
  // Dívida existente sem família: nem ela nem o pagamento ganham a família ativa.
  const remote = {debts: [{id: "d1", user_id: "u1", family_id: null}]};
  const out = localToRemote(db, remote, "fam-ativa", "u1", "member");
  assert.equal(out.debts[0].family_id, null);
  assert.equal(out.debt_payments[0].family_id, null);
  // Dívida nova: ela e o pagamento recebem a família ativa juntos.
  const out2 = localToRemote(db, {}, "fam-ativa", "u1", "member");
  assert.equal(out2.debts[0].family_id, "fam-ativa");
  assert.equal(out2.debt_payments[0].family_id, "fam-ativa");
});

// H16 (resto): um viewer com um registro compartilhado que só existe no
// aparelho não pode enviá-lo — o RLS barraria e o registro ficaria gravado
// na base como se tivesse subido. Privados e pessoais continuam subindo.
test("localToRemote H16: viewer não envia registro compartilhado só-local", () => {
  const bill = (id, extra) => ({id, groupId: id, title: id, amount: 100, date: "2026-12-10", part: 1, count: 1, paid: false, cardId: "", kind: "bill", category: "Outros", updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1", ...extra});
  const db = {
    events: [], cards: [], incomes: [], budgets: {},
    bills: [
      bill("b1", {familyId: "fam1", isPrivate: false}), // compartilhado só-local
      bill("b2", {isPrivate: true}),                    // privado: sobe
      bill("b3", {isPrivate: false}),                   // novo sem família: o envio carimbaria a ativa
    ],
    debts: [
      {id: "d1", title: "Dívida da família", type: "negotiable", balance: 500, initialBalance: 500, minimum: 50, interest: 0, date: "2026-12-20", risk: "medium", updatedAt: "2026-12-07T10:00:00.000Z", familyId: "fam1", isPrivate: false, ownerId: "u1", payments: [{id: "p1", amount: 50, date: "2026-12-05", note: "", includeInFinance: true, updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}]},
      {id: "d2", title: "Dívida só minha", type: "negotiable", balance: 300, initialBalance: 300, minimum: 30, interest: 0, date: "2026-12-20", risk: "medium", updatedAt: "2026-12-07T10:00:00.000Z", isPrivate: true, ownerId: "u1", payments: [{id: "p2", amount: 30, date: "2026-12-05", note: "", includeInFinance: true, updatedAt: "2026-12-07T10:00:00.000Z", ownerId: "u1"}]},
    ],
  };
  const out = localToRemote(db, {}, "fam1", "u1", "viewer");
  assert.deepEqual(out.bills.map(x => x.id), ["b2"]);
  assert.equal(out.bills[0].family_id, null);
  assert.equal(out.bills[0].is_private, true);
  assert.deepEqual(out.debts.map(x => x.id), ["d2"]);
  assert.deepEqual(out.debt_payments.map(x => x.id), ["p2"]);
  assert.equal(out.debt_payments[0].family_id, null);
  // O mesmo banco como member envia tudo (a família ativa carimba b3).
  const outMember = localToRemote(db, {}, "fam1", "u1", "member");
  assert.deepEqual(outMember.bills.map(x => x.id), ["b1", "b2", "b3"]);
  assert.equal(outMember.bills[2].family_id, "fam1");
  // Sem família ativa, o registro novo do viewer é pessoal e sobe.
  const outNoFamily = localToRemote(db, {}, null, "u1", "viewer");
  assert.ok(outNoFamily.bills.some(x => x.id === "b3" && x.family_id === null));
});

test("localToRemote H16: viewer não envia orçamento da família, mas envia o pessoal", () => {
  const db = {events: [], cards: [], bills: [], incomes: [], budgets: {"2026-12": {Alimentação: 500, Transporte: 200}}, debts: []};
  const remote = {budgets: [{id: "rb1", user_id: "u1", family_id: "fam1", month: "2026-12-01", category: "Alimentação", amount: 400, updated_at: "2026-12-06T10:00:00.000Z"}]};
  const out = localToRemote(db, remote, "fam1", "u1", "viewer");
  assert.deepEqual(out.budgets.map(x => x.category), ["Transporte"]);
  assert.equal(out.budgets[0].family_id, undefined);
});

test("localToRemote H25: orçamento não sequestra a linha de outra família", () => {
  const db = {events: [], cards: [], bills: [], incomes: [], budgets: {"2026-12": {Alimentação: 500}}, debts: []};
  const remote = {budgets: [
    {id: "bg-outra", user_id: "outro", family_id: "fam-outra", month: "2026-12-01", category: "Alimentação", amount: 100},
    {id: "bg-privado", user_id: "u1", family_id: null, month: "2026-12-01", category: "Alimentação", amount: 300},
  ]};
  const out = localToRemote(db, remote, "fam-ativa", "u1", "member");
  assert.equal(out.budgets[0].id, "bg-privado");
  assert.equal(out.budgets[0].family_id, undefined);
  // Sem família ativa, nunca reutiliza o id de uma linha de família.
  const out2 = localToRemote(db, remote, null, "u1", "member");
  assert.equal(out2.budgets[0].id, "bg-privado");
  assert.equal(out2.budgets[0].family_id, undefined);
  // Com linha da família ativa, ela é a escolhida.
  const remote2 = {budgets: [
    {id: "bg-outra", user_id: "outro", family_id: "fam-outra", month: "2026-12-01", category: "Alimentação", amount: 100},
    {id: "bg-ativa", user_id: "u1", family_id: "fam-ativa", month: "2026-12-01", category: "Alimentação", amount: 400},
  ]};
  const out3 = localToRemote(db, remote2, "fam-ativa", "u1", "member");
  assert.equal(out3.budgets[0].id, "bg-ativa");
  assert.equal(out3.budgets[0].family_id, "fam-ativa");
});

test("purgeOrphanFamilyRows H25: descarta orçamento de família que saiu, pelo meta", () => {
  const db = {
    events: [], cards: [], bills: [], incomes: [], debts: [],
    budgets: {"2026-12": {Alimentação: 500, Transporte: 200, Saúde: 100}},
    budgetUpdatedAt: {"2026-12|Alimentação": "2026-12-06T10:00:00.000Z", "2026-12|Transporte": "2026-12-06T10:00:00.000Z", "2026-12|Saúde": "2026-12-06T10:00:00.000Z"},
  };
  const baseline = {events: [], budgets: clone(db.budgets)};
  const meta = {
    "2026-12|Alimentação": {id: "bg1", familyId: "fam-antiga", userId: "outro"},
    "2026-12|Transporte": {id: "bg2", familyId: "fam-atual", userId: "outro"},
    "2026-12|Saúde": {id: "bg3", familyId: "fam-antiga", userId: "u1"},
  };
  const changed = purgeOrphanFamilyRows(["fam-atual"], db, baseline, "u1", meta);
  assert.equal(changed, true);
  // Só o orçamento alheio da família antiga some; o da família atual e o
  // próprio (mesmo com família antiga) ficam.
  assert.deepEqual(db.budgets, {"2026-12": {Transporte: 200, Saúde: 100}});
  assert.equal(db.budgetUpdatedAt["2026-12|Alimentação"], undefined);
  assert.deepEqual(baseline.budgets, {"2026-12": {Transporte: 200, Saúde: 100}});
  // Sem meta, nada muda.
  const db2 = {events: [], cards: [], bills: [], incomes: [], debts: [], budgets: {"2026-12": {Alimentação: 500}}, budgetUpdatedAt: {}};
  assert.equal(purgeOrphanFamilyRows(["fam-atual"], db2, null, "u1"), false);
  assert.equal(db2.budgets["2026-12"].Alimentação, 500);

});

test("purgeOrphanFamilyRows remove só o compartilhado de famílias que saíram", () => {
  const db = {
    events: [
      {id: "e1", familyId: "fam-antiga", ownerId: "outro"},
      {id: "e2", familyId: "fam-antiga", ownerId: "u1"},
      {id: "e3", familyId: "fam-atual", ownerId: "outro"},
      {id: "e4", ownerId: "u1"},
    ],
    cards: [], bills: [], incomes: [],
    debts: [{id: "d1", familyId: "fam-antiga", ownerId: "outro", payments: []}],
  };
  const baseline = {events: clone(db.events), debts: clone(db.debts)};
  const changed = purgeOrphanFamilyRows(["fam-atual"], db, baseline, "u1");
  assert.equal(changed, true);
  assert.deepEqual(db.events.map((x) => x.id), ["e2", "e3", "e4"]);
  assert.deepEqual(db.debts, []);
  assert.deepEqual(baseline.events.map((x) => x.id), ["e2", "e3", "e4"]);
  const unchanged = purgeOrphanFamilyRows(["fam-atual"], db, baseline, "u1");
  assert.equal(unchanged, false);
});
