/* Agenda Inteligente - Supabase auth and cloud sync.
   The publishable key is designed for browser use; RLS protects user rows. */
(function(){
"use strict";
const SUPABASE_URL="https://emzpmnnekznhoslfpuui.supabase.co";
const SUPABASE_PUBLISHABLE_KEY="sb_publishable_6l2-Nhtb3ZgU_RNDeCaEdA_vVLOok1h";
let client=null,session=null,syncBusy=false,syncTimer=null,retryTimer=null,retryCount=0,lastMessage="",realtimeChannel=null,realtimeTimer=null,realtimeUid="",activeFamilyId=null,familySharingAvailable=false,familyRole="",familyRoleSource="",familyAccessCache=null,pendingSync=false,lastPushAt=0;
let syncState="checking",lastSyncAt=localStorage.getItem("agendaInteligente_lastCloudSync")||"";
const tables=["events","cards","bills","incomes","budgets","debts","debt_payments"];
function statusInfo(){
 const connected=!!session;
 const state=!connected?"disconnected":!navigator.onLine?"offline":syncState;
 const labels={disconnected:"Entre na sua conta para ativar a sincronização",checking:"Verificando conexão...",idle:"Conectado, aguardando alterações",syncing:"Sincronizando seus registros...",synced:"Sincronização concluída",error:"Falha na última sincronização",offline:"Sem internet — alterações salvas neste aparelho"};
 const when=lastSyncAt?new Date(lastSyncAt).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):"Ainda não sincronizado";
 return {connected,email:session?.user?.email||"",state,label:labels[state]||labels.checking,lastSyncAt,lastSyncLabel:when,message:lastMessage||"",busy:syncBusy,familyRole,familyRoleSource};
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
 /* Eco das nossas próprias gravações: a sincronização que acabou de enviar
    já releu a nuvem, então um evento realtime logo depois dela é quase
    sempre o nosso próprio eco — ignorá-lo evita uma sincronização dobrada.
    Uma alteração remota real nessa janela de 1,5 s é apenas adiada: o
    próximo evento realtime (ou a próxima sincronização) a recolhe. */
 if(Date.now()-lastPushAt<1500)return;
 clearTimeout(realtimeTimer);
 realtimeTimer=setTimeout(()=>{realtimeTimer=null;if(!session||!navigator.onLine)return;if(syncBusy){pendingSync=true;return;}syncNow(false);},700);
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
   console.warn("Agenda Inteligente realtime:",status,"— tentando reconectar em 5 s");
   stopRealtime();
   setTimeout(()=>{if(session&&navigator.onLine)startRealtime();},5000);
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
 (signed?'<div class="auth-message">Você está conectado como <strong>'+escapeHtml(session.user.email||"")+'</strong>.</div><div class="sync-status"><i class="sync-dot '+(lastMessage.includes("conclu")?"ok":"")+'"></i><span>'+escapeHtml(lastMessage||"Conta autenticada. Seus registros locais continuam preservados.")+'</span></div><div class="auth-actions"><button class="primary" id="cloudSyncNow">Sincronizar agora</button><button class="auth-secondary" id="cloudSignOut">Sair da conta</button></div><details class="auth-card account-disclosure" style="margin-top:20px;border:1px solid #d7e0e8"><summary><div class="account-disclosure-heading"><span class="eyebrow">GERENCIAMENTO AVANÇADO</span><strong>Gerenciar conta e dados</strong><small>Ações permanentes e segurança da conta</small></div><span class="account-disclosure-chevron" aria-hidden="true">⌄</span></summary><div class="account-disclosure-content"><p class="muted">Ações permanentes. Leia as condições antes de continuar.</p><div style="padding:14px;border:1px solid #e2e8f0;border-radius:12px;margin:12px 0"><strong>Redefinir aplicativo</strong><p class="muted">Apaga compromissos, receitas, despesas, cartões, orçamentos e dívidas desta conta na nuvem. Mantém seu login.</p><button class="auth-secondary" id="cloudResetData" type="button">Redefinir dados do aplicativo</button></div><div style="padding:14px;border:1px solid #f0caca;border-radius:12px;margin:12px 0"><strong>Excluir conta definitivamente</strong><p class="muted">Encerra sua conta de acesso e remove os dados vinculados a ela. Esta ação não pode ser desfeita.</p><button class="auth-secondary" id="cloudDeleteAccount" type="button" style="color:var(--danger);border-color:var(--line)">Excluir minha conta</button></div><p class="muted" style="font-size:12px">Proteção familiar: se houver outro integrante na família, saia dela na tela Família antes de redefinir ou excluir. Sendo o único integrante, a família é removida junto com os dados.</p></div></details>':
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
/* Leitura paginada: o PostgREST limita a 1000 linhas por resposta; sem paginar,
   um aparelho com mais de 1000 registros veria um subconjunto arbitrário da
   nuvem. A ordenação explícita por id mantém as páginas estáveis. */
async function getRows(table){const pageSize=1000,all=[];let from=0;for(;;){const {data,error}=await client.from(table).select("*").order("id").range(from,from+pageSize-1);if(error)throw error;all.push(...(data||[]));if(!data||data.length<pageSize)break;from+=pageSize;}return all;}
/* Leitura que não aborta a sincronização: a falha fica registrada e a tabela
   volta vazia — a mesclagem mantém os dados locais e o envio reenvia por id. */
async function safeGetRows(table,failures){try{return await getRows(table);}catch(err){failures.push({table,error:String(err.message||err)});console.warn("Agenda Inteligente: leitura da nuvem falhou:",table,err);return [];}}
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
/* S-C6: persistência local nunca lança (ex.: QuotaExceededError). Sem espaço,
   a sincronização registra o aviso e segue com os dados em memória em vez de
   abortar e deixar o aplicativo num estado inconsistente. */
function safeSetItem(key,value){try{localStorage.setItem(key,value);return true;}catch(err){console.warn("Agenda Inteligente: não foi possível persistir no armazenamento local:",key,err);return false;}}
function persistLocal(){return safeSetItem(KEY,JSON.stringify(db));}
function writeTombstones(rows){safeSetItem(tombstoneKey(),JSON.stringify(rows));}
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
 const result=recordConflictsInto(readConflicts(),list);
 writeConflicts(result.rows);
 return result.added;
}
/* Lápide: registra a exclusão com a família do registro (4º argumento,
   opcional), para a exclusão propagar na família certa; sem família conhecida,
   syncTombstones usa a família ativa como fallback. */
function addTombstone(table,id,at,familyId){
 if(!id)return;
 const rows=readTombstones(),key=table+"|"+String(id),stamp=at||new Date().toISOString(),i=rows.findIndex(x=>x.table_name+"|"+x.record_id===key);
 if(i>=0){if(String(rows[i].deleted_at)<stamp)rows[i].deleted_at=stamp;if(familyId&&!rows[i].family_id)rows[i].family_id=familyId;}
 else rows.push({table_name:table,record_id:String(id),deleted_at:stamp,...(familyId?{family_id:familyId}:{})});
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
 before.forEach((x,id)=>{if(!after.has(id))addTombstone(table,id,now,x.familyId);});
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
 oldDebtMap.forEach((d,id)=>{if(!newDebtMap.has(id)){addTombstone("debts",id,now,d.familyId);(d.payments||[]).forEach(p=>addTombstone("debt_payments",p.id,now,d.familyId));}});
 const beforeBudgets=before.budgets||{};
 if(!db.budgetUpdatedAt||typeof db.budgetUpdatedAt!=="object")db.budgetUpdatedAt={};
 Object.entries(db.budgets||{}).forEach(([month,cats])=>Object.entries(cats||{}).forEach(([category,amount])=>{
  /* Carimbo de edição: sempre que o valor difere da base, o carimbo é o
     atual — inclusive nas edições após a primeira, senão a edição posterior
     perde para o valor remoto no mergeBudgets. */
  if(Number(amount)!==Number(beforeBudgets?.[month]?.[category]))db.budgetUpdatedAt[month+"|"+category]=new Date().toISOString();
 }));
 /* Exclusão de orçamento: a chave some da base local — registra a lápide
    ("mês|categoria") para a exclusão propagar à nuvem e aos outros aparelhos.
    A família do orçamento não fica guardada no aparelho; syncTombstones usa
    a família ativa como fallback nesse caso. */
 Object.entries(beforeBudgets).forEach(([month,cats])=>Object.keys(cats||{}).forEach(category=>{
  if(db.budgets?.[month]?.[category]===undefined)addTombstone("budgets",month+"|"+category,now);
 }));
}
/* Envio: a falha de uma tabela não aborta as demais — cada falha fica
   registrada e a sincronização continua; o contador vai para lastMessage.
   Devolve a lista de falhas (vazia quando tudo foi enviado). */
async function pushLocal(rows,remote,tombstones){
 const dead=new Set(tombstones.map(x=>x.table_name+"|"+x.record_id));
 const viewer=familyRole==="viewer";
 const failures=[];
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
  try{const {error}=await client.from(t).upsert(pending,{onConflict:"id"});if(error)throw error;}
  catch(err){failures.push({table:t,error:String(err.message||err)});console.warn("Agenda Inteligente: envio falhou:",t,err);}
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
    /* Conflito de unicidade: outro aparelho criou a linha no mesmo instante —
       relê e atualiza; se a releitura falhar, registra e segue em vez de
       abortar a sincronização. */
    try{
     const refetched=await getRows("budgets");
     const again=refetched.find(r=>String(r.month).slice(0,7)===String(row.month).slice(0,7)&&r.category===row.category&&((r.family_id||null)===(row.family_id||null)));
     if(again){const {error}=await client.from("budgets").update(payload).eq("id",again.id);if(error)throw error;}
     else failures.push({table:"budgets",error:"conflito 23505 sem linha correspondente na releitura"});
    }catch(retryErr){failures.push({table:"budgets",error:String(retryErr.message||retryErr)});}
   }else failures.push({table:"budgets",error:String(err.message||err)});
  }
 }
 return failures;
}
async function syncTombstones(localRows,familyId=null){
 if(localRows.length){const payload=localRows.map(x=>({user_id:session.user.id,...((x.family_id||familyId)?{family_id:x.family_id||familyId}:{}),table_name:x.table_name,record_id:x.record_id,deleted_at:x.deleted_at}));const {error}=await client.from("sync_deletions").upsert(payload,{onConflict:"user_id,table_name,record_id"});if(error)throw error;}
 const {data,error}=await client.from("sync_deletions").select("table_name,record_id,deleted_at,family_id");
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
 /* Orçamentos: a lápide guarda "mês|categoria". Apaga a linha da nuvem pelo
    mês e pela categoria, restrita às linhas do usuário ou da família da
    lápide — sem esse filtro, apagaria o orçamento da mesma chave em outra
    família. O RLS continua valendo por cima. */
 for(const x of all.filter(x=>x.table_name==="budgets")){
  const [month,category]=String(x.record_id).split("|");
  if(!month||!category)continue;
  try{
   let q=client.from("budgets").delete().eq("month",month+"-01").eq("category",category);
   q=x.family_id?q.or("user_id.eq."+session.user.id+",family_id.eq."+x.family_id):q.eq("user_id",session.user.id);
   const {error:delError}=await q;if(delError)throw delError;
  }catch(delError){console.warn("Agenda Inteligente: exclusão não aplicada na nuvem:","budgets",x.record_id,delError);}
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
async function syncNow(showUI){
 if(!session||syncBusy)return false;
 if(!navigator.onLine){syncState="offline";lastMessage="Sem internet. Seus registros continuam salvos neste aparelho e serão sincronizados quando a conexão voltar.";if(showUI)refreshVisibleStatus();return false;}
 syncBusy=true;syncState="syncing";if(showUI)refreshVisibleStatus();
 let familyWarning="";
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
  /* Família ativa (H2): a escolhida na tela Família vale; sem escolha salva,
     a única família com compartilhamento ativado vence — mesmo havendo duas
     "Mavi" — e, se a ativa salva não compartilha mais, há fallback para a
     única que compartilha ou aviso em vez de deixar tudo pessoal em silêncio.
     A escolha automática é persistida para a tela Família e os próximos syncs. */
  let selectedFamilyId=null;
  try{selectedFamilyId=localStorage.getItem(activeFamilyKey())||null;}catch{}
  const resolution=resolveActiveFamily(familyContexts,selectedFamilyId);
  const active=resolution.active;
  if(active){
   familyRole=active.member_role||"";
   if(active.sharing_enabled){activeFamilyId=active.family_id;familySharingAvailable=true;}
   if(active.family_id!==selectedFamilyId){try{localStorage.setItem(activeFamilyKey(),active.family_id);}catch{}}
  }
  if(familyContextOk){
   if(selectedFamilyId&&!familyContexts.some(c=>c.family_id===selectedFamilyId)){try{localStorage.removeItem(activeFamilyKey());}catch{}}
   familyWarning=familyWarningText(resolution.warning,"");
  }
  writeFamilyAccess({activeFamilyId,role:familyRole,sharingEnabled:!!active?.sharing_enabled,updatedAt:new Date().toISOString()});
  familyRoleSource=familyContextOk?"rpc:get_my_family_sharing_context":"";
  if(familyContextOk){
   /* Remove do aparelho (e da base de comparação, para não gerar exclusões)
      os registros compartilhados de famílias das quais o usuário não faz mais
      parte e que não são dele. Os registros continuam na nuvem com os demais. */
   const baselineForPurge=readBaseline();
   if(purgeOrphanFamilyRows(familyContexts.map(c=>c.family_id),db,baselineForPurge,session.user.id)){
    persistLocal();
    if(baselineForPurge)safeSetItem(baselineKey(),JSON.stringify(baselineForPurge));
   }
  }
  const baselineBeforeSync=readBaseline();
  const longOffline=lastSyncAt&&Date.parse(lastSyncAt)>0&&Date.now()-Date.parse(lastSyncAt)>TOMBSTONE_RETENTION_MS;
  trackLocalChanges();
  let tombstones=await syncTombstones(readTombstones(),activeFamilyId);
  applyTombstones(tombstones,db);
  const fetchFailures=[];
  let remote={};for(const t of tables)remote[t]=await safeGetRows(t,fetchFailures);
  const cloudDb=remoteToLocal(remote,activeFamilyId,session.user.id);
  /* Segunda purga: com o meta remoto dá para saber a família de cada
     orçamento e descartar os de famílias das quais o usuário saiu. */
  if(familyContextOk&&purgeOrphanFamilyRows(familyContexts.map(c=>c.family_id),db,baselineBeforeSync,session.user.id,cloudDb.budgetMeta)){
   persistLocal();
   safeSetItem(baselineKey(),JSON.stringify(baselineBeforeSync));
  }
  if(familyRole==="viewer"){
   /* Somente leitura: edições locais em registros compartilhados são
      descartadas — a versão da nuvem vence e não é enviada de volta nem
      gravada na base de comparação. Registros privados não são tocados. */
   const revertShared=(localRows,remoteRows)=>{
    const remoteById=new Map(remoteRows.map(x=>[String(x.id),x]));
    return localRows.map(x=>{const remote=remoteById.get(String(x.id));return remote&&remote.familyId?remote:x;});
   };
   ["events","cards","bills","incomes"].forEach(t=>{db[t]=revertShared(db[t],cloudDb[t]);});
   const remoteDebtById=new Map(cloudDb.debts.map(x=>[String(x.id),x]));
   db.debts=db.debts.map(d=>{const remote=remoteDebtById.get(String(d.id));return remote&&remote.familyId?{...remote,payments:(remote.payments||[])}:d;});
   /* H16 (resto): um registro compartilhado que só existe neste aparelho
      (criado antes de virar viewer, ou vindo de um backup) não pode subir e
      não pode ficar na base de comparação como se tivesse subido — ele vira
      registro privado do próprio usuário e sincroniza como pessoal. O mesmo
      vale para a dívida (os pagamentos herdam dela). E um familyId local que
      a nuvem não confirma (registro pessoal no servidor) é descartado, para
      o registro voltar a subir como pessoal em vez de ficar fantasma. */
   const privatizeLocalOnlyShared=(localRows,remoteRows)=>{
    const remoteById=new Map(remoteRows.map(x=>[String(x.id),x]));
    localRows.forEach(x=>{
     if(x.isPrivate)return;
     const remote=remoteById.get(String(x.id));
     /* Sem linha remota e com família (local, ou a ativa que o envio
        carimbaria num registro novo): vira privado e sobe como pessoal. */
     if(!remote&&(x.familyId||activeFamilyId)){x.isPrivate=true;x.familyId=null;}
     else if(remote&&!remote.familyId&&x.familyId){x.familyId=null;}
    });
   };
   ["events","cards","bills","incomes"].forEach(t=>privatizeLocalOnlyShared(db[t],cloudDb[t]));
   db.debts.forEach(d=>{
    if(d.isPrivate)return;
    const remote=remoteDebtById.get(String(d.id));
    if(!remote&&(d.familyId||activeFamilyId)){d.isPrivate=true;d.familyId=null;}
    else if(remote&&!remote.familyId&&d.familyId){d.familyId=null;}
   });
  }
  const newConflicts=[...detectConflicts(baselineBeforeSync,db,cloudDb),...mergeBudgets(cloudDb.budgets,cloudDb.budgetMeta,baselineBeforeSync?.budgets,db,tombstones)];
  let conflictsAdded=recordConflicts(newConflicts);
  ["events","cards","bills","incomes"].forEach(t=>{db[t]=mergeVersioned(db[t],cloudDb[t]);});
  const cloudDebtMap=new Map(cloudDb.debts.map(x=>[String(x.id),x]));
  db.debts=mergeVersioned(db.debts,cloudDb.debts).map(d=>{
   const remoteDebt=cloudDebtMap.get(String(d.id));
   if(!remoteDebt)return d;
   return {...d,payments:mergeVersioned(d.payments||[],remoteDebt.payments||[])};
  });
  applyTombstones(tombstones,db);
  persistLocal();
  const rows=localToRemote(db,remote,activeFamilyId,session.user.id,familyRole);
  const pushFailures=await pushLocal(rows,remote,tombstones);
  remote={};for(const t of tables)remote[t]=await safeGetRows(t,fetchFailures);
  const confirmed=remoteToLocal(remote,activeFamilyId,session.user.id);
  ["events","cards","bills","incomes"].forEach(t=>{db[t]=mergeVersioned(db[t],confirmed[t]);});
  const confirmedDebtMap=new Map(confirmed.debts.map(x=>[String(x.id),x]));
  db.debts=mergeVersioned(db.debts,confirmed.debts).map(d=>{
   const remoteDebt=confirmedDebtMap.get(String(d.id));
   return remoteDebt?{...d,payments:mergeVersioned(d.payments||[],remoteDebt.payments||[])}:d;
  });
  conflictsAdded+=recordConflicts(mergeBudgets(confirmed.budgets,confirmed.budgetMeta,baselineBeforeSync?.budgets,db,tombstones));
  applyTombstones(tombstones,db);
  persistLocal();
  await cleanupTombstones();
  safeSetItem(baselineKey(),JSON.stringify(db));
  lastSyncAt=new Date().toISOString();safeSetItem("agendaInteligente_lastCloudSync",lastSyncAt);
  retryCount=0;clearTimeout(retryTimer);syncState="synced";
  lastPushAt=Date.now();
  lastMessage="Sincronização segura concluída. "+db.events.length+" compromisso(s), "+db.bills.length+" parcela(s), "+db.cards.length+" cartão(ões), "+db.incomes.length+" receita(s) e "+db.debts.length+" dívida(s) disponíveis.";
  if(conflictsAdded)lastMessage+=" "+conflictsAdded+" conflito(s) de sincronização registrado(s) — veja em Backup e segurança.";
  const syncFailures=[...fetchFailures,...pushFailures];
  if(syncFailures.length)lastMessage+=" "+syncFailures.length+" falha(s) de sincronização ("+[...new Set(syncFailures.map(f=>f.table))].join(", ")+") — os dados locais foram preservados; tente sincronizar novamente.";
  if(longOffline)lastMessage+=" Este aparelho ficou mais de 90 dias sem sincronizar: confira se nenhum registro excluído reapareceu.";
  if(familyWarning)lastMessage+=" "+familyWarning;
  return true;
 }catch(err){
  syncState=navigator.onLine?"error":"offline";
  const msg=String(err.message||"");
  lastMessage=(familyWarning?familyWarning+" ":"")+(/sync_deletions|updated_at|column .* does not exist|relation .* does not exist/i.test(msg)?"Proteção de sincronização pendente. Confira se supabase/sync_safety.sql e supabase/sync_conflict_fix.sql foram executados no Supabase. Seus dados locais foram preservados. ":"Falha na sincronização: ")+(msg||"verifique conexão, login e permissões.");
  console.error("Agenda Inteligente sync:",err);scheduleRetry();return false;
 }finally{syncBusy=false;if(pendingSync){pendingSync=false;if(session&&navigator.onLine)setTimeout(()=>syncNow(false),0);}if(activeView==="backup"||(showUI&&activeView==="auth"))refreshVisibleStatus();}
}
async function afterLogin(){if(activeView==="auth")renderAuth();startRealtime();await syncNow(true);}
function queueSync(){
 if(!session||!client)return;
 clearTimeout(syncTimer);
 if(!navigator.onLine){syncState="offline";lastMessage="Alteração salva neste aparelho. Aguardando conexão para sincronizar.";return;}
 syncState="idle";
 syncTimer=setTimeout(()=>syncNow(false),1800);
}
/* S-C6: o save() original nunca lança (app.js) e o registro de alterações
   também não pode derrubar o salvamento: antes, um erro em trackLocalChanges
   (ex.: lápide sem espaço) impedia o originalSave() e o registro se perdia.
   A sincronização só é enfileirada quando o salvamento local deu certo. */
const originalSave=save;
save=function(){try{trackLocalChanges();}catch(err){console.error("Agenda Inteligente: falha ao registrar alterações locais:",err);}const ok=originalSave();if(ok!==false)queueSync();return ok;};
const originalSetView=setView;
setView=function(v){if(v==="auth"||v==="account"){activeView="auth";try{localStorage.setItem("agendaInteligente_activeView","auth");}catch{}if(location.hash!=="#view=auth")history.replaceState(null,"","#view=auth");renderAuth();return;}originalSetView(v);};
document.querySelectorAll('[data-view="auth"]').forEach(b=>b.addEventListener("click",()=>{activeView="auth";try{localStorage.setItem("agendaInteligente_activeView","auth");}catch{}if(location.hash!=="#view=auth")history.replaceState(null,"","#view=auth");renderAuth();}));
(async function init(){
 try{client=clientReady();const {data,error}=await client.auth.getSession();if(error)throw error;session=data.session;
  if(activeView==="auth")renderAuth();
  client.auth.onAuthStateChange((event,newSession)=>{session=newSession;if(!newSession)stopRealtime();if(event==="PASSWORD_RECOVERY"){lastMessage="Digite e salve sua nova senha abaixo.";activeView="auth";renderAuth("newpassword");}else if(newSession&&event==="SIGNED_IN"){afterLogin();}});
  if(session){startRealtime();lastMessage="Conta conectada. Verificando dados na nuvem...";await syncNow(false);}
 }catch(err){console.warn("Supabase não inicializado:",err);}
 /* A tela de Backup pode ter nascido com o botão desativado antes da nuvem
    ficar pronta; este evento pede a ela que se refaça (M19). */
 window.dispatchEvent(new Event("agenda-cloud-ready"));
})();
window.addEventListener("online",()=>{if(session){startRealtime();syncState="idle";lastMessage="Conexão restabelecida. Sincronizando alterações...";syncNow(true);}});
window.addEventListener("pagehide",()=>{clearTimeout(realtimeTimer);});
window.addEventListener("offline",()=>{syncState="offline";lastMessage="Sem internet. As alterações ficam salvas neste aparelho até a conexão voltar.";refreshVisibleStatus();});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&session&&navigator.onLine&&!syncBusy)syncNow(false);});
window.AgendaInteligenteCloud={sync:()=>syncNow(true),getStatus:()=>statusInfo(),getClient:()=>clientReady(),getSession:()=>session,getFamilyAccess:()=>readFamilyAccess(),getConflicts:()=>readConflicts().map(({key,...rest})=>rest),clearConflicts:()=>writeConflicts([])};
})();