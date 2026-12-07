-- Agenda Inteligente: família completa — papéis, privacidade por registro,
-- saída e remoção de integrantes, revogação de convites e exclusão de conta
-- para quem é o único integrante da família.
--
-- Pré-requisitos: supabase/family.sql e supabase/family_sharing.sql já
-- executados. Migração aditiva e idempotente (segura para execução repetida).
-- Os comandos são executados um a um, sem bloco begin/commit, para funcionar
-- também pelo endpoint de SQL da Management API.
--
-- Decisões de produto (também documentadas no README):
-- * Papéis: 'admin' = dono da família, 'member' = editor, 'viewer' = somente
--   leitura. O administrador pode mudar o papel de um integrante entre editor
--   e somente leitura; não há promoção a administrador. Quando o administrador
--   sai e restam integrantes, o integrante mais antigo vira administrador.
-- * Quem sai (ou é removido) tem os próprios registros desvinculados da
--   família (family_id passa a null): os registros deixam de ser
--   compartilhados, mas não são apagados. Se era o único integrante, a
--   família é excluída junto.
-- * Registros privados (is_private) nunca recebem family_id e nunca são
--   incluídos no compartilhamento nem na ativação de dados existentes.
--   Orçamentos não têm privacidade por registro: são um mapa mês/categoria
--   sem dono por linha, então seguem o compartilhamento da família.
-- * Somente leitura é reforçado no banco (RLS): quem é 'viewer' pode ler os
--   registros compartilhados, mas não pode inserir, alterar nem excluir
--   nenhum registro compartilhado — nem os próprios, enquanto estiverem
--   compartilhados. Registros privados continuam editáveis pelo dono.

-- 0. Pré-requisito.
do $$
begin
  if to_regclass('public.family_members') is null then
    raise exception 'Execute supabase/family.sql e supabase/family_sharing.sql antes desta migração.';
  end if;
end $$;

-- 1. Papel "viewer" (somente leitura). 'admin' = dono, 'member' = editor.
alter table public.family_members drop constraint if exists family_members_role_check;
alter table public.family_members add constraint family_members_role_check check (role in ('admin','member','viewer'));

-- 2. Privacidade por registro (exceto orçamentos, ver cabeçalho).
alter table public.events add column if not exists is_private boolean not null default false;
alter table public.cards add column if not exists is_private boolean not null default false;
alter table public.bills add column if not exists is_private boolean not null default false;
alter table public.incomes add column if not exists is_private boolean not null default false;
alter table public.debts add column if not exists is_private boolean not null default false;
alter table public.debt_payments add column if not exists is_private boolean not null default false;

-- Um registro privado nunca pertence a uma família.
do $$
declare t text;
begin
  foreach t in array array['events','cards','bills','incomes','debts','debt_payments'] loop
    if not exists (select 1 from pg_constraint where conname = t || '_private_no_family_check') then
      execute format('alter table public.%I add constraint %I check (not is_private or family_id is null)', t, t || '_private_no_family_check');
    end if;
  end loop;
end $$;

-- 3. Auxiliar: o usuário é dono (admin) ou editor (member) desta família?
create or replace function public.is_family_editor(p_family_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_family_id is not null and exists(
    select 1 from public.family_members m
    where m.family_id = p_family_id
      and m.user_id = (select auth.uid())
      and m.role in ('admin','member')
  );
$$;

revoke all on function public.is_family_editor(uuid) from public;
grant execute on function public.is_family_editor(uuid) to authenticated;

-- 4. RLS por papel: a política única "Family members access <tabela>" (FOR ALL)
-- vira quatro políticas. Leitura continua para todos os integrantes; escrita
-- em registros compartilhados exige papel de dono ou editor.
do $$
declare t text;
begin
  foreach t in array array['events','cards','bills','incomes','budgets','debts','debt_payments'] loop
    execute format('drop policy if exists %I on public.%I', 'Family members access ' || t, t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()) or public.is_family_member(family_id))', 'Family members read ' || t, t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id)))', 'Family members insert ' || t, t);
    execute format('create policy %I on public.%I for update to authenticated using ((user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id))) or (family_id is not null and public.is_family_editor(family_id))) with check ((user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id))) or (family_id is not null and public.is_family_editor(family_id)))', 'Family members update ' || t, t);
    execute format('create policy %I on public.%I for delete to authenticated using ((user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id))) or (family_id is not null and public.is_family_editor(family_id)))', 'Family members delete ' || t, t);
  end loop;
