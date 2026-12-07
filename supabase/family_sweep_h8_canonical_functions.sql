-- Agenda Inteligente — correção H8 (varredura de família): definições duplicadas.
--
-- PENDENTE DE REVISÃO — NÃO EXECUTAR antes de verificar o estado real do
-- banco. Não se sabe quais migrações já foram publicadas no projeto: se só
-- family_sharing.sql / account_management.sql foram executadas, as versões
-- antigas abaixo ainda estão valendo; se family_complete.sql já foi
-- executada, este arquivo apenas reafirma as versões canônicas.
--
-- O problema: as mesmas funções existem em dois arquivos, com comportamento
-- diferente, e vence a última executada:
-- * reset_my_app_data: account_management.sql (antiga: bloqueia se há outros
--   integrantes e deixa a família solo órfã) x family_complete.sql §14
--   (exclui as famílias solo antes de redefinir).
-- * attach_existing_family_data: family_sharing.sql (antiga: associa também
--   registros privados) x family_complete.sql §6 (exclui is_private).
-- * get_my_family_sharing_context: family_sharing.sql (2 colunas) x
--   family_complete.sql §7 (3 colunas, inclui member_role).
-- * guard_family_record_owner: family_sharing.sql (antiga, sem regra de
--   desvincular nem herança de dívida) x family_complete.sql §5.
--
-- Este arquivo apaga as definições antigas e recria SOMENTE as versões de
-- family_complete.sql. Ordem de aplicação: execute este arquivo DEPOIS de
-- family_complete.sql e NUNCA execute family_sharing.sql ou
-- account_management.sql novamente depois dele — eles restaurariam as
-- versões antigas (os cabeçalhos desses arquivos agora trazem essa guarda).
-- Ordem recomendada dos arquivos desta varredura: H8, H10, H9, H11, H21, H24
-- (H10 redefine attach/leave/remove e H9 redefine os guardas; H24 redefine
-- reset_my_app_data — todos depois deste arquivo).
--
-- Por que as definições antigas NÃO foram apagadas dos arquivos originais:
-- family_sharing.sql cria os triggers guard_family_owner no mesmo arquivo, e
-- a criação do trigger exige que a função já exista naquele momento;
-- family_complete.sql redefine a função, mas não recria os triggers. Apagar
-- o corpo da função de family_sharing.sql quebraria a instalação nova
-- (family.sql → family_sharing.sql → family_complete.sql). A correção é este
-- arquivo reafirmar as versões canônicas, e não a remoção do texto antigo.

-- 0. Pré-requisito.
do $$
begin
  if to_regclass('public.family_members') is null then
    raise exception 'Execute supabase/family.sql e supabase/family_sharing.sql antes desta migração.';
  end if;
end $$;

-- 1. Guarda de propriedade — versão canônica de family_complete.sql §5.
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

-- 2. Ativação de dados existentes — versão canônica de family_complete.sql §6
-- (registros privados nunca são associados).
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

revoke all on function public.attach_existing_family_data(uuid) from public;
grant execute on function public.attach_existing_family_data(uuid) to authenticated;

-- 3. Contexto de compartilhamento — versão canônica de family_complete.sql §7
-- (3 colunas, inclui member_role). O tipo de retorno muda em relação à
-- versão de family_sharing.sql (2 colunas): é preciso remover antes.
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

revoke all on function public.get_my_family_sharing_context() from public;
grant execute on function public.get_my_family_sharing_context() to authenticated;

-- 4. Redefinição de dados — versão canônica de family_complete.sql §14
-- (famílias solo são excluídas junto; com outros integrantes, bloqueia).
-- A correção H24 (lápides na redefinição) redefine esta função novamente;
-- aplique family_sweep_h24_reset_tombstones.sql depois deste arquivo.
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
