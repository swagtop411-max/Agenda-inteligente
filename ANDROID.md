# Agenda Inteligente na Play Store (TWA / Bubblewrap)

> Status: **configuração preparada, nada publicado.** Este documento explica o que já
> está pronto e o que só o Murilo pode fazer na conta dele (Play Console, assinatura
> e publicação). A publicação **não** pode ser feita daqui.

## O que é um TWA

O aplicativo da Play Store será um **Trusted Web Activity**: um invólucro Android
que abre o PWA que já está no ar em
`https://swagtop411-max.github.io/Agenda-inteligente/` em tela cheia, sem barra de
endereço. O conteúdo, o login, a sincronização e as notificações continuam sendo
os do site — nenhuma função do aplicativo precisa ser reescrita. O que o pacote
Android contém é só o lançador, os ícones, a tela de abertura (splash) e a
configuração.

## Arquivos preparados

Estes arquivos estão na branch `android-twa` (ainda a criar — ver "Bloqueio" abaixo).
Os destinos indicados são onde cada arquivo deve ficar no repositório.

| Arquivo | Destino no repositório | Para quê |
|---|---|---|
| `twa-manifest.json` | `android/twa-manifest.json` | Configuração do Bubblewrap: identidade do aplicativo, cores, ícones, URL inicial e chave de assinatura. É a partir dele que o Bubblewrap gera o projeto Android e o AAB. |
| `assetlinks.json` | **NÃO vai neste repositório** — ver "O ponto crítico" abaixo | Prova que o site e o aplicativo pertencem ao mesmo desenvolvedor. Sem ele, o Chrome abre o aplicativo como uma aba comum, com barra de endereço. |

### Valores usados no `twa-manifest.json`

- **Site (host):** `swagtop411-max.github.io`
- **URL inicial:** `/Agenda-inteligente/`
- **Nome:** `Agenda Inteligente` — **nome no lançador:** `Agenda`
- **Package ID:** `com.github.swagtop411max.agendainteligente`
  - É o identificador único do aplicativo na Play Store. **Depois da primeira
    publicação ele nunca mais pode mudar.** Se quiser outro (por exemplo, com um
    domínio próprio), troque **antes** do primeiro build.
- **Cores (iguais às do `manifest.webmanifest`):** tema e barra de navegação
  `#102a43`; fundo `#f2f5f9`.
- **Ícones:** `icon-512.png` (lançador e splash) e `icon-maskable-512.png`
  (maskable), ambos já no ar.
- **Versão inicial:** `1.0.0` (código 1). A cada atualização, subir o código.
- **Notificações (`enableNotifications: false`):** o aplicativo já usa Web Push
  com o próprio service worker, validado no aparelho real em 2026-12-07. O
  recurso de notificações do Bubblewrap é outra integração (Firebase) e não é
  necessário para o push atual. **Depois de instalar o TWA, testar novamente o
  push dentro do aplicativo instalado.**
- **Chave de assinatura (`signingKey`):** caminho `./android.keystore`, alias
  `android`. O arquivo da chave **não** vai para o repositório e precisa ser
  guardado com backup: sem ele, nenhuma atualização futura do aplicativo pode
  ser assinada.

## O ponto crítico: onde o `assetlinks.json` precisa ficar

O Chrome verifica a propriedade do site buscando o arquivo em:

```
https://swagtop411-max.github.io/.well-known/assetlinks.json
```

Isto é, **na raiz do domínio** `swagtop411-max.github.io`. O aplicativo mora em
`swagtop411-max.github.io/Agenda-inteligente/` (um *project site* do GitHub
Pages), então um arquivo colocado neste repositório só seria servido em
`.../Agenda-inteligente/.well-known/assetlinks.json` — endereço que o Chrome
**não** consulta. Colocar o arquivo aqui não basta.

Verificado em 2026-12-07: **não existe** o repositório `swagtop411-max.github.io`
(o site-raiz do usuário no GitHub Pages). Há duas formas de resolver; só uma
precisa ser escolhida:

### Opção A — criar o repositório do site-raiz (sem custo, sem domínio novo)

1. Criar o repositório público `swagtop411-max/swagtop411-max.github.io`.
2. Colocar nele o arquivo `.well-known/assetlinks.json` (o que está preparado
   aqui) na raiz, junto com um `index.html` simples se quiser.
3. O GitHub Pages passa a servir `https://swagtop411-max.github.io/.well-known/assetlinks.json`.

### Opção B — usar um domínio próprio

1. Registrar um domínio (ex.: `agendainteligente.com.br`) e apontá-lo para o
   GitHub Pages do projeto (registro `CNAME` no repositório).
