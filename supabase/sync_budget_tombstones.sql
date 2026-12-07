-- Agenda Inteligente: lápides de orçamento (grupo SYNC, H1).
-- Execute este arquivo no Supabase SQL Editor UMA ÚNICA VEZ, após
-- supabase/sync_safety.sql (que cria public.sync_deletions) e
-- supabase/family_sharing.sql (que adiciona a coluna family_id).
-- NÃO foi executado em produção por este PR: o Murilo precisa rodar no painel.
--
-- Migração aditiva: amplia o check de table_name em public.sync_deletions para
-- aceitar 'budgets'. Sem isso, o aplicativo não consegue registrar a exclusão
-- de um orçamento: a lápide é rejeitada pelo banco, a exclusão não propaga e
-- o orçamento excluído ressuscita no aparelho na próxima sincronização.
-- Não apaga nem altera registros existentes.
--
-- Observação: se supabase/sync_safety.sql for executado novamente depois
-- deste arquivo, ele NÃO recria a tabela (create table if not exists) e o
-- check ampliado permanece. Se a tabela for recriada do zero, rode este
-- arquivo novamente.

begin;

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'sync_deletions_table_name_check') then
    alter table public.sync_deletions drop constraint sync_deletions_table_name_check;
  end if;
end $$;

alter table public.sync_deletions add constraint sync_deletions_table_name_check
  check (table_name in ('events', 'cards', 'bills', 'incomes', 'budgets', 'debts', 'debt_payments'));

commit;
