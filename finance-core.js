/* Agenda Inteligente — lógica financeira pura (sem DOM, sem rede).
   Este arquivo é um script clássico carregado antes de app.js: as funções
   declaradas aqui são globais no navegador. Os testes em Node importam as
   mesmas funções pelo bloco de exportação no fim do arquivo. Nada aqui lê
   localStorage, document ou window. */
function parseMoney(value){let raw=String(value??"").trim().replace(/R\$/gi,"").replace(/\s/g,"");if(!raw)return 0;const comma=raw.lastIndexOf(","),dot=raw.lastIndexOf(".");if(comma>=0){raw=raw.replace(/\./g,"").replace(",",".");}else if(dot>=0){const decimals=raw.length-dot-1;if(decimals===1||decimals===2)raw=raw.slice(0,dot).replace(/\./g,"")+"."+raw.slice(dot+1);else raw=raw.replace(/\./g,"");}const number=Number(raw);return Number.isFinite(number)?Math.round(number*100)/100:0;}
function formatMoneyInput(value,complete=false){let raw=String(value??"").replace(/[^0-9,]/g,"");const hasComma=raw.includes(",");const parts=raw.split(",");let integer=(parts[0]||"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");integer=integer.replace(/\B(?=(\d{3})+(?!\d))/g,".");let decimals=(parts[1]||"").replace(/\D/g,"").slice(0,2);if(complete&&!hasComma)decimals="00";if(complete&&hasComma)decimals=decimals.padEnd(2,"0");return integer+(hasComma||complete?","+decimals:"");}
/* S-C5: entradas inválidas (ex.: mês vazio "" -> "-01") devolvem "" em vez de
   lançar RangeError no toISOString() de uma data inválida. */
function addMonths(s,n){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(s||"")))return "";let d=new Date(s+"T12:00:00");if(Number.isNaN(d.getTime()))return "";const day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+n);d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));return d.toISOString().slice(0,10);}
function addDays(dateString,days){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString||"")))return "";
 const d=new Date(dateString+"T12:00:00");if(Number.isNaN(d.getTime()))return "";d.setDate(d.getDate()+days);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
