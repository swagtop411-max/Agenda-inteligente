# Agenda Inteligente

Aplicativo web progressivo (PWA) em português, pensado para uso no celular Android e desktop.

## Estado atual

Aplicativo funcional com conta, sincronização em nuvem, família compartilhada e notificações push — validado no aparelho real do usuário (faturas por fechamento e envio de push confirmados em 2026-12-07). Ele não é um aplicativo Android nativo/APK.

### Funcionalidades disponíveis
- Painel inicial com resumo de compromissos, contas pendentes, despesas do mês e cartões cadastrados.
- Cadastro de compromissos com data e horário.
- Cadastro de contas e compras parceladas, gerando parcelas mensais automaticamente.
- Cadastro de cartões com limite, fechamento e vencimento, com as parcelas agrupadas em faturas conforme o dia de fechamento (fatura atual, próxima fatura e demais faturas, com itens e totais).
- Marcação de parcelas como pagas.
- Edição de compromissos, receitas e cartões no lugar, sem excluir e recriar (o registro mantém o id; a edição é sincronizada como atualização). Ao editar um cartão, o dia de fechamento e o vencimento podem mudar e as faturas são recalculadas automaticamente a partir dos novos dias.
- Busca e filtros nas listas: agenda (busca por nome, valendo para compromissos e contas do mês), financeiro (busca por nome, categoria e status pago/pendente) e cartões (busca por nome).
- Exclusão de compromissos, grupos de parcelas e cartões.
- Conta com cadastro/login por e-mail, recuperação de senha e login com Google (depende da configuração do provedor no Supabase).
- Sincronização dos registros com o Supabase entre aparelhos, com regra de conflito e registro de conflitos.
- Família compartilhada com papéis (Dono, Editor, Somente leitura), família ativa e privacidade por registro ("Somente eu").
- Notificações push de contas a vencer e compromissos próximos (ver "Notificações push" abaixo).
- Backup dos dados em arquivo JSON e restauração de backup.
- Instalação como PWA quando publicada em HTTPS, manifesto com ícones PNG 192×192 e 512×512 (mais versão maskable 512×512) e suporte offline (o service worker guarda os arquivos do aplicativo em cache).

## Armazenamento e privacidade

**Sem login, os dados ficam apenas no armazenamento local do navegador (localStorage) deste aparelho e perfil de navegador.** Se o usuário limpar os dados do navegador, perder o aparelho ou usar outro navegador, os registros podem não estar disponíveis. Faça backups regulares e guarde-os em local seguro. Com login, os registros também são sincronizados com o Supabase e protegidos por usuário (RLS); registros compartilhados com a família ativa ficam visíveis aos integrantes dela, exceto os marcados como "Somente eu".

Não cadastre senhas bancárias, números completos de cartões, documentos pessoais ou outras informações altamente confidenciais nesta versão.

## Família compartilhada

- Criação de grupo familiar e convites por e-mail com código e validade de 7 dias; o convidado aceita na tela Família.
- Lista de integrantes com e-mail, papel e data de entrada, e lista de convites pendentes (só o administrador vê).
- Papéis: **dono** (administrador: cria o grupo e gerencia integrantes e convites), **editor** (vê e altera registros compartilhados) e **somente leitura** (vê, mas não altera registros compartilhados). O administrador muda o papel de um integrante entre editor e somente leitura. Quando o administrador sai e restam integrantes, o mais antigo assume a administração.
- **Família ativa**: quem participa de mais de uma família escolhe qual é a ativa na tela Família; os registros novos são compartilhados com ela. Com uma só família, ela é a ativa.
- **Privacidade por registro**: ao criar compromisso, conta, compra, cartão, receita ou dívida, é possível marcar "Somente eu — não compartilhar com a família". Registros privados nunca são enviados à família nem incluídos na ativação de dados existentes. Orçamentos não têm privacidade por registro (são um mapa mês/categoria sem dono por linha) e seguem o compartilhamento da família. Pagamentos de dívida seguem a privacidade da dívida.
- **Sair da família**: qualquer integrante pode sair; os próprios registros deixam de ser compartilhados (continuam com a pessoa) e os registros dos demais somem do aparelho. Sendo o último integrante, a família é excluída junto.
- **Remover integrante e revogar convite**: só o administrador; os registros do integrante removido deixam de ser compartilhados.
- **Exclusão de conta**: quem é o único integrante da família pode excluir a conta (a família é removida junto). Com outros integrantes, é preciso sair da família primeiro.
- O papel somente leitura é reforçado também no banco (RLS): mesmo pela API, um integrante somente leitura não consegue inserir, alterar nem excluir registros compartilhados.

