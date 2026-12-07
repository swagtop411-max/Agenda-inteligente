/* Agenda Inteligente — lógica de sincronização e família pura (sem DOM, sem rede).
   Este arquivo é um script clássico carregado antes de cloud.js e family.js:
   as funções declaradas aqui são globais no navegador. Os testes em Node
   importam as mesmas funções pelo bloco de exportação no fim do arquivo.
   As funções recebem o banco (db), a sessão (userId) e o papel na família
   como argumentos — nada aqui lê localStorage, document ou window. */
function recordSignature(x){const copy={...(x||{})};delete copy.updatedAt;return JSON.stringify(copy);}
function stamp(x){return Date.parse(x?.updatedAt||"1970-01-01T00:00:00.000Z")||0;}
function brl(n){return "R$ "+Number(n||0).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});}
function summarizeRecord(table,row){
 if(!row)return "—";
 const title=String(row.title||"");
 if(table==="bills")return title+" · "+brl(row.amount)+" · vence "+(row.date||"—")+" · "+(row.paid?"pago":"pendente");
 if(table==="debts")return title+" · saldo "+brl(row.balance);
 if(table==="debt_payments")return brl(row.amount)+" · "+(row.date||"—")+(row._debtTitle?" · "+row._debtTitle:"");
 if(table==="incomes")return title+" · "+brl(row.amount)+" · "+(row.date||"—");
 if(table==="cards")return title+" · limite "+brl(row.limit);
 return title+" · "+(row.date||"");
}
/* Mesclagem por versão: vence o updated_at mais recente; empate vence a nuvem.
   Quando o conteúdo é igual, fica a versão da nuvem — o servidor é a
   autoridade do carimbo de tempo e o aparelho adota o valor dele, o que
   elimina a deriva do relógio do aparelho nas próximas sincronizações. */
function mergeVersioned(local,remote){
 const map=new Map((remote||[]).map(x=>[String(x.id),x]));
 (local||[]).forEach(x=>{const old=map.get(String(x.id));if(!old||(recordSignature(x)!==recordSignature(old)&&stamp(x)>stamp(old)))map.set(String(x.id),x);});
 return [...map.values()];
}
/* Conflitos: quando o mesmo registro muda nos dois lados desde a última
   sincronização, a versão descartada fica registrada aqui (só neste aparelho)
   para conferência — ela pode ser recuperada de um backup JSON anterior.
   Não há mesclagem por campo: os campos de um registro são interdependentes
   (ex.: valor e "pago" de uma parcela) e mesclar campo a campo poderia deixar
   o registro inconsistente. */
function detectConflicts(baseline,localDb,cloudDb){
 const conflicts=[];
 if(!baseline)return conflicts;
 const check=(table,baseList,localList,remoteList)=>{
  const base=new Map((baseList||[]).map(x=>[String(x.id),x]));
  const local=new Map((localList||[]).map(x=>[String(x.id),x]));
  const remote=new Map((remoteList||[]).map(x=>[String(x.id),x]));
  /* O título da dívida só serve para exibir o pagamento; não entra na
     comparação, senão renomear a dívida marcaria os pagamentos como conflito. */
  const sig=x=>{const c={...x};delete c._debtTitle;return recordSignature(c);};
  base.forEach((b,id)=>{
   const l=local.get(id),r=remote.get(id);
   if(!l||!r)return;
   if(sig(l)===sig(b)||sig(r)===sig(b))return;
   if(sig(l)===sig(r))return;
   const remoteWins=stamp(r)>=stamp(l);
   conflicts.push({table,recordId:id,title:summarizeRecord(table,r),at:new Date().toISOString(),winner:remoteWins?"remote":"local",local:{summary:summarizeRecord(table,l),updatedAt:l.updatedAt||null},remote:{summary:summarizeRecord(table,r),updatedAt:r.updatedAt||null}});
  });
 };
 ["events","cards","bills","incomes"].forEach(t=>check(t,baseline[t],localDb[t],cloudDb[t]));
 const withoutPayments=list=>(list||[]).map(d=>{const c={...d};delete c.payments;return c;});
 check("debts",withoutPayments(baseline.debts),withoutPayments(localDb.debts),withoutPayments(cloudDb.debts));
 const flatPayments=list=>(list||[]).flatMap(d=>(d.payments||[]).map(p=>({...p,_debtTitle:d.title})));
 check("debt_payments",flatPayments(baseline.debts),flatPayments(localDb.debts),flatPayments(cloudDb.debts));
 return conflicts;
}
/* Deduplicação do histórico de conflitos: um mesmo conflito (mesma tabela,
   registro e carimbos) só entra uma vez. Devolve as linhas (no máximo 20, as
   mais recentes primeiro) e quantas foram acrescentadas. */
