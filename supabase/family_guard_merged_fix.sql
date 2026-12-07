-- Agenda Inteligente — guarda de família unificada (S-C2 + H9) — APLICADA EM PRODUÇÃO 2026-12-07.
--
-- ESTE arquivo é a fusão das duas correções que existiam separadas:
--   * supabase/family_guard_budgets_fix.sql (S-C2): lê is_private via
--     (to_jsonb(NEW) ->> 'is_private')::boolean, porque budgets NÃO tem a
--     coluna is_private e o trigger guard_family_owner é anexado a budgets —
--     ler new.is_private direto faz qualquer INSERT/UPDATE em budgets falhar
--     com "record \"new\" has no field \"is_private\"".
--   * family_sweep_h9_guard_service_role.sql (H9): retorno antecipado quando
--     auth.uid() é NULL e o papel real da sessão é postgres ou service_role
--     (SQL Editor, backfill, Edge Function com service_role) — sem JWT não
--     há propriedade a proteger, e sem o retorno qualquer escrita direta
--     falha com "O registro novo deve pertencer à conta autenticada".
--
-- NÃO aplicar os dois arquivos antigos separadamente: cada um faz
-- CREATE OR REPLACE guard_family_record_owner() com só um dos consertos, e
-- o último aplicado apaga o conserto do outro. Esta versão tem OS DOIS:
-- leitura via to_jsonb E retorno antecipado para service_role/postgres.
-- O guarda de lápides (guard_family_tombstone_owner) vem do arquivo H9,
-- que é idêntico à versão ao vivo exceto pelo retorno antecipado.
--
-- Trade-off (do arquivo H9): o guarda nunca protegeu nada contra quem tem
-- a chave service_role ou acesso ao SQL Editor — o service_role ignora o
-- RLS por definição e o SQL Editor roda como postgres. O guarda só protege
-- chamadas JWT de usuários autenticados; o retorno antecipado apenas
-- reconhece esse limite em vez de quebrar a manutenção legítima.
--
-- Verificação ao vivo após aplicar (como usuário autenticado, Murilo):
--   insert into public.budgets (user_id, month, category, amount)
--     values (auth.uid(), '2026-12-01', 'Outros', 1) returning id;
--   update public.budgets set amount = 2 where id = <id>;
--   delete from public.budgets where id = <id>;
-- As três operações devem concluir sem erro. Também deve continuar valendo:
--   INSERT em bills com is_private=true e family_id não nulo é barrado;
--   INSERT em sync_deletions com table_name='budgets' passa (H1 aplicado).

-- 1. Guarda de registros — family_complete.sql §5 + S-C2 (to_jsonb) + H9 (retorno antecipado).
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
 -- H9: sem JWT (SQL Editor, backfill, service_role) não há auth.uid(); sem
 -- usuário autenticado não há propriedade a proteger aqui. Chamadas JWT
 -- chegam como `authenticated` e seguem para as verificações abaixo.
 if (select auth.uid()) is null and session_user in ('postgres', 'service_role') then
  return new;
 end if;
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

-- 2. Guarda de lápides — family_sharing.sql + H9 (retorno antecipado).
create or replace function public.guard_family_tombstone_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
 -- H9: mesmo retorno antecipado do guarda de registros (ver item 1).
 if (select auth.uid()) is null and session_user in ('postgres', 'service_role') then
  return new;
 end if;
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