end $$;

-- Tombstones: leitura para integrantes; escrita de exclusão compartilhada
-- exige papel de dono ou editor; cada um só gerencia os próprios registros.
drop policy if exists "Family members access sync deletions" on public.sync_deletions;
drop policy if exists "Family members read sync deletions" on public.sync_deletions;
create policy "Family members read sync deletions"
  on public.sync_deletions for select to authenticated
  using (user_id = (select auth.uid()) or public.is_family_member(family_id));
drop policy if exists "Family members insert sync deletions" on public.sync_deletions;
create policy "Family members insert sync deletions"
  on public.sync_deletions for insert to authenticated
  with check (user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id)));
drop policy if exists "Family members manage own sync deletions" on public.sync_deletions;
create policy "Family members manage own sync deletions"
  on public.sync_deletions for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "Family members delete own sync deletions" on public.sync_deletions;
create policy "Family members delete own sync deletions"
  on public.sync_deletions for delete to authenticated
  using (user_id = (select auth.uid()));

-- 5. Guarda de propriedade: permite desvincular (family_id -> null) pelo dono
-- do registro ou pelo administrador da família, além da anexação já existente
-- (registro próprio sem família, pelo administrador da família de destino).
-- Pagamentos de dívida passam a herdar family_id e is_private da dívida.
create or replace function public.guard_family_record_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_debt_family uuid;
  v_debt_private boolean;
begin
 if tg_op='INSERT' then
  if new.user_id is distinct from (select auth.uid()) then
   raise exception 'O registro novo deve pertencer à conta autenticada.';
  end if;
  if new.is_private and new.family_id is not null then
   raise exception 'Um registro privado não pode pertencer a uma família.';
  end if;
  if new.family_id is not null and not public.is_family_member(new.family_id) then
   raise exception 'Você não participa desta família.';
  end if;
 else
  if new.user_id is distinct from old.user_id then
   raise exception 'Não é permitido transferir a propriedade original do registro.';
  end if;
  if new.is_private and new.family_id is not null then
   raise exception 'Um registro privado não pode pertencer a uma família.';
  end if;
  if new.family_id is distinct from old.family_id then
   if new.family_id is null then
    -- Desvincular: só o dono do registro ou o administrador da família.
    if old.user_id is distinct from (select auth.uid())
       and not exists(select 1 from public.family_members m
         where m.family_id = old.family_id and m.user_id = (select auth.uid()) and m.role = 'admin') then
     raise exception 'Não é permitido remover o vínculo familiar deste registro.';
    end if;
   elsif old.family_id is null
      and old.user_id = (select auth.uid())
      and exists(select 1 from public.family_members m
        where m.family_id = new.family_id and m.user_id = (select auth.uid()) and m.role = 'admin') then
    -- Anexar registro próprio sem família (regra existente): permitido.
    null;
   else
    raise exception 'Não é permitido alterar o vínculo familiar deste registro.';
   end if;
  end if;
  if new.family_id is not null and not public.is_family_member(new.family_id) then
   raise exception 'Você não participa desta família.';
  end if;
 end if;

 if tg_table_name='debt_payments' then
  select d.family_id, d.is_private into v_debt_family, v_debt_private
  from public.debts d where d.id = new.debt_id;
  if not found then
   raise exception 'Dívida não encontrada.';
  end if;
  -- O pagamento sempre segue a dívida: mesma família e mesma privacidade.
  new.family_id := v_debt_family;
  new.is_private := v_debt_private;
 end if;
 return new;
end;
$$;

