-- Agenda Inteligente: agendamento do envio de notificações push.
-- Execute somente depois de publicar a Edge Function send-push e configurar os secrets.
-- O segredo abaixo (agenda_push_app_secret) é um valor aleatório dedicado
-- SOMENTE a autenticar as chamadas do cron (cabeçalho x-app-secret). Gere um
-- com: openssl rand -hex 32
-- Use EXATAMENTE o mesmo valor como secret APP_CRON_SECRET da Edge Function.
-- NUNCA use a chave service_role do projeto como segredo do cron: quem tiver
-- a service_role tem acesso total ao banco, ignorando o RLS. A service_role
-- continua sendo usada apenas como APP_SERVICE_ROLE_KEY dentro da função.
-- Não publique nenhum segredo em arquivos do aplicativo ou em repositórios.

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault with schema vault;

select vault.create_secret(
  'https://emzpmnnekznhoslfpuui.supabase.co/functions/v1/send-push',
  'agenda_push_function_url'
);

select vault.create_secret(
  'COLE_AQUI_UM_SEGREDO_ALEATORIO_PARA_O_CRON',
  'agenda_push_app_secret'
);

select cron.schedule(
  'agenda-inteligente-push-15min',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'agenda_push_function_url'
      limit 1
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-app-secret', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'agenda_push_app_secret'
        limit 1
      )
    ),
    body := '{}'::jsonb
  );
  $$
);