## Recursos financeiros recentes

- O histórico de pagamentos de dívidas permite corrigir ou excluir um pagamento; ao excluir, o valor retorna ao saldo em aberto.
- A inclusão de um pagamento de dívida no fluxo de caixa alerta quando já existe uma despesa com a mesma data e valor.
- A visão **Compromissos futuros** resume, para seis meses a partir do mês selecionado, receitas cadastradas e despesas pendentes, com resultado previsto por mês.
- As previsões consideram somente os registros informados no aplicativo e não representam saldo bancário nem consulta a instituições financeiras.

## Limitações conhecidas

- Sem login, os dados ficam apenas no armazenamento local do navegador (localStorage) deste aparelho e perfil de navegador. Com login, os registros também são sincronizados com o Supabase.
- As faturas são calculadas a partir da data de vencimento de cada parcela e do dia de fechamento do cartão; a data exata da compra não é registrada.
- O registro de compras parceladas cria parcelas mensais a partir do primeiro vencimento informado.
- O limite disponível é uma estimativa simples baseada nas parcelas não pagas cadastradas, não uma integração com o banco ou emissor do cartão.
- Os testes automatizados em `tests/` cobrem a lógica financeira, a sincronização e as regras de família sem banco de dados; as regras que dependem do Supabase (RPCs e RLS) só podem ser validadas no projeto (ver "Desenvolvimento").
- Os ícones do PWA incluem PNG 192×192 e 512×512 (gerados a partir dos SVG originais com cairosvg) e uma versão maskable 512×512, além dos SVG.

## Publicar com GitHub Pages

1. Abra **Settings → Pages** no repositório.
2. Em **Build and deployment**, selecione **Deploy from a branch**.
3. Escolha a branch **main** e a pasta **/(root)**.
4. Clique em **Save** e aguarde a publicação.
5. O endereço esperado é `https://swagtop411-max.github.io/Agenda-inteligente/`.

No Android, abra o endereço no Chrome e use o botão **Instalar** do aplicativo ou o menu do navegador para **Instalar app** / **Adicionar à tela inicial** (a opção pode variar conforme o aparelho). O projeto inclui ícones PNG 192×192 e 512×512 (além dos SVG escaláveis, inclusive uma versão maskable). A instalação como PWA ainda não foi validada em aparelhos reais.

## Próximas etapas de desenvolvimento

Concluído até aqui: backend com Supabase e RLS; faturas do cartão por data de fechamento; validação no aparelho real; notificações push (Edge Function + cron de 15 minutos, validadas de ponta a ponta); família compartilhada com papéis e privacidade por registro; correção da sincronização (conflitos, carimbo do servidor, orçamentos, lápides); edição de compromissos, receitas e cartões com busca e filtros.

Ainda aberto:

1. Testes automatizados e ampliação do CI (hoje o CI só valida sintaxe; não há testes de fórmulas financeiras, do service worker nem das Edge Functions).
2. Ícones PNG 192×192 e 512×512 para o prompt de instalação do PWA no Android.
3. Empacotamento Android (TWA/Bubblewrap) para a Play Store — depende de Play Console, assinatura e publicação externas.
4. Teste com dois aparelhos de verdade (só o usuário pode fazer): sincronização entre dois dispositivos, família com um segundo integrante (convite, papel somente leitura, registro "somente eu", saída da família) e restauração de backup.

## Desenvolvimento

O projeto é estático: `index.html`, `styles.css` e `app.js` (mais `cloud.js`, `family.js`, `push.js` e `sw.js`). A lógica pura vive em `finance-core.js` (finanças) e `sync-core.js` (sincronização e família), carregados antes de `app.js`; os testes importam as mesmas funções. O GitHub Actions (`.github/workflows/validate.yml`) valida em cada alteração na `main`: sintaxe JavaScript de `finance-core.js`, `sync-core.js`, `app.js`, `cloud.js`, `family.js`, `push.js` e `sw.js`, os testes automatizados, o JSON do manifesto, a presença dos arquivos do aplicativo e a checagem de tipos das Edge Functions com Deno (`deno check` em `supabase/functions/send-push/index.ts` e `supabase/functions/delete-account/index.ts`).

