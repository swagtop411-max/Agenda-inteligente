-- Agenda Inteligente: agendamento do envio de notificações push.
--
-- ESTADO ATUAL (verificado no projeto em 2026-12-07): existe UM ÚNICO job,
-- chamado 'agenda-inteligente-send-push', ativo, a cada 15 minutos
-- ('*/15 * * * *'), que chama a Edge Function send-push com o segredo do
-- Vault chamado 'APP_CRON_SECRET'. Este script recria exatamente esse
-- estado: pode ser executado mais de uma vez sem criar um segundo job.
--
-- Execute somente depois de publicar a Edge Function send-push e configurar
-- os secrets da função.
--
-- O valor abaixo (APP_CRON_SECRET) é um segredo aleatório dedicado SOMENTE
-- a autenticar as chamadas do cron (cabeçalho x-app-secret). Gere um com:
--   openssl rand -hex 32
-- Use EXATAMENTE o mesmo valor como secret APP_CRON_SECRET da Edge Function
-- (e o mesmo que já estiver no Vault, se este script for executado de novo).
-- NUNCA use a chave service_role do projeto como segredo do cron: quem tiver
-- a service_role tem acesso total ao banco, ignorando o RLS. A service_role
-- continua sendo usada apenas como APP_SERVICE_ROLE_KEY dentro da função.
-- Não publique nenhum segredo em arquivos do aplicativo ou em repositórios.
--
-- ATENÇÃO: versões antigas deste arquivo usavam outros nomes
-- ('agenda_push_function_url' / 'agenda_push_app_secret') e outro nome de job
-- ('agenda-inteligente-push-15min'). Não use essas versões: elas criariam um
-- segundo job em paralelo ao job atual.

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault with schema vault;

-- Cria o segredo do cron no Vault, ou atualiza o valor se ele já existir.
-- ROTAÇÃO (H12): o literal 'COLE_AQUI_UM_SEGREDO_ALEATORIO_PARA_O_CRON' abaixo
-- é público — este repositório é público. Nunca execute o script com o literal:
-- substitua-o em tempo de execução por um segredo gerado (openssl rand -hex 32)
-- e use exatamente o mesmo valor como secret APP_CRON_SECRET da Edge Function
-- send-push. Se o script já foi executado alguma vez com o literal, o segredo
-- no Vault está comprometido: gere um novo valor, atualize o Vault e o secret
-- da função (o bloco abaixo atualiza o segredo existente quando executado com
-- o novo valor — não é preciso apagar o job).
do $$
declare
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = 'APP_CRON_SECRET';
  if v_id is null then
    perform vault.create_secret(
      'COLE_AQUI_UM_SEGREDO_ALEATORIO_PARA_O_CRON',
      'APP_CRON_SECRET'
    );
  else
    perform vault.update_secret(
      v_id,
      'COLE_AQUI_UM_SEGREDO_ALEATORIO_PARA_O_CRON'
    );
  end if;
end $$;

-- Remove o job anterior com o mesmo nome, se existir, para não duplicar.
select cron.unschedule('agenda-inteligente-send-push');

select cron.schedule(
  'agenda-inteligente-send-push',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://emzpmnnekznhoslfpuui.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-app-secret', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'APP_CRON_SECRET'
      )
    ),
    body := '{}'::jsonb,
    -- 60 s: o envio agora pagina as leituras e envia em lotes paralelos,
    -- mas com muitos destinatários 10 s não bastavam e o cron abortava
    -- no meio do trabalho. O job roda a cada 15 min, então 60 s é seguro.
    timeout_milliseconds := 60000
  );
  $$
);
