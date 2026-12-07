-- GUARDA DE VERSÃO (H8): a definição antiga de reset_my_app_data deste
-- arquivo (bloqueia se há outros integrantes e deixa a família solo órfã)
-- foi substituída por supabase/family_complete.sql §14 e reafirmada em
-- supabase/family_sweep_h8_canonical_functions.sql (e, com lápides, em
-- supabase/family_sweep_h24_reset_tombstones.sql).
-- NUNCA execute este arquivo novamente depois de family_complete.sql: ele
-- restauraria a definição antiga.
-- Agenda Inteligente: redefinição segura dos dados da conta.
-- A função não apaga a conta Supabase. Exige autenticação e confirmação no app.
-- Bloqueia a redefinição se houver outros integrantes em uma família compartilhada.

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

  if exists (
    select 1
    from public.family_members mine
    join public.family_members others
      on others.family_id = mine.family_id
     and others.user_id <> v_uid
    where mine.user_id = v_uid
  ) then
    raise exception 'Sua conta participa de uma família com outros integrantes. Para proteger os dados compartilhados, remova ou transfira a participação familiar antes de redefinir.';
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
