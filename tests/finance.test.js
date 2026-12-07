/* Testes da lógica financeira pura (finance-core.js).
   Rode com: node --test tests/
   Os valores usam centavos exatos para não depender de arredondamento. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseMoney, formatMoneyInput, addMonths, addDays, clampDay,
  invoiceMonthLabel, invoiceDatesFor, groupCardInvoices, pickCurrentInvoice,
  parseIncomeTitle, incomeTitle, fieldValuesFor, recordIsShared, isViewerBlocked,
  splitInstallments, applyInstallmentEdit, debtPaymentExpenses,
  cashflowMovements, forecastRows, simulateDebtStrategy,
} = require("../finance-core.js");

test("parseMoney entende os formatos usados no Brasil", () => {
  assert.equal(parseMoney("1.234,56"), 1234.56);
  assert.equal(parseMoney("R$ 1.234,56"), 1234.56);
  assert.equal(parseMoney("1234.56"), 1234.56);
  assert.equal(parseMoney("1234,5"), 1234.5);
  assert.equal(parseMoney("1.234.567,89"), 1234567.89);
  assert.equal(parseMoney("0,01"), 0.01);
  assert.equal(parseMoney("10"), 10);
  assert.equal(parseMoney(""), 0);
  assert.equal(parseMoney("abc"), 0);
  assert.equal(parseMoney(null), 0);
  assert.equal(parseMoney(undefined), 0);
});

test("formatMoneyInput formata enquanto digita", () => {
  assert.equal(formatMoneyInput("123456", true), "123.456,00");
  assert.equal(formatMoneyInput("12,3", false), "12,3");
  assert.equal(formatMoneyInput("12,345", false), "12,34");
  assert.equal(formatMoneyInput("12,3", true), "12,30");
  assert.equal(formatMoneyInput("", false), "");
});

test("addMonths e addDays respeitam o fim do mês e a virada do ano", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(addMonths("2026-01-15", 0), "2026-01-15");
  assert.equal(addMonths("2026-08-31", 6), "2027-02-28");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
  assert.equal(addDays("2026-12-25", 7), "2027-01-01");
});

// S-C5: mês vazio (seletor limpo) virava "-01" e addMonths lançava RangeError
// no toISOString(), derrubando o render do financeiro. Entrada inválida
// devolve "" em vez de lançar.
test("addMonths e addDays com data inválida devolvem string vazia sem lançar", () => {
  assert.equal(addMonths("", 1), "");
  assert.equal(addMonths("-01", 0), "");
  assert.equal(addMonths("não-data", 1), "");
  assert.equal(addMonths("2026-13-01", 1), "");
  assert.equal(addMonths(null, 1), "");
  assert.equal(addMonths(undefined, 1), "");
  assert.equal(addDays("", 7), "");
  assert.equal(addDays("não-data", 1), "");
  assert.equal(addDays(null, 1), "");
  // Valores válidos continuam funcionando.
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(addDays("2026-12-25", 7), "2027-01-01");
});

test("clampDay ajusta dias 29/30/31 para o último dia do mês", () => {
  assert.equal(clampDay(2026, 2, 31), 28);
  assert.equal(clampDay(2024, 2, 31), 29);
  assert.equal(clampDay(2026, 1, 31), 31);
  assert.equal(clampDay(2026, 4, 31), 30);
  assert.equal(clampDay(2026, 4, 0), 1);
});

test("invoiceDatesFor: vencimento depois do fechamento fecha no mesmo mês", () => {
  // Exemplo manual do item 1: fecha dia 10, vence dia 20.
  assert.deepEqual(invoiceDatesFor({closing: 10, due: 20}, "2026-12-20"), {closing: "2026-12-10", due: "2026-12-20"});
});

test("invoiceDatesFor: vencimento no dia do fechamento ou antes fecha no mês anterior", () => {
  // Fecha dia 10, vence dia 5: a parcela de 05/12 pertence à fatura que fecha 10/11 e vence 05/12.
  assert.deepEqual(invoiceDatesFor({closing: 10, due: 5}, "2026-12-05"), {closing: "2026-11-10", due: "2026-12-05"});
  // Compra exatamente no dia do fechamento cai na fatura atual (a que vence naquele mês).
  assert.deepEqual(invoiceDatesFor({closing: 5, due: 5}, "2026-12-05"), {closing: "2026-11-05", due: "2026-12-05"});
});

test("invoiceDatesFor: fechamento dia 31 em mês curto usa o último dia", () => {
  // Exemplo manual do item 1: fecha dia 31, vence dia 10; parcela de 10/03.
  assert.deepEqual(invoiceDatesFor({closing: 31, due: 10}, "2026-03-10"), {closing: "2026-02-28", due: "2026-03-10"});
  assert.deepEqual(invoiceDatesFor({closing: 31, due: 31}, "2026-03-31"), {closing: "2026-02-28", due: "2026-03-31"});
  assert.deepEqual(invoiceDatesFor({closing: 30, due: 1}, "2026-03-01"), {closing: "2026-02-28", due: "2026-03-01"});
});

test("invoiceDatesFor: virada de ano e cartões sem fechamento/vencimento", () => {
  assert.deepEqual(invoiceDatesFor({closing: 10, due: 5}, "2027-01-05"), {closing: "2026-12-10", due: "2027-01-05"});
  assert.deepEqual(invoiceDatesFor({closing: 20, due: 10}, "2027-01-10"), {closing: "2026-12-20", due: "2027-01-10"});
  assert.equal(invoiceDatesFor({closing: 0, due: 20}, "2026-12-20"), null);
  assert.equal(invoiceDatesFor({closing: 10}, "2026-12-20"), null);
  assert.equal(invoiceDatesFor({}, "2026-12-20"), null);
  assert.equal(invoiceDatesFor({closing: 10, due: 20}, "20/12/2026"), null);
  assert.equal(invoiceDatesFor({closing: 10, due: 20}, ""), null);
  assert.equal(invoiceMonthLabel("2026-12-10"), "dez/2026");
  assert.equal(invoiceMonthLabel("2027-01-05"), "jan/2027");
});

test("groupCardInvoices agrupa por fatura, ordena e soma totais", () => {
  const card = {id: "c1", closing: 10, due: 20};
  const bills = [
    {id: "b1", cardId: "c1", title: "Compra A", amount: 100, date: "2026-12-20", part: 1, count: 3, paid: true},
    {id: "b2", cardId: "c1", title: "Compra A", amount: 100, date: "2027-01-20", part: 2, count: 3, paid: false},
    {id: "b3", cardId: "c1", title: "Compra B", amount: 50, date: "2026-12-20", part: 1, count: 1, paid: false},
    {id: "b4", cardId: "c1", title: "Compra A", amount: 100, date: "2026-11-20", part: 3, count: 3, paid: false},
    {id: "b9", cardId: "outro", title: "Outro cartão", amount: 999, date: "2026-12-20", part: 1, count: 1, paid: false},
  ];
  const invoices = groupCardInvoices(card, bills);
  assert.equal(invoices.length, 3);
  assert.deepEqual(invoices.map((i) => i.due), ["2026-11-20", "2026-12-20", "2027-01-20"]);
  const dec = invoices[1];
  assert.equal(dec.total, 150);
  assert.equal(dec.paidTotal, 100);
  assert.equal(dec.pendingTotal, 50);
  assert.deepEqual(dec.items.map((i) => i.id), ["b1", "b3"]);
  assert.equal(invoices[0].total, 100);
  assert.equal(invoices[2].total, 100);
  assert.deepEqual(groupCardInvoices({id: "c2"}, bills), []);
  assert.deepEqual(groupCardInvoices({id: "c3", closing: 0, due: 0}, bills), []);
});

test("pickCurrentInvoice escolhe a fatura atual", () => {
  const inv = (due, pendingTotal) => ({due, pendingTotal, closing: "2026-01-01", items: []});
  assert.equal(pickCurrentInvoice([], "2026-12-07"), null);
  const list = [inv("2026-11-20", 0), inv("2026-12-20", 50), inv("2027-01-20", 100)];
  assert.equal(pickCurrentInvoice(list, "2026-12-07"), list[1]);
  assert.equal(pickCurrentInvoice(list, "2026-12-20"), list[1]);
  assert.equal(pickCurrentInvoice(list, "2027-02-01"), list[1]);
  const allPaid = [inv("2026-11-20", 0), inv("2026-12-20", 0)];
  assert.equal(pickCurrentInvoice(allPaid, "2027-02-01"), allPaid[1]);
  const single = [inv("2026-12-20", 0)];
  assert.equal(pickCurrentInvoice(single, "2026-01-01"), single[0]);
});

test("splitInstallments distribui os centavos e a soma é sempre o total", () => {
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(splitInstallments(100, 3), [34, 33, 33]);
  assert.deepEqual(splitInstallments(100, 1), [100]);
  assert.deepEqual(splitInstallments(0, 3), [0, 0, 0]);
  assert.deepEqual(splitInstallments(999, 2), [500, 499]);
  assert.deepEqual(splitInstallments(1, 3), [1, 0, 0]);
  assert.deepEqual(splitInstallments(1000, 0), [1000]);
  const many = splitInstallments(1000, 200);
  assert.equal(many.length, 120);
  assert.equal(many.reduce((a, b) => a + b, 0), 1000);
  for (const [total, count] of [[10001, 7], [12345, 12], [9999, 4], [250, 6]]) {
    const parts = splitInstallments(total, count);
    assert.equal(parts.length, count);
    assert.equal(parts.reduce((a, b) => a + b, 0), total);
    assert.ok(Math.max(...parts) - Math.min(...parts) <= 1, "parcelas diferem em no máximo 1 centavo");
  }
});

test("applyInstallmentEdit altera só a parcela ou ela e as próximas", () => {
  const group = () => ([
    {id: "p1", part: 1, count: 3, amount: 100, date: "2026-12-10", category: "Compras"},
    {id: "p2", part: 2, count: 3, amount: 100, date: "2027-01-10", category: "Compras"},
    {id: "p3", part: 3, count: 3, amount: 100, date: "2027-02-10", category: "Compras"},
  ]);
  let g = group();
  applyInstallmentEdit(g, g[1], "one", 150, "2027-01-15", "Alimentação");
  assert.equal(g[0].amount, 100);
  assert.equal(g[1].amount, 150);
  assert.equal(g[1].date, "2027-01-15");
  assert.equal(g[1].category, "Alimentação");
  assert.equal(g[2].amount, 100);
  assert.equal(g[2].date, "2027-02-10");
  g = group();
  const edited = applyInstallmentEdit(g, g[1], "future", 120, "2027-01-12", "");
  assert.equal(edited.length, 2);
  assert.equal(g[0].amount, 100);
  assert.equal(g[1].amount, 120);
  assert.equal(g[1].date, "2027-01-12");
  assert.equal(g[1].category, "Outros");
  assert.equal(g[2].amount, 120);
  assert.equal(g[2].date, "2027-02-12");
  assert.equal(g[2].category, "Outros");
});

test("applyInstallmentEdit pode trocar o cartão das parcelas", () => {
  const group = () => ([
    {id: "p1", part: 1, count: 2, amount: 50, date: "2026-12-10", category: "Outros", cardId: "c1"},
    {id: "p2", part: 2, count: 2, amount: 50, date: "2027-01-10", category: "Outros", cardId: "c1"},
  ]);
  let g = group();
  const changed = applyInstallmentEdit(g, g[0], "future", 60, "2026-12-15", "Compras", "c2");
  assert.equal(changed.length, 2);
  assert.equal(g[0].cardId, "c2");
  assert.equal(g[1].cardId, "c2");
  assert.equal(g[1].date, "2027-01-15");
  // Sem cardId, o vínculo não muda.
  g = group();
  applyInstallmentEdit(g, g[0], "one", 70, "2026-12-15", "Compras");
  assert.equal(g[0].cardId, "c1");
  assert.equal(g[0].amount, 70);
  // "" desvincula a parcela do cartão.
  applyInstallmentEdit(g, g[1], "one", 50, "2027-01-15", "Compras", "");
  assert.equal(g[1].cardId, "");
});

test("addMonths e addDays rejeitam entrada inválida sem lançar", () => {
  // Resolução do merge (#14 S-C5 vence): addMonths inválido devolve "" (e não
  // o próprio texto), igual ao addDays — o teste S-C5 já em main afirma "".
  assert.equal(addMonths("não-data", 1), "");
  assert.equal(addMonths("", 1), "");
  assert.equal(addMonths("2026/12/01", 1), "");
  assert.equal(addMonths("2026-13-40", 1), "");
  assert.equal(addDays("não-data", 7), "");
  assert.equal(addDays("", 7), "");
  assert.equal(addDays("2026/12/01", 7), "");
  assert.equal(addDays("2026-13-40", 1), "");
});

test("debtPaymentExpenses evita duplicar o pagamento no fluxo de caixa", () => {
  const debts = [{title: "Empréstimo", payments: [
    {id: "a", amount: 200, date: "2026-12-10", includeInFinance: true},
    {id: "b", amount: 150, date: "2026-12-10"},
    {id: "c", amount: 300, date: "2026-12-15"},
    {id: "d", amount: 400, date: "2026-12-20", includeInFinance: false},
    {id: "e", amount: 500, date: "2027-01-05"},
  ]}];
  const bills = [{date: "2026-12-10", amount: 150}];
  const out = debtPaymentExpenses("2026-12", debts, bills);
  assert.deepEqual(out.map((x) => x.id), ["a", "c"]);
  assert.equal(out[0].title, "Pagamento de Empréstimo");
  assert.equal(out[0].kind, "debtPayment");
  assert.equal(out[0].paid, true);
});

test("cashflowMovements ordena por data e acumula só o realizado", () => {
  const incomes = [{date: "2026-12-05", title: "Salário", amount: 1000}];
  const expenses = [
    {date: "2026-12-03", title: "Aluguel", amount: 200, paid: true},
    {date: "2026-12-10", title: "Internet", amount: 500, paid: false},
    {date: "2026-12-05", title: "Mercado", amount: 100, paid: true},
  ];
  const rows = cashflowMovements(incomes, expenses);
  assert.deepEqual(rows.map((x) => x.date), ["2026-12-03", "2026-12-05", "2026-12-05", "2026-12-10"]);
  assert.deepEqual(rows.map((x) => x.running), [-200, 800, 700, 700]);
  assert.equal(rows[3].paid, false);
  assert.deepEqual(cashflowMovements([], []), []);
});

test("forecastRows prevê 6 meses com receitas, contas e pagamentos de dívida", () => {
  const db = {
    incomes: [
      {date: "2026-12-05", amount: 3000},
      {date: "2027-01-05", amount: 3000},
    ],
    bills: [
      {date: "2026-12-10", amount: 500, paid: false},
      {date: "2026-12-15", amount: 200, paid: true},
      {date: "2027-02-10", amount: 700, paid: false},
    ],
    debts: [{title: "Empréstimo", payments: [{id: "p1", amount: 100, date: "2026-12-20", includeInFinance: true}]}],
  };
  const rows = forecastRows(db, "2026-12");
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((r) => r.month), ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
  assert.deepEqual(
    [rows[0].income, rows[0].billExpense, rows[0].debtExpense, rows[0].balance, rows[0].count],
    [3000, 500, 100, 2400, 2],
  );
  assert.equal(rows[1].income, 3000);
  assert.equal(rows[1].expense, 0);
  assert.equal(rows[2].expense, 700);
  assert.equal(rows[2].balance, -700);
  const nov = forecastRows(db, "2026-11");
  assert.deepEqual(nov.map((r) => r.month), ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"]);
});

// S-C5: mês vazio ou inválido não gera previsão (antes, forecastRows(db, "")
// chamava addMonths("-01") e lançava RangeError, derrubando o financeiro).
test("forecastRows com mês vazio ou inválido devolve lista vazia sem lançar", () => {
  const db = {incomes: [], bills: [], debts: []};
  assert.deepEqual(forecastRows(db, ""), []);
  assert.deepEqual(forecastRows(db, null), []);
  assert.deepEqual(forecastRows(db, undefined), []);
  assert.deepEqual(forecastRows(db, "2026-13"), []);
  assert.deepEqual(forecastRows(db, "dezembro"), []);
  // Mês válido continua gerando as 6 linhas.
  const valid = forecastRows(db, "2026-12");
  assert.equal(valid.length, 6);
  assert.equal(valid[0].month, "2026-12");
});

test("parseIncomeTitle e incomeTitle fazem ida e volta", () => {
  assert.deepEqual(parseIncomeTitle("Salário · dia 05"), {kind: "salary_05", detail: ""});
  assert.deepEqual(parseIncomeTitle("Salário · dia 05 · Empresa X"), {kind: "salary_05", detail: "Empresa X"});
  assert.deepEqual(parseIncomeTitle("Salário · dia 20"), {kind: "salary_20", detail: ""});
  assert.deepEqual(parseIncomeTitle("Outros recebimentos · Freela"), {kind: "other", detail: "Freela"});
  // Título antigo sem prefixo conhecido: tipo "legacy", volta exatamente igual.
  assert.deepEqual(parseIncomeTitle("Título qualquer"), {kind: "legacy", detail: "Título qualquer"});
  assert.deepEqual(parseIncomeTitle("Salário"), {kind: "legacy", detail: "Salário"});
  assert.equal(incomeTitle("legacy", "Salário"), "Salário");
  assert.equal(incomeTitle("legacy", "Título qualquer"), "Título qualquer");
  assert.equal(incomeTitle("salary_20", ""), "Salário · dia 20");
  assert.equal(incomeTitle("other", "Freela"), "Outros recebimentos · Freela");
  assert.equal(incomeTitle("salary_05", "Empresa X"), "Salário · dia 05 · Empresa X");
  assert.equal(incomeTitle("desconhecido", "X"), "Outros recebimentos · X");
});

test("fieldValuesFor devolve os valores iniciais de edição por tipo", () => {
  assert.deepEqual(fieldValuesFor("event", {title: "Reunião", date: "2026-12-10", time: "09:00"}), {title: "Reunião", date: "2026-12-10", time: "09:00"});
  assert.deepEqual(fieldValuesFor("card", {title: "Nubank", limit: 5000, closing: 10, due: 20}), {title: "Nubank", limit: 5000, closing: 10, due: 20});
  assert.deepEqual(fieldValuesFor("income", {title: "Salário · dia 05 · Empresa", amount: 3000, date: "2026-12-05"}), {incomeKind: "salary_05", title: "Empresa", amount: 3000, date: "2026-12-05"});
  assert.deepEqual(fieldValuesFor("income", {title: "Salário", amount: 1500, date: "2026-12-05"}), {incomeKind: "legacy", title: "Salário", amount: 1500, date: "2026-12-05"});
  assert.deepEqual(fieldValuesFor("bill", {}), {});
});

test("somente leitura bloqueia só registros compartilhados", () => {
  const viewer = {role: "viewer"};
  const editor = {role: "member"};
  const admin = {role: "admin"};
  assert.equal(isViewerBlocked({familyId: "f1"}, viewer), true);
  assert.equal(isViewerBlocked({familyId: "f1"}, editor), false);
  assert.equal(isViewerBlocked({familyId: "f1"}, admin), false);
  assert.equal(isViewerBlocked({}, viewer), false);
  assert.equal(isViewerBlocked({isPrivate: true}, viewer), false);
  assert.equal(isViewerBlocked({familyId: "f1"}, null), false);
  assert.equal(isViewerBlocked(null, viewer), false);
  assert.equal(recordIsShared({familyId: "f1"}), true);
  assert.equal(recordIsShared({}), false);
  assert.equal(recordIsShared(null), false);
});

test("simulateDebtStrategy: uma dívida sem juros quita em parcelas iguais", () => {
  const sim = simulateDebtStrategy([{id: "a", title: "Cartão", balance: 1000, minimum: 100, interest: 0, type: "negotiable"}], 300, "snowball");
  assert.equal(sim.success, true);
  assert.equal(sim.months, 4);
  assert.equal(sim.interest, 0);
  assert.equal(sim.paid, 1000);
  assert.deepEqual(sim.payoffs, [{title: "Cartão", month: 4}]);
  assert.equal(sim.schedule.length, 4);
  assert.equal(sim.schedule[0].payment, 300);
  assert.equal(sim.schedule[3].payment, 100);
});

test("simulateDebtStrategy: avalanche paga menos juros que bola de neve", () => {
  const debts = [
    {id: "a", title: "Menor saldo, juros baixos", balance: 500, minimum: 50, interest: 1, type: "negotiable"},
    {id: "b", title: "Maior saldo, juros altos", balance: 1000, minimum: 50, interest: 10, type: "negotiable"},
  ];
  const snow = simulateDebtStrategy(debts, 400, "snowball");
  const ava = simulateDebtStrategy(debts, 400, "avalanche");
  assert.equal(snow.success, true);
  assert.equal(ava.success, true);
  assert.ok(ava.interest < snow.interest, `avalanche (${ava.interest}) deveria custar menos juros que bola de neve (${snow.interest})`);
  assert.equal(snow.payoffs.find((p) => p.title.startsWith("Menor")).month, 2);
  assert.ok(ava.payoffs.find((p) => p.title.startsWith("Maior")).month < snow.payoffs.find((p) => p.title.startsWith("Maior")).month);
});

test("simulateDebtStrategy: obrigações prioritárias vão primeiro", () => {
  const debts = [
    {id: "a", title: "Negociável pequena", balance: 100, minimum: 10, interest: 0, type: "negotiable"},
    {id: "b", title: "Obrigação prioritária", balance: 1000, minimum: 100, interest: 0, type: "mandatory"},
  ];
  const sim = simulateDebtStrategy(debts, 200, "snowball");
  assert.equal(sim.success, true);
  // A prioritária recebe o extra mesmo com saldo maior.
  assert.equal(sim.schedule[0].details.find((d) => d.id === "b").payment, 190);
  assert.equal(sim.schedule[0].details.find((d) => d.id === "a").payment, 10);
});

test("simulateDebtStrategy: falha quando o orçamento não cobre os mínimos ou os juros", () => {
  assert.deepEqual(simulateDebtStrategy([], 100, "snowball"), {months: 0, interest: 0, paid: 0, success: true, schedule: [], payoffs: []});
  const noBudget = simulateDebtStrategy([{id: "a", title: "D", balance: 100, minimum: 10, interest: 0, type: "negotiable"}], 0, "snowball");
  assert.equal(noBudget.success, false);
  const minTooHigh = simulateDebtStrategy([{id: "a", title: "D", balance: 1000, minimum: 500, interest: 0, type: "negotiable"}], 300, "snowball");
  assert.equal(minTooHigh.success, false);
  assert.match(minTooHigh.reason, /mínim/);
  const interestTrap = simulateDebtStrategy([{id: "a", title: "D", balance: 10000, minimum: 100, interest: 20, type: "negotiable"}], 300, "snowball");
  assert.equal(interestTrap.success, false);
});
