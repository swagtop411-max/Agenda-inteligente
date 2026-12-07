-- Agenda Inteligente — correção H10 (varredura de família): colisão de
-- orçamento ao sair / remover integrante / ativar compartilhamento.
--
-- PENDENTE DE REVISÃO — NÃO EXECUTAR antes de verificar o estado real do
-- banco. Não se sabe quais migrações já foram publicadas no projeto.
--
-- O problema: leave_family (§10), remove_family_member (§11) e
-- attach_existing_family_data (§6) de family_complete.sql fazem
-- `update budgets set family_id = ...` sem tratar colisão. Dois índices
-- únicos podem barrar o UPDATE com 23505:
-- * schema.sql: unique (user_id, month, category) — linha pessoal;
-- * sync_conflict_fix.sql: unique (family_id, month, category) onde
--   family_id não é nulo — linha compartilhada.
-- Ao sair da família, a linha compartilhada volta a ser pessoal e pode
-- colidir com uma linha pessoal do mesmo mês/categoria criada depois; ao
-- ativar o compartilhamento, a linha pessoal pode colidir com uma linha que
-- outro integrante já tem na família para o mesmo mês/categoria.
--
-- A correção: antes de cada UPDATE de budgets, a função auxiliar
-- drop_colliding_budget compara a linha que vai mudar com a linha que já
-- ocupa a chave de destino e apaga a mais antiga (updated_at; desempate
-- pelo id). Se a linha que vai mudar for a mais antiga, é ela que é apagada
-- e o UPDATE seguinte simplesmente não a encontra — nenhum erro, nenhum
-- dado duplicado. O valor que sobrevive é sempre o mais recente.
--
-- Pré-requisito: supabase/sync_safety.sql (coluna budgets.updated_at) e
-- family_complete.sql. Aplique DEPOIS de
-- family_sweep_h8_canonical_functions.sql (este arquivo redefine
-- attach_existing_family_data com a versão §6 + o tratamento de colisão).
-- Orçamentos não têm lápide (sync_deletions não aceita 'budgets'): a
-- mesclagem por updated_at do app continua sendo a proteção para o caso de
-- dois aparelhos criarem o mesmo orçamento ao mesmo tempo.

-- 0. Auxiliar: apaga a mais antiga das duas linhas que colidiriam na chave
-- de destino. p_family_id null = destino é a linha pessoal de p_user_id;
-- caso contrário, destino é qualquer linha já naquela família.
create or replace function public.drop_colliding_budget(
  p_user_id uuid, p_family_id uuid, p_month date, p_category text, p_incoming_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_other public.budgets%rowtype;
  v_incoming public.budgets%rowtype;
begin
  if p_family_id is null then
    select * into v_other from public.budgets
    where user_id = p_user_id and family_id is null
      and month = p_month and category = p_category and id <> p_incoming_id;
  else
    select * into v_other from public.budgets
    where family_id = p_family_id
      and month = p_month and category = p_category and id <> p_incoming_id;
  end if;
  if not found then return; end if;
  select * into v_incoming from public.budgets where id = p_incoming_id;
  if not found then return; end if;
  -- Mantém a mais recente (updated_at; desempate pelo id para ser determinístico).
  if (coalesce(v_other.updated_at, v_other.created_at), v_other.id)
     >= (coalesce(v_incoming.updated_at, v_incoming.created_at), v_incoming.id) then
    delete from public.budgets where id = p_incoming_id;
  else
    delete from public.budgets where id = v_other.id;
  end if;
end;
$$;

revoke all on function public.drop_colliding_budget(uuid, uuid, date, text, uuid) from public;
grant execute on function public.drop_colliding_budget(uuid, uuid, date, text, uuid) to authenticated;

-- 1. Sair da família — family_complete.sql §10 + tratamento de colisão.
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
  v_b record;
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
  -- Orçamentos: resolve a colisão com a linha pessoal do mesmo mês/categoria
  -- antes de desvincular, ou o índice unique (user_id, month, category) barra.
  for v_b in select id, month, category from public.budgets where user_id = v_uid and family_id = p_family_id loop
    perform public.drop_colliding_budget(v_uid, null, v_b.month, v_b.category, v_b.id);
  end loop;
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

-- 2. Remover integrante — family_complete.sql §11 + tratamento de colisão.
create or replace function public.remove_family_member(p_family_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b record;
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
  -- Orçamentos: mesma colisão de leave_family, para o integrante removido.
  for v_b in select id, month, category from public.budgets where user_id = p_user_id and family_id = p_family_id loop
    perform public.drop_colliding_budget(p_user_id, null, v_b.month, v_b.category, v_b.id);
  end loop;
  update public.budgets set family_id = null where user_id = p_user_id and family_id = p_family_id;

  delete from public.family_members where family_id = p_family_id and user_id = p_user_id;
  return true;
end;
$$;

revoke all on function public.remove_family_member(uuid, uuid) from public;
grant execute on function public.remove_family_member(uuid, uuid) to authenticated;

-- 3. Ativação de dados existentes — family_complete.sql §6 + tratamento de
-- colisão. Registros privados nunca são associados; orçamentos que colidem
-- com uma linha que outro integrante já tem na família seguem a mesma regra
-- (mantém o mais recente).
create or replace function public.attach_existing_family_data(p_family_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_counts jsonb; v_b record;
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
 -- Orçamentos: resolve a colisão com a linha da família do mesmo mês/categoria
 -- antes de vincular, ou o índice unique (family_id, month, category) barra.
 for v_b in select id, month, category from public.budgets where user_id=v_uid and family_id is null loop
  perform public.drop_colliding_budget(v_uid, p_family_id, v_b.month, v_b.category, v_b.id);
 end loop;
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

revoke all on function public.attach_existing_family_data(uuid) from public;
grant execute on function public.attach_existing_family_data(uuid) to authenticated;