-- 6. Ativação de dados existentes: registros privados nunca são associados.
create or replace function public.attach_existing_family_data(p_family_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_counts jsonb;
begin
 if v_uid is null then raise exception 'É necessário entrar na conta.'; end if;
 if not exists(select 1 from public.family_members m where m.family_id=p_family_id and m.user_id=v_uid and m.role='admin') then
  raise exception 'Somente o administrador pode compartilhar os registros atuais.';
 end if;

 if exists(
  select 1 from public.events where user_id=v_uid and family_id is not null and family_id<>p_family_id
  union all select 1 from public.cards where user_id=v_uid and family_id is not null and family_id<>p_family_id
  union all select 1 from public.bills where user_id=v_uid and family_id is not null and family_id<>p_family_id
  union all select 1 from public.incomes where user_id=v_uid and family_id is not null and family_id<>p_family_id
  union all select 1 from public.budgets where user_id=v_uid and family_id is not null and family_id<>p_family_id
  union all select 1 from public.debts where user_id=v_uid and family_id is not null and family_id<>p_family_id
  union all select 1 from public.debt_payments where user_id=v_uid and family_id is not null and family_id<>p_family_id
 ) then raise exception 'Há registros já vinculados a outra família. Nenhuma alteração foi aplicada.'; end if;

 update public.events set family_id=p_family_id where user_id=v_uid and family_id is null and not coalesce(is_private, false);
 update public.cards set family_id=p_family_id where user_id=v_uid and family_id is null and not coalesce(is_private, false);
 update public.bills set family_id=p_family_id where user_id=v_uid and family_id is null and not coalesce(is_private, false);
 update public.incomes set family_id=p_family_id where user_id=v_uid and family_id is null and not coalesce(is_private, false);
 update public.budgets set family_id=p_family_id where user_id=v_uid and family_id is null;
 update public.debts set family_id=p_family_id where user_id=v_uid and family_id is null and not coalesce(is_private, false);
 update public.debt_payments p set family_id=d.family_id
 from public.debts d where p.debt_id=d.id and d.user_id=v_uid and d.family_id=p_family_id and p.family_id is null;

 update public.family_groups set sharing_enabled=true where id=p_family_id;

 select jsonb_build_object(
  'events',(select count(*) from public.events where family_id=p_family_id),
  'cards',(select count(*) from public.cards where family_id=p_family_id),
  'bills',(select count(*) from public.bills where family_id=p_family_id),
  'incomes',(select count(*) from public.incomes where family_id=p_family_id),
  'budgets',(select count(*) from public.budgets where family_id=p_family_id),
  'debts',(select count(*) from public.debts where family_id=p_family_id),
  'debt_payments',(select count(*) from public.debt_payments where family_id=p_family_id)
 ) into v_counts;
 return v_counts;
end;
$$;

-- 7. Contexto de compartilhamento passa a incluir o papel do usuário.
-- O tipo de retorno muda (nova coluna member_role): é preciso remover antes.
drop function if exists public.get_my_family_sharing_context();
create or replace function public.get_my_family_sharing_context()
returns table(family_id uuid, sharing_enabled boolean, member_role text)
language sql stable security definer set search_path = ''
as $$
 select g.id, g.sharing_enabled, m.role
 from public.family_groups g
 join public.family_members m on m.family_id = g.id
 where m.user_id = (select auth.uid())
 order by g.created_at desc;
$$;

-- 8. Lista de integrantes (somente para quem participa da família).
create or replace function public.get_my_family_members(p_family_id uuid)
returns table(user_id uuid, email text, role text, joined_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, u.email, m.role, m.joined_at
  from public.family_members m
  join auth.users u on u.id = m.user_id
  where m.family_id = p_family_id
    and exists(select 1 from public.family_members me
               where me.family_id = p_family_id and me.user_id = (select auth.uid()))
  order by m.joined_at asc;
$$;

revoke all on function public.get_my_family_members(uuid) from public;
grant execute on function public.get_my_family_members(uuid) to authenticated;

-- 9. Convites pendentes (somente para o administrador da família).
create or replace function public.get_my_family_invitations(p_family_id uuid)
returns table(invitation_id uuid, invited_email text, status text, expires_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select i.id, i.invited_email, i.status, i.expires_at, i.created_at
  from public.family_invitations i
  where i.family_id = p_family_id
    and i.status = 'pending'
    and exists(select 1 from public.family_members me
               where me.family_id = p_family_id and me.user_id = (select auth.uid()) and me.role = 'admin')
  order by i.created_at desc;
$$;

revoke all on function public.get_my_family_invitations(uuid) from public;
grant execute on function public.get_my_family_invitations(uuid) to authenticated;

-- 10. Sair da família. Os registros criados por quem sai deixam de ser
-- compartilhados (family_id passa a null) sem serem apagados. Se era o único
-- integrante, a família é excluída junto. Se era o administrador e restam
-- integrantes, o mais antigo vira administrador.
create or replace function public.leave_family(p_family_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_members integer;
  v_admins integer;
  v_new_admin uuid;
  v_deleted boolean := false;
begin
  if v_uid is null then raise exception 'É necessário entrar na conta.'; end if;
  if not exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = v_uid) then
    raise exception 'Você não participa desta família.';
  end if;

  update public.events set family_id = null where user_id = v_uid and family_id = p_family_id;
  update public.cards set family_id = null where user_id = v_uid and family_id = p_family_id;
  update public.bills set family_id = null where user_id = v_uid and family_id = p_family_id;
  update public.incomes set family_id = null where user_id = v_uid and family_id = p_family_id;
  update public.debts set family_id = null where user_id = v_uid and family_id = p_family_id;
  update public.debt_payments set family_id = null where user_id = v_uid and family_id = p_family_id;
  update public.budgets set family_id = null where user_id = v_uid and family_id = p_family_id;

  delete from public.family_members where family_id = p_family_id and user_id = v_uid;

  select count(*) into v_members from public.family_members where family_id = p_family_id;
  if v_members = 0 then
    delete from public.family_groups where id = p_family_id;
    v_deleted := true;
  else
    select count(*) into v_admins from public.family_members where family_id = p_family_id and role = 'admin';
    if v_admins = 0 then
      select user_id into v_new_admin from public.family_members
      where family_id = p_family_id order by joined_at asc limit 1;
      update public.family_members set role = 'admin' where family_id = p_family_id and user_id = v_new_admin;
    end if;
  end if;

  return jsonb_build_object('family_deleted', v_deleted, 'new_admin_user_id', v_new_admin);
end;
$$;

revoke all on function public.leave_family(uuid) from public;
grant execute on function public.leave_family(uuid) to authenticated;

-- 11. Remover integrante (somente o administrador; nunca a si mesmo).
-- Os registros do integrante removido deixam de ser compartilhados, como na saída.
create or replace function public.remove_family_member(p_family_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'É necessário entrar na conta.'; end if;
  if p_user_id = v_uid then raise exception 'Para sair da família, use a opção "Sair da família".'; end if;
  if not exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = v_uid and m.role = 'admin') then
    raise exception 'Somente o administrador da família pode remover integrantes.';
  end if;
  if not exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = p_user_id) then
    raise exception 'Esta pessoa não participa desta família.';
  end if;
  if exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = p_user_id and m.role = 'admin') then
    raise exception 'Não é possível remover o administrador da família.';
  end if;

  update public.events set family_id = null where user_id = p_user_id and family_id = p_family_id;
  update public.cards set family_id = null where user_id = p_user_id and family_id = p_family_id;
  update public.bills set family_id = null where user_id = p_user_id and family_id = p_family_id;
  update public.incomes set family_id = null where user_id = p_user_id and family_id = p_family_id;
  update public.debts set family_id = null where user_id = p_user_id and family_id = p_family_id;
  update public.debt_payments set family_id = null where user_id = p_user_id and family_id = p_family_id;
  update public.budgets set family_id = null where user_id = p_user_id and family_id = p_family_id;

  delete from public.family_members where family_id = p_family_id and user_id = p_user_id;
  return true;
end;
$$;

revoke all on function public.remove_family_member(uuid, uuid) from public;
grant execute on function public.remove_family_member(uuid, uuid) to authenticated;

-- 12. Revogar convite pendente (somente o administrador da família).
create or replace function public.revoke_family_invitation(p_invitation_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_family_id uuid;
begin
  if v_uid is null then raise exception 'É necessário entrar na conta.'; end if;
  select family_id into v_family_id from public.family_invitations where id = p_invitation_id;
  if v_family_id is null then raise exception 'Convite não encontrado.'; end if;
  if not exists(select 1 from public.family_members m where m.family_id = v_family_id and m.user_id = v_uid and m.role = 'admin') then
    raise exception 'Somente o administrador da família pode revogar convites.';
  end if;
  update public.family_invitations set status = 'revoked' where id = p_invitation_id and status = 'pending';
  if not found then raise exception 'Este convite já foi usado, revogado ou expirou.'; end if;
  return true;
end;
$$;

revoke all on function public.revoke_family_invitation(uuid) from public;
grant execute on function public.revoke_family_invitation(uuid) to authenticated;

-- 13. Mudar o papel de um integrante entre editor e somente leitura
-- (somente o administrador; nunca a si mesmo e nunca outro administrador).
create or replace function public.change_family_member_role(p_family_id uuid, p_user_id uuid, p_role text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'É necessário entrar na conta.'; end if;
  if p_role not in ('member','viewer') then raise exception 'O papel deve ser editor ou somente leitura.'; end if;
  if p_user_id = v_uid then raise exception 'Não é possível mudar o próprio papel.'; end if;
  if not exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = v_uid and m.role = 'admin') then
    raise exception 'Somente o administrador da família pode mudar papéis.';
  end if;
  if not exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = p_user_id) then
    raise exception 'Esta pessoa não participa desta família.';
  end if;
  if exists(select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = p_user_id and m.role = 'admin') then
    raise exception 'Não é possível mudar o papel do administrador da família.';
  end if;
  update public.family_members set role = p_role where family_id = p_family_id and user_id = p_user_id;
  return true;
end;
$$;

revoke all on function public.change_family_member_role(uuid, uuid, text) from public;
grant execute on function public.change_family_member_role(uuid, uuid, text) to authenticated;

-- 14. Redefinição de dados: quem é o único integrante de uma família pode
-- redefinir (a família vazia é removida junto); com outros integrantes,
-- o bloqueio de proteção continua valendo.
create or replace function public.reset_my_app_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_counts jsonb;
begin
  if v_uid is null then
    raise exception 'Faça login para redefinir os dados.';
  end if;

  -- Famílias em que o usuário é o único integrante são removidas junto.
  delete from public.family_groups g
  where g.id in (select family_id from public.family_members where user_id = v_uid)
    and not exists (select 1 from public.family_members m where m.family_id = g.id and m.user_id <> v_uid);

  if exists (
    select 1
    from public.family_members mine
    join public.family_members others
      on others.family_id = mine.family_id
     and others.user_id <> v_uid
    where mine.user_id = v_uid
  ) then
    raise exception 'Sua conta participa de uma família com outros integrantes. Para proteger os dados compartilhados, saia da família na tela Família antes de redefinir.';
  end if;

  delete from public.debt_payments where user_id = v_uid;
  delete from public.bills where user_id = v_uid;
  delete from public.events where user_id = v_uid;
  delete from public.cards where user_id = v_uid;
  delete from public.incomes where user_id = v_uid;
  delete from public.budgets where user_id = v_uid;
  delete from public.debts where user_id = v_uid;
  if to_regclass('public.sync_deletions') is not null then
    execute 'delete from public.sync_deletions where user_id = $1' using v_uid;
  end if;
  if to_regclass('public.push_subscriptions') is not null then
    execute 'delete from public.push_subscriptions where user_id = $1' using v_uid;
  end if;

  select jsonb_build_object(
    'events', (select count(*) from public.events where user_id = v_uid),
    'bills', (select count(*) from public.bills where user_id = v_uid),
    'cards', (select count(*) from public.cards where user_id = v_uid),
    'incomes', (select count(*) from public.incomes where user_id = v_uid),
    'budgets', (select count(*) from public.budgets where user_id = v_uid),
    'debts', (select count(*) from public.debts where user_id = v_uid)
  ) into v_counts;

  return v_counts;
end;
$$;

revoke all on function public.reset_my_app_data() from public;
grant execute on function public.reset_my_app_data() to authenticated;