Para rodar os testes localmente, sem instalar nada (Node 20 ou mais recente):

```sh
node --test "tests/*.test.js"
```

Os testes em `tests/` cobrem: fórmulas financeiras (`finance.test.js`: parcelamento, faturas por fechamento/vencimento, edição de parcela, simulador Bola de neve/Avalanche, fluxo de caixa e previsão de 6 meses), sincronização (`sync.test.js`: mesclagem por versão, detecção de conflitos, orçamentos, deduplicação do histórico de conflitos, lápides e conversão local/remoto), regras de família sem banco de dados (`family.test.js`: papéis e bloqueio do somente leitura) e o carregamento dos scripts do aplicativo (`load.test.js`: carrega os arquivos na ordem do `index.html` num navegador simulado e confirma que a tela inicial renderiza). As regras que dependem do Supabase (funções RPC, políticas RLS e o envio real de push) não rodam no CI e precisam ser validadas no projeto.

## Backend Supabase

O banco está em produção no projeto `emzpmnnekznhoslfpuui.supabase.co`, com as migrações em `supabase/`: `schema.sql` (tabelas base), `family.sql` e `family_sharing.sql` (família), `family_complete.sql` (papéis, privacidade por registro e funções de gestão da família), `sync_safety.sql` (lápides e `updated_at`), `sync_conflict_fix.sql` (carimbo do servidor e unicidade de orçamentos), `push_tables.sql` (inscrições e histórico de push) e `account_management.sql`.

- 13 tabelas em `public`, todas com RLS habilitado: `events`, `cards`, `bills`, `incomes`, `budgets`, `debts`, `debt_payments`, `family_groups`, `family_members`, `family_invitations`, `push_subscriptions`, `push_notification_log` e `sync_deletions` (verificado no projeto em 2026-12-07).
- Quase todas as tabelas têm `user_id` ligado a `auth.users` (exceto `family_groups` e `family_invitations`, que identificam dono e convidado por outros campos); as políticas permitem operações somente para o usuário autenticado dono dos registros (ou integrante da família, conforme o papel — ver "Família compartilhada").
- Duas Edge Functions publicadas: `send-push` (notificações; ver abaixo) e `delete-account` (exclusão de conta, com verificação JWT ativada).
- Nenhuma chave secreta ou dado pessoal de backup é armazenado neste repositório.
- O front-end inclui tela de conta, cadastro/login por e-mail, recuperação de senha, opção de OAuth Google (depende da configuração do provedor no Supabase) e sincronização inicial/por alterações com o banco. A primeira sincronização combina registros locais e remotos por ID e mantém o backup local. Exclusões feitas em um aparelho são propagadas aos outros como lápides; mantenha backups e use a sincronização manual para buscar registros de outros dispositivos.

## Sincronização entre aparelhos

- Cada registro tem `updated_at`. A primeira sincronização combina registros locais e remotos por ID; exclusões são registradas como lápides em `sync_deletions` e propagadas aos outros aparelhos (inclusive offline).
- **Regra de conflito:** quando o mesmo registro muda nos dois lados desde a última sincronização, vence a versão com `updated_at` mais recente (empate: vence a versão da nuvem). A versão descartada fica registrada no aparelho em "Backup e segurança → Conflitos de sincronização" e pode ser recuperada de um backup JSON anterior. Não há mesclagem por campo: os campos de um mesmo registro são interdependentes (ex.: valor e "pago" de uma parcela), e mesclar campo a campo poderia deixar o registro inconsistente.
- **Relógio do aparelho:** o servidor é a autoridade do carimbo de tempo (`supabase/sync_conflict_fix.sql`): na inserção e na atualização o `updated_at` passa a ser o horário do servidor, sempre crescente por registro. Assim, um aparelho com o relógio errado não faz uma edição antiga parecer mais nova. Depois de cada sincronização, o aparelho adota os carimbos do servidor.
- **Orçamentos:** o valor local só vence quando foi alterado desde a última sincronização e é mais novo que o remoto; se só a nuvem mudou, a nuvem vence. O banco impede duplicatas de orçamento da família para o mesmo mês e categoria (índice único em `family_id, month, category`).
- **Retenção de lápides:** exclusões são lembradas por 90 dias. A cada sincronização bem-sucedida, lápides com mais de 90 dias são removidas do aparelho e do banco. Um aparelho que ficar mais de 90 dias sem sincronizar pode ver um registro excluído reaparecer — nesse caso o aplicativo avisa após a sincronização. Sincronize cada aparelho pelo menos uma vez a cada 90 dias.
- **Estado:** `supabase/sync_safety.sql` foi executado e verificado no projeto (colunas `updated_at`, gatilhos e tabela `sync_deletions` presentes). `supabase/sync_conflict_fix.sql` também foi aplicado e verificado (carimbo do servidor e índice único de orçamentos da família). A migração foi testada ao vivo com tabela temporária e revertida antes de aplicar.

