(function(){
"use strict";
const URL="https://emzpmnnekznhoslfpuui.supabase.co";
const KEY="sb_publishable_6l2-Nhtb3ZgU_RNDeCaEdA_vVLOok1h";
let client=null;
const main=document.querySelector("#mainContent");
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function fmtDate(v){try{const d=new Date(v);return Number.isNaN(d.getTime())?"—":d.toLocaleDateString("pt-BR");}catch{return "—";}}
function note(text,error){const el=document.querySelector("#familyNotice");if(el){el.textContent=text;el.className="auth-message"+(error?" error":"");el.style.display="block";}}
function ready(){if(!client){if(!window.supabase)throw new Error("A conexão ainda está carregando. Atualize a página.");client=window.supabase.createClient(URL,KEY);}return client;}
async function show(){
 document.querySelectorAll("[data-view]").forEach(x=>x.classList.toggle("active",x.dataset.view==="family"));
 main.innerHTML='<div class="auth-wrap"><section class="auth-card family-card"><p class="eyebrow">ORGANIZAÇÃO COMPARTILHADA</p><h2>Família</h2><p class="muted">Crie um grupo familiar e convide pessoas que tenham sua própria conta no Agenda Inteligente.</p><div id="familyNotice" class="auth-message" style="display:none"></div><div id="familyContent"><p class="muted">Carregando...</p></div></section></div>';
 try{
  const c=ready(),{data:{session},error:sessionError}=await c.auth.getSession();if(sessionError)throw sessionError;
  if(!session){document.querySelector("#familyContent").innerHTML='<p class="muted">Entre na aba Conta para acessar o módulo Família.</p>';return;}
  const {data,error}=await c.rpc("get_my_families");if(error)throw error;
  const families=data||[];
  let shareContexts=[];
  const contextResult=await c.rpc("get_my_family_sharing_context");
  if(!contextResult.error)shareContexts=contextResult.data||[];
  else if(!["PGRST202","42883"].includes(contextResult.error.code))throw contextResult.error;
  const sharingById=new Map(shareContexts.map(x=>[x.family_id,!!x.sharing_enabled]));
  const anySharingEnabled=shareContexts.some(x=>x.sharing_enabled);
  /* H2: mesma regra do sync (cloud.js): escolha salva vale; sem ela, a única
     família com compartilhamento ativado vence — mesmo com duas "Mavi" — e
     a escolha automática é persistida. Uma escolha salva que não existe mais
     é descartada. */
  let storedFamilyId=null;
  try{storedFamilyId=localStorage.getItem("agendaInteligente_activeFamily_"+session.user.id)||null;}catch{}
  const familyContexts=families.map(f=>({family_id:f.family_id,sharing_enabled:!!sharingById.get(f.family_id),member_role:f.member_role}));
  const resolution=resolveActiveFamily(familyContexts,storedFamilyId);
  let activeFamilyId=resolution.active?resolution.active.family_id:null;
  if(activeFamilyId&&activeFamilyId!==storedFamilyId){try{localStorage.setItem("agendaInteligente_activeFamily_"+session.user.id,activeFamilyId);}catch{}}
  if(storedFamilyId&&!families.some(f=>f.family_id===storedFamilyId)){try{localStorage.removeItem("agendaInteligente_activeFamily_"+session.user.id);}catch{}}
  const activeFamily=resolution.active?families.find(f=>f.family_id===resolution.active.family_id):null;
  const familyWarning=familyWarningText(resolution.warning,activeFamily?activeFamily.family_name:null);
  const rows=families.map(f=>{
   const isActive=f.family_id===activeFamilyId, isAdmin=f.member_role==="admin";
   /* H2: duas famílias podem ter o mesmo nome — o sufixo do id e o estado do
      compartilhamento distinguem as linhas. */
   const shortId=String(f.family_id||"").slice(0,8);
   const sharingOff=!sharingById.get(f.family_id);
   return '<div class="family-group" data-family-id="'+f.family_id+'"><div><strong>'+esc(f.family_name)+'</strong><small>'+roleLabel(f.member_role)+' · '+Number(f.member_count||0)+' integrante(s)'+(isActive?' · Família ativa':'')+' · id '+esc(shortId)+(sharingOff?' · compartilhamento desativado':'')+'</small></div><div class="family-group-actions">'+(families.length>1&&!isActive?'<button class="secondary-button" data-set-active="'+f.family_id+'">Definir como ativa</button>':"")+(isAdmin?((sharingById.get(f.family_id)?'<span class="family-sharing-active">Compartilhamento ativo</span>':'<button class="secondary-button" data-enable-sharing="'+f.family_id+'" data-family-name="'+esc(f.family_name)+'">Ativar compartilhamento</button>')+'<button class="secondary-button" data-invite="'+f.family_id+'">Convidar</button>'):"")+'<button class="secondary-button" data-leave="'+f.family_id+'" data-family-name="'+esc(f.family_name)+'" data-member-count="'+Number(f.member_count||0)+'" data-is-admin="'+(isAdmin?"1":"")+'">Sair da família</button></div><div class="family-members" data-members-for="'+f.family_id+'"><p class="muted">Carregando integrantes...</p></div>'+(isAdmin?'<div class="family-invites" data-invites-for="'+f.family_id+'"></div>':"")+'</div>';
  }).join("");
  const initialTab="minha";
  document.querySelector("#familyContent").innerHTML='<nav class="family-tabs" role="tablist" aria-label="Seções da família"><button type="button" class="family-tab active" role="tab" aria-selected="true" data-family-tab="minha">Minha família</button><button type="button" class="family-tab" role="tab" aria-selected="false" data-family-tab="criar">Criar família</button><button type="button" class="family-tab" role="tab" aria-selected="false" data-family-tab="aceitar">Aceitar convite</button></nav><section class="family-panel is-active" data-family-panel="minha"><div class="family-panel-heading"><div><p class="eyebrow">GRUPOS E PARTICIPAÇÃO</p><h3>Minhas famílias</h3></div><span class="family-count">'+families.length+'</span></div>'+(rows||'<div class="family-empty"><strong>Você ainda não participa de uma família</strong><span>Crie um grupo ou aceite um convite para começar a organizar atividades compartilhadas.</span></div>')+'</section><section class="family-panel" data-family-panel="criar" hidden><div class="family-panel-heading"><div><p class="eyebrow">NOVO GRUPO</p><h3>Criar uma família</h3><small>Defina um nome para seu grupo familiar</small></div></div><form id="familyCreate" class="family-form"><label for="familyName">Nome da família</label><input id="familyName" name="name" required minlength="2" maxlength="80" placeholder="Ex.: Família Silva"><button class="primary">Criar família</button></form></section><section class="family-panel '+(initialTab==="aceitar"?"is-active":"")+'" data-family-panel="aceitar" hidden><div class="family-panel-heading"><div><p class="eyebrow">VOCÊ RECEBEU UM CONVITE?</p><h3>Entrar em uma família</h3><small>Cole o código enviado pelo administrador</small></div></div><form id="familyAccept" class="family-form"><label for="familyCode">Código do convite</label><input id="familyCode" name="token" required placeholder="Cole o código recebido"><button class="auth-secondary">Aceitar convite</button></form></section><p class="family-safety-note">'+(anySharingEnabled?'Os registros vinculados a esta família ficam visíveis e editáveis por seus integrantes autorizados. Novos lançamentos também serão sincronizados entre os membros.':'Seus registros pessoais continuam privados. Ative o compartilhamento para associar os registros atuais desta conta à família. A ativação é restrita ao administrador.')+'</p>';
  if(familyWarning)note(familyWarning);
  document.querySelectorAll("[data-enable-sharing]").forEach(button=>button.onclick=async()=>{
   const familyId=button.dataset.enableSharing;
   const accepted=window.confirm("Ativar o compartilhamento da família "+button.dataset.familyName+"? Todos os compromissos, receitas, despesas, cartões, orçamentos e dívidas atuais desta conta serão associados ao grupo e ficarão visíveis aos integrantes. Os dados não serão duplicados nem apagados. Deseja continuar?");
   if(!accepted)return;
   button.disabled=true;button.textContent="Ativando...";
   try{
    const {data,error}=await c.rpc("attach_existing_family_data",{p_family_id:familyId});
    if(error)throw error;
    await show();
    note("Compartilhamento ativado. Os registros existentes foram associados à família sem duplicação.");
    if(window.AgendaInteligenteCloud)await window.AgendaInteligenteCloud.sync();
   }catch(error){
    note(error.message||"Não foi possível ativar o compartilhamento. Confira se a migração SQL foi executada.",true);
    button.disabled=false;button.textContent="Tentar novamente";
   }
  });
  document.querySelectorAll("[data-set-active]").forEach(b=>b.onclick=async()=>{
   try{localStorage.setItem("agendaInteligente_activeFamily_"+session.user.id,b.dataset.setActive);}catch{}
   if(window.AgendaInteligenteCloud)await window.AgendaInteligenteCloud.sync();
   await show();
   note("Família ativa alterada. Os novos registros serão compartilhados com ela.");
  });
  document.querySelectorAll("[data-leave]").forEach(b=>b.onclick=async()=>{
   const name=b.dataset.familyName,count=Number(b.dataset.memberCount||0),isAdmin=b.dataset.isAdmin==="1";
   const extra=count<=1?" Você é o último integrante: a família será excluída e seus registros deixarão de ser compartilhados, mas continuam com você.":(isAdmin?" Você é o administrador: o integrante mais antigo assumirá a administração.":"");
   if(!window.confirm("Sair da família "+name+"? Seus registros compartilhados deixarão de ser visíveis para a família, mas continuam com você."+extra))return;
   b.disabled=true;
   try{
    const {error}=await c.rpc("leave_family",{p_family_id:b.dataset.leave});
    if(error)throw error;
    if(window.AgendaInteligenteCloud)await window.AgendaInteligenteCloud.sync();
    await show();
    note("Você saiu da família "+name+".");
   }catch(x){note(x.message||"Não foi possível sair da família.",true);b.disabled=false;}
  });
  loadFamilyDetails();
  async function loadFamilyDetails(){
   for(const f of families){
    const box=document.querySelector('[data-members-for="'+f.family_id+'"]');
    if(box){
     try{
      const {data,error}=await c.rpc("get_my_family_members",{p_family_id:f.family_id});
      if(error)throw error;
      const members=data||[];
      box.innerHTML='<div class="family-members-heading"><strong>Integrantes</strong></div>'+(members.length?members.map(m=>{
       const isSelf=m.user_id===session.user.id, canManage=f.member_role==="admin"&&!isSelf;
       return '<div class="family-member-row"><div><strong>'+esc(m.email||"")+'</strong><small>'+roleLabel(m.role)+(isSelf?" · você":"")+' · desde '+fmtDate(m.joined_at)+'</small></div>'+(canManage?'<div class="family-member-actions"><select data-role-change="'+m.user_id+'" data-family-id="'+f.family_id+'" data-current-role="'+m.role+'" aria-label="Papel de '+esc(m.email||"")+'"><option value="member" '+(m.role==="member"?"selected":"")+'>Editor</option><option value="viewer" '+(m.role==="viewer"?"selected":"")+'>Somente leitura</option></select><button class="danger-button" data-remove-member="'+m.user_id+'" data-family-id="'+f.family_id+'" data-email="'+esc(m.email||"")+'">Remover</button></div>':"")+'</div>';
      }).join(""):'<p class="muted">Nenhum integrante encontrado.</p>');
     }catch(x){box.innerHTML='<p class="muted">Não foi possível carregar os integrantes.</p>';}
    }
    if(f.member_role==="admin"){
     const invBox=document.querySelector('[data-invites-for="'+f.family_id+'"]');
     if(invBox){
      try{
       const {data,error}=await c.rpc("get_my_family_invitations",{p_family_id:f.family_id});
       if(error)throw error;
       const invites=data||[];
       invBox.innerHTML=invites.length?'<div class="family-members-heading"><strong>Convites pendentes</strong></div>'+invites.map(inv=>'<div class="family-invite-row"><div><strong>'+esc(inv.invited_email||"")+'</strong><small>Expira em '+fmtDate(inv.expires_at)+'</small></div><button class="secondary-button" data-revoke-invite="'+inv.invitation_id+'" data-email="'+esc(inv.invited_email||"")+'">Revogar</button></div>').join(""):"";
      }catch(x){invBox.innerHTML="";}
     }
    }
   }
   document.querySelectorAll("[data-role-change]").forEach(sel=>sel.onchange=async()=>{
    const next=sel.value,prev=sel.dataset.currentRole;
    if(next===prev)return;
    sel.disabled=true;
    try{
     const {error}=await c.rpc("change_family_member_role",{p_family_id:sel.dataset.familyId,p_user_id:sel.dataset.roleChange,p_role:next});
     if(error)throw error;
     sel.dataset.currentRole=next;
     note("Papel alterado para "+(next==="viewer"?"somente leitura":"editor")+".");
    }catch(x){note(x.message||"Não foi possível mudar o papel.",true);sel.value=prev;}
    finally{sel.disabled=false;}
   });
   document.querySelectorAll("[data-remove-member]").forEach(b=>b.onclick=async()=>{
    if(!window.confirm("Remover "+b.dataset.email+" da família? Os registros compartilhados por essa pessoa deixarão de ser visíveis para a família."))return;
    b.disabled=true;
    try{
     const {error}=await c.rpc("remove_family_member",{p_family_id:b.dataset.familyId,p_user_id:b.dataset.removeMember});
     if(error)throw error;
     await show();
     note("Integrante removido.");
    }catch(x){note(x.message||"Não foi possível remover o integrante.",true);b.disabled=false;}
   });
   document.querySelectorAll("[data-revoke-invite]").forEach(b=>b.onclick=async()=>{
    if(!window.confirm("Revogar o convite para "+b.dataset.email+"? O código deixará de funcionar."))return;
    b.disabled=true;
    try{
     const {error}=await c.rpc("revoke_family_invitation",{p_invitation_id:b.dataset.revokeInvite});
     if(error)throw error;
     await show();
     note("Convite revogado.");
    }catch(x){note(x.message||"Não foi possível revogar o convite.",true);b.disabled=false;}
   });
  }
  document.querySelectorAll("[data-family-tab]").forEach(tab=>tab.onclick=()=>{const selected=tab.dataset.familyTab,wasOpen=tab.classList.contains("active");document.querySelectorAll("[data-family-tab]").forEach(item=>{const active=!wasOpen&&item===tab;item.classList.toggle("active",active);item.setAttribute("aria-selected",String(active));});document.querySelectorAll("[data-family-panel]").forEach(panel=>{const active=!wasOpen&&panel.dataset.familyPanel===selected;panel.classList.toggle("is-active",active);panel.hidden=!active;});});
  document.querySelector("#familyCreate").onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector("button");b.disabled=true;try{const {error}=await c.rpc("create_family",{p_name:new FormData(e.currentTarget).get("name")});if(error)throw error;await show();note("Família criada. Você é o administrador.");}catch(x){note(x.message||"Não foi possível criar a família. Confira se a migração SQL foi executada.",true);}finally{b.disabled=false;}};
  document.querySelector("#familyAccept").onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector("button");b.disabled=true;try{const token=String(new FormData(e.currentTarget).get("token")||"").trim();const {error}=await c.rpc("accept_family_invitation",{p_token:token});if(error)throw error;await show();note("Convite aceito. Você agora faz parte da família.");}catch(x){note(x.message||"Não foi possível aceitar o convite.",true);}finally{b.disabled=false;}};
  document.querySelectorAll("[data-invite]").forEach(b=>b.onclick=()=>{
   const parent=b.closest(".family-group");
   const current=parent.querySelector(".family-invite-form");
   if(current){current.remove();b.textContent="Convidar";return;}
   const form=document.createElement("form");
   form.className="family-invite-form";
   form.innerHTML='<label>E-mail da pessoa convidada</label><input type="email" name="email" autocomplete="email" required placeholder="nome@exemplo.com"><div class="family-invite-form-actions"><button type="submit" class="primary">Gerar convite</button><button type="button" class="auth-secondary" data-cancel-invite>Cancelar</button></div>';
   parent.appendChild(form);
   b.textContent="Fechar";
   form.querySelector("[data-cancel-invite]").onclick=()=>{form.remove();b.textContent="Convidar";};
   form.onsubmit=async e=>{
    e.preventDefault();
    const submit=form.querySelector('[type="submit"]');
    const email=String(new FormData(form).get("email")||"").trim().toLowerCase();
    if(!email)return;
    submit.disabled=true;submit.textContent="Gerando...";
    try{
     const {data,error}=await c.rpc("invite_family_member",{p_family_id:b.dataset.invite,p_email:email});
     if(error)throw error;
     const token=data&&data[0]&&data[0].invitation_token;
     if(!token)throw new Error("O convite não foi gerado.");
     const expiry=data[0].invitation_expires_at?new Date(data[0].invitation_expires_at):null;
     const expiryText=expiry&&!Number.isNaN(expiry.getTime())?expiry.toLocaleDateString("pt-BR"):"em 7 dias";
     const appUrl="https://swagtop411-max.github.io/Agenda-inteligente/";
     const inviteText="Você foi convidado(a) para a família no Agenda Inteligente!\n\n1. Abra o aplicativo pelo navegador: "+appUrl+"\n2. Entre ou crie sua conta usando este e-mail: "+email+"\n3. Acesse Menu > Família e cole o código abaixo.\n\nCódigo do convite: "+token+"\nValidade até: "+expiryText+"\n\nNão precisa baixar pela Play Store. Você pode adicionar o aplicativo à tela inicial do celular.";
     form.innerHTML='<div class="family-invite-success"><strong>Convite gerado!</strong><p>Envie para '+esc(email)+'. Validade: '+esc(expiryText)+'.</p><div class="family-invite-form-actions"><button type="button" class="primary" data-share-invite>Compartilhar convite</button><button type="button" class="auth-secondary" data-copy-invite>Copiar mensagem e código</button></div></div>';
     form.querySelector("[data-share-invite]").onclick=async()=>{
      try{
       if(navigator.share)await navigator.share({title:"Convite — Agenda Inteligente",text:inviteText});
       else{await navigator.clipboard.writeText(inviteText);note("Convite copiado! Abra o WhatsApp e cole a mensagem.",false);}
      }catch(x){if(x.name!=="AbortError")note("Não foi possível compartilhar. Use Copiar mensagem e código.",true);}
     };
     form.querySelector("[data-copy-invite]").onclick=async()=>{
      try{await navigator.clipboard.writeText(inviteText);note("Convite copiado! Abra o WhatsApp e cole a mensagem.",false);}
      catch(x){
       const area=document.createElement("textarea");area.value=inviteText;area.setAttribute("readonly","");area.style.position="fixed";area.style.opacity="0";document.body.appendChild(area);area.select();const copied=document.execCommand("copy");area.remove();
       note(copied?"Convite copiado! Abra o WhatsApp e cole a mensagem.":"Não foi possível copiar automaticamente. Tente compartilhar pelo botão acima.",!copied);
      }
     };
    }catch(x){note(x.message||"Não foi possível gerar o convite.",true);submit.disabled=false;submit.textContent="Tentar novamente";}
   };
   form.querySelector("input").focus();
  });
 }catch(x){document.querySelector("#familyContent").innerHTML='<p class="muted">A base de Família ainda precisa ser preparada no Supabase. Execute o arquivo <strong>supabase/family.sql</strong> no SQL Editor do projeto e depois atualize o aplicativo.</p>';note(x.message||"Não foi possível carregar as famílias.",true);}
}
window.AgendaInteligenteFamily={open:show};
window.dispatchEvent(new Event("agenda-family-ready"));
const initialRoute=String(location.hash||"").replace(/^#(?:view=)?/,"").trim();
if(initialRoute==="family")show();
})();