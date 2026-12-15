# Painel Financeiro

Painel de finanças pessoais com acesso controlado: receitas e despesas,
contas a pagar e receber, compras parceladas, orçamento por categoria,
projeção de fechamento, visão anual e exportação em planilha (Excel/CSV).

## Acesso

- **Sem login, nada é visível nem alterável** — a tela inicial é só a entrada.
- O **primeiro registro vira o administrador** e assume os lançamentos que
  já existiam antes do login.
- Por padrão o sistema é **limitado a 01 conta** e os registros ficam
  fechados. No painel admin dá para abrir os registros, definir quantas
  contas são permitidas, promover/rebaixar administradores e
  suspender/reativar contas.
- Cada conta enxerga **apenas os próprios** lançamentos, categorias e
  orçamentos.

## Segurança

- Senhas com **PBKDF2-HMAC-SHA256** (210 mil iterações, salt aleatório por
  usuário) — nunca em texto puro.
- Sessões com token aleatório de 32 bytes; no banco fica só o SHA-256 do
  token, com validade de 30 dias. Suspender uma conta encerra as sessões
  dela na hora.
- O banco de dados (`app.db`) **não** vai para o repositório: ele guarda
  contas e lançamentos reais. Veja o `.gitignore`.

## Estrutura

- `client/` — interface React (azul-marinho + âmbar, claro e escuro).
- `server/src/actions.ts` — ações do servidor (autenticação, painel admin
  e finanças, sempre filtradas pela conta logada).
- `server/src/schema.ts` e `drizzle/` — esquema SQLite e migrações.