## Notificações push

**Estado: ativo e validado de ponta a ponta.** Em 2026-12-07, um compromisso criado para o dia seguinte gerou a notificação no celular do usuário. O projeto contém:

- Interface para autorizar notificações no Android.
- Inscrição individual de cada aparelho, protegida por RLS.
- Service worker que exibe notificações e abre o aplicativo ao tocar.
- Edge Function `supabase/functions/send-push/index.ts` (publicada, versão 12, ACTIVE, verificação JWT do gateway **desativada** — a função valida o cron pelo cabeçalho `x-app-secret`), que verifica contas vencendo em 3 dias, 1 dia e no dia, contas atrasadas, compromissos de amanhã e compromissos dentro de 1 hora.
- Secrets da função (configurados no Supabase, nunca neste repositório): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `APP_SERVICE_ROLE_KEY` (chave service_role do projeto, usada só para o acesso ao banco dentro da função) e `APP_CRON_SECRET` (segredo aleatório dedicado ao cron).
- Um único agendamento Supabase Cron, `agenda-inteligente-send-push`, ativo a cada 15 minutos (`*/15 * * * *`), que chama a função com o segredo do Vault `APP_CRON_SECRET` (verificado no projeto em 2026-12-07). O script `supabase/push_setup.sql` recria exatamente esse estado e pode ser executado de novo sem duplicar o job.
- A função também responde a GET com `{ "configured": true/false }` para o aplicativo saber se o envio já foi configurado, sem expor nenhum segredo (verificado: retorna `{"configured": true}`). Depois de autorizar, o aplicativo mostra "ativadas" quando o serviço está pronto e avisa quando ainda falta configurar no painel.

**Segurança — leia antes de mexer na configuração:** o segredo do cron (`APP_CRON_SECRET`) precisa ser um valor aleatório criado só para isso. NUNCA use a chave service_role como segredo do cron: quem tiver a service_role tem acesso total ao banco, ignorando o RLS. Não publique nenhum segredo no GitHub, em mensagens ou no código do navegador.

**Rotação de chaves VAPID:** se o par VAPID for trocado, as inscrições antigas deixam de funcionar e cada aparelho precisa tocar em **Ativar notificações** novamente no aplicativo (foi o que aconteceu em 2026-12-07, quando o par foi gerado de novo porque a chave pública do código não combinava com a guardada no Supabase).

A chave pública VAPID usada no front-end é pública por definição. A chave privada deve ficar somente nos secrets do Supabase. A inscrição é por aparelho; cada aparelho precisa autorizar separadamente. Os horários seguem o fuso America/Sao_Paulo e a verificação é feita a cada 15 minutos. O navegador/Android pode aplicar suas próprias restrições de economia de bateria e entrega.

**Como foi configurado (para referência, sem os valores):**
1. `supabase/push_tables.sql` executado no SQL Editor (cria `push_subscriptions` e `push_notification_log`).
2. Segredo do cron gerado com `openssl rand -hex 32`.
3. Edge Function `send-push` publicada com a verificação JWT do gateway DESATIVADA.
4. Secrets da função configurados: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `APP_SERVICE_ROLE_KEY` e `APP_CRON_SECRET` (o mesmo valor do passo 2).
5. `supabase/push_setup.sql` executado com o marcador `COLE_AQUI_UM_SEGREDO_ALEATORIO_PARA_O_CRON` substituído pelo mesmo segredo do passo 2.
6. No aplicativo, entrar na conta e tocar em **Ativar notificações** no painel inicial, autorizando o Android.
