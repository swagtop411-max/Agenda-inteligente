-- Agenda Inteligente — correção H9 (varredura de família): os guardas de
-- propriedade exigem auth.uid() e quebram chamadas sem JWT.
--
-- PENDENTE DE REVISÃO — NÃO EXECUTAR antes de verificar o estado real do
-- banco. Não se sabe quais migrações já foram publicadas no projeto.
--
-- O problema: guard_family_record_owner (family_sharing.sql e
-- family_complete.sql §5) e guard_family_tombstone_owner (family_sharing.sql)
-- comparam new.user_id com auth.uid() e levantam exceção quando diferem.
-- Os triggers disparam também para postgres / service_role — SQL Editor,
-- backfill, Edge Function com service_role — onde auth.uid() é NULL, então
-- qualquer INSERT/UPDATE direto falha com "O registro novo deve pertencer à
-- conta autenticada", mesmo sendo uma operação legítima de manutenção.
--
-- A correção: retorno antecipado no início dos dois guardas — quando
-- auth.uid() é NULL E o papel real da sessão é postgres ou service_role, o
-- trigger aceita a linha sem validar. session_user (e não current_user, que
-- numa função security definer retorna o dono da função) identifica o papel
-- real da sessão: chamadas JWT normais chegam como `authenticated` e
-- continuam validadas como antes. Aplique DEPOIS de
-- family_sweep_h8_canonical_functions.sql (este arquivo redefine os guardas
-- com a versão §5 + o retorno antecipado).
--
-- Trade-off, leia antes de executar: o guarda nunca protegeu nada contra
-- quem tem a chave service_role ou acesso ao SQL Editor — o service_role
-- ignora o RLS por definição e o SQL Editor roda como postgres. O guarda só
-- protege chamadas JWT de usuários autenticados; o retorno antecipado apenas
-- reconhece esse limite em vez de quebrar a manutenção legítima. Quem tem a
-- service_role continua podendo escrever qualquer user_id/family_id — como
-- já podia antes. Não use a service_role no aplicativo; ela continua sendo
-- usada apenas como APP_SERVICE_ROLE_KEY dentro da Edge Function send-push.

-- 1. Guarda de registros — family_complete.sql §5 + retorno antecipado.
create or replace function public.guard_family_record_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_debt_family uuid;
  v_debt_private boolean;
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

-- 2. Guarda de lápides — family_sharing.sql + retorno antecipado.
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
