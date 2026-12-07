-- Agenda Inteligente — correção H24 (varredura de família): a redefinição
-- de dados apaga as próprias lápides e não escreve nenhuma.
--
-- PENDENTE DE REVISÃO — NÃO EXECUTAR antes de verificar o estado real do
-- banco. Não se sabe quais migrações já foram publicadas no projeto.
--
-- O problema: reset_my_app_data (family_complete.sql §14 e
-- account_management.sql) apaga todos os registros do usuário — inclusive
-- `delete from sync_deletions where user_id = v_uid` — sem inserir nenhuma
-- lápide. O outro aparelho do mesmo usuário nunca fica sabendo da exclusão:
-- na próxima sincronização, o upload local (que ainda tem os registros)
-- recria tudo na nuvem. A redefinição só "pega" no aparelho onde foi feita.
--
-- A correção: antes de apagar, insere uma linha em sync_deletions para cada
-- registro apagado (user_id, family_id, table_name, record_id, deleted_at);
-- e NÃO apaga mais as lápides do próprio usuário — elas precisam sobreviver
-- para os outros aparelhos aplicarem a exclusão. As lápides antigas são
-- podadas pela retenção de 90 dias do aplicativo (cloud.js cleanupTombstones),
-- não pela redefinição.
--
-- Limite conhecido: sync_deletions.table_name só aceita
-- ('events','cards','bills','incomes','debts','debt_payments') — orçamentos
-- NÃO têm lápide. Um orçamento apagado pela redefinição pode reaparecer uma
-- vez em outro aparelho; se isso acontecer, zere o valor na nuvem em vez de
-- apagar de novo (a mesclagem por updated_at segura o zero). Aplique DEPOIS
-- de family_sweep_h8_canonical_functions.sql (este arquivo redefine
-- reset_my_app_data com a versão §14 + lápides).

-- Redefinição de dados — family_complete.sql §14 + lápides (H24).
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

  -- Bloqueio de proteção ANTES de qualquer escrita: com outros integrantes
  -- na família, nada é apagado e nenhuma lápide é escrita. (Na §14 original
  -- a exclusão da família solo vinha antes do bloqueio; como a exceção
  -- desfaz a transação inteira, o efeito final era o mesmo — a ordem aqui
  -- só deixa a intenção explícita.)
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

  -- Lápides: uma por registro apagado, ANTES de apagar. O on conflict mantém
  -- a lápide mais antiga se o registro já tinha sido excluído antes. O
  -- family_id é preservado para que a exclusão também alcance os aparelhos
  -- que veem o registro como compartilhado.
  insert into public.sync_deletions(user_id, family_id, table_name, record_id, deleted_at)
  select v_uid, family_id, 'debt_payments', id::text, now() from public.debt_payments where user_id = v_uid
  on conflict (user_id, table_name, record_id) do nothing;
  insert into public.sync_deletions(user_id, family_id, table_name, record_id, deleted_at)
  select v_uid, family_id, 'bills', id::text, now() from public.bills where user_id = v_uid
  on conflict (user_id, table_name, record_id) do nothing;
  insert into public.sync_deletions(user_id, family_id, table_name, record_id, deleted_at)
  select v_uid, family_id, 'events', id::text, now() from public.events where user_id = v_uid
  on conflict (user_id, table_name, record_id) do nothing;
  insert into public.sync_deletions(user_id, family_id, table_name, record_id, deleted_at)
  select v_uid, family_id, 'cards', id::text, now() from public.cards where user_id = v_uid
  on conflict (user_id, table_name, record_id) do nothing;
  insert into public.sync_deletions(user_id, family_id, table_name, record_id, deleted_at)
  select v_uid, family_id, 'incomes', id::text, now() from public.incomes where user_id = v_uid
  on conflict (user_id, table_name, record_id) do nothing;
  insert into public.sync_deletions(user_id, family_id, table_name, record_id, deleted_at)
  select v_uid, family_id, 'debts', id::text, now() from public.debts where user_id = v_uid
  on conflict (user_id, table_name, record_id) do nothing;
  -- Sem lápide para budgets: o check de sync_deletions.table_name não aceita
  -- 'budgets'. Ver "Limite conhecido" no cabeçalho.

  delete from public.debt_payments where user_id = v_uid;
  delete from public.bills where user_id = v_uid;
  delete from public.events where user_id = v_uid;
  delete from public.cards where user_id = v_uid;
  delete from public.incomes where user_id = v_uid;
  delete from public.budgets where user_id = v_uid;
  delete from public.debts where user_id = v_uid;
  -- As lápides do usuário NÃO são apagadas aqui (mudança H24): elas precisam
  -- sobreviver para os outros aparelhos aplicarem a exclusão. A retenção de
  -- 90 dias do aplicativo poda as lápides antigas.
  if to_regclass('public.push_subscriptions') is not null then
    execute 'delete from public.push_subscriptions where user_id = $1' using v_uid;
  end if;

  -- Famílias em que o usuário é o único integrante são removidas junto.
  -- Depois das lápides: o family_id delas nas lápides vira null pelo
  -- on delete set null, mas a exclusão continua valendo por
  -- (user_id, table_name, record_id).
  delete from public.family_groups g
  where g.id in (select family_id from public.family_members where user_id = v_uid)
    and not exists (select 1 from public.family_members m where m.family_id = g.id and m.user_id <> v_uid);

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
