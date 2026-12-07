-- GUARDA DE VERSÃO (H8): este arquivo contém definições antigas de
-- guard_family_record_owner, guard_family_tombstone_owner,
-- get_my_family_sharing_context (2 colunas) e attach_existing_family_data
-- (associa também registros privados), substituídas por
-- supabase/family_complete.sql (§5, §6 e §7) e reafirmadas em
-- supabase/family_sweep_h8_canonical_functions.sql.
-- NUNCA execute este arquivo novamente depois de family_complete.sql: ele
-- restauraria as definições antigas. Para instalação nova, execute na ordem
-- family.sql → family_sharing.sql → family_complete.sql → arquivos de
-- correção da varredura (H8, H10, H9, H11, H21, H24).
-- Agenda Inteligente: compartilhamento familiar seguro.
-- Migração aditiva: preserva IDs e user_id; não duplica nem apaga registros.
-- Execute no Supabase SQL Editor somente após publicar a versão atualizada do app.

begin;

alter table public.family_groups
  add column if not exists sharing_enabled boolean not null default false;

alter table public.events add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.cards add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.bills add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.incomes add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.budgets add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.debts add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.debt_payments add column if not exists family_id uuid references public.family_groups(id) on delete set null;
alter table public.sync_deletions add column if not exists family_id uuid references public.family_groups(id) on delete set null;

create index if not exists events_family_date_idx on public.events(family_id,date) where family_id is not null;
create index if not exists cards_family_idx on public.cards(family_id) where family_id is not null;
create index if not exists bills_family_date_idx on public.bills(family_id,date) where family_id is not null;
create index if not exists incomes_family_date_idx on public.incomes(family_id,date) where family_id is not null;
create index if not exists budgets_family_month_idx on public.budgets(family_id,month) where family_id is not null;
create index if not exists debts_family_date_idx on public.debts(family_id,date) where family_id is not null;
create index if not exists debt_payments_family_date_idx on public.debt_payments(family_id,date) where family_id is not null;
create index if not exists sync_deletions_family_idx on public.sync_deletions(family_id,deleted_at desc) where family_id is not null;

create or replace function public.is_family_member(p_family_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
 select p_family_id is not null and exists(
  select 1 from public.family_members m
  where m.family_id=p_family_id and m.user_id=(select auth.uid())
 );
$$;

revoke all on function public.is_family_member(uuid) from public;
grant execute on function public.is_family_member(uuid) to authenticated;

create or replace function public.guard_family_record_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
 if tg_op='INSERT' then
  if new.user_id is distinct from (select auth.uid()) then
   raise exception 'O registro novo deve pertencer à conta autenticada.';
  end if;
  if new.family_id is not null and not public.is_family_member(new.family_id) then
   raise exception 'Você não participa desta família.';
  end if;
 else
  if new.user_id is distinct from old.user_id then
   raise exception 'Não é permitido transferir a propriedade original do registro.';
  end if;
  if new.family_id is distinct from old.family_id then
   if old.family_id is not null
      or old.user_id is distinct from (select auth.uid())
      or not exists(select 1 from public.family_members m
        where m.family_id=new.family_id and m.user_id=(select auth.uid()) and m.role='admin') then
    raise exception 'Não é permitido alterar o vínculo familiar deste registro.';
   end if;
  end if;
  if new.family_id is not null and not public.is_family_member(new.family_id) then
   raise exception 'Você não participa desta família.';
  end if;
 end if;

 if tg_table_name='debt_payments' then
  if new.family_id is not null
     and not exists(select 1 from public.debts d where d.id=new.debt_id and d.family_id=new.family_id) then
   raise exception 'O pagamento deve pertencer à mesma família da dívida.';
  end if;
 end if;
 return new;
end;
$$;

do $$
declare t text;
begin
 foreach t in array array['events','cards','bills','incomes','budgets','debts','debt_payments'] loop
  execute format('drop trigger if exists guard_family_owner on public.%I',t);
  execute format('create trigger guard_family_owner before insert or update on public.%I for each row execute function public.guard_family_record_owner()',t);
  execute format('drop policy if exists %I on public.%I','Users manage own '||t,t);
  execute format('drop policy if exists %I on public.%I','Family members access '||t,t);
  execute format('create policy %I on public.%I for all to authenticated using (user_id=(select auth.uid()) or public.is_family_member(family_id)) with check (user_id=(select auth.uid()) or public.is_family_member(family_id))','Family members access '||t,t);
 end loop;
end $$;

-- Tombstones também são compartilhados para que uma exclusão não reapareça em outro aparelho.
drop policy if exists "Users manage own sync deletions" on public.sync_deletions;
drop policy if exists "Family members access sync deletions" on public.sync_deletions;
create policy "Family members access sync deletions"
 on public.sync_deletions for all to authenticated
 using(user_id=(select auth.uid()) or public.is_family_member(family_id))
 with check(user_id=(select auth.uid()) or public.is_family_member(family_id));

create or replace function public.guard_family_tombstone_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
 if tg_op='INSERT' then
  if new.user_id is distinct from (select auth.uid()) then
   raise exception 'A exclusão deve ser registrada pela conta autenticada.';
  end if;
 else
  if new.user_id is distinct from old.user_id then
   raise exception 'Não é permitido alterar o autor da exclusão.';
  end if;
  if old.family_id is not null and new.family_id is distinct from old.family_id then
   raise exception 'Não é permitido alterar o vínculo familiar da exclusão.';
  end if;
 end if;
 if new.family_id is not null and not public.is_family_member(new.family_id) then
  raise exception 'Você não participa desta família.';
 end if;
 return new;
end;
$$;

drop trigger if exists guard_family_tombstone_owner on public.sync_deletions;
create trigger guard_family_tombstone_owner before insert or update on public.sync_deletions
for each row execute function public.guard_family_tombstone_owner();

create or replace function public.get_my_family_sharing_context()
returns table(family_id uuid,sharing_enabled boolean)
language sql stable security definer set search_path = ''
as $$
 select g.id,g.sharing_enabled
 from public.family_groups g
 join public.family_members m on m.family_id=g.id
 where m.user_id=(select auth.uid())
 order by g.created_at desc;
$$;

-- Ativação explícita pelo administrador. Associa os registros existentes sem copiá-los.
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

 update public.events set family_id=p_family_id where user_id=v_uid and family_id is null;
 update public.cards set family_id=p_family_id where user_id=v_uid and family_id is null;
 update public.bills set family_id=p_family_id where user_id=v_uid and family_id is null;
 update public.incomes set family_id=p_family_id where user_id=v_uid and family_id is null;
 update public.budgets set family_id=p_family_id where user_id=v_uid and family_id is null;
 update public.debts set family_id=p_family_id where user_id=v_uid and family_id is null;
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

revoke all on function public.get_my_family_sharing_context() from public;
revoke all on function public.attach_existing_family_data(uuid) from public;
grant execute on function public.get_my_family_sharing_context() to authenticated;
grant execute on function public.attach_existing_family_data(uuid) to authenticated;

commit;
