-- Agenda Inteligente — correção H11 (varredura de família): bloqueio de
-- escrita do somente leitura (viewer) no banco.
--
-- PENDENTE DE REVISÃO — NÃO EXECUTAR antes de verificar o estado real do
-- banco. Não se sabe quais migrações já foram publicadas no projeto.
--
-- O problema: o bloqueio de escrita do 'viewer' só existe se family_complete.sql
-- §4 foi aplicado. family_sharing.sql cria UMA política FOR ALL por tabela
-- ("Family members access <tabela>"): qualquer integrante — inclusive viewer —
-- pode inserir, alterar e excluir qualquer registro compartilhado. O aplicativo
-- até esconde os botões do viewer (finance-core.js / cloud.js), mas isso é só
-- interface: sem o §4, um viewer pode escrever direto pela API.
-- Pior: se family_sharing.sql for executado NOVAMENTE depois de
-- family_complete.sql, o bloco DO dele recria a política única FOR ALL e
-- apaga as quatro políticas por papel (o DO de family_sharing.sql não faz
-- drop das políticas "Family members read/insert/update/delete <tabela>").
--
-- Este arquivo reaplica o §4 de family_complete.sql (idempotente, seguro
-- para execução repetida): a política única vira quatro por tabela — leitura
-- para todos os integrantes, escrita em registro compartilhado só para dono
-- (admin) ou editor (member) — e as políticas de sync_deletions por papel.
-- Depois de executar, confirme no projeto que family_complete.sql §4 está
-- aplicado (verificação abaixo); se só family_sharing.sql foi aplicado até
-- hoje, este arquivo é o que fecha o bloqueio do viewer.
--
-- Verificação (SQL Editor, só leitura): deve listar 4 políticas por tabela
-- (read/insert/update/delete) e NENHUMA "Family members access <tabela>".
--   select tablename, policyname
--   from pg_policies
--   where schemaname = 'public'
--     and tablename in ('events','cards','bills','incomes','budgets','debts','debt_payments','sync_deletions')
--     and policyname like 'Family members%'
--   order by tablename, policyname;

-- 1. RLS por papel nas tabelas de registros (family_complete.sql §4).
do $$
declare t text;
begin
  foreach t in array array['events','cards','bills','incomes','budgets','debts','debt_payments'] loop
    execute format('drop policy if exists %I on public.%I', 'Family members access ' || t, t);
    -- Drop antes de criar: sem isso a segunda execução falharia com
    -- "policy already exists" (o §4 original tem essa falha latente).
    execute format('drop policy if exists %I on public.%I', 'Family members read ' || t, t);
    execute format('drop policy if exists %I on public.%I', 'Family members insert ' || t, t);
    execute format('drop policy if exists %I on public.%I', 'Family members update ' || t, t);
    execute format('drop policy if exists %I on public.%I', 'Family members delete ' || t, t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()) or public.is_family_member(family_id))', 'Family members read ' || t, t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id)))', 'Family members insert ' || t, t);
    execute format('create policy %I on public.%I for update to authenticated using ((user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id))) or (family_id is not null and public.is_family_editor(family_id))) with check ((user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id))) or (family_id is not null and public.is_family_editor(family_id)))', 'Family members update ' || t, t);
    execute format('create policy %I on public.%I for delete to authenticated using ((user_id = (select auth.uid()) and (family_id is null or public.is_family_editor(family_id))) or (family_id is not null and public.is_family_editor(family_id)))', 'Family members delete ' || t, t);
  end loop;
end $$;

-- 2. Tombstones: leitura para integrantes; escrita de exclusão compartilhada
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

-- 3. Verificação em tempo de execução: se alguma política por papel estiver
-- faltando depois deste arquivo, o erro aparece aqui — não em silêncio.
do $$
declare
  v_missing text;
begin
  select string_agg(t || ': ' || missing, '; ') into v_missing
  from (
    select t, string_agg(p, ', ') as missing
    from (
      select t, p
      from (values ('events'),('cards'),('bills'),('incomes'),('budgets'),('debts'),('debt_payments')) as tabs(t)
      cross join (values ('read'),('insert'),('update'),('delete')) as pols(p)
      where not exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = t
          and policyname = 'Family members ' || p || ' ' || t
      )
    ) m
    group by t
  ) s;
  if v_missing is not null then
    raise exception 'H11: políticas por papel faltando após a aplicação: %', v_missing;
  end if;
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename in ('events','cards','bills','incomes','budgets','debts','debt_payments')
      and policyname like 'Family members access %'
  ) then
    raise exception 'H11: a política única FOR ALL "Family members access" ainda existe em alguma tabela — o viewer continua podendo escrever.';
  end if;
end $$;