2. Com o domínio próprio, o site do projeto **vira** a raiz do domínio, e o
   `.well-known/assetlinks.json` pode ficar neste repositório, na raiz.
3. Nesse caso, o `host` e as URLs do `twa-manifest.json` mudam para o domínio
   novo **antes** do primeiro build.

## Como gerar o AAB (depois que o `assetlinks.json` estiver no lugar)

O Bubblewrap **não** está instalado neste ambiente, e a primeira execução dele
é interativa (instala JDK e Android SDK e pede confirmação de licença). Por
isso o build é feito numa máquina com terminal — a do Murilo ou a de quem for
ajudar:

```bash
# 1. Instalar o Bubblewrap (precisa de Node 18+)
npm install -g @bubblewrap/cli

# 2. Primeira vez: instalar JDK e Android SDK (interativo, aceitar a licença)
bubblewrap doctor

# 3. Dentro da pasta do projeto Android (fora da árvore do site), gerar o
#    projeto a partir da configuração e construir o pacote assinado
bubblewrap update --manifest=android/twa-manifest.json
bubblewrap build
```

O `bubblewrap build` pede para criar a chave de assinatura (keystore) se ela
ainda não existir, e imprime a **impressão digital SHA-256** da chave. Guarde
essa impressão e o arquivo `android.keystore` com backup.

Depois do build:

1. Preencher os dois valores de `sha256_cert_fingerprints` no
   `assetlinks.json`:
   - a impressão da **chave de upload** (a do keystore local);
   - a impressão da **chave do Play App Signing** (o Play assina o pacote de
     novo; a impressão dele aparece no Play Console, em
     *Integridade do app → Assinatura de apps*).
   - As duas precisam estar no arquivo — se faltar a do Play, a verificação
     falha no aplicativo instalado da loja.
2. Publicar o `assetlinks.json` atualizado e confirmar que ele responde com
   HTTP 200 e `Content-Type: application/json`, sem redirecionamento:
   `curl -I https://swagtop411-max.github.io/.well-known/assetlinks.json`
   (ou o domínio próprio, na Opção B).
3. Só então enviar o AAB ao Play Console.

## Checklist — só o Murilo pode fazer

- [ ] **Decidir a rota do `assetlinks.json`:** Opção A (criar o repositório
  `swagtop411-max.github.io`) ou Opção B (domínio próprio).
- [ ] **Criar a conta de desenvolvedor no Play Console** em
  `play.google.com/console` (taxa única de **US$ 25**, paga uma vez por conta,
  sem renovação) e concluir a verificação de identidade.
- [ ] **Criar o aplicativo no Play Console** (nome *Agenda Inteligente*,
  categoria Produtividade) e **guardar a chave de assinatura** (`android.keystore`)
  com backup — sem ela não há atualização futura.
- [ ] **Preencher as duas impressões SHA-256 no `assetlinks.json`** (chave de
  upload + chave do Play App Signing) e confirmar o arquivo no ar com HTTP 200.
- [ ] **Enviar o AAB** gerado pelo Bubblewrap para a faixa de lançamento.
- [ ] **Preencher a ficha da loja:** descrição, capturas de tela, ícone,
  política de privacidade (o aplicativo trata dados pessoais e financeiros) e
  declarações de conteúdo/dados.
- [ ] **Teste fechado (conta pessoal nova):** o Google exige, antes do acesso à
  produção, um teste fechado com **pelo menos 12 testadores por 14 dias
  consecutivos**. Só depois disso é possível solicitar o acesso à produção.
- [ ] **Enviar para revisão e publicar.**

## O que o Murilo NÃO precisa fazer

- Reescrever nada do aplicativo: o TWA só empacota o PWA que já existe.
- Criar ícones novos: os PNG 192/512 e o maskable já estão no ar (item 9).
- Configurar o Bubblewrap do zero: o `twa-manifest.json` já está pronto, com
  cores, ícones e URLs conferidos com o `manifest.webmanifest`.
- Refazer login, sincronização ou push: tudo continua funcionando pelo site;
  só precisa ser testado de novo dentro do aplicativo instalado da loja.

## Limites honestos

- **Nada aqui foi compilado nem testado num aparelho:** não há Bubblewrap,
  JDK ou Android SDK neste ambiente, e nenhum AAB/APK foi gerado. O primeiro
  build real acontece na máquina de quem for executar os passos acima.
- **Nenhum prazo de revisão foi estimado:** o tempo de análise do Google não
  foi verificado e não é prometido aqui.
- Se a verificação do `assetlinks.json` falhar, o aplicativo ainda abre o site,
  mas como uma aba do Chrome com barra de endereço — é o sintoma que indica
  que a impressão digital ou o endereço do arquivo está errado.
