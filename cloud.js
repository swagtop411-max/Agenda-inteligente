/* Agenda Inteligente - Supabase auth and cloud sync.
   The publishable key is designed for browser use; RLS protects user rows. */
(function(){
"use strict";
const SUPABASE_URL="https://emzpmnnekznhoslfpuui.supabase.co";
const SUPABASE_PUBLISHABLE_KEY="sb_publishable_6l2-Nhtb3ZgU_RNDeCaEdA_vVLOok1h";
let client=null,session=null,syncBusy=false,syncTimer=null,retryTimer=null,retryCount=0,lastMessage="",realtimeChannel=null,realtimeTimer=null,realtimeUid="",activeFamilyId=null,familySharingAvailable=false,familyRole="",familyAccessCache=null;
let syncState="checking",lastSyncAt=localStorage.getItem("agendaInteligente_lastCloudSync")||"";
const tables=["events","cards","bills","incomes","budgets","debts","debt_payments"];
function statusInfo(){
 const connected=!!session;
 const state=!connected?"disconnected":!navigator.onLine?"offline":syncState;
 const labels={disconnected:"Entre na sua conta para ativar a sincronização",checking:"Verificando conexão...",idle:"Conectado, aguardando alterações",syncing:"Sincronizando seus registros...",synced:"Sincronização concluída",error:"Falha na última sincronização",offline:"Sem internet — alterações salvas neste aparelho"};
 const when=lastSyncAt?new Date(lastSyncAt).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):"Ainda não sincronizado";
 return {connected,email:session?.user?.email||"",state,label:labels[state]||labels.checking,lastSyncAt,lastSyncLabel:when,message:lastMessage||"",busy:syncBusy};
}
function refreshVisibleStatus(){
 if(activeView==="backup")render();
 else if(activeView==="auth")renderAuth();
}
function scheduleRetry(){
 if(!session||!navigator.onLine||retryCount>=5)return;
 clearTimeout(retryTimer);
 const delay=Math.min(30000*Math.pow(2,retryCount),300000);
 retryCount++;
 retryTimer=setTimeout(()=>syncNow(false),delay);
}
function stopRealtime(){
 clearTimeout(realtimeTimer);realtimeTimer=null;
 if(realtimeChannel&&client){client.removeChannel(realtimeChannel).catch(()=>{});}
 realtimeChannel=null;realtimeUid="";
}
function scheduleRealtimeSync(){
 clearTimeout(realtimeTimer);
 realtimeTimer=setTimeout(()=>{realtimeTimer=null;if(session&&navigator.onLine&&!syncBusy)syncNow(false);},700);
}
function startRealtime(){
 if(!session||!client||!navigator.onLine)return;
 const uid=session.user.id;
 if(realtimeChannel&&realtimeUid===uid)return;
 stopRealtime();
 let channel=client.channel("agenda-live-"+uid);
 for(const table of tables){
  channel=channel.on("postgres_changes",{event:"*",schema:"public",table},scheduleRealtimeSync);
 }
 channel=channel.on("postgres_changes",{event:"*",schema:"public",table:"sync_deletions"},scheduleRealtimeSync);
 realtimeUid=uid;
 realtimeChannel=channel.subscribe(status=>{
  if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"){
   console.warn("Agenda Inteligente realtime:",status);
  }
 });
}
function clientReady(){
 if(client)return client;
 if(!window.supabase||!window.supabase.createClient)throw new Error("Não foi possível carregar a conexão segura. Verifique sua internet e atualize a página.");
 client=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 return client;
}
function message(text,error=false){lastMessage=text;const el=document.querySelector("#cloudMessage");if(el){el.textContent=text;el.className="auth-message"+(error?" error":"");}}
function setAuthNav(){document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view==="auth"));}
function renderAuth(mode="login"){
 /* Nunca substitua a tela Família por Conta durante uma sincronização/login em segundo plano. */
 if(activeView!=="auth")return;
 const main=document.querySelector("#mainContent");if(!main)return;
 setAuthNav();
 const signed=!!session;
 main.innerHTML='<div class="auth-wrap"><section class="auth-card"><p class="eyebrow">CONTA E SINCRONIZAÇÃO</p><h2>Agenda Inteligente na nuvem</h2><p class="muted">Entre com seu e-mail para proteger e sincronizar seus registros entre dispositivos.</p>'+
 (signed?'<div class="auth-message">Você está conectado como <strong>'+escapeHtml(session.user.email||"")+'</strong>.</div><div class="sync-status"><i class="sync-dot '+(lastMessage.includes("conclu")?"ok":"")+'"></i><span>'+escapeHtml(lastMessage||"Conta autenticada. Seus registros locais continuam preservados.")+'</span></div><div class="auth-actions"><button class="primary" id="cloudSyncNow">Sincronizar agora</button><button class="auth-secondary" id="cloudSignOut">Sair da conta</button></div><details class="auth-card account-disclosure" style="margin-top:20px;border:1px solid #d7e0e8"><summary><div class="account-disclosure-heading"><span class="eyebrow">GERENCIAMENTO AVANÇADO</span><strong>Gerenciar conta e dados</strong><small>Ações permanentes e segurança da conta</small></div><span class="account-disclosure-chevron" aria-hidden="true">⌄</span></summary><div class="account-disclosure-content"><p class="muted">Ações permanentes. Leia as condições antes de continuar.</p><div style="padding:14px;border:1px solid #e2e8f0;border-radius:12px;margin:12px 0"><strong>Redefinir aplicativo</strong><p class="muted">Apaga compromissos, receitas, despesas, cartões, orçamentos e dívidas desta conta na nuvem. Mantém seu login.</p><button class="auth-secondary" id="cloudResetData" type="button">Redefinir dados do aplicativo</button></div><div style="padding:14px;border:1px solid #f0caca;border-radius:12px;margin:12px 0"><strong>Excluir conta definitivamente</strong><p class="muted">Encerra sua conta de acesso e remove os dados vinculados a ela. Esta ação não pode ser desfeita.</p><button class="auth-secondary" id="cloudDeleteAccount" type="button" style="color:#a12626;border-color:#e7baba">Excluir minha conta</button></div><p class="muted" style="font-size:12px">Proteção familiar: se houver outro integrante na família, saia dela na tela Família antes de redefinir ou excluir. Sendo o único integrante, a família é removida junto com os dados.</p></div></details>':
 '<div class="auth-actions"><button class="'+(mode==="login"?"primary":"auth-secondary")+'" data-auth-mode="login">Entrar</button><button class="'+(mode==="signup"?"primary":"auth-secondary")+'" data-auth-mode="signup">Criar conta</button><button class="auth-secondary" data-auth-mode="reset">Recuperar senha</button></div><form class="auth-form" id="cloudAuthForm">'+
 (mode==="reset"||mode==="newpassword"?'': '<label for="cloudEmail">E-mail</label><input id="cloudEmail" name="email" type="email" autocomplete="email" required placeholder="seuemail@exemplo.com">')+
 (mode==="reset"?'<label for="cloudResetEmail">E-mail cadastrado</label><input id="cloudResetEmail" name="email" type="email" autocomplete="email" required placeholder="seuemail@exemplo.com">':'')+
 (mode==="newpassword"?'<label for="cloudNewPassword">Nova senha</label><input id="cloudNewPassword" name="password" type="password" minlength="8" autocomplete="new-password" required placeholder="Mínimo de 8 caracteres">':(mode==="reset"?'':'<label for="cloudPassword">Senha</label><input id="cloudPassword" name="password" type="password" minlength="8" autocomplete="'+(mode==="signup"?"new-password":"current-password")+'" required placeholder="Mínimo de 8 caracteres">'))+
 '<button class="primary" type="submit">'+(mode==="signup"?"Criar minha conta":mode==="reset"?"Enviar link de recuperação":mode==="newpassword"?"Salvar nova senha":"Entrar")+'</button></form>'+(mode==="login"||mode==="signup"?'<button class="auth-secondary" id="cloudGoogle" type="button">Continuar com Google</button>':'')+'<div id="cloudMessage" class="auth-message" style="display:'+(lastMessage?"block":"none")+'">'+escapeHtml(lastMessage)+'</div>')+
 '</section><section class="auth-card"><h3>Seus dados e segurança</h3><p class="muted">A sincronização usa o banco Supabase com políticas RLS por usuário. Seus registros locais não são apagados ao entrar. Na primeira sincronização, os dados locais são combinados com os dados da nuvem por identificador.</p><p class="muted">A sincronização combina registros entre dispositivos e registra exclusões para evitar que itens apagados reapareçam. Mantenha seu backup JSON como proteção adicional.</p></section></div>';
 const form=document.querySelector("#cloudAuthForm");
 if(form)form.onsubmit=async e=>{
  e.preventDefault();const fd=new FormData(form),email=String(fd.get("email")||"").trim(),password=String(fd.get("password")||"");
  const submit=form.querySelector("button[type=submit]");submit.disabled=true;submit.textContent="Aguarde...";
  try{
   const c=clientReady();let result;
   if(mode==="signup")result=await c.auth.signUp({email,password,options:{emailRedirectTo:"https://swagtop411-max.github.io/Agenda-inteligente/"}});
   else if(mode==="reset")result=await c.auth.resetPasswordForEmail(email,{redirectTo:"https://swagtop411-max.github.io/Agenda-inteligente/"});
   else if(mode==="newpassword")result=await c.auth.updateUser({password});
   else result=await c.auth.signInWithPassword({email,password});
   if(result.error)throw result.error;
   if(mode==="reset")message("Se o endereço estiver cadastrado, você receberá um link para redefinir a senha. Confira também o spam.");
   else if(mode==="newpassword"){message("Senha atualizada. Entre novamente com a nova senha.");await c.auth.signOut();session=null;renderAuth("login");}
   else if(mode==="signup"&&!result.data.session)message("Conta criada. Confirme seu e-mail pelo link enviado para concluir o cadastro e depois entre aqui.");
   else {session=result.data.session;message("Autenticação concluída. Preparando a sincronização...");await afterLogin();}
  }catch(err){message(err.message||"Não foi possível concluir. Confira os dados e tente novamente.",true);}
  finally{if(document.querySelector("#cloudAuthForm button[type=submit]")){const b=document.querySelector("#cloudAuthForm button[type=submit]");b.disabled=false;b.textContent=mode==="signup"?"Criar minha conta":mode==="reset"?"Enviar link de recuperação":mode==="newpassword"?"Salvar nova senha":"Entrar";}}
 };
 main.querySelectorAll("[data-auth-mode]").forEach(b=>b.onclick=()=>{lastMessage="";renderAuth(b.dataset.authMode);});
 const googleBtn=document.querySelector("#cloudGoogle");if(googleBtn)googleBtn.onclick=async()=>{try{const {error}=await clientReady().auth.signInWithOAuth({provider:"google",options:{redirectTo:"https://swagtop411-max.github.io/Agenda-inteligente/"}});if(error)throw error;}catch(err){message("Login Google ainda precisa ser habilitado e configurado no painel Supabase: "+(err.message||""),true);}};
 const syncBtn=document.querySelector("#cloudSyncNow");if(syncBtn)syncBtn.onclick=()=>syncNow(true);
 const out=document.querySelector("#cloudSignOut");if(out)out.onclick=async()=>{stopRealtime();await clientReady().auth.signOut();session=null;lastMessage="Você saiu da conta. Os dados locais permanecem neste aparelho.";renderAuth();};
 const resetBtn=document.querySelector("#cloudResetData");if(resetBtn)resetBtn.onclick=async()=>{
  const first=window.confirm("Atenção: isso apagará os compromissos, receitas, despesas, cartões, orçamentos e dívidas desta conta na nuvem. Seu login será mantido. Deseja continuar?");
  if(!first)return;
  const typed=window.prompt('Para confirmar, digite REDEFINIR. Se houver outros integrantes na família, a operação será bloqueada.');
  if(typed!=="REDEFINIR")return;
  resetBtn.disabled=true;resetBtn.textContent="Verificando e redefinindo...";
  try{
   const {data,error}=await clientReady().rpc("reset_my_app_data");
   if(error)throw error;
   ["agendaInteligente_sync_baseline_"+session.user.id,"agendaInteligente_sync_tombstones_"+session.user.id,"agendaInteligente_lastCloudSync"].forEach(k=>localStorage.removeItem(k));
   localStorage.setItem("agendaInteligente_v1",JSON.stringify({events:[],bills:[],cards:[],incomes:[],budgets:{},budgetUpdatedAt:{},debts:[]}));
   lastMessage="Dados do aplicativo redefinidos. Sua conta continua ativa.";
   window.alert("Redefinição concluída. Seu login foi mantido.");
   window.location.reload();
  }catch(err){window.alert(err.message||"Não foi possível redefinir. Nenhum dado local foi apagado.");resetBtn.disabled=false;resetBtn.textContent="Redefinir dados do aplicativo";}
 };
 const deleteBtn=document.querySelector("#cloudDeleteAccount");if(deleteBtn)deleteBtn.onclick=async()=>{
  if(!window.confirm("EXCLUIR DEFINITIVAMENTE sua conta? Esta ação é irreversível. Se você for o único integrante da sua família, ela será removida junto. Se houver outros integrantes, saia da família na tela Família antes de excluir a conta."))return;
  const typed=window.prompt('Para confirmar a exclusão definitiva, digite EXCLUIR MINHA CONTA.');
  if(typed!=="EXCLUIR MINHA CONTA")return;
  deleteBtn.disabled=true;deleteBtn.textContent="Verificando e excluindo...";
  try{
   const {data,error}=await clientReady().functions.invoke("delete-account",{body:{confirm:true}});
   if(error)throw error;
   if(data?.error)throw new Error(data.error);
   stopRealtime();session=null;
   ["agendaInteligente_v1"].forEach(k=>localStorage.removeItem(k));
   Object.keys(localStorage).filter(k=>k.startsWith("agendaInteligente_sync_")).forEach(k=>localStorage.removeItem(k));
   window.alert("Conta excluída definitivamente.");
   window.location.reload();
  }catch(err){window.alert(err.message||"Não foi possível excluir a conta. Nenhum dado foi removido.");deleteBtn.disabled=false;deleteBtn.textContent="Excluir minha conta";}
 };
}
function escapeHtml(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function getRows(table){const {data,error}=await client.from(table).select("*");if(error)throw error;return data||[];}
const baselineKey=()=> "agendaInteligente_sync_baseline_"+session.user.id;
const tombstoneKey=()=> "agendaInteligente_sync_tombstones_"+session.user.id;
const familyAccessKey=()=> "agendaInteligente_family_access_"+(session?.user?.id||"anon");
const activeFamilyKey=()=> "agendaInteligente_activeFamily_"+(session?.user?.id||"anon");
/* Papel do usuário na família ativa (admin=dono, member=editor, viewer=somente leitura).
   Guardado após cada sincronização para a tela e os formulários consultarem sem rede. */
function readFamilyAccess(){
 if(familyAccessCache)return familyAccessCache;
 try{familyAccessCache=JSON.parse(localStorage.getItem(familyAccessKey())||"null");}catch{familyAccessCache=null;}
 return familyAccessCache||{activeFamilyId:null,role:"",sharingEnabled:false};
}
function writeFamilyAccess(access){
 familyAccessCache=access;
 try{localStorage.setItem(familyAccessKey(),JSON.stringify(access));}catch{}
}
function getFamilyAccess(){return readFamilyAccess();}
function readBaseline(){try{return JSON.parse(localStorage.getItem(baselineKey())||"null");}catch{return null;}}
function readTombstones(){try{const x=JSON.parse(localStorage.getItem(tombstoneKey())||"[]");return Array.isArray(x)?x:[];}catch{return [];}}
function writeTombstones(rows){localStorage.setItem(tombstoneKey(),JSON.stringify(rows));}
function recordSignature(x){const copy={...(x||{})};delete copy.updatedAt;return JSON.stringify(copy);}
function addTombstone(table,id,at){
 if(!id)return;
 const rows=readTombstones(),key=table+"|"+String(id),stamp=at||new Date().toISOString(),i=rows.findIndex(x=>x.table_name+"|"+x.record_id===key);
 if(i>=0){if(String(rows[i].deleted_at)<stamp)rows[i].deleted_at=stamp;}
 else rows.push({table_name:table,record_id:String(id),deleted_at:stamp});
 writeTombstones(rows);
}
function trackArray(table,current,previous){
 const before=new Map((previous||[]).map(x=>[String(x.id),x]));
 const after=new Map((current||[]).map(x=>[String(x.id),x]));
 const now=new Date().toISOString();
 (current||[]).forEach(x=>{
  const old=before.get(String(x.id));
  if(!old||recordSignature(old)!==recordSignature(x))x.updatedAt=now;
  else if(!x.updatedAt)x.updatedAt=old.updatedAt||now;
 });
 before.forEach((x,id)=>{if(!after.has(id))addTombstone(table,id,now);});
}
function trackLocalChanges(){
 const before=readBaseline()||{events:[],cards:[],bills:[],incomes:[],debts:[],budgets:{}};
 ["events","cards","bills","incomes"].forEach(t=>trackArray(t,db[t],before[t]||[]));
 const oldDebts=before.debts||[];
 const oldPayments=oldDebts.flatMap(d=>d.payments||[]);
 const newPayments=db.debts.flatMap(d=>d.payments||[]);
 trackArray("debt_payments",newPayments,oldPayments);
 const oldDebtMap=new Map(oldDebts.map(x=>[String(x.id),x]));
 const newDebtMap=new Map(db.debts.map(x=>[String(x.id),x]));
 const now=new Date().toISOString();
 db.debts.forEach(d=>{
  const old=oldDebtMap.get(String(d.id));
  const currentWithoutPayments={...d};delete currentWithoutPayments.payments;
  const oldWithoutPayments=old?{...old}:null;if(oldWithoutPayments)delete oldWithoutPayments.payments;
  if(!old||recordSignature(oldWithoutPayments)!==recordSignature(currentWithoutPayments))d.updatedAt=now;
  else if(!d.updatedAt)d.updatedAt=old.updatedAt||now;
 });
 oldDebtMap.forEach((d,id)=>{if(!newDebtMap.has(id)){addTombstone("debts",id,now);(d.payments||[]).forEach(p=>addTombstone("debt_payments",p.id,now));}});
 const beforeBudgets=before.budgets||{};
 if(!db.budgetUpdatedAt||typeof db.budgetUpdatedAt!=="object")db.budgetUpdatedAt={};
 Object.entries(db.budgets||{}).forEach(([month,cats])=>Object.entries(cats||{}).forEach(([category,amount])=>{
  /* Carimbo de upgrade: um orçamento alterado antes desta versão ganha o
     carimbo atual para não ser apagado por um valor remoto mais antigo. */
  if(Number(amount)!==Number(beforeBudgets?.[month]?.[category])&&!db.budgetUpdatedAt[month+"|"+category])db.budgetUpdatedAt[month+"|"+category]=new Date().toISOString();
 }));
}
function stamp(x){return Date.parse(x?.updatedAt||"1970-01-01T00:00:00.000Z")||0;}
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
const conflictKey=()=>"agendaInteligente_sync_conflicts_"+session.user.id;
function readConflicts(){try{const x=JSON.parse(localStorage.getItem(conflictKey())||"[]");return Array.isArray(x)?x:[];}catch{return [];}}
function writeConflicts(rows){try{localStorage.setItem(conflictKey(),JSON.stringify(rows.slice(0,20)));}catch{}}
function recordConflicts(list){
 if(!list||!list.length)return 0;
 const rows=readConflicts();
 let added=0;
 list.forEach(c=>{
  const key=[c.table,c.recordId,c.local?.updatedAt||"",c.remote?.updatedAt||""].join("|");
  if(rows.some(x=>x.key===key))return;
  rows.unshift({...c,key});added++;
 });
 writeConflicts(rows);
 return added;
}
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
/* Orçamentos: carimbo local por mês/categoria, guardado junto aos dados. */
function budgetKey(month,category){return month+"|"+category;}
function setBudgetStamp(month,category,iso){
 if(!iso)return;
 if(!db.budgetUpdatedAt||typeof db.budgetUpdatedAt!=="object")db.budgetUpdatedAt={};
 db.budgetUpdatedAt[budgetKey(month,category)]=iso;
}
function budgetStamp(month,category){
 return Date.parse((db.budgetUpdatedAt||{})[budgetKey(month,category)]||"1970-01-01T00:00:00.000Z")||0;
}
/* Mesclagem de orçamentos: o valor local só vence quando mudou desde a última
   sincronização e é mais novo que o remoto. Conteúdo igual adota o carimbo do
   servidor. Conflitos seguem a mesma regra dos demais registros. */
function mergeBudgets(cloudBudgets,cloudMeta,baselineBudgets){
 const base=baselineBudgets||{};
 const keys=new Set();
 Object.entries(db.budgets||{}).forEach(([m,cats])=>Object.keys(cats||{}).forEach(k=>keys.add(m+"|"+k)));
 Object.entries(cloudBudgets||{}).forEach(([m,cats])=>Object.keys(cats||{}).forEach(k=>keys.add(m+"|"+k)));
 const conflicts=[];
 keys.forEach(key=>{
  const [month,category]=key.split("|");
  const localAmt=db.budgets?.[month]?.[category];
  const remoteAmt=cloudBudgets?.[month]?.[category];
  if(remoteAmt===undefined)return;
  if(localAmt===undefined){
   (db.budgets[month]||(db.budgets[month]={}))[category]=remoteAmt;
   setBudgetStamp(month,category,cloudMeta?.[key]?.updatedAt||null);
   return;
  }
  if(Number(localAmt)===Number(remoteAmt)){
   setBudgetStamp(month,category,cloudMeta?.[key]?.updatedAt||null);
   return;
  }
  const localChanged=Number(localAmt)!==Number(base?.[month]?.[category]);
  const remoteChanged=Number(remoteAmt)!==Number(base?.[month]?.[category]);
  if(!localChanged&&remoteChanged){
   db.budgets[month][category]=remoteAmt;
   setBudgetStamp(month,category,cloudMeta?.[key]?.updatedAt||null);
  }else if(localChanged&&remoteChanged){
   const remoteStamp=Date.parse(cloudMeta?.[key]?.updatedAt||"1970-01-01T00:00:00.000Z")||0;
   const localStamp=budgetStamp(month,category);
   const remoteWins=remoteStamp>=localStamp;
   conflicts.push({table:"budgets",recordId:key,title:category+" · "+month,at:new Date().toISOString(),winner:remoteWins?"remote":"local",local:{summary:brl(localAmt),updatedAt:localStamp?new Date(localStamp).toISOString():null},remote:{summary:brl(remoteAmt),updatedAt:remoteStamp?new Date(remoteStamp).toISOString():null}});
   if(remoteWins){db.budgets[month][category]=remoteAmt;setBudgetStamp(month,category,cloudMeta?.[key]?.updatedAt||null);}
  }
 });
 return conflicts;
}
function applyTombstones(rows){
 const dead=new Map(rows.map(x=>[x.table_name+"|"+x.record_id,x.deleted_at]));
 ["events","cards","bills","incomes"].forEach(t=>{db[t]=db[t].filter(x=>!dead.has(t+"|"+String(x.id)));});
 db.debts=db.debts.filter(d=>!dead.has("debts|"+String(d.id))).map(d=>({...d,payments:(d.payments||[]).filter(p=>!dead.has("debt_payments|"+String(p.id)))}));
}
function remoteToLocal(rows,familyIdForBudgets){
 const by=Object.fromEntries(tables.map(t=>[t,rows[t]||[]]));
 const debts=by.debts.map(d=>({...d,type:d.type||"mandatory",balance:Number(d.balance)||0,initialBalance:Number(d.initial_balance)||Number(d.balance)||0,minimum:Number(d.minimum)||0,interest:Number(d.interest)||0,updatedAt:d.updated_at||null,familyId:d.family_id||null,ownerId:d.user_id||null,isPrivate:!!d.is_private,payments:by.debt_payments.filter(p=>p.debt_id===d.id).map(p=>({id:p.id,amount:Number(p.amount)||0,date:p.date,note:p.note||"",includeInFinance:p.include_in_finance!==false,updatedAt:p.updated_at||null,familyId:p.family_id||null,ownerId:p.user_id||null,isPrivate:!!p.is_private}))}));
 const budgets={},budgetMeta={},budgetPriority=new Map();by.budgets.forEach(b=>{if(b.user_id!==session.user.id&&!b.family_id)return;const month=String(b.month).slice(0,7),key=month+"|"+b.category,priority=b.family_id===(familyIdForBudgets||null)&&b.family_id?3:(b.family_id?2:1);if((budgetPriority.get(key)||0)>priority)return;budgetPriority.set(key,priority);(budgets[month]||(budgets[month]={}))[b.category]=Number(b.amount)||0;budgetMeta[key]={id:b.id,updatedAt:b.updated_at||null,familyId:b.family_id||null,userId:b.user_id||null};});
 return {events:by.events.map(x=>({id:x.id,title:x.title,date:x.date,time:x.time||"",updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),cards:by.cards.map(x=>({id:x.id,title:x.title,limit:Number(x.limit)||0,closing:x.closing,due:x.due,updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),bills:by.bills.map(x=>({id:x.id,groupId:x.group_id||x.id,title:x.title,amount:Number(x.amount)||0,date:x.date,part:x.part,count:x.count,paid:!!x.paid,cardId:x.card_id||"",kind:x.kind||"bill",category:x.category||"Outros",updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),incomes:by.incomes.map(x=>({id:x.id,title:x.title,amount:Number(x.amount)||0,date:x.date,updatedAt:x.updated_at||null,familyId:x.family_id||null,ownerId:x.user_id||null,isPrivate:!!x.is_private})),budgets,budgetMeta,debts};
}
function localToRemote(remote={},familyId=null){
 const uid=session.user.id;
 const viewer=familyRole==="viewer";
 const owner=(table,id)=>((remote[table]||[]).find(row=>String(row.id)===String(id))||{});
 /* O registro local manda: privacidade, família e dono já conhecidos.
    Registro privado nunca recebe family_id. Pagamento de dívida herda da dívida. */
 const rowMeta=(table,id,localRow)=>{
  if(localRow){
   const fid=localRow.isPrivate?null:(localRow.familyId||familyId||null);
   return {user_id:localRow.ownerId||uid,...(fid?{family_id:fid}:{}),...(localRow.isPrivate?{is_private:true}:{})};
  }
  const old=owner(table,id),fid=old.family_id||familyId||null;
  return {user_id:old.user_id||uid,...(fid?{family_id:fid}:{})};
 };
 return {
 events:db.events.map(x=>({id:x.id,...rowMeta("events",x.id,x),title:x.title,date:x.date,time:x.time||null,updated_at:x.updatedAt||new Date().toISOString()})),
 cards:db.cards.map(x=>({id:x.id,...rowMeta("cards",x.id,x),title:x.title,limit:Number(x.limit)||0,closing:Number(x.closing)||1,due:Number(x.due)||1,updated_at:x.updatedAt||new Date().toISOString()})),
 bills:db.bills.map(x=>({id:x.id,...rowMeta("bills",x.id,x),group_id:x.groupId||x.id,title:x.title,amount:Number(x.amount)||0,date:x.date,part:Number(x.part)||1,count:Number(x.count)||1,paid:!!x.paid,card_id:(db.cards.some(card=>card.id===x.cardId)?x.cardId:null),kind:x.kind||"bill",category:x.category||"Outros",updated_at:x.updatedAt||new Date().toISOString()})),
 incomes:db.incomes.map(x=>({id:x.id,...rowMeta("incomes",x.id,x),title:x.title,amount:Number(x.amount)||0,date:x.date,updated_at:x.updatedAt||new Date().toISOString()})),
 budgets:Object.entries(db.budgets||{}).flatMap(([month,cats])=>Object.entries(cats||{}).map(([category,amount])=>{const candidates=(remote.budgets||[]).filter(r=>String(r.month).slice(0,7)===month&&r.category===category),old=candidates.find(r=>r.family_id&&r.family_id===familyId)||candidates.find(r=>r.family_id)||candidates.find(r=>r.user_id===uid);const fid=old?.family_id||(!old&&!viewer?familyId:null);return {...(old?.id?{id:old.id}:{}),user_id:old?.user_id||uid,...(fid?{family_id:fid}:{}),month:month+"-01",category,amount:Number(amount)||0};})),
 debts:db.debts.map(x=>({id:x.id,...rowMeta("debts",x.id,x),title:x.title,type:x.type||"mandatory",balance:Number(x.balance)||0,initial_balance:Number(x.initialBalance??x.balance)||0,minimum:Number(x.minimum)||0,interest:Number(x.interest)||0,date:x.date||null,risk:x.risk||"medium",updated_at:x.updatedAt||new Date().toISOString()})),
 debt_payments:db.debts.flatMap(d=>(d.payments||[]).map(p=>{const fid=d.isPrivate?null:(d.familyId||familyId||null);return {id:p.id,user_id:p.ownerId||uid,...(fid?{family_id:fid}:{}),...(d.isPrivate?{is_private:true}:{}),debt_id:d.id,amount:Number(p.amount)||0,date:p.date,note:p.note||"",include_in_finance:p.includeInFinance!==false,updated_at:p.updatedAt||new Date().toISOString()};}))
 };
}
async function pushLocal(rows,remote,tombstones){
 const dead=new Set(tombstones.map(x=>x.table_name+"|"+x.record_id));
 const viewer=familyRole==="viewer";
 for(const t of ["events","cards","incomes","debts","bills","debt_payments"]){
  const remoteMap=new Map((remote[t]||[]).map(x=>[String(x.id),x]));
  const pending=(rows[t]||[]).filter(x=>{
   if(dead.has(t+"|"+String(x.id)))return false;
   /* Somente leitura nunca envia registro compartilhado: o RLS barraria e a
      sincronização inteira falharia. Registros privados continuam normais. */
   if(viewer&&x.family_id)return false;
   const old=remoteMap.get(String(x.id));
   return !old||Date.parse(x.updated_at||0)>Date.parse(old.updated_at||0);
  });
  if(!pending.length)continue;
  const {error}=await client.from(t).upsert(pending,{onConflict:"id"});
  if(error)throw error;
 }
 const remoteBudgets=new Map();(remote.budgets||[]).forEach(x=>{const key=String(x.month).slice(0,7)+"|"+x.category,old=remoteBudgets.get(key);if(!old||(x.family_id&&!old.family_id)||(x.user_id===session.user.id&&!old.family_id))remoteBudgets.set(key,x);});
 const pendingBudgets=(rows.budgets||[]).filter(x=>{
  if(viewer&&x.family_id)return false;
  const old=remoteBudgets.get(String(x.month).slice(0,7)+"|"+x.category);
  return !old||Number(old.amount)!==Number(x.amount);
 });
 /* Orçamentos: atualiza a linha existente pelo id (nunca duplica) e só insere
    quando não há linha para a chave. Se outro aparelho criar a linha no mesmo
    instante, o índice único devolve 23505 e a segunda tentativa atualiza. */
 for(const row of pendingBudgets){
  const {id,...payload}=row;
  try{
   if(id){const {error}=await client.from("budgets").update(payload).eq("id",id);if(error)throw error;}
   else{const {error}=await client.from("budgets").upsert([payload],{onConflict:"user_id,month,category"});if(error)throw error;}
  }catch(err){
   if(err&&err.code==="23505"){
    const refetched=await getRows("budgets");
    const again=refetched.find(r=>String(r.month).slice(0,7)===String(row.month).slice(0,7)&&r.category===row.category&&((r.family_id||null)===(row.family_id||null)));
    if(again){const {error}=await client.from("budgets").update(payload).eq("id",again.id);if(error)throw error;}
    else throw err;
   }else throw err;
  }
 }
}
async function syncTombstones(localRows,familyId=null){
 if(localRows.length){const payload=localRows.map(x=>({user_id:session.user.id,...(familyId?{family_id:familyId}:{}),table_name:x.table_name,record_id:x.record_id,deleted_at:x.deleted_at}));const {error}=await client.from("sync_deletions").upsert(payload,{onConflict:"user_id,table_name,record_id"});if(error)throw error;}
 const {data,error}=await client.from("sync_deletions").select("table_name,record_id,deleted_at");
 if(error)throw error;
 const merged=new Map();
 [...localRows,...(data||[])].forEach(x=>{const k=x.table_name+"|"+x.record_id,old=merged.get(k);if(!old||String(x.deleted_at)>String(old.deleted_at))merged.set(k,x);});
 const all=[...merged.values()];
 writeTombstones(all);
 for(const t of ["events","cards","bills","incomes","debts","debt_payments"]){
  const ids=all.filter(x=>x.table_name===t).map(x=>x.record_id);
  for(const id of ids){
   /* Uma exclusão pode ser barrada pelo RLS (ex.: registro compartilhado de
      outro integrante): registra o aviso e segue — o registro volta a aparecer
      na próxima sincronização, em vez de travar a sincronização inteira. */
   try{const {error:delError}=await client.from(t).delete().eq("id",id);if(delError)throw delError;}
   catch(delError){console.warn("Agenda Inteligente: exclusão não aplicada na nuvem:",t,id,delError);}
  }
 }
 return all;
}
/* Retenção de lápides: 90 dias. Aparelhos que sincronizam regularmente já
   aplicaram as exclusões; a limpeza nunca falha a sincronização. Um aparelho
   mais de 90 dias sem sincronizar pode ver um registro excluído reaparecer —
   nesse caso o aplicativo avisa após a sincronização. */
const TOMBSTONE_RETENTION_MS=90*24*60*60*1000;
async function cleanupTombstones(){
 try{
  const cutoff=new Date(Date.now()-TOMBSTONE_RETENTION_MS).toISOString();
  writeTombstones(readTombstones().filter(x=>String(x.deleted_at)>=cutoff));
  await client.from("sync_deletions").delete().lt("deleted_at",cutoff);
 }catch(err){console.warn("Agenda Inteligente: limpeza de lápides ignorada:",err);}
}
/* Remove do aparelho (e da base de comparação, para não gerar exclusões)
   os registros compartilhados de famílias das quais o usuário não faz mais
   parte e que não são dele. Os registros continuam na nuvem com os demais. */
function purgeOrphanFamilyRows(familyIds){
 const mine=new Set((familyIds||[]).map(String));
 const uid=session.user.id;
 const drop=x=>!!x.familyId&&!mine.has(String(x.familyId))&&x.ownerId&&String(x.ownerId)!==uid;
 const before=readBaseline();
 let changed=false;
 ["events","cards","bills","incomes"].forEach(t=>{
  const n0=db[t].length;db[t]=db[t].filter(x=>!drop(x));if(db[t].length!==n0)changed=true;
  if(before&&Array.isArray(before[t])){const b0=before[t].length;before[t]=before[t].filter(x=>!drop(x));if(before[t].length!==b0)changed=true;}
 });
 const d0=db.debts.length;db.debts=db.debts.filter(x=>!drop(x));if(db.debts.length!==d0)changed=true;
 if(before&&Array.isArray(before.debts)){const b0=before.debts.length;before.debts=before.debts.filter(x=>!drop(x));if(before.debts.length!==b0)changed=true;}
 if(changed){
  localStorage.setItem(KEY,JSON.stringify(db));
  if(before)localStorage.setItem(baselineKey(),JSON.stringify(before));
 }
}
async function syncNow(showUI){
 if(!session||syncBusy)return false;
 if(!navigator.onLine){syncState="offline";lastMessage="Sem internet. Seus registros continuam salvos neste aparelho e serão sincronizados quando a conexão voltar.";if(showUI)refreshVisibleStatus();return false;}
 syncBusy=true;syncState="syncing";if(showUI)refreshVisibleStatus();
 try{
  client=clientReady();
  activeFamilyId=null;familySharingAvailable=false;familyRole="";
  let familyContexts=[],familyContextOk=false;
  const familyContext=await client.rpc("get_my_family_sharing_context");
  if(!familyContext.error){
   familyContexts=familyContext.data||[];
   familyContextOk=true;
  }else if(!["42883","PGRST202"].includes(familyContext.error.code)){
   throw familyContext.error;
  }
  /* Família ativa: a escolhida na tela Família; com uma só família, ela é a
     ativa. Sem família ativa, os registros novos ficam só para o usuário e a
     sincronização continua — não há mais bloqueio por múltiplas famílias. */
  let selectedFamilyId=null;
  try{selectedFamilyId=localStorage.getItem(activeFamilyKey())||null;}catch{}
  const selected=familyContexts.find(c=>c.family_id===selectedFamilyId);
  const single=familyContexts.length===1?familyContexts[0]:null;
  const active=selected||single||null;
  if(active){familyRole=active.member_role||"";if(active.sharing_enabled){activeFamilyId=active.family_id;familySharingAvailable=true;}}
  writeFamilyAccess({activeFamilyId,role:familyRole,sharingEnabled:!!active?.sharing_enabled,updatedAt:new Date().toISOString()});
  if(familyContextOk)purgeOrphanFamilyRows(familyContexts.map(c=>c.family_id));
  const baselineBeforeSync=readBaseline();
  const longOffline=lastSyncAt&&Date.parse(lastSyncAt)>0&&Date.now()-Date.parse(lastSyncAt)>TOMBSTONE_RETENTION_MS;
  trackLocalChanges();
  let tombstones=await syncTombstones(readTombstones(),activeFamilyId);
  applyTombstones(tombstones);
  let remote={};for(const t of tables)remote[t]=await getRows(t);
  const cloudDb=remoteToLocal(remote,activeFamilyId);
  const newConflicts=[...detectConflicts(baselineBeforeSync,db,cloudDb),...mergeBudgets(cloudDb.budgets,cloudDb.budgetMeta,baselineBeforeSync?.budgets)];
  const conflictsAdded=recordConflicts(newConflicts);
  ["events","cards","bills","incomes"].forEach(t=>{db[t]=mergeVersioned(db[t],cloudDb[t]);});
  const cloudDebtMap=new Map(cloudDb.debts.map(x=>[String(x.id),x]));
  db.debts=mergeVersioned(db.debts,cloudDb.debts).map(d=>{
   const remoteDebt=cloudDebtMap.get(String(d.id));
   if(!remoteDebt)return d;
   return {...d,payments:mergeVersioned(d.payments||[],remoteDebt.payments||[])};
  });
  applyTombstones(tombstones);
  localStorage.setItem(KEY,JSON.stringify(db));
  const rows=localToRemote(remote,activeFamilyId);
  await pushLocal(rows,remote,tombstones);
  remote={};for(const t of tables)remote[t]=await getRows(t);
  const confirmed=remoteToLocal(remote,activeFamilyId);
  ["events","cards","bills","incomes"].forEach(t=>{db[t]=mergeVersioned(db[t],confirmed[t]);});
  const confirmedDebtMap=new Map(confirmed.debts.map(x=>[String(x.id),x]));
  db.debts=mergeVersioned(db.debts,confirmed.debts).map(d=>{
   const remoteDebt=confirmedDebtMap.get(String(d.id));
   return remoteDebt?{...d,payments:mergeVersioned(d.payments||[],remoteDebt.payments||[])}:d;
  });
  mergeBudgets(confirmed.budgets,confirmed.budgetMeta,baselineBeforeSync?.budgets);
  applyTombstones(tombstones);
  localStorage.setItem(KEY,JSON.stringify(db));
  await cleanupTombstones();
  localStorage.setItem(baselineKey(),JSON.stringify(db));
  lastSyncAt=new Date().toISOString();localStorage.setItem("agendaInteligente_lastCloudSync",lastSyncAt);
  retryCount=0;clearTimeout(retryTimer);syncState="synced";
  lastMessage="Sincronização segura concluída. "+db.events.length+" compromisso(s), "+db.bills.length+" parcela(s), "+db.cards.length+" cartão(ões), "+db.incomes.length+" receita(s) e "+db.debts.length+" dívida(s) disponíveis.";
  if(conflictsAdded)lastMessage+=" "+conflictsAdded+" conflito(s) de sincronização registrado(s) — veja em Backup e segurança.";
  if(longOffline)lastMessage+=" Este aparelho ficou mais de 90 dias sem sincronizar: confira se nenhum registro excluído reapareceu.";
  return true;
 }catch(err){
  syncState=navigator.onLine?"error":"offline";
  const msg=String(err.message||"");
  lastMessage=(/sync_deletions|updated_at|column .* does not exist|relation .* does not exist/i.test(msg)?"Proteção de sincronização pendente. Confira se supabase/sync_safety.sql e supabase/sync_conflict_fix.sql foram executados no Supabase. Seus dados locais foram preservados. ":"Falha na sincronização: ")+(msg||"verifique conexão, login e permissões.");
  console.error("Agenda Inteligente sync:",err);scheduleRetry();return false;
 }finally{syncBusy=false;if(activeView==="backup"||(showUI&&activeView==="auth"))refreshVisibleStatus();}
}
async function afterLogin(){if(activeView==="auth")renderAuth();startRealtime();await syncNow(true);}
function queueSync(){
 if(!session||!client)return;
 clearTimeout(syncTimer);
 if(!navigator.onLine){syncState="offline";lastMessage="Alteração salva neste aparelho. Aguardando conexão para sincronizar.";return;}
 syncState="idle";
 syncTimer=setTimeout(()=>syncNow(false),1800);
}
const originalSave=save;
save=function(){trackLocalChanges();originalSave();queueSync();};
const originalSetView=setView;
setView=function(v){if(v==="auth"||v==="account"){activeView="auth";try{localStorage.setItem("agendaInteligente_activeView","auth");}catch{}if(location.hash!=="#view=auth")history.replaceState(null,"","#view=auth");renderAuth();return;}originalSetView(v);};
document.querySelectorAll('[data-view="auth"]').forEach(b=>b.addEventListener("click",()=>{activeView="auth";try{localStorage.setItem("agendaInteligente_activeView","auth");}catch{}if(location.hash!=="#view=auth")history.replaceState(null,"","#view=auth");renderAuth();}));
(async function init(){
 try{client=clientReady();const {data,error}=await client.auth.getSession();if(error)throw error;session=data.session;
  if(activeView==="auth")renderAuth();
  client.auth.onAuthStateChange((event,newSession)=>{session=newSession;if(!newSession)stopRealtime();if(event==="PASSWORD_RECOVERY"){lastMessage="Digite e salve sua nova senha abaixo.";activeView="auth";renderAuth("newpassword");}else if(newSession&&event==="SIGNED_IN"){afterLogin();}});
  if(session){startRealtime();lastMessage="Conta conectada. Verificando dados na nuvem...";await syncNow(false);}
 }catch(err){console.warn("Supabase não inicializado:",err);}
})();
window.addEventListener("online",()=>{if(session){startRealtime();syncState="idle";lastMessage="Conexão restabelecida. Sincronizando alterações...";syncNow(true);}});
window.addEventListener("pagehide",()=>{clearTimeout(realtimeTimer);});
window.addEventListener("offline",()=>{syncState="offline";lastMessage="Sem internet. As alterações ficam salvas neste aparelho até a conexão voltar.";refreshVisibleStatus();});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&session&&navigator.onLine&&!syncBusy)syncNow(false);});
window.AgendaInteligenteCloud={sync:()=>syncNow(true),getStatus:()=>statusInfo(),getClient:()=>clientReady(),getSession:()=>session,getFamilyAccess:()=>readFamilyAccess(),getConflicts:()=>readConflicts().map(({key,...rest})=>rest),clearConflicts:()=>writeConflicts([])};
})();