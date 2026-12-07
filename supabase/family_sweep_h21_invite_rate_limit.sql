-- Agenda Inteligente — correção H21 (varredura de família): convite de
-- família sem limite de taxa.
--
-- PENDENTE DE REVISÃO — NÃO EXECUTAR antes de verificar o estado real do
-- banco. Não se sabe quais migrações já foram publicadas no projeto.
--
-- O problema: invite_family_member (supabase/family.sql; family_complete.sql
-- não a redefine) só verifica papel de administrador, e-mail válido,
-- já-integrante e revoga o convite pendente anterior para o mesmo e-mail.
-- Nada limita quantos convites um administrador pode criar: convites em
-- massa para e-mails aleatórios (spam, enumeração de contas, abuso do
-- envio) são possíveis sem nenhum freio no banco.
--
-- A correção: dois limites, verificados antes de criar o convite —
-- * mais de 10 convites pendentes na família: bloqueia (o administrador
--   precisa revogar um ou aguardar expirar);
-- * mais de 20 convites criados pelo mesmo administrador nas últimas
--   24 horas (nesta família): bloqueia até o dia seguinte.
-- Os limites são conservadores para uso familiar real (uma família não tem
-- 10 convites pendentes legítimos ao mesmo tempo) e valem por família, não
-- por conta global. Não há fila nem backoff: o erro é explícito e o
-- aplicativo mostra a mensagem ao administrador.

create or replace function public.invite_family_member(p_family_id uuid, p_email text)
returns table(invitation_token uuid, invitation_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(p_email,'')));
  v_token uuid;
  v_expiry timestamptz;
begin
  if v_uid is null then raise exception 'É necessário entrar na conta.'; end if;
  if v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'Informe um e-mail válido.';
  end if;
  if not exists (
    select 1 from public.family_members m
    where m.family_id = p_family_id and m.user_id = v_uid and m.role = 'admin'
  ) then raise exception 'Somente o administrador da família pode convidar.'; end if;
  if exists (
    select 1 from public.family_members m
    join auth.users u on u.id = m.user_id
    where m.family_id = p_family_id and lower(u.email) = v_email
  ) then raise exception 'Esta pessoa já faz parte da família.'; end if;

  -- H21: limite de convites pendentes por família.
  if (select count(*) from public.family_invitations
      where family_id = p_family_id and status = 'pending') > 10 then
    raise exception 'Esta família já tem mais de 10 convites pendentes. Revogue um convite ou aguarde expirar antes de convidar novamente.';
  end if;
  -- H21: limite de convites criados pelo administrador nas últimas 24h.
  if (select count(*) from public.family_invitations
      where family_id = p_family_id and invited_by = v_uid
        and created_at > now() - interval '24 hours') > 20 then
    raise exception 'Muitos convites criados nas últimas 24 horas. Tente novamente amanhã.';
  end if;

  update public.family_invitations i
  set status = 'revoked'
  where i.family_id = p_family_id and lower(i.invited_email) = v_email and i.status = 'pending';

  insert into public.family_invitations(family_id, invited_email, invited_by)
  values (p_family_id, v_email, v_uid)
  returning token, expires_at into v_token, v_expiry;

  return query select v_token, v_expiry;
end;
$$;

revoke all on function public.invite_family_member(uuid, text) from public;
grant execute on function public.invite_family_member(uuid, text) to authenticated;
