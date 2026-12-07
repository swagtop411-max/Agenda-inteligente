-- Agenda Inteligente: correção da sincronização (conflitos, relógio e orçamentos).
-- Execute este arquivo no Supabase SQL Editor UMA ÚNICA VEZ (ou via Management API).
-- Migração aditiva: não apaga registros do usuário; só remove duplicatas de
-- orçamento da mesma família (mantendo a mais recente) caso existam.
--
-- O que muda:
-- 1. O carimbo updated_at passa a ser autoridade do servidor: na inserção e na
--    atualização ele é o horário do servidor, sempre crescente por registro.
--    Um aparelho com o relógio errado não faz mais uma edição antiga vencer.
-- 2. Orçamentos da família não podem duplicar: índice único em
--    (family_id, month, category) para linhas compartilhadas.

begin;

-- 1. Carimbo do servidor (substitui a versão do sync_safety.sql, que aceitava
--    o valor enviado pelo cliente).
create or replace function public.set_agenda_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if TG_OP = 'INSERT' then
    new.updated_at := now();
  else
    new.updated_at := greatest(old.updated_at + interval '1 microsecond', now());
  end if;
  return new;
end;
$$;

drop trigger if exists agenda_events_inserted_at on public.events;
create trigger agenda_events_inserted_at before insert on public.events
for each row execute function public.set_agenda_updated_at();
drop trigger if exists agenda_cards_inserted_at on public.cards;
create trigger agenda_cards_inserted_at before insert on public.cards
for each row execute function public.set_agenda_updated_at();
drop trigger if exists agenda_bills_inserted_at on public.bills;
create trigger agenda_bills_inserted_at before insert on public.bills
for each row execute function public.set_agenda_updated_at();
drop trigger if exists agenda_incomes_inserted_at on public.incomes;
create trigger agenda_incomes_inserted_at before insert on public.incomes
for each row execute function public.set_agenda_updated_at();
drop trigger if exists agenda_budgets_inserted_at on public.budgets;
create trigger agenda_budgets_inserted_at before insert on public.budgets
for each row execute function public.set_agenda_updated_at();
drop trigger if exists agenda_debts_inserted_at on public.debts;
create trigger agenda_debts_inserted_at before insert on public.debts
for each row execute function public.set_agenda_updated_at();
drop trigger if exists agenda_debt_payments_inserted_at on public.debt_payments;
create trigger agenda_debt_payments_inserted_at before insert on public.debt_payments
for each row execute function public.set_agenda_updated_at();

-- 2. Orçamentos da família: uma única linha por família, mês e categoria.
--    Defesa: se já existirem duplicatas, mantém só a mais recente.
delete from public.budgets b
using public.budgets keep
where b.family_id is not null
  and keep.family_id = b.family_id
  and keep.month = b.month
  and keep.category = b.category
  and (keep.updated_at, keep.id) > (b.updated_at, b.id);

create unique index if not exists budgets_family_month_category_key
on public.budgets (family_id, month, category) where family_id is not null;

commit;
