-- Agenda Inteligente — S-C2: correção da guarda de privacidade para orçamentos.
--
-- NÃO APLICAR EM PRODUÇÃO SEM REVISÃO E VERIFICAÇÃO AO VIVO.
-- Antes de executar no Supabase SQL Editor, testar como usuário autenticado:
--   1. INSERT de um orçamento (budgets) e UPDATE do mesmo orçamento;
--   2. INSERT/UPDATE de um registro com is_private em events/bills (a guarda
--      de privacidade deve continuar barrando is_private + family_id);
--   3. INSERT/UPDATE de um pagamento de dívida (herança de família/privacidade).
-- Se qualquer teste falhar, não aplicar e revisar este arquivo.
--
-- Problema: supabase/family_complete.sql §2 adiciona a coluna is_private a
-- events/cards/bills/incomes/debts/debt_payments, mas NÃO a budgets — e o
-- trigger guard_family_owner é anexado a budgets por family_sharing.sql.
-- A função guard_family_record_owner() lê new.is_private diretamente, o que
-- em Postgres dá erro ("record \"new\" has no field \"is_private\"") e faz
-- qualquer INSERT/UPDATE em budgets falhar.
--
-- Correção: ler is_private por (to_jsonb(NEW) ->> 'is_private')::boolean, que
-- devolve NULL (tratado como false) nas tabelas sem a coluna, mantendo o
-- comportamento exato nas tabelas que a têm. O restante da função é idêntico
-- à versão de family_complete.sql. Basta CREATE OR REPLACE FUNCTION: o
-- trigger guard_family_owner já existente passa a chamar a versão corrigida.
--
-- Ordem de aplicação (quando for a hora): depois de family_complete.sql.

create or replace function public.guard_family_record_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_debt_family uuid;
  v_debt_private boolean;
  -- S-C2: budgets não tem a coluna is_private; ler via to_jsonb evita o erro
  -- "record new has no field is_private" e trata a ausência como false.
  v_is_private boolean := coalesce((to_jsonb(NEW) ->> 'is_private')::boolean, false);
begin
 if tg_op='INSERT' then
  if new.user_id is distinct from (select auth.uid()) then
   raise exception 'O registro novo deve pertencer à conta autenticada.';
  end if;
  if v_is_private and new.family_id is not null then
   raise exception 'Um registro privado não pode pertencer a uma família.';
  end if;
  if new.family_id is not null and not public.is_family_member(new.family_id) then
   raise exception 'Você não participa desta família.';
  end if;
 else
  if new.user_id is distinct from old.user_id then
   raise exception 'Não é permitido transferir a propriedade original do registro.';
  end if;
  if v_is_private and new.family_id is not null then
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

-- Verificação ao vivo (executar manualmente, NÃO automatizar aqui):
--   insert into public.budgets (user_id, month, category, amount)
--     values (auth.uid(), '2026-12-01', 'Teste S-C2', 1) returning id;
--   update public.budgets set amount = 2
--     where user_id = auth.uid() and category = 'Teste S-C2';
--   delete from public.budgets where user_id = auth.uid() and category = 'Teste S-C2';
-- As três operações devem concluir sem erro. Se o INSERT falhar com
-- "record \"new\" has no field \"is_private\"", esta correção não foi aplicada.