// Faturas do cartão: cada parcela pertence à fatura cujo vencimento cai no mesmo mês
// da data de vencimento da parcela. O fechamento é o dia "closing" do cartão e o
// vencimento da fatura é o dia "due": se o vencimento é depois do fechamento, a fatura
// fecha e vence no mesmo mês; se o vencimento é no dia do fechamento ou antes, a fatura
// fecha no mês anterior e vence no mês da parcela. Dias 29/30/31 são ajustados para o
// último dia do mês quando o mês é mais curto. Sem fechamento/vencimento cadastrado,
// a parcela não é alocada a nenhuma fatura (comportamento antigo é mantido).
function clampDay(year,month,day){return Math.max(1,Math.min(day,new Date(year,month,0).getDate()));}
function invoiceMonthLabel(dateString){const months=["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];return months[Number(String(dateString||"").slice(5,7))-1]+"/"+String(dateString||"").slice(0,4);}
function invoiceDatesFor(card,dueDate){
 const closing=Number(card&&card.closing),dueDay=Number(card&&card.due);
 if(!closing||!dueDay||!/^\d{4}-\d{2}-\d{2}$/.test(String(dueDate||"")))return null;
 const year=Number(dueDate.slice(0,4)),month=Number(dueDate.slice(5,7));
 let closeYear=year,closeMonth=month;
 if(dueDay<=closing){closeMonth--;if(closeMonth<1){closeMonth=12;closeYear--;}}
 const closeDay=clampDay(closeYear,closeMonth,closing);
 const closingDate=closeYear+"-"+String(closeMonth).padStart(2,"0")+"-"+String(closeDay).padStart(2,"0");
 let dueYear=closeYear,dueMonth=closeMonth;
 if(dueDay<=closing){dueMonth++;if(dueMonth>12){dueMonth=1;dueYear++;}}
 const dueDayClamped=clampDay(dueYear,dueMonth,dueDay);
 return {closing:closingDate,due:dueYear+"-"+String(dueMonth).padStart(2,"0")+"-"+String(dueDayClamped).padStart(2,"0")};
}
function groupCardInvoices(card,bills){
 const map=new Map();
 bills.filter(x=>x.cardId===card.id).forEach(bill=>{
  const dates=invoiceDatesFor(card,bill.date);if(!dates)return;
  if(!map.has(dates.closing))map.set(dates.closing,{closing:dates.closing,due:dates.due,items:[]});
  map.get(dates.closing).items.push(bill);
 });
 const invoices=[...map.values()].sort((a,b)=>a.due.localeCompare(b.due)||a.closing.localeCompare(b.closing));
 invoices.forEach(inv=>{
  inv.items.sort((a,b)=>(a.date||"").localeCompare(b.date||"")||(Number(a.part)||0)-(Number(b.part)||0));
  inv.total=inv.items.reduce((n,x)=>n+(Number(x.amount)||0),0);
  inv.paidTotal=inv.items.filter(x=>x.paid).reduce((n,x)=>n+(Number(x.amount)||0),0);
  inv.pendingTotal=Math.round((inv.total-inv.paidTotal)*100)/100;
 });
 return invoices;
}
function pickCurrentInvoice(invoices,today){
 if(!invoices.length)return null;
 return invoices.find(inv=>inv.due>=today||inv.pendingTotal>0)||invoices[invoices.length-1];
}
/* Receitas guardam o tipo no próprio título ("Salário · dia 05 · detalhe").
   Na edição, o tipo e a identificação são recuperados do título. Títulos
   antigos sem prefixo conhecido ficam com o tipo "legacy" e voltam
   exatamente como estavam — sem ganhar o prefixo "Outros recebimentos". */
function parseIncomeTitle(title){
 const t=String(title||"");
 const prefixes={salary_05:"Salário · dia 05",salary_20:"Salário · dia 20",other:"Outros recebimentos"};
 for(const kind of Object.keys(prefixes)){
  const prefix=prefixes[kind];
  if(t===prefix)return {kind,detail:""};
  if(t.startsWith(prefix+" · "))return {kind,detail:t.slice(prefix.length+3)};
 }
 return {kind:"legacy",detail:t};
}
function incomeTitle(kind,detail){
 const d=String(detail||"").trim();
 if(kind==="legacy")return d;
 const labels={salary_05:"Salário · dia 05",salary_20:"Salário · dia 20",other:"Outros recebimentos"};
 const prefix=labels[kind]||"Outros recebimentos";
 return d?prefix+" · "+d:prefix;
}
/* Valores iniciais do formulário de edição, por tipo. */
function fieldValuesFor(type,rec){
 if(type==="event")return {title:rec.title||"",date:rec.date||"",time:rec.time||""};
 if(type==="card")return {title:rec.title||"",limit:Number(rec.limit)||0,closing:rec.closing||"",due:rec.due||""};
 if(type==="income"){const parsed=parseIncomeTitle(rec.title);return {incomeKind:parsed.kind,title:parsed.detail,amount:Number(rec.amount)||0,date:rec.date||""};}
 return {};
}
/* Família: um registro é compartilhado quando tem familyId; o papel "viewer"
   (somente leitura) bloqueia alterações apenas em registros compartilhados. */
function recordIsShared(rec){return !!(rec&&rec.familyId);}
function isViewerBlocked(rec,access){return !!(access&&access.role==="viewer"&&rec&&rec.familyId);}
/* Parcelamento: divide o total em centavos; o resto (centavos que não dividem
   exatamente) vai para as primeiras parcelas. A soma dos valores é sempre o
   total informado. O número de parcelas é limitado a 1..120. */
function splitInstallments(totalCents,count){
 count=Math.max(1,Math.min(120,Math.floor(Number(count)||1)));
 totalCents=Math.max(0,Math.round(Number(totalCents)||0));
 const base=Math.floor(totalCents/count),remainder=totalCents-base*count;
 return Array.from({length:count},(_,i)=>base+(i<remainder?1:0));
}
/* Edição de parcela: altera o valor, a categoria, a data e o cartão da
   parcela escolhida ou dela e das próximas, mantendo o intervalo mensal.
   cardId é opcional: quando informado (inclusive "" para desvincular), é
   aplicado às parcelas alteradas. Altera os itens do grupo no lugar e
   devolve os itens alterados. */
function applyInstallmentEdit(group,current,scope,amount,date,category,cardId){
 const currentPart=Number(current.part)||1;
 const targets=scope==="future"?group.filter(x=>(Number(x.part)||1)>=currentPart):[current];
 targets.forEach(item=>{
  item.amount=amount;item.category=category||"Outros";
  if(cardId!==undefined)item.cardId=cardId;
  const offset=(Number(item.part)||1)-currentPart;
  item.date=scope==="future"?addMonths(date,offset):date;
 });
 return targets;
}
/* Pagamentos de dívida que entram no fluxo de caixa do mês: pagamentos com
   includeInFinance marcado entram sempre; os demais entram só quando não há
   uma despesa de mesmo valor e data (para não somar o mesmo pagamento duas
   vezes). Pagamentos com includeInFinance === false nunca entram. */
function debtPaymentExpenses(month,debts,bills){
 return (debts||[]).flatMap(debt=>(Array.isArray(debt.payments)?debt.payments:[])
  .filter(payment=>{
   if(!String(payment.date||"").startsWith(month)||payment.includeInFinance===false)return false;
   if(payment.includeInFinance===true)return true;
   const cents=Math.round((Number(payment.amount)||0)*100);
   return !(bills||[]).some(bill=>String(bill.date||"")===String(payment.date||"")&&Math.round((Number(bill.amount)||0)*100)===cents);
  })
  .map(payment=>({id:payment.id,title:"Pagamento de "+debt.title,amount:Number(payment.amount)||0,date:payment.date,paid:true,category:"Contas e serviços",kind:"debtPayment",note:payment.note||""})));
}
/* Fluxo de caixa do mês: movimentações ordenadas por data com o saldo
   realizado acumulado. Receitas somam; despesas pagas subtraem; despesas
   previstas (pendentes) não alteram o saldo realizado. */
function cashflowMovements(incomes,expenses){
 const movements=[...(incomes||[]).map(x=>({date:x.date,title:x.title,amount:Number(x.amount)||0,income:true,paid:true})),...(expenses||[]).map(x=>({date:x.date,title:x.title,amount:Number(x.amount)||0,income:false,paid:!!x.paid}))].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 let running=0;
 movements.forEach(x=>{running+=x.income?x.amount:(x.paid?-x.amount:0);x.running=Math.round(running*100)/100;});
 return movements;
}
/* Previsão de 6 meses a partir do mês selecionado: receitas cadastradas menos
   contas pendentes e pagamentos de dívida registrados em cada mês. */
function forecastRows(db,selectedMonth){
 /* S-C5: mês vazio ou inválido (ex.: seletor limpo) não gera previsão:
    sem a guarda, addMonths("-01") lançava RangeError e derrubava o render. */
 if(!/^\d{4}-\d{2}$/.test(String(selectedMonth||"")))return [];
 const baseDate=selectedMonth+"-01";
 if(!addMonths(baseDate,0))return [];
 return Array.from({length:6},(_,index)=>{
  const monthKey=addMonths(baseDate,index).slice(0,7);
  const futureIncome=(db.incomes||[]).filter(x=>String(x.date||"").startsWith(monthKey)).reduce((sum,x)=>sum+(Number(x.amount)||0),0);
  const futureBills=(db.bills||[]).filter(x=>String(x.date||"").startsWith(monthKey)&&!x.paid);
  const debtPayments=debtPaymentExpenses(monthKey,db.debts||[],db.bills||[]);
  const billExpense=futureBills.reduce((sum,x)=>sum+(Number(x.amount)||0),0);
  const debtExpense=debtPayments.reduce((sum,x)=>sum+(Number(x.amount)||0),0);
  const futureExpense=billExpense+debtExpense;
  return {month:monthKey,income:futureIncome,expense:futureExpense,billExpense,debtExpense,balance:futureIncome-futureExpense,count:futureBills.length+debtPayments.length,debtCount:debtPayments.length};
 });
}
function simulateDebtStrategy(items,monthlyBudget,method){
 const rows=items.map(x=>({id:x.id,title:x.title,balance:Math.round(Math.max(0,Number(x.balance)||0)*100),minimum:Math.round(Math.max(0,Number(x.minimum)||0)*100),rate:Math.max(0,Number(x.interest)||0)/100,priority:(x.type==="mandatory"||x.type==="essential")?0:1,payoffMonth:null}));
 if(!rows.length)return {months:0,interest:0,paid:0,success:true,schedule:[],payoffs:[]};
 const budget=Math.round(Math.max(0,monthlyBudget)*100);
 if(budget<=0)return {success:false,reason:"Informe um valor disponível para quitar dívidas."};
 let interest=0,paid=0;const schedule=[];
 for(let month=1;month<=360;month++){
  const active=rows.filter(x=>x.balance>0);
  if(!active.length)return {success:true,months:month-1,interest:interest/100,paid:paid/100,schedule,payoffs:rows.filter(x=>x.payoffMonth).map(x=>({title:x.title,month:x.payoffMonth}))};
  let interestThisMonth=0;const interestById=new Map();
  for(const x of active){const charge=Math.round(x.balance*x.rate);x.balance+=charge;interest+=charge;interestThisMonth+=charge;interestById.set(x.id,charge);}
  let remaining=budget;
  const minimumTotal=active.reduce((sum,x)=>sum+Math.min(x.balance,x.minimum),0);
  if(minimumTotal>budget)return {success:false,reason:"O valor disponível não cobre as parcelas mínimas das dívidas negociáveis. Negocie os pagamentos mínimos antes de simular."};
  const monthRows=active.map(x=>({id:x.id,title:x.title,interest:0,payment:0,closing:0}));
  const detailById=new Map(monthRows.map(x=>[x.id,x]));
  for(const x of active){const charge=interestById.get(x.id)||0;const d=detailById.get(x.id);d.interest=charge/100;const amount=Math.min(x.balance,x.minimum);x.balance-=amount;remaining-=amount;paid+=amount;d.payment+=amount/100;}
  const sorted=rows.filter(x=>x.balance>0).sort((a,b)=>a.priority-b.priority||(method==="avalanche"?(b.rate-a.rate||a.balance-b.balance):(a.balance-b.balance||b.rate-a.rate)));
  for(const x of sorted){if(remaining<=0)break;const amount=Math.min(remaining,x.balance);x.balance-=amount;remaining-=amount;paid+=amount;detailById.get(x.id).payment+=amount/100;}
  for(const x of rows){const d=detailById.get(x.id);if(!d)continue;d.closing=x.balance/100;if(x.balance<=0&&!x.payoffMonth)x.payoffMonth=month;}
  const monthPaid=monthRows.reduce((sum,x)=>sum+Math.round(x.payment*100),0);
  schedule.push({month,interest:interestThisMonth/100,payment:monthPaid/100,balance:rows.reduce((sum,x)=>sum+x.balance,0)/100,details:monthRows});
  if(rows.every(x=>x.balance<=0))return {success:true,months:month,interest:interest/100,paid:paid/100,schedule,payoffs:rows.filter(x=>x.payoffMonth).map(x=>({title:x.title,month:x.payoffMonth}))};
  if(budget<=interestThisMonth)return {success:false,reason:"Com este orçamento, os juros podem impedir a quitação. Considere negociar taxas menores.",schedule};
 }
 return {success:false,reason:"Não foi possível projetar a quitação em até 30 anos. Reveja juros e orçamento.",schedule};
}
/* Exportação para os testes em Node. No navegador (script clássico) `module`
   não existe e este bloco não faz nada; as funções já são globais. */
if(typeof module!=="undefined"&&module.exports){module.exports={parseMoney,formatMoneyInput,addMonths,addDays,clampDay,invoiceMonthLabel,invoiceDatesFor,groupCardInvoices,pickCurrentInvoice,parseIncomeTitle,incomeTitle,fieldValuesFor,recordIsShared,isViewerBlocked,splitInstallments,applyInstallmentEdit,debtPaymentExpenses,cashflowMovements,forecastRows,simulateDebtStrategy};}