function recordConflictsInto(existingRows,list){
 const rows=Array.isArray(existingRows)?[...existingRows]:[];
 let added=0;
 (list||[]).forEach(c=>{
  const key=[c.table,c.recordId,c.local?.updatedAt||"",c.remote?.updatedAt||""].join("|");
  if(rows.some(x=>x.key===key))return;
  rows.unshift({...c,key});added++;
 });
 return {rows:rows.slice(0,20),added};
}
/* Orçamentos: carimbo local por mês/categoria, guardado junto aos dados. */
function budgetKey(month,category){return month+"|"+category;}
function setBudgetStamp(db,month,category,iso){
 if(!iso)return;
 if(!db.budgetUpdatedAt||typeof db.budgetUpdatedAt!=="object")db.budgetUpdatedAt={};
 db.budgetUpdatedAt[budgetKey(month,category)]=iso;
}
function budgetStamp(db,month,category){
 return Date.parse((db.budgetUpdatedAt||{})[budgetKey(month,category)]||"1970-01-01T00:00:00.000Z")||0;
}
/* Mesclagem de orçamentos: o valor local só vence quando mudou desde a última
   sincronização e é mais novo que o remoto. Conteúdo igual adota o carimbo do
   servidor. Conflitos seguem a mesma regra dos demais registros.
   Lápides (5º argumento, opcional): uma chave com lápide foi excluída — se a
   nuvem não a tem mais, a cópia local some; se a nuvem ainda a tem (exclusão
   barrada pelo RLS), ela não ressuscita no aparelho. */
