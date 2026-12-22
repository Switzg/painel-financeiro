# Meryw

> Antes chamado **Painel Financeiro** (rebranding em 2026-12-21). Endereço do site, repositório e banco continuam os mesmos.

Controle de **finanças pessoais** em um painel web: receitas e despesas
com **forma de pagamento** (Pix, cartão de crédito/débito, dinheiro,
Cartão Corp (VR), boleto ou outro — com o nome do cartão, ex.: "Nubank
final 1234"), orçamento/meta mensal por categoria, contas a pagar e a
receber com vencimento, compras parceladas, recorrência mensal, gráficos,
comparativo com o mês anterior, projeção de fechamento, visão anual,
**exportação da planilha** (Excel/CSV, com as colunas "Forma de
pagamento" e "Cartão") e **importação de lançamentos** de um arquivo JSON
(botão "Importar lançamentos", visível logado): o arquivo é conferido no
navegador com um resumo de confirmação, categorias que faltam são criadas
e reimportar um arquivo atualizado não duplica: lançamentos que já existem
(mesma data, descrição, valor e tipo) têm categoria, forma de pagamento e
cartão atualizados, os idênticos são pulados e repetições legítimas (mesmo
dia, descrição e valor) entram todas na primeira vez. O resumo final mostra
importados, atualizados e pulados. Também há **exclusão em massa** (botão
"Excluir em massa", visível logado): filtros por categoria, tipo, texto da
descrição e período em todos os meses, prévia com caixas de seleção para
desmarcar o que deve ficar e confirmação final com quantidade e total —
só alcança os lançamentos da própria conta. A aba **Caixinhas** guarda o
dinheiro das caixinhas do banco (ex.: Nubank — Turbo, RDB imediato,
RDB Planejado, objetivo/meta ou outro), com
percentual do CDI editável, valor bruto e líquido lançados à mão e
vencimento opcional com **data exata** (dia/mês/ano, como no RDB
Planejado, com os dias restantes no cartão); na caixinha de
**objetivo/meta** também dá para
informar o valor da meta (ex.: R$ 50.000,00) e o cartão mostra a barra
de progresso, o percentual alcançado e quanto falta. Como as caixinhas
rendem todo dia útil, a página projeta um **rendimento diário estimado**
pelo CDI (taxa diária oficial do Banco Central, SGS série 12, com taxa
reserva de 13,65% a.a. se a API falhar): a partir do último bruto/líquido
informado, o bruto cresce pelo CDI × percentual da caixinha nos dias
úteis decorridos (feriados ignorados) e o líquido desconta um IR estimado
de 22,5% sobre o rendimento novo. Totais e meta usam a estimativa de
hoje, sempre rotulada; editar os valores recalibra a projeção. No
formulário de lançamento, escolher a categoria **Investimentos** abre a
opção de vincular uma caixinha existente: despesa é **aporte** e soma o
valor no bruto e no líquido dela ao salvar; receita é **resgate** e
subtrai (resgate maior que o saldo é recusado). Só lançamento realizado
ajusta o saldo — pendente ajusta ao baixar — e editar, excluir (também
em massa) ou desvincular desfaz/recalcula o ajuste automaticamente.

Melhorias recentes: **plano da meta** na caixinha de objetivo (quanto
guardar por mês para bater a meta em 12/24/36 meses já contando o
rendimento do CDI, e a data estimada mantendo o ritmo atual de aportes
vinculados); **projeção das caixinhas** em 6/12/24 meses só com
rendimento, sem aportes novos; **faturas de vários cartões** (cada cartão com nome, texto de
identificação nos lançamentos — ex.: "Nubank" —, dias de fechamento e
vencimento e limite opcional; cartão sem texto pega os lançamentos no
crédito que nenhum outro identificou. Cada fatura mostra o valor
aproximado a pagar da fatura do próximo vencimento — a fechada,
enquanto aguarda o vencimento, ou a atual aberta, se o vencimento da
anterior já passou (presumida paga, nunca exibida como vencida) — mais
as parcelas pendentes de faturas anteriores informadas à mão, para
parcelamentos que não estão nos lançamentos —, a fatura atual, uso do
limite e alertas de vencimento próximo e de fechamento, com o valor
aproximado; opção por cartão **"compras no dia do fechamento vão para a
próxima fatura"** para banco que fecha de manhã — ligada, o ciclo vai
do dia do fechamento do mês anterior até a véspera do fechamento
(ex.: 19/11–18/12, vence 26/12); desligada, compra do dia do
fechamento entra na fatura que fecha nesse dia); **olho de privacidade** que esconde todos os valores da tela
(persistido no navegador); **categoria automática** (ao digitar uma
descrição conhecida, categoria e forma de pagamento mais usadas são
sugeridas/preenchidas, sem sobrescrever escolha manual); **patrimônio
total contado uma vez** (o total é o saldo acumulado do painel, que já
inclui o investido; as caixinhas aparecem como a parte guardada dele,
com o restante fora delas e a evolução dos últimos 6 meses sem
duplicar); **resumo do mês** (entrou/saiu, maior despesa,
categoria que mais cresceu vs. mês anterior e total investido); e
**alertas** dispensáveis (orçamento perto/estourado, vencimento de RDB
Planejado próximo, contas a pagar vencidas/vencendo e faturas vencendo/fechando).

Mais três: a aba **Ano em revista** fecha o ano escolhido (total ganho,
gasto, investido líquido e saldo, melhor e pior mês, categorias campeãs
de despesa e receita, maior despesa, médias mensais e o gráfico mês a
mês, com seletor de ano); o **relatório para imprimir (PDF)** (em Mais
ações) monta um resumo formatado do mês aberto ou do ano — totais,
categorias, caixinhas estimadas e faturas aproximadas — com prévia na
tela e CSS de impressão limpo para salvar em PDF pelo navegador,
respeitando o olho de privacidade; e o **lançamento rápido por texto**
(também em Mais ações) interpreta frases como "99 food 45,90 pix",
"mercado 230 cartão nubank", "salário 3500 transferência itaú" ou
"aporte 500 caixinha sonho", detectando valor, descrição, categoria (do
histórico ou por palavra-chave), forma de pagamento, qual cartão/banco,
tipo receita/despesa, caixinha mencionada, data ("ontem", "amanhã",
dd/mm) e status pendente — e abre o formulário normal já preenchido,
com selos do que foi detectado e tudo editável antes de salvar.

Novidades: **rendimento real das caixinhas** (aba Caixinhas): quanto o
dinheiro guardado rende **acima da inflação** — o IPCA acumulado de 12
meses vem da API oficial do Banco Central (SGS série 433, com taxa
reserva de 4,50% a.a. sinalizada se a API falhar) e é comparado ao
rendimento líquido anual estimado de cada caixinha (CDI × percentual
dela, IR estimado de 22,5% sobre o ganho), mostrando por caixinha e no
total a taxa real ao ano e o ganho real estimado em 12 meses em R$;
**importar fatura/extrato (CSV)** (em Mais ações, logado): sobe o CSV
da fatura do Nubank, do extrato do Nubank ou do Itaú (ou cola o texto;
também aceita CSV genérico com data/descrição/valor, separador ; ou ,,
decimal com vírgula, valor negativo) e o painel **concilia** com os
lançamentos existentes (mesmo tipo e valor, data próxima, descrição
parecida): a prévia mostra o que já está lançado e o que falta, com
categoria e forma de pagamento sugeridas e editáveis, e importa só as
linhas marcadas — pela mesma importação de sempre, então reimportar o
mesmo arquivo não duplica; pagamento da fatura vem desmarcado para não
virar receita duplicada. E a **visão por forma de pagamento** (seção
Resumo): quanto entrou e saiu em cada forma (Pix, cartão de
crédito/débito, dinheiro, Cartão Corp (VR), transferência, boleto,
outro e sem forma informada) nos últimos 6 meses até o mês aberto, só
realizados, com o total do período, a fatia percentual de cada forma e
o mês a mês em mini-barras — também na visualização pública.

A interface é responsiva (celular e PC) e organizada em seções para
não poluir a tela inicial: **Painel** (resumo fixo do mês — saldo
realizado, saldo total, projeção, entrou/saiu/a receber/a pagar —,
alertas e o **calendário financeiro** do mês, com entrou/saiu por dia,
fechamento e vencimento das faturas e os lançamentos do dia ao tocar
nele), **Lançamentos** (histórico com filtros, a pagar/receber e
orçamento por categoria), **Resumo** (indicadores, resumo do mês,
patrimônio, faturas dos cartões, **parcelamentos abertos** (compras
parceladas em andamento na aba Resumo: parcelas pagas/faltantes, valor
que falta, próxima parcela, quando termina, comprometido nos próximos
12 meses e, em linha separada, as parcelas de faturas anteriores
informadas à mão nos cartões), gráficos, categorias e a visão por
forma de pagamento), **Caixinhas**
e **Ano em revista**. No cabeçalho ficam só os botões principais —
**Novo lançamento** e **Entrar** para visitante. Lançamento rápido, relatório, importar, exportar,
excluir em massa, painel admin e sair vivem no botão **Mais ações**,
que abre um modal agrupado (Lançamentos / Conta). Na aba Caixinhas,
**Nova caixinha** continua visível como ação principal da página.
No celular a navegação principal é uma **barra inferior fixa**
(Painel, Lançamentos, botão central de lançar, Caixinhas e Mais — Resumo
e Ano em revista ficam dentro de Mais); no computador valem as abas do
topo. O visual usa cores com significado fixo: verde-azulado para o que
entrou, laranja para o que saiu, âmbar só para atenção/vencimento e
roxo para fechamento de fatura, com o calendário do mês como mapa de
calor do movimento de cada dia.

A página inicial mostra os **gastos públicos** de quem optou por isso
em Configurações da conta (padrão: privado, ninguém aparece): sem login,
a pessoa escolhe um perfil da lista e vê lançamentos, resumo do mês,
gráficos, caixinhas e ano em revista dele, somente leitura, com a opção
de mascarar os valores por conta. A chave geral do admin precisa estar
ligada para qualquer painel público aparecer. O login só é pedido para
**lançar, editar, excluir e exportar**. **A primeira conta registrada vira a administradora**, o sistema
é limitado a **01 conta** por padrão (registros fechados) e só o admin pode
liberar novos registros, definir o limite de contas, promover/rebaixar e
suspender/reativar usuários. Logado, cada conta enxerga e altera apenas os
próprios lançamentos, categorias e orçamentos.

## Arquitetura

- **Interface:** React + TypeScript + Tailwind CSS, compilada com Vite
  (`src/`, saída estática em `dist/`).
- **API:** uma função serverless da Vercel (`api/index.ts`) que recebe
  `POST /api` com `{ action, args }` e executa as ações em
  `server/actions.ts` (autenticação, painel admin, lançamentos, categorias,
  orçamentos e exportação), com validação via Zod.
- **Banco de dados:** [Turso](https://turso.tech) (libSQL/SQLite) via
  `@libsql/client` (`server/db.ts`). O schema é criado automaticamente na
  primeira utilização (`CREATE TABLE IF NOT EXISTS`), então um banco novo
  funciona sem nenhum passo manual; colunas novas (como
  `payment_method`/`card_label`) são acrescentadas com `ALTER TABLE` se
  faltarem, sem apagar dados de um banco já existente.
- **Segurança:** senhas com PBKDF2-HMAC-SHA256 (210 mil iterações, salt por
  usuário); sessões com token aleatório de 32 bytes — no banco fica só o
  SHA-256 do token, com validade de 30 dias.

## Variáveis de ambiente

| Variável | Para que serve |
| --- | --- |
| `TURSO_DATABASE_URL` | URL do banco no Turso, ex.: `libsql://painel-financeiro-seuusuario.turso.io` |
| `TURSO_AUTH_TOKEN` | Token de acesso desse banco, gerado no painel do Turso |
| `ONEDRIVE_CLIENT_ID` | (Backup) ID do aplicativo registrado no Microsoft Entra |
| `ONEDRIVE_CLIENT_SECRET` | (Backup) Segredo desse aplicativo |
| `BACKUP_ENCRYPTION_KEY` | (Backup) Segredo do servidor que protege a chave de backup e o token do OneDrive |
| `CRON_SECRET` | (Backup) Segredo que a Vercel usa para chamar o backup semanal |

Veja `.env.example`. Sem essas variáveis (desenvolvimento local), o
servidor usa um arquivo SQLite local (`local.db`) — nunca use isso em
produção, pois o disco das funções serverless é temporário.

## Como publicar (Vercel + Turso, gratuito)

1. **Turso:** crie uma conta em [turso.tech](https://turso.tech) (login com
   GitHub, sem cartão), crie um banco (ex.: `painel-financeiro`) e copie a
   **URL** do banco e um **token de acesso** gerado para ele.
2. **Vercel:** crie uma conta em [vercel.com](https://vercel.com) (login com
   GitHub), clique em **Add New → Project** e importe este repositório. A
   Vercel detecta o Vite automaticamente (`vercel.json` já traz build e
   rewrites).
3. Em **Environment Variables**, cadastre `TURSO_DATABASE_URL` e
   `TURSO_AUTH_TOKEN` com os valores do passo 1.
4. Clique em **Deploy**. Ao terminar, abra o endereço gerado
   (`https://painel-financeiro-....vercel.app`) e **crie a primeira conta**
   — ela será a administradora.
5. Pronto: a cada atualização enviada ao GitHub, a Vercel publica a nova
   versão automaticamente. Os dados ficam no Turso, separados do código.

> Observações dos planos gratuitos: a Vercel Hobby é para uso pessoal/não
> comercial e não "dorme" como outros hosts; o Turso gratuito tem 5 GB
> (espaço de sobra para finanças pessoais) e arquiva bancos sem nenhum
> acesso por 10 dias — arquivar não apaga os dados, e usando o painel no
> dia a dia isso não acontece.

## Backup automático no OneDrive

Toda semana (domingo, 03:00 UTC — meia-noite em Brasília) o painel envia
uma cópia **completa do site**, criptografada, para a pasta do aplicativo
no OneDrive do administrador (**Apps → Painel Financeiro → backups**),
guardando os **12 backups mais recentes** e apagando os antigos. O arquivo
se chama `painel-backup-AAAA-MM-DD.json.enc`. Dentro dele (só abre com a
senha de backup) vão: todas as contas — inclusive hash de senha, segredo
de 2FA ativo, códigos de recuperação como hash e chaves públicas de
passkey, para as contas voltarem funcionando —, as finanças de todas as
contas, tickets/mensagens, avisos, banners, imagens (mídia), planos,
cupons, licenças, notificações, denúncias, seguidores, metas,
preferências, pagamentos de assinatura, eventos de login, log de
auditoria e configurações do site. **Fora** do arquivo, de propósito:
sessões, desafios de login/passkey, tentativas de login, segredo de 2FA
pendente e a configuração do próprio backup (o refresh token do OneDrive
nunca entra no arquivo). No painel admin também dá para
conectar/desconectar o OneDrive, definir a senha de backup, fazer backup
na hora, baixar o arquivo criptografado (até ~3,8 MB pelo navegador) e
**restaurar**: o mais recente direto do OneDrive (caminho para arquivo
grande, com mídia) ou um arquivo escolhido. Restaurar backup completo
substitui **todos** os dados do site pelos do arquivo, encerra todas as
sessões (todo mundo entra de novo) e preserva a conexão do OneDrive e a
senha de backup do servidor atual; num servidor novo, reconecte o
OneDrive e defina a senha de backup de novo depois de restaurar.
Backups antigos (só finanças do administrador) continuam restauráveis
pelo caminho antigo. Tudo numa transação: ou entra tudo, ou nada muda.

Acesso mínimo: o aplicativo pede só a permissão delegada
`Files.ReadWrite.AppFolder` (+ `offline_access` para renovar o acesso) —
o painel só enxerga a própria pasta no OneDrive, nunca o restante dos
arquivos. O refresh token fica guardado só no servidor, **criptografado
no banco** (AES-256-GCM, chave derivada por HKDF do
`BACKUP_ENCRYPTION_KEY`; token antigo em texto puro é migrado sozinho na
primeira leitura, sem precisar reconectar), nunca vai para o navegador
nem para logs. Se o `BACKUP_ENCRYPTION_KEY` for trocado, o token guardado
não abre mais: o painel avisa e basta desconectar/reconectar o OneDrive
(a senha de backup também precisa ser redefinida nesse caso, e os
arquivos antigos continuam abrindo com a senha da época deles).

Criptografia: existe uma chave de backup aleatória (32 bytes); cada
arquivo é criptografado com **AES-256-GCM** usando essa chave. A chave
fica guardada no banco de duas formas, nunca em texto puro: protegida
pela **senha de backup** definida pelo administrador (PBKDF2, 600 mil
iterações) — essa cópia vai dentro do cabeçalho do arquivo e é o que
permite restaurar só com arquivo + senha — e protegida pelo segredo do
servidor `BACKUP_ENCRYPTION_KEY` (variável de ambiente, fora do banco),
que é o que permite o backup semanal rodar sozinho. Consequências
honestas: quem invadir só o OneDrive não lê nada (precisa da senha);
quem invadir banco **e** variáveis de ambiente do servidor consegue ler
os backups. **Se esquecer a senha de backup, os arquivos antigos ficam
ilegíveis** — dá para redefinir a senha, mas ela só vale para os próximos
backups. Guarde a senha fora do painel.

### Configuração (uma vez)

1. **Registrar o aplicativo na Microsoft:** em
   [entra.microsoft.com](https://entra.microsoft.com) (login com a conta
   Microsoft pessoal do OneDrive) → **Aplicativos → Registros de
   aplicativo → Novo registro**. Nome: `Painel Financeiro`. Tipos de
   conta: **somente contas pessoais da Microsoft**. URI de
   redirecionamento (plataforma **Web**):
   `https://painel-financeiro-ebon-five.vercel.app/api/onedrive-callback`
   (troque pelo seu domínio, se for outro).
2. **Permissão:** no aplicativo criado → **Permissões de API → Adicionar
   uma permissão → Microsoft Graph → Permissões delegadas** → marque
   `Files.ReadWrite.AppFolder`. (Não precisa de consentimento de
   administrador para conta pessoal.)
3. **Segredo:** **Certificados e segredos → Novo segredo do cliente**;
   copie o **valor** do segredo (ele só aparece uma vez) e o **ID do
   aplicativo (cliente)** da página Visão geral.
4. **Variáveis na Vercel:** em Environment Variables do projeto, cadastre
   `ONEDRIVE_CLIENT_ID` (ID do aplicativo), `ONEDRIVE_CLIENT_SECRET`
   (valor do segredo), `BACKUP_ENCRYPTION_KEY` e `CRON_SECRET` (dois
   textos longos e aleatórios, diferentes entre si e de qualquer senha;
   ex.: gerados por um gerador de senhas com 40+ caracteres). Nunca
   coloque esses valores no código, no GitHub ou em conversa.
5. **Publicar** (push no GitHub republica sozinho) e, no painel, entrar
   como administrador → **Painel admin → Backup automático no OneDrive**
   → **Conectar OneDrive** (autorizar na Microsoft) → definir a **senha
   de backup** → **Fazer backup agora** para testar. O semanal roda
   sozinho a partir daí (Vercel Cron em `vercel.json`, protegido pelo
   `CRON_SECRET`).

Sem essas variáveis, o restante do painel funciona normalmente; só o
backup fica indisponível e o painel admin avisa o que falta.

## Carregamento

O painel foi otimizado para abrir rápido mesmo com a função serverless
fria: o schema é conferido por um marcador no banco (1 consulta, em vez
de recriar tabelas/índices a cada instância nova), as buscas do
dashboard/caixinhas/ano em revista rodam em paralelo (não em fila) e a
interface busca autenticação e dashboard ao mesmo tempo, reaproveitando
o cache entre abas por 30 segundos.

## Segurança

Senhas com PBKDF2-HMAC-SHA256 (600 mil iterações, salt por conta);
sessões com token aleatório de 32 bytes (no banco fica só o SHA-256)
em cookie **httpOnly** (`SameSite=Lax`, `Secure` em produção), com
validade de **7 dias renovada pelo uso** e proteção CSRF dupla
(conferência de `Origin` + token double-submit `pf_csrf`). Token
antigo guardado no navegador é migrado para cookie no primeiro
acesso, sem deslogar ninguém. Login tem limite de tentativas por e-mail e por
IP (15 min) e registro por IP (1 h). Toda escrita exige sessão e só
alcança os dados da própria conta; a visualização pública é somente
leitura dos dados do administrador, como configurado pelo dono.
Erros internos não são expostos ao cliente, a exportação CSV
neutraliza fórmulas de planilha e o site envia CSP e demais headers
de segurança (ver `vercel.json`).

**Verificação em duas etapas (2FA/TOTP), opcional por conta**: em
Mais ações → Conta (ou no painel admin), a pessoa ativa com a senha,
escaneia o QR code no aplicativo autenticador (Microsoft/Google
Authenticator, Authy — gratuito; o QR é desenhado localmente, sem
serviço externo) e confirma com o código de 6 dígitos. Na ativação
são gerados 10 códigos de recuperação de uso único, mostrados uma
única vez (no banco fica só o SHA-256 de cada um), com botões para
copiar (com método alternativo se a cópia moderna falhar e aviso na
tela de sucesso ou falha) ou baixar como arquivo
`painel-financeiro-codigos-recuperacao.txt`, gerado localmente no
navegador; a chave manual da ativação também tem botão de copiar no
mesmo padrão. Com o 2FA ativo, o
login vira duas etapas: e-mail+senha certos devolvem um desafio de
5 minutos (máx. 5 tentativas, contando também no limite de login) e a
sessão só nasce após o código do autenticador ou um de recuperação;
código já usado não vale de novo. O segredo TOTP só aparece na
ativação e nunca retorna ao cliente; só vai dentro do backup completo
criptografado, para o 2FA sobreviver a uma restauração.
Desativar exige senha + código válido e encerra as outras sessões.

**Mais segurança da conta** (Mais ações → Conta → Segurança da conta,
tudo gratuito, sem serviço externo):

- **Sessões ativas**: lista os aparelhos logados (rótulo aproximado
  do navegador/sistema, desde quando e último uso) com botão para
  encerrar uma sessão ou todas as outras.
- **Alerta de novo acesso**: cada entrada gera um aviso dentro do
  painel ("novo acesso", aparelho e método) com "Fui eu" ou "Não fui
  eu: encerrar outras sessões". Não há alerta por e-mail.
- **Senha mais forte**: senhas novas (registro, troca, recuperação)
  precisam de 10+ caracteres e não podem ser comuns/óbvias, sequência,
  repetição ou o próprio e-mail/nome. A senha atual não é invalidada.
- **Recuperação de senha sem e-mail**: na área logada a pessoa gera
  5 códigos de recuperação da conta (uso único, só o hash no banco,
  copiar/baixar como os do 2FA) e, se esquecer a senha, redefine na
  tela de entrada com um deles — com o código do 2FA também, se
  ativo. Limitação honesta: sem código gerado antes, não há
  recuperação automática (não usamos serviço de e-mail pago); o
  administrador pode suspender/reativar contas, mas não lê senha de
  ninguém.
- **Passkey (WebAuthn)**: registrar neste aparelho e entrar com
  biometria/PIN, sem digitar a senha; só a chave pública fica no
  servidor, desafios de uso único de 5 minutos, contador anti-clone.
  Se o 2FA estiver ativo, ele continua sendo pedido depois da
  passkey. A passkey vale para este domínio — se o endereço do site
  mudar, é preciso registrar de novo (senha + 2FA seguem valendo).
- **Registro de ações** no painel admin: logins (e falhas), 2FA,
  backup, usuários e configurações, 100 registros mais recentes,
  sem nenhum segredo.
- **Máscara dos gastos públicos**: cada conta que opta pode mascarar os
  próprios valores, e a máscara geral do admin mascara todos os painéis
  públicos. Mascarado, o visitante vê ••• e o servidor nem envia os
  números; logado no próprio painel, tudo normal. Descrições e
  categorias continuam visíveis.
- **Dependabot** (`.github/dependabot.yml`): toda semana abre pull
  request com bibliotecas novas; nada é publicado sem revisão.

Se algo falhar — servidor fora do ar, erro inesperado na tela ou um
endereço que não existe (404) — o painel mostra uma **página de erro**
amigável, sem detalhe técnico, com os botões "Tentar de novo" e
"Voltar ao painel", em vez de tela branca ou vazia.

## Desenvolvimento local

```bash
npm install
npm run dev        # interface em http://localhost:5173
```

Para testar a API localmente com o banco em arquivo, use a CLI da Vercel
(`npx vercel dev`), que sobe a interface e a função `/api` juntas. Sem
`TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` definidas, os dados vão para o
arquivo `local.db` na raiz do projeto (ignorado pelo Git).

## Estrutura

```
api/index.ts       Função serverless (POST /api)
api/onedrive-callback.ts  Retorno da autorização do OneDrive (OAuth)
api/cron-backup.ts Backup semanal (Vercel Cron, protegido por segredo)
server/actions.ts  Todas as ações (auth, admin, finanças, exportação)
server/backup.ts   Backup criptografado no OneDrive (Graph, AES-GCM)
server/db.ts       Conexão Turso/libSQL + criação automática do schema
src/App.tsx        Interface do painel
src/ErrorPage.tsx  Página de erro (carregamento, 404, error boundary)
src/quickEntry.ts  Lançamento rápido por texto (detecção de campos)
src/api.ts         Cliente RPC tipado
src/main.tsx       Entrada do React
src/theme.css      Tema azul-marinho + âmbar
vercel.json        Build e rewrites da Vercel
.env.example       Nomes das variáveis de ambiente (sem valores reais)
```