function mergeBudgets(cloudBudgets,cloudMeta,baselineBudgets,db,tombstones){
 const base=baselineBudgets||{};
 const dead=new Set((tombstones||[]).filter(x=>x.table_name==="budgets").map(x=>"budgets|"+x.record_id));
 const keys=new Set();
 Object.entries(db.budgets||{}).forEach(([m,cats])=>Object.keys(cats||{}).forEach(k=>keys.add(m+"|"+k)));
 Object.entries(cloudBudgets||{}).forEach(([m,cats])=>Object.keys(cats||{}).forEach(k=>keys.add(m+"|"+k)));
 const conflicts=[];
 keys.forEach(key=>{
  const [month,category]=key.split("|");
  const localAmt=db.budgets?.[month]?.[category];
  const remoteAmt=cloudBudgets?.[month]?.[category];
  if(remoteAmt===undefined){
   /* Sem valor remoto: chave só local é mantida — salvo quando há lápide, ou
      seja, a exclusão já foi registrada e a cópia local precisa sumir. */
   if(dead.has("budgets|"+key)){
    if(db.budgets?.[month]){delete db.budgets[month][category];if(!Object.keys(db.budgets[month]).length)delete db.budgets[month];}
    if(db.budgetUpdatedAt)delete db.budgetUpdatedAt[key];
   }
   return;
  }
  if(localAmt===undefined){
   /* Chave só na nuvem é adotada — salvo quando há lápide: a exclusão de
      outro aparelho (ou deste) não pode ressuscitar o orçamento. */
   if(dead.has("budgets|"+key))return;
   (db.budgets[month]||(db.budgets[month]={}))[category]=remoteAmt;
   setBudgetStamp(db,month,category,cloudMeta?.[key]?.updatedAt||null);
   return;
  }
  if(Number(localAmt)===Number(remoteAmt)){
   setBudgetStamp(db,month,category,cloudMeta?.[key]?.updatedAt||null);
   return;
  }
  const localChanged=Number(localAmt)!==Number(base?.[month]?.[category]);
  const remoteChanged=Number(remoteAmt)!==Number(base?.[month]?.[category]);
  if(!localChanged&&remoteChanged){
   db.budgets[month][category]=remoteAmt;
   setBudgetStamp(db,month,category,cloudMeta?.[key]?.updatedAt||null);
  }else if(localChanged&&remoteChanged){
   const remoteStamp=Date.parse(cloudMeta?.[key]?.updatedAt||"1970-01-01T00:00:00.000Z")||0;
   const localStamp=budgetStamp(db,month,category);
   const remoteWins=remoteStamp>=localStamp;
   conflicts.push({table:"budgets",recordId:key,title:category+" · "+month,at:new Date().toISOString(),winner:remoteWins?"remote":"local",local:{summary:brl(localAmt),updatedAt:localStamp?new Date(localStamp).toISOString():null},remote:{summary:brl(remoteAmt),updatedAt:remoteStamp?new Date(remoteStamp).toISOString():null}});
   if(remoteWins){db.budgets[month][category]=remoteAmt;setBudgetStamp(db,month,category,cloudMeta?.[key]?.updatedAt||null);}
  }
 });
 return conflicts;
}
function applyTombstones(rows,db){
 const dead=new Map(rows.map(x=>[x.table_name+"|"+x.record_id,x.deleted_at]));
 ["events","cards","bills","incomes"].forEach(t=>{db[t]=db[t].filter(x=>!dead.has(t+"|"+String(x.id)));});
 db.debts=db.debts.filter(d=>!dead.has("debts|"+String(d.id))).map(d=>({...d,payments:(d.payments||[]).filter(p=>!dead.has("debt_payments|"+String(p.id)))}));
 /* Orçamentos: a lápide guarda "mês|categoria" no record_id. */
 dead.forEach((v,k)=>{
  if(!k.startsWith("budgets|"))return;
  const key=k.slice("budgets|".length),[month,category]=key.split("|");
  if(db.budgets&&db.budgets[month]){delete db.budgets[month][category];if(!Object.keys(db.budgets[month]).length)delete db.budgets[month];}
  if(db.budgetUpdatedAt)delete db.budgetUpdatedAt[key];
 });
}
function remoteToLocal(rows,familyIdForBudgets,userId){
 const by=Object.fromEntries(["events","cards","bills","incomes","budgets","debts","debt_payments"].map(t=>[t,rows[t]||[]]));
 const debts=by.debts.map(d=>({...d,type:d.type||"mandatory",balance:Number(d.balance)||0,initialBalance:Number(d.initial_balance)||Number(d.balance)||0,minimum:Number(d.minimum)||0,interest:Number(d.interest)||0,updatedAt:d.updated_at||null,familyId:d.family_id||null,ownerId:d.user_id||null,isPrivate:!!d.is_private,payments:by.debt_payments.filter(p=>p.debt_id===d.id).map(p=>({id:p.id,amount:Number(p.amount)||0,date:p.date,note:p.note||"",includeInFinance:p.include_in_finance!==false,updatedAt:p.updated_at||null,familyId:p.family_id||null,ownerId:p.user_id||null,isPrivate:!!p.is_private}))}));
 const budgets={},budgetMeta={},budgetPriority=new Map();by.budgets.forEach(b=>{if(b.user_id!==userId&&!b.family_id)return;const month=String(b.month).slice(0,7),key=month+"|"+b.category,priority=b.family_id===(familyIdForBudgets||null)&&b.family_id?3:(b.family_id?2:1);if((budgetPriority.get(key)||0)>priority)return;budgetPriority.set(key,priority);(budgets[month]||(budgets[month]={}))[b.category]=Number(b.amount)||0;budgetMeta[key]={id:b.id,updatedAt:b.updated_at||null,familyId:b.family_id||null,userId:b.user_id||null};});
 return {events:by.events.map(x=>({id:x.id,title:x.title,date:x.date,time:x.time||"",updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),cards:by.cards.map(x=>({id:x.id,title:x.title,limit:Number(x.limit)||0,closing:x.closing,due:x.due,updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),bills:by.bills.map(x=>({id:x.id,groupId:x.group_id||x.id,title:x.title,amount:Number(x.amount)||0,date:x.date,part:x.part,count:x.count,paid:!!x.paid,cardId:x.card_id||"",kind:x.kind||"bill",category:x.category||"Outros",updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),incomes:by.incomes.map(x=>({id:x.id,title:x.title,amount:Number(x.amount)||0,date:x.date,updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),budgets,budgetMeta,debts};
}
/* H16 (resto): somente leitura nunca envia registro compartilhado. Um viewer
   pode ter no aparelho um registro compartilhado que não existe na nuvem
   (criado antes de virar viewer, ou vindo de um backup): ele não pode subir
   — o RLS barraria — e não pode ser carimbado na base de comparação como se
   tivesse subido. Regra: viewer + registro não-privado que carrega família
   (local, remota, ou que o rowMeta carimbaria com a família ativa por ser
   novo) não vai para o pacote de envio. Registro privado e registro pessoal
   sem família continuam normais: o viewer pode sincronizar os seus próprios.
   remoteRow é a linha remota correspondente (ou null quando não existe). */
function viewerMustNotUpload(localRow,remoteRow,familyId,familyRole){
 if(familyRole!=="viewer"||!localRow||localRow.isPrivate)return false;
 if(localRow.familyId||remoteRow?.family_id)return true;
 /* Sem família conhecida e sem linha remota: o rowMeta carimbaria a família
    ativa (registro novo) — seria compartilhado, então também não sobe. Sem
    família ativa, não há o que carimbar: é um registro pessoal do próprio
    usuário e sobe normalmente. Com linha remota sem família, também é
    pessoal e sobe normalmente. */
 return (!remoteRow||!remoteRow.id)&&!!familyId;
}
function localToRemote(db,remote={},familyId=null,userId,familyRole){
 const uid=userId;
 const viewer=familyRole==="viewer";
 const owner=(table,id)=>((remote[table]||[]).find(row=>String(row.id)===String(id))||{});
 /* H16: fora do pacote de envio ficam os registros que um viewer não pode
    subir (veja viewerMustNotUpload). Sem isso, um registro compartilhado
    só-local seria enviado com family_id, barrado pelo RLS e, pior, gravado
    na base de comparação como se tivesse subido. */
 const uploadable=(table,x)=>!viewerMustNotUpload(x,owner(table,x.id),familyId,familyRole);
 const uploadableDebt=d=>!viewerMustNotUpload(d,owner("debts",d.id),familyId,familyRole);
 /* O registro local manda: privacidade, família e dono já conhecidos.
    Registro privado nunca recebe family_id. Pagamento de dívida herda da dívida.
    S-C1: os dois campos vão SEMPRE explícitos (family_id null quando não há
    família, is_private false quando não é privado). Omitir o campo deixava o
    valor antigo no banco ao trocar a privacidade de um registro existente:
    o check de privacidade falhava e o pushLocal abortava a sincronização.
    H4: a família ativa só é carimbada num registro NOVO (ainda sem linha
    remota) ou por um admin: carimbar a família ativa num registro existente
    mudaria o family_id dele na nuvem e travaria a sincronização de quem não
    é admin. */
 const rowMeta=(table,id,localRow)=>{
  if(localRow){
   const old=owner(table,id),isNew=!old||!old.id,admin=familyRole==="admin";
   const fid=localRow.isPrivate?null:(localRow.familyId||old.family_id||((isNew||admin)?familyId:null)||null);
   return {user_id:localRow.ownerId||uid,family_id:fid,is_private:!!localRow.isPrivate};
  }
  const old=owner(table,id);
  return {user_id:old.user_id||uid,family_id:old.family_id||null,is_private:!!old.is_private};

 };
 return {
 events:db.events.filter(x=>uploadable("events",x)).map(x=>({id:x.id,...rowMeta("events",x.id,x),title:x.title,date:x.date,time:x.time||null,updated_at:x.updatedAt||new Date().toISOString()})),
 cards:db.cards.filter(x=>uploadable("cards",x)).map(x=>({id:x.id,...rowMeta("cards",x.id,x),title:x.title,limit:Number(x.limit)||0,closing:Number(x.closing)||1,due:Number(x.due)||1,updated_at:x.updatedAt||new Date().toISOString()})),
 bills:db.bills.filter(x=>uploadable("bills",x)).map(x=>({id:x.id,...rowMeta("bills",x.id,x),group_id:x.groupId||x.id,title:x.title,amount:Number(x.amount)||0,date:x.date,part:Number(x.part)||1,count:Number(x.count)||1,paid:!!x.paid,card_id:(db.cards.some(card=>card.id===x.cardId)?x.cardId:null),kind:x.kind||"bill",category:x.category||"Outros",updated_at:x.updatedAt||new Date().toISOString()})),
 incomes:db.incomes.filter(x=>uploadable("incomes",x)).map(x=>({id:x.id,...rowMeta("incomes",x.id,x),title:x.title,amount:Number(x.amount)||0,date:x.date,updated_at:x.updatedAt||new Date().toISOString()})),
 budgets:Object.entries(db.budgets||{}).flatMap(([month,cats])=>Object.entries(cats||{}).flatMap(([category,amount])=>{const candidates=(remote.budgets||[]).filter(r=>String(r.month).slice(0,7)===month&&r.category===category),old=candidates.find(r=>r.family_id===familyId)||candidates.find(r=>!r.family_id&&r.user_id===uid);if(viewer&&old?.family_id)return [];const fid=old?.family_id||(!old&&!viewer?familyId:null);return [{...(old?.id?{id:old.id}:{}),user_id:old?.user_id||uid,...(fid?{family_id:fid}:{}),month:month+"-01",category,amount:Number(amount)||0}];})),
 debts:db.debts.filter(uploadableDebt).map(x=>({id:x.id,...rowMeta("debts",x.id,x),title:x.title,type:x.type||"mandatory",balance:Number(x.balance)||0,initial_balance:Number(x.initialBalance??x.balance)||0,minimum:Number(x.minimum)||0,interest:Number(x.interest)||0,date:x.date||null,risk:x.risk||"medium",updated_at:x.updatedAt||new Date().toISOString()})),
 debt_payments:db.debts.filter(uploadableDebt).flatMap(d=>(d.payments||[]).map(p=>{const fid=d.isPrivate?null:(rowMeta("debts",d.id,d).family_id||null);return {id:p.id,user_id:p.ownerId||uid,family_id:fid,is_private:!!d.isPrivate,debt_id:d.id,amount:Number(p.amount)||0,date:p.date,note:p.note||"",include_in_finance:p.includeInFinance!==false,updated_at:p.updatedAt||new Date().toISOString()};}))
 };
}
/* Remove do aparelho (e da base de comparação, para não gerar exclusões)
   os registros compartilhados de famílias das quais o usuário não faz mais
   parte e que não são dele. Os registros continuam na nuvem com os demais.
   Altera db e baseline no lugar e devolve se algo mudou; quem chama persiste. */
function purgeOrphanFamilyRows(familyIds,db,baseline,uid,budgetMeta){
 const mine=new Set((familyIds||[]).map(String));
 const drop=x=>!!x.familyId&&!mine.has(String(x.familyId))&&x.ownerId&&String(x.ownerId)!==uid;
 let changed=false;
 ["events","cards","bills","incomes"].forEach(t=>{
  if(!Array.isArray(db[t]))return;
  const n0=db[t].length;db[t]=db[t].filter(x=>!drop(x));if(db[t].length!==n0)changed=true;
  if(baseline&&Array.isArray(baseline[t])){const b0=baseline[t].length;baseline[t]=baseline[t].filter(x=>!drop(x));if(baseline[t].length!==b0)changed=true;}
 });
 if(Array.isArray(db.debts)){const d0=db.debts.length;db.debts=db.debts.filter(x=>!drop(x));if(db.debts.length!==d0)changed=true;}
 if(baseline&&Array.isArray(baseline.debts)){const b0=baseline.debts.length;baseline.debts=baseline.debts.filter(x=>!drop(x));if(baseline.debts.length!==b0)changed=true;}
 /* Orçamentos: a família de cada chave vem do meta remoto (5º argumento,
    opcional); sem meta não dá para saber a família da chave e ela é mantida.
    A chave some do aparelho e da base de comparação, para não gerar exclusões. */
 if(budgetMeta&&db.budgets&&typeof db.budgets==="object"){
  Object.entries(db.budgets).forEach(([month,cats])=>{
   Object.keys(cats||{}).forEach(category=>{
    const meta=budgetMeta[month+"|"+category];
    if(meta&&meta.familyId&&!mine.has(String(meta.familyId))&&(!meta.userId||String(meta.userId)!==uid)){
     delete db.budgets[month][category];changed=true;
     if(db.budgetUpdatedAt)delete db.budgetUpdatedAt[month+"|"+category];
     if(baseline&&baseline.budgets&&baseline.budgets[month])delete baseline.budgets[month][category];
    }
   });
   if(db.budgets[month]&&!Object.keys(db.budgets[month]).length)delete db.budgets[month];
   if(baseline&&baseline.budgets&&baseline.budgets[month]&&!Object.keys(baseline.budgets[month]).length)delete baseline.budgets[month];
  });
 }
 return changed;
}
/* Rótulo do papel na família: admin = dono, member = editor,
   viewer = somente leitura. */
function roleLabel(r){return r==="admin"?"Administrador":r==="viewer"?"Somente leitura":"Editor";}
/* H2 — escolha da família ativa. Com várias famílias de mesmo nome ("Mavi")
   não dá para adivinhar pela contagem: a regra é a escolha salva em primeiro
   lugar; sem escolha salva, a única família com compartilhamento ativado
   vence (mesmo havendo outras sem compartilhar); sem nenhuma com
   compartilhar, uma única família vale; sem escolha possível, o usuário
   escolhe na tela Família e os registros novos ficam pessoais. O aviso
   explica o motivo em vez de deixar o registro pessoal em silêncio.
   contexts: [{family_id, sharing_enabled, member_role}]. */
function resolveActiveFamily(contexts, storedFamilyId){
 const list=Array.isArray(contexts)?contexts.filter(c=>c&&c.family_id):[];
 const sharing=list.filter(c=>c.sharing_enabled);
 const stored=storedFamilyId?list.find(c=>c.family_id===storedFamilyId):null;
 if(stored){
  if(stored.sharing_enabled)return {active:stored,warning:""};
  if(sharing.length===1)return {active:sharing[0],warning:"fallback"};
  return {active:stored,warning:"stored-not-sharing"};
 }
 if(sharing.length===1)return {active:sharing[0],warning:""};
 if(list.length===1)return {active:list[0],warning:list[0].sharing_enabled?"":"none-sharing"};
 if(list.length===0)return {active:null,warning:""};
 if(sharing.length>1)return {active:null,warning:"multiple-sharing"};
 return {active:null,warning:"none-sharing"};
}
function familyWarningText(code, familyName){
 const name=familyName?' "'+familyName+'"':"";
 switch(code){
  case "fallback":return "A família ativa anterior não tinha o compartilhamento ativado. A família"+name+" passou a ser a ativa porque é a única com compartilhamento ativado.";
  case "stored-not-sharing":return "A família ativa"+name+" está com o compartilhamento desativado. Ative o compartilhamento na tela Família ou escolha outra família ativa — os novos registros ficarão só para você.";
  case "multiple-sharing":return "Você participa de mais de uma família com compartilhamento ativado. Escolha a família ativa na tela Família — os novos registros ficarão só para você até lá.";
  case "none-sharing":return "Nenhuma família com compartilhamento ativado. Ative o compartilhamento na tela Família — os novos registros ficarão só para você até lá.";
  default:return "";
 }
}
/* Exportação para os testes em Node. No navegador (script clássico) `module`
   não existe e este bloco não faz nada; as funções já são globais. */
if(typeof module!=="undefined"&&module.exports){module.exports={recordSignature,stamp,brl,summarizeRecord,mergeVersioned,detectConflicts,recordConflictsInto,budgetKey,budgetStamp,setBudgetStamp,mergeBudgets,applyTombstones,remoteToLocal,localToRemote,purgeOrphanFamilyRows,roleLabel,resolveActiveFamily,familyWarningText,viewerMustNotUpload};}
