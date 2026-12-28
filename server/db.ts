import { createClient, type Client } from "@libsql/client";
import { BUILTIN_MEDIA } from "./builtinMedia.js";
import { randomBytes } from "node:crypto";

// Banco de dados: Turso (libSQL/SQLite) em produção, via variáveis de
// ambiente TURSO_DATABASE_URL e TURSO_AUTH_TOKEN. Sem essas variáveis
// (desenvolvimento local), usa um arquivo SQLite local.
let client: Client | null = null;
let schemaReady: Promise<void> | null = null;

/** Timeout de consulta: se o banco não responder no prazo, a ação
    falha com mensagem clara em vez de pendurar até o limite da
    função serverless (60 s) / do cliente (30 s). É uma corrida
    (Promise.race): a consulta subjacente não é cancelada no Turso,
    mas o handler é liberado e o usuário recebe erro tratável.
    Não registrar o SQL aqui (pode conter dado pessoal). */
export async function withDbTimeout<T>(
  promise: Promise<T>, timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          console.warn(`[db] consulta passou de ${timeoutMs} ms e foi abandonada`);
          reject(new Error(
            "A consulta demorou demais. Tente de novo em instantes.",
          ));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function db(): Client {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;
    if (!url && process.env.VERCEL) {
      // Em produção, sem Turso configurado, falhar fechado em vez de
      // gravar num arquivo efêmero da instância (dados sumiriam).
      throw new Error("Banco de dados não configurado.");
    }
    client = url
      ? createClient({ url, authToken })
      : createClient({ url: "file:local.db" });
  }
  return client;
}

// Schema final do painel (equivalente às migrações drizzle 0001–0004 do
// projeto original). CREATE TABLE IF NOT EXISTS: um banco Turso novo
// funciona sem nenhum passo manual, e rodar de novo não apaga nada.
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    -- Nickname (@ único, minúsculas) para login e exibição; contas
    -- antigas podem não ter (NULL) e continuam entrando pelo e-mail.
    username TEXT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    suspended INTEGER NOT NULL DEFAULT 0,
    -- Suspensão pelo admin (schema v23): motivo mostrado ao usuário
    -- no login, quando começou e até quando vai (NULL = permanente
    -- enquanto suspended=1; prazo vencido reativa sozinho).
    suspended_reason TEXT,
    suspended_at INTEGER,
    suspended_until INTEGER,
    -- Assinatura controlada pelo admin (sem cobrança real):
    -- 'gratuita' | 'paga' | 'atrasada'.
    subscription_status TEXT NOT NULL DEFAULT 'gratuita',
    subscription_updated_at INTEGER,
    -- Plano atual (licença resgatada ou definido pelo admin) e
    -- validade dele; NULL = sem plano/sem vencimento (vitalício).
    plan_id INTEGER,
    plan_expires_at INTEGER,
    -- 2FA (TOTP) opcional por conta: segredo só no servidor, nunca
    -- retornado depois da ativação; só entra no backup completo
    -- criptografado (o pendente, não confirmado, fica fora).
    totp_secret TEXT,
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    totp_pending_secret TEXT,
    totp_pending_expires_at INTEGER,
    totp_last_counter INTEGER,
    totp_enabled_at INTEGER,
    -- Perfil de membro (schema v8) e selo/links sociais (schema v10).
    profile_visibility TEXT NOT NULL DEFAULT 'privado',
    bio TEXT,
    -- Gastos públicos por opt-in da própria conta (schema v18):
    -- nasce desligado; a máscara própria pode esconder os valores
    -- mesmo com os gastos públicos. A chave geral do admin
    -- (public_view_enabled) continua sendo o interruptor do site.
    public_expenses INTEGER NOT NULL DEFAULT 0,
    public_expenses_mask_values INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    social_links TEXT,
    -- Aceite dos documentos legais no cadastro (schema v14): data e
    -- versões aceitas. NULL em contas anteriores a esta versão e em
    -- contas criadas pelo admin (sem aceite registrado).
    legal_accepted_at INTEGER,
    privacy_policy_version TEXT,
    cookies_policy_version TEXT,
    -- Tour guiado concluído ou pulado (schema v35): registro NA CONTA,
    -- não só no aparelho — sem isto, aparelho novo/navegação anônima
    -- mostrava o tour de novo a cada login. NULL = ainda não viu.
    tour_seen_at INTEGER,
    -- Preferências da conta (schema v36): JSON com layout do painel/
    -- resumo, filtros salvos, primeiros passos dispensados e alertas
    -- dispensados — valem em qualquer aparelho. NULL = ainda não
    -- migrou (o cliente sobe as cópias locais antigas no 1º login).
    -- Tema, olho de privacidade e modo foco ficam no aparelho.
    account_prefs TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    -- Lista de sessões ativas: rótulo aproximado do aparelho/navegador
    -- (derivado do User-Agent), último uso e hash do IP (nunca o IP
    -- em texto puro). Sessões antigas ficam sem rótulo.
    device_label TEXT,
    ip_hash TEXT,
    last_seen_at INTEGER,
    -- Aparelho confiável vinculado (schema v17); NULL em sessões
    -- anteriores ao reconhecimento de aparelho.
    trusted_device_id INTEGER,
    -- Step-up: instante da última confirmação da senha da conta
    -- nesta sessão (ações sensíveis de passkey/backup exigem senha
    -- atual ou reautenticação recente; ver server/actions.ts).
    reauthenticated_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  // Aparelhos confiáveis por conta (schema v17): o navegador/app
  // guarda um identificador aleatório persistente (cookie httpOnly
  // pf_device + cópia em localStorage); no banco fica só o SHA-256.
  // Celular e PC têm identificadores próprios e cada um é fixado uma
  // vez: login de aparelho conhecido não gera alerta de novo acesso;
  // aparelho desconhecido gera alerta e passa a ser reconhecido.
  `CREATE TABLE IF NOT EXISTS trusted_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    device_hash TEXT NOT NULL,
    label TEXT NOT NULL,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    login_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(user_id, device_hash)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trusted_devices_user
     ON trusted_devices(user_id, last_seen_at DESC)`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cat_user ON categories(user_id, type, sort)`,
  `CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    type TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    description TEXT NOT NULL DEFAULT '',
    recurring INTEGER NOT NULL DEFAULT 0,
    series_id TEXT,
    status TEXT NOT NULL DEFAULT 'pago',
    installment_current INTEGER,
    installment_total INTEGER,
    payment_method TEXT,
    card_label TEXT,
    -- Caixinha vinculada (lançamento de Investimentos: aporte/resgate
    -- ajusta o saldo dela automaticamente). NULL = sem vínculo.
    caixinha_id INTEGER,
    -- Origem em caixinha (schema v29): despesa no Pix paga com
    -- dinheiro da caixinha; abate o saldo dela ao baixar.
    source_caixinha_id INTEGER,
    source_caixinha_cents INTEGER,
    -- Viagem vinculada (schema v21, modo viagem): NULL = sem viagem.
    trip_id INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date)`,
  `CREATE INDEX IF NOT EXISTS idx_tx_status_date ON transactions(status, date)`,
  // Pendentes/saldos por conta. (O índice de payment_method fica para
  // depois da migração de colunas: em banco antigo a coluna não existe
  // ainda quando estes CREATE rodam.)
  `CREATE INDEX IF NOT EXISTS idx_tx_user_status_date ON transactions(user_id, status, date)`,
  `CREATE TABLE IF NOT EXISTS budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL UNIQUE REFERENCES categories(id),
    amount_cents INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Caixinhas (ex.: Nubank): valores lançados à mão pelo dono da conta,
  // para conferir com o saldo acumulado do painel. O líquido é o valor
  // principal; o bruto é opcional (o Nubank passou a mostrar só o
  // líquido) — gross_unknown = 1 marca "só líquido informado" e, nesse
  // caso, gross_cents guarda o próprio líquido como base interna da
  // estimativa (nunca exibido como bruto).
  `CREATE TABLE IF NOT EXISTS caixinhas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    cdi_percent REAL,
    gross_cents INTEGER NOT NULL DEFAULT 0,
    gross_unknown INTEGER NOT NULL DEFAULT 0,
    net_cents INTEGER NOT NULL DEFAULT 0,
    goal_cents INTEGER,
    -- Nome antigo da coluna: guarda a data exata de vencimento
    -- (AAAA-MM-DD) ou, em registros antigos, só o mês (AAAA-MM).
    maturity_month TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_caixinhas_user ON caixinhas(user_id, id)`,
  // Configuração antiga da fatura (um cartão só por conta). Mantida
  // para migrar para a tabela cards abaixo; não é mais usada no app.
  `CREATE TABLE IF NOT EXISTS card_configs (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    closing_day INTEGER NOT NULL,
    due_day INTEGER NOT NULL,
    limit_cents INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Cartões de crédito da conta (várias faturas): nome, texto que
  // identifica o cartão nos lançamentos (card_label contém o texto,
  // sem diferenciar caixa/acentos; vazio = pega os lançamentos no
  // crédito que nenhum outro cartão identificou), dias de fechamento
  // e vencimento, limite opcional e o valor manual de parcelas
  // pendentes de faturas anteriores (parcelamentos que não estão nos
  // lançamentos), somado ao valor aproximado a pagar.
  `CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    match_text TEXT,
    closing_day INTEGER NOT NULL,
    due_day INTEGER NOT NULL,
    limit_cents INTEGER,
    pending_previous_cents INTEGER NOT NULL DEFAULT 0,
    -- 1 = compras no dia do fechamento vão para a próxima fatura
    -- (banco fecha de manhã); 0 = entram na fatura que fecha no dia.
    closing_day_next_invoice INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cards_user ON cards(user_id, id)`,
  // Tentativas de login/registro para o limite anti força bruta
  // (chave = login:email:..., login:ip:... ou register:ip:...).
  `CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_attempts_key ON login_attempts(key, created_at)`,
  // Backup automático no OneDrive: configuração única (id = 1) com o
  // refresh token da Microsoft (criptografado, formato enc:v1:...;
  // registros antigos em texto puro são migrados na primeira leitura)
  // e a chave de backup protegida (pela senha do dono e pelo segredo
  // do servidor) — nunca em texto puro,
  // nunca exposta ao cliente. Ver server/backup.ts.
  `CREATE TABLE IF NOT EXISTS backup_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    refresh_token TEXT,
    account_name TEXT,
    connected_at INTEGER,
    wrapped_key_password TEXT,
    wrapped_key_server TEXT,
    password_set_at INTEGER,
    last_backup_at INTEGER,
    last_backup_file TEXT,
    last_backup_status TEXT,
    last_backup_error TEXT,
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  // States do OAuth (CSRF da conexão com a Microsoft): só o SHA-256,
  // uso único, validade de 10 minutos.
  `CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    -- Amarra o retorno do OAuth à sessão do admin que iniciou a
    -- conexão (schema v25): só o SHA-256 do token da sessão.
    admin_user_id INTEGER,
    session_hash TEXT
  )`,
  // Códigos de recuperação do 2FA: uso único, guardados só como
  // SHA-256 do código normalizado (o texto puro é mostrado uma vez).
  `CREATE TABLE IF NOT EXISTS totp_recovery_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    code_hash TEXT NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_totp_recovery_user ON totp_recovery_codes(user_id, used_at)`,
  // Desafio da segunda etapa do login (senha já conferida, falta o
  // código): só o SHA-256 do token, validade curta, tentativas
  // limitadas. Nenhuma sessão existe antes do código válido.
  `CREATE TABLE IF NOT EXISTS login_challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_challenges_user ON login_challenges(user_id)`,
  // Eventos de login para o alerta "novo acesso" dentro do painel:
  // cada entrada (senha, 2FA, passkey, registro) vira um evento que o
  // dono confirma com "fui eu" ou usa para revogar as outras sessões.
  `CREATE TABLE IF NOT EXISTS login_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    session_id INTEGER,
    method TEXT NOT NULL,
    device_label TEXT,
    ip_hash TEXT,
    trusted_device_id INTEGER,
    created_at INTEGER NOT NULL,
    acknowledged_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_events_user ON login_events(user_id, acknowledged_at, created_at)`,
  // Códigos de recuperação da conta (esqueci a senha, sem e-mail):
  // gerados na área logada, uso único, só o SHA-256 no banco.
  `CREATE TABLE IF NOT EXISTS account_recovery_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    code_hash TEXT NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_account_recovery_user ON account_recovery_codes(user_id, used_at)`,
  // Registro de ações relevantes (login, 2FA, backup, usuários,
  // configurações, passkeys, senha): visível no painel admin. Nunca
  // guarda segredo, senha, código ou token — só o fato e o contexto.
  `CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER,
    actor_email TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    ip_hash TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC)`,
  // Passkeys (WebAuthn): só a chave pública fica no servidor; a chave
  // privada nunca sai do aparelho do dono.
  `CREATE TABLE IF NOT EXISTS passkey_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    credential_id TEXT NOT NULL UNIQUE,
    public_key_jwk TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    label TEXT,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_passkey_user ON passkey_credentials(user_id)`,
  // Desafios WebAuthn (registro e login): só o SHA-256 do desafio,
  // uso único, validade de 5 minutos.
  `CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    purpose TEXT NOT NULL,
    challenge_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // Tickets de suporte: usuário abre (assunto/categoria/prioridade),
  // conversa com o admin e pode fechar/reabrir. Um admin por ticket
  // (assigned_admin_id = trava de atendimento).
  // status: 'aberto' | 'em_atendimento' | 'fechado'.
  `CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    subject TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'geral',
    priority TEXT NOT NULL DEFAULT 'media',
    status TEXT NOT NULL DEFAULT 'aberto',
    assigned_admin_id INTEGER REFERENCES users(id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, status, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ticket_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id),
    author_user_id INTEGER NOT NULL REFERENCES users(id),
    author_role TEXT NOT NULL DEFAULT 'user',
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON ticket_messages(ticket_id, id)`,
  // Categorias de ticket configuráveis pelo admin (schema v9): nome,
  // descrição e prioridade base. A prioridade final do ticket é
  // derivada (categoria x plano), nunca escolhida pelo usuário.
  `CREATE TABLE IF NOT EXISTS ticket_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    base_priority TEXT NOT NULL DEFAULT 'media',
    active INTEGER NOT NULL DEFAULT 1,
    suspended INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Planos (preços/recursos editáveis pelo admin, sem cobrança real),
  // cupons de desconto e licenças VIP resgatáveis pelo usuário.
  `CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price_cents INTEGER NOT NULL DEFAULT 0,
    features TEXT NOT NULL DEFAULT '',
    -- Recursos liberados por plano (schema v21): JSON com as chaves
    -- exportacao, relatorios, caixinhas, faturas, gastos_publicos,
    -- dividir_conta, assinaturas, simulador, viagem, importar_foto e
    -- importar_extrato (booleanos). Vazio = padrão pelo preço.
    entitlements TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS coupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    percent INTEGER NOT NULL,
    plan_id INTEGER REFERENCES plans(id),
    max_uses INTEGER,
    used_count INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Licença: chave de ativação de um plano por N dias (NULL =
  // vitalícia). status: 'disponivel' | 'resgatada' | 'revogada'.
  `CREATE TABLE IF NOT EXISTS licenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    plan_id INTEGER NOT NULL REFERENCES plans(id),
    duration_days INTEGER,
    status TEXT NOT NULL DEFAULT 'disponivel',
    redeemed_by INTEGER REFERENCES users(id),
    redeemed_at INTEGER,
    created_by INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status, id DESC)`,
  // Resgate de cupom de 100% por conta (schema v25): uma vez por
  // conta/cupom — sem isto, o mesmo cupom empilhava 30 dias a cada
  // aplicação na mesma conta.
  `CREATE TABLE IF NOT EXISTS coupon_redemptions (
    coupon_id INTEGER NOT NULL REFERENCES coupons(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    plan_id INTEGER REFERENCES plans(id),
    redeemed_at INTEGER NOT NULL,
    PRIMARY KEY (coupon_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user
     ON coupon_redemptions(user_id, redeemed_at DESC)`,
  // ---- Schema v10: notificações, notícias, banners, denúncias,
  // seguidores, metas, preferências e pagamentos de assinatura. ----
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    link_kind TEXT,
    link_id INTEGER,
    read_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'geral',
    image_url TEXT,
    published INTEGER NOT NULL DEFAULT 0,
    suspended INTEGER NOT NULL DEFAULT 0,
    featured INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    author_id INTEGER REFERENCES users(id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_news_published ON news(published, featured DESC, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS banners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    link_url TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    clicks INTEGER NOT NULL DEFAULT 0,
    ends_on TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_banners_active ON banners(active, sort ASC, id ASC)`,
  `CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER NOT NULL REFERENCES users(id),
    reported_user_id INTEGER NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL,
    detail TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    assigned_admin_id INTEGER REFERENCES users(id),
    resolution TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, status)`,
  `CREATE TABLE IF NOT EXISTS follows (
    follower_id INTEGER NOT NULL REFERENCES users(id),
    followed_id INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower_id, followed_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_follows_followed ON follows(followed_id)`,
  `CREATE TABLE IF NOT EXISTS user_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    target_cents INTEGER NOT NULL,
    current_cents INTEGER NOT NULL DEFAULT 0,
    deadline TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_goals_user ON user_goals(user_id, id)`,
  `CREATE TABLE IF NOT EXISTS user_preferences (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    notify_tickets INTEGER NOT NULL DEFAULT 1,
    notify_news INTEGER NOT NULL DEFAULT 1,
    notify_broadcast INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS subscription_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount_cents INTEGER NOT NULL,
    method TEXT NOT NULL,
    note TEXT,
    months INTEGER,
    recorded_by INTEGER REFERENCES users(id),
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sub_payments_user ON subscription_payments(user_id, created_at DESC)`,
  // ---- Schema v11: visualizações/cliques únicos por conta. ----
  // Uma linha por (tipo, item, conta, ação): recarregar a página não
  // conta de novo; o contador é o nº de contas distintas.
  `CREATE TABLE IF NOT EXISTS content_engagement (
    kind TEXT NOT NULL CHECK (kind IN ('news', 'banner')),
    item_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL CHECK (action IN ('view', 'click')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (kind, item_id, user_id, action)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_content_engagement_item
     ON content_engagement(kind, item_id, action)`,
  // ---- Schema v12: cópia interna de imagens externas. ----
  // Bytes da imagem guardados no banco, deduplicados pelo SHA-256;
  // avisos/banners/corpo apontam para /api/media?t=<token> e o
  // navegador dos membros nunca fala com o site de origem.
  `CREATE TABLE IF NOT EXISTS media (
    sha256 TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    source_url TEXT,
    created_at INTEGER NOT NULL,
    name TEXT,
    access_token TEXT,
    purpose TEXT NOT NULL DEFAULT 'geral',
    in_library INTEGER NOT NULL DEFAULT 0,
    added_at INTEGER
  )`,
  // ---- Schema v21: dividir conta, assinaturas detectadas e viagem. ----
  // Divisão de conta entre contas pelo @: quem cria pede, a outra
  // pessoa aceita/recusa pela notificação; aceitar cria um lançamento
  // para cada lado. creator_tx_id/target_tx_id sem FK rígida: o
  // lançamento do outro lado sobrevive à exclusão de uma das contas
  // (a solicitação some, o lançamento de quem ficou permanece).
  `CREATE TABLE IF NOT EXISTS split_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_id INTEGER NOT NULL REFERENCES users(id),
    target_id INTEGER NOT NULL REFERENCES users(id),
    description TEXT NOT NULL,
    total_cents INTEGER NOT NULL,
    share_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    category_name TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    creator_tx_id INTEGER,
    target_tx_id INTEGER,
    created_at INTEGER NOT NULL,
    responded_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_split_creator ON split_requests(creator_id, status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_split_target ON split_requests(target_id, status, created_at DESC)`,
  // Assinaturas recorrentes detectadas que a pessoa dispensou
  // ("não é assinatura"): a chave é a descrição normalizada.
  `CREATE TABLE IF NOT EXISTS subscription_dismissals (
    user_id INTEGER NOT NULL REFERENCES users(id),
    merchant_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, merchant_key)
  )`,
  // Modo viagem: orçamento da viagem e lançamentos vinculados
  // (transactions.trip_id). Excluir a viagem desvincula, não apaga.
  `CREATE TABLE IF NOT EXISTS trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    destination TEXT,
    budget_cents INTEGER,
    start_date TEXT,
    end_date TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trips_user ON trips(user_id, id DESC)`,
  // Pagamentos de fatura de cartão (schema v22): registro de que um
  // ciclo (cycle_start..cycle_end) foi pago, com valor, data e conta
  // de origem informados. NÃO é lançamento: as compras já entraram
  // como despesa na data da compra, então pagar a fatura só zera o
  // ciclo e faz a próxima fatura assumir, sem duplicar o gasto.
  // Pagamento parcial soma no mesmo ciclo (várias linhas).
  `CREATE TABLE IF NOT EXISTS card_invoice_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    card_id INTEGER NOT NULL REFERENCES cards(id),
    cycle_start TEXT NOT NULL,
    cycle_end TEXT NOT NULL,
    due_date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    paid_date TEXT NOT NULL,
    source_method TEXT,
    source_label TEXT,
    -- Origem em caixinha (schema v29): pagar a fatura com dinheiro
    -- da caixinha abate o saldo dela, sem criar lançamento nem
    -- mexer no saldo total (as compras já são despesa).
    caixinha_id INTEGER,
    caixinha_cents INTEGER,
    -- Para desfazer coerente: quanto abateu das parcelas anteriores
    -- e quais compras pendentes foram baixadas por este pagamento.
    pending_covered_cents INTEGER NOT NULL DEFAULT 0,
    marked_paid_ids TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_card_payments_user_card
     ON card_invoice_payments(user_id, card_id, cycle_start)`,
  // ---- Schema v26: cofre do "quase comprei", cápsula do tempo e
  // desafio a dois. Termômetro, previsão de fatura, mapa de
  // vazamentos e modo salário são cálculos sobre os lançamentos
  // que já existem (sem tabela nova). ----
  `CREATE TABLE IF NOT EXISTS almost_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    description TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_almost_user ON almost_purchases(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS time_capsules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    prediction_cents INTEGER NOT NULL,
    note TEXT,
    reveal_date TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_capsules_user ON time_capsules(user_id, reveal_date)`,
  // Desafio a dois: convite pelo @ (aceitar/recusar por notificação,
  // como dividir conta); aportes registrados por cada lado somam
  // para a meta comum. Não movimenta dinheiro de verdade.
  `CREATE TABLE IF NOT EXISTS duo_challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_id INTEGER NOT NULL REFERENCES users(id),
    partner_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    target_cents INTEGER NOT NULL,
    deadline TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    created_at INTEGER NOT NULL,
    responded_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_duo_creator ON duo_challenges(creator_id, status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_duo_partner ON duo_challenges(partner_id, status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS duo_challenge_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    challenge_id INTEGER NOT NULL REFERENCES duo_challenges(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount_cents INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_duo_entries ON duo_challenge_entries(challenge_id, created_at)`,
  // Dia perfeito: itens do dia ideal montado pela pessoa (café,
  // passeio, jantar...) com custo estimado de cada um.
  `CREATE TABLE IF NOT EXISTS perfect_day_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    label TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_perfect_day_user ON perfect_day_items(user_id, sort, id)`,
  // Preço em horas de vida (schema v27): renda mensal e jornada que
  // a pessoa informa para converter preço em horas de trabalho.
  // Sem registro, o servidor sugere a renda pelo salário/receitas.
  // Árvore do patrimônio é só cálculo/visual sobre saldo e caixinhas.
  `CREATE TABLE IF NOT EXISTS work_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    monthly_income_cents INTEGER,
    hours_per_month INTEGER NOT NULL DEFAULT 176,
    updated_at INTEGER NOT NULL
  )`,
  // ---- Schema v31 (fase 4): organização avançada. ----
  // Lixeira: foto do lançamento excluído por 30 dias (payload JSON
  // com a linha e o nome/tipo/cor da categoria). Restaurar recria o
  // lançamento; vencido o prazo, a foto é apagada de vez.
  `CREATE TABLE IF NOT EXISTS trash_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL DEFAULT 'lancamento',
    label TEXT NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trash_user ON trash_items(user_id, expires_at)`,
  `CREATE TABLE IF NOT EXISTS tx_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    amount_cents INTEGER,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    description TEXT NOT NULL DEFAULT '',
    payment_method TEXT,
    card_label TEXT,
    status TEXT NOT NULL DEFAULT 'pago',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_templates_user ON tx_templates(user_id, name)`,
  `CREATE TABLE IF NOT EXISTS category_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    pattern TEXT NOT NULL,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    type TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rules_user ON category_rules(user_id, active, priority DESC)`,
  // Comprovantes PRIVADOS: bytes só saem por ação autenticada da
  // própria conta (nunca pela rota pública de mídia mascarada).
  `CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    transaction_id INTEGER,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    bytes BLOB NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attach_user ON attachments(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_attach_tx ON attachments(transaction_id)`,
  `CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    due_date TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'geral',
    note TEXT,
    repeat_kind TEXT NOT NULL DEFAULT 'nenhum',
    done_at INTEGER,
    notified_for TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders(user_id, done_at, due_date)`,
  // Família/casal: espaço compartilhado com papéis. Não mistura o
  // painel pessoal: os lançamentos do espaço são próprios dele.
  `CREATE TABLE IF NOT EXISTS family_spaces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'familia',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS family_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space_id INTEGER NOT NULL REFERENCES family_spaces(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    role TEXT NOT NULL DEFAULT 'leitor',
    status TEXT NOT NULL DEFAULT 'pendente',
    invited_by INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    responded_at INTEGER,
    UNIQUE(space_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_family_members_user ON family_members(user_id, status)`,
  `CREATE TABLE IF NOT EXISTS family_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space_id INTEGER NOT NULL REFERENCES family_spaces(id),
    created_by INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_name TEXT,
    date TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_family_entries_space ON family_entries(space_id, date DESC)`,
  // Grupos de divisão com acerto: membros podem ser contas (@) ou
  // só nomes; cada despesa guarda a parte de cada membro.
  `CREATE TABLE IF NOT EXISTS split_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS split_group_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id),
    user_id INTEGER,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_split_members_group ON split_group_members(group_id)`,
  `CREATE TABLE IF NOT EXISTS split_group_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id),
    paid_by_member_id INTEGER NOT NULL,
    description TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS split_group_shares (
    expense_id INTEGER NOT NULL REFERENCES split_group_expenses(id),
    member_id INTEGER NOT NULL,
    share_cents INTEGER NOT NULL,
    PRIMARY KEY (expense_id, member_id)
  )`,
  `CREATE TABLE IF NOT EXISTS split_group_settlements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id),
    from_member_id INTEGER NOT NULL,
    to_member_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL
  )`,
  // Objetivos a dois: meta comum com contribuições separadas.
  `CREATE TABLE IF NOT EXISTS shared_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_id INTEGER NOT NULL REFERENCES users(id),
    partner_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    target_cents INTEGER NOT NULL,
    deadline TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    created_at INTEGER NOT NULL,
    responded_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shared_goals_creator ON shared_goals(creator_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_shared_goals_partner ON shared_goals(partner_id, status)`,
  `CREATE TABLE IF NOT EXISTS shared_goal_contributions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    goal_id INTEGER NOT NULL REFERENCES shared_goals(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount_cents INTEGER NOT NULL,
    note TEXT,
    date TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shared_contrib_goal ON shared_goal_contributions(goal_id, created_at)`,
  // Expansão Meryw (schema v34): registros das sugestões aprovadas
  // 1–15, 18–30, 33–47 e 98–100 numa tabela única tipada. Campos
  // comuns ficam em colunas; detalhes próprios de cada tipo vão em
  // meta (JSON validado no servidor, nunca SQL nem HTML).
  `CREATE TABLE IF NOT EXISTS expansion_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 0,
    secondary_cents INTEGER NOT NULL DEFAULT 0,
    quantity REAL NOT NULL DEFAULT 0,
    date TEXT,
    due_date TEXT,
    status TEXT NOT NULL DEFAULT 'ativo',
    category TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    meta TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_expansion_user_kind ON expansion_records(user_id, kind, id)`,
  `CREATE INDEX IF NOT EXISTS idx_expansion_user_due ON expansion_records(user_id, due_date)`,
];


// Colunas acrescentadas depois da primeira versão: em bancos que já
// existem (ex.: o Turso em produção) o CREATE TABLE IF NOT EXISTS não
// as adiciona, então cada uma é criada com ALTER TABLE se faltar.
// Idempotente: rodar de novo não faz nada.
const ADDED_COLUMNS: { table: string; column: string; definition: string }[] = [
  { table: "transactions", column: "payment_method", definition: "TEXT" },
  { table: "transactions", column: "card_label", definition: "TEXT" },
  // Vínculo lançamento <-> caixinha (aporte/resgate de Investimentos).
  { table: "transactions", column: "caixinha_id", definition: "INTEGER" },
  // Objetivo/meta da caixinha (ex.: juntar R$ 50.000,00).
  { table: "caixinhas", column: "goal_cents", definition: "INTEGER" },
  // Opção por cartão: compras no dia do fechamento vão para a
  // próxima fatura (padrão desligado nos cartões existentes).
  { table: "cards", column: "closing_day_next_invoice", definition: "INTEGER NOT NULL DEFAULT 0" },
  // 2FA (TOTP) opcional por conta (schema v5).
  { table: "users", column: "totp_secret", definition: "TEXT" },
  { table: "users", column: "totp_enabled", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "totp_pending_secret", definition: "TEXT" },
  { table: "users", column: "totp_pending_expires_at", definition: "INTEGER" },
  { table: "users", column: "totp_last_counter", definition: "INTEGER" },
  { table: "users", column: "totp_enabled_at", definition: "INTEGER" },
  // Sessões ativas com aparelho/último uso (schema v6).
  { table: "sessions", column: "device_label", definition: "TEXT" },
  { table: "sessions", column: "ip_hash", definition: "TEXT" },
  { table: "sessions", column: "last_seen_at", definition: "INTEGER" },
  // Step-up (schema v16): última confirmação de senha na sessão.
  { table: "sessions", column: "reauthenticated_at", definition: "INTEGER" },
  // Aparelhos confiáveis (schema v17).
  { table: "sessions", column: "trusted_device_id", definition: "INTEGER" },
  { table: "login_events", column: "trusted_device_id", definition: "INTEGER" },
  // Nickname (@) e assinatura (schema v7). Contas existentes ficam
  // com username NULL (entram pelo e-mail) e assinatura 'gratuita'.
  { table: "users", column: "username", definition: "TEXT" },
  { table: "users", column: "subscription_status", definition: "TEXT NOT NULL DEFAULT 'gratuita'" },
  { table: "users", column: "subscription_updated_at", definition: "INTEGER" },
  { table: "users", column: "plan_id", definition: "INTEGER" },
  { table: "users", column: "plan_expires_at", definition: "INTEGER" },
  // Perfil de membro (schema v8): visibilidade público/privado
  // (padrão privado) e bio curta. Sem dados financeiros no perfil.
  { table: "users", column: "profile_visibility", definition: "TEXT NOT NULL DEFAULT 'privado'" },
  { table: "users", column: "bio", definition: "TEXT" },
  // Tickets/perfil/configurações (schema v9).
  { table: "plans", column: "support_priority", definition: "TEXT NOT NULL DEFAULT 'baixa'" },
  { table: "tickets", column: "category_id", definition: "INTEGER" },
  { table: "tickets", column: "category_name", definition: "TEXT" },
  { table: "tickets", column: "priority_source", definition: "TEXT" },
  { table: "tickets", column: "resolution", definition: "TEXT" },
  { table: "ticket_messages", column: "is_internal", definition: "INTEGER NOT NULL DEFAULT 0" },
  // Selo de verificado + links sociais do perfil (schema v10).
  { table: "users", column: "verified", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "social_links", definition: "TEXT" },
  // Suspensão de conteúdo (schema v13): aviso publicado/banner ativo
  // pode ficar suspenso (inativo, some para os membros sem excluir).
  { table: "news", column: "suspended", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "banners", column: "suspended", definition: "INTEGER NOT NULL DEFAULT 0" },
  // Correção 2026-12-27: ticket_categories.suspended entrou no
  // CREATE TABLE e na allowlist do backup completo, mas nunca nesta
  // migração — em banco antigo (produção) a coluna não existia e o
  // backup (automático e manual) falhava com "no such column:
  // suspended". users.suspended idem por segurança: se um banco
  // anterior à suspensão de contas aparecer, a coluna é criada.
  { table: "ticket_categories", column: "suspended", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "suspended", definition: "INTEGER NOT NULL DEFAULT 0" },
  // Data de fim opcional do banner (schema v28): AAAA-MM-DD, dia
  // inclusivo no fuso de São Paulo; NULL = sem prazo.
  { table: "banners", column: "ends_on", definition: "TEXT" },
  // Origem em caixinha (schema v29): Pix pago com dinheiro da
  // caixinha abate o saldo dela; pagamento de fatura idem, com os
  // dados para desfazer (parcelas anteriores e compras baixadas).
  { table: "transactions", column: "source_caixinha_id", definition: "INTEGER" },
  { table: "card_invoice_payments", column: "caixinha_id", definition: "INTEGER" },
  { table: "card_invoice_payments", column: "pending_covered_cents", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "card_invoice_payments", column: "marked_paid_ids", definition: "TEXT" },
  // Valor parcial da caixinha (schema v30): quanto do Pix/fatura
  // saiu (ou, no Pix recebido, entrou) na caixinha. NULL = valor
  // inteiro (registros da v29).
  { table: "transactions", column: "source_caixinha_cents", definition: "INTEGER" },
  { table: "card_invoice_payments", column: "caixinha_cents", definition: "INTEGER" },
  // Aceite da Política de Privacidade e da de Cookies (schema v14).
  { table: "users", column: "legal_accepted_at", definition: "INTEGER" },
  { table: "users", column: "privacy_policy_version", definition: "TEXT" },
  { table: "users", column: "cookies_policy_version", definition: "TEXT" },
  // Gastos públicos por opt-in da conta (schema v18).
  { table: "users", column: "public_expenses", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "public_expenses_mask_values", definition: "INTEGER NOT NULL DEFAULT 0" },
  // Biblioteca de imagens do admin (schema v19): nome/uso próprios e
  // marca de biblioteca — imagem da biblioteca nunca é coletada pelo
  // GC de órfãs, mesmo sem aviso/banner usando no momento.
  { table: "media", column: "name", definition: "TEXT" },
  // Token aleatório de acesso (schema v20): caminho da imagem não
  // adivinhável, sem login e sem listagem; errado/ausente = 404.
  { table: "media", column: "access_token", definition: "TEXT" },
  { table: "media", column: "purpose", definition: "TEXT NOT NULL DEFAULT 'geral'" },
  { table: "media", column: "in_library", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "media", column: "added_at", definition: "INTEGER" },
  // Recursos por plano (schema v21): JSON de booleanos; vazio recebe
  // o padrão pelo preço na migração única abaixo.
  { table: "plans", column: "entitlements", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "oauth_states", column: "admin_user_id", definition: "INTEGER" },
  { table: "oauth_states", column: "session_hash", definition: "TEXT" },
  // Viagem vinculada ao lançamento (schema v21).
  { table: "transactions", column: "trip_id", definition: "INTEGER" },
  // Suspensão com motivo e prazo (schema v23).
  { table: "users", column: "suspended_reason", definition: "TEXT" },
  { table: "users", column: "suspended_at", definition: "INTEGER" },
  { table: "users", column: "suspended_until", definition: "INTEGER" },
  // Bruto opcional da caixinha (schema v33): 1 = só o líquido foi
  // informado (app do banco não mostra mais o bruto).
  { table: "caixinhas", column: "gross_unknown", definition: "INTEGER NOT NULL DEFAULT 0" },
  // Tour guiado visto/pulado registrado na conta (schema v35).
  { table: "users", column: "tour_seen_at", definition: "INTEGER" },
  // Preferências da conta em JSON (schema v36).
  { table: "users", column: "account_prefs", definition: "TEXT" },
];

async function addMissingColumns() {
  const tables = [...new Set(ADDED_COLUMNS.map((c) => c.table))];
  // PRAGMAs em lote: uma ida ao banco só (antes era uma por tabela, e
  // cada ida ao Turso custa dezenas de ms numa instância fria).
  const infos = await db().batch(
    tables.map((table) => `PRAGMA table_info(${table})`),
    "read",
  );
  for (const [i, table] of tables.entries()) {
    const existing = new Set(
      (infos[i]?.rows ?? []).map(
        (r) => String((r as unknown as Record<string, unknown>).name),
      ),
    );
    for (const col of ADDED_COLUMNS.filter((c) => c.table === table)) {
      if (!existing.has(col.column)) {
        await db().execute(
          `ALTER TABLE ${table} ADD COLUMN ${col.column} ${col.definition}`,
        );
      }
    }
  }
}

/* Padrões de recursos por plano (schema v21), espelhados em
   server/actions.ts (defaultEntitlementsForPrice): grátis libera o
   essencial que atrai sem entregar o painel inteiro (simulador,
   importar extrato e dividir conta); plano intermediário libera
   tudo menos gastos públicos; plano de R$ 30,00+ libera tudo. */
const ENTITLEMENTS_FREE_JSON = JSON.stringify({
  exportacao: false, relatorios: false, caixinhas: false, faturas: false,
  gastos_publicos: false, dividir_conta: true, assinaturas: false,
  simulador: true, viagem: false, importar_foto: false,
  importar_extrato: true,
  termometro: true, cofre_quase: true, previsao_fatura: false,
  vazamentos: true, desafio_dois: false, capsula_tempo: true,
  modo_salario: true, dia_perfeito: true,
  horas_vida: true, arvore_patrimonio: true,
  orcamentos: true, metas: true, calendario: true,
  parcelamentos: true, perfil_publico: true, central_financeira: true,
  organizacao: true, expansao: true,
});
const ENTITLEMENTS_MID_JSON = JSON.stringify({
  exportacao: true, relatorios: true, caixinhas: true, faturas: true,
  gastos_publicos: false, dividir_conta: true, assinaturas: true,
  simulador: true, viagem: true, importar_foto: true,
  importar_extrato: true,
  termometro: true, cofre_quase: true, previsao_fatura: true,
  vazamentos: true, desafio_dois: true, capsula_tempo: true,
  modo_salario: true, dia_perfeito: true,
  horas_vida: true, arvore_patrimonio: true,
  orcamentos: true, metas: true, calendario: true,
  parcelamentos: true, perfil_publico: true, central_financeira: true,
  organizacao: true, expansao: true,
});
const ENTITLEMENTS_ALL_JSON = JSON.stringify({
  exportacao: true, relatorios: true, caixinhas: true, faturas: true,
  gastos_publicos: true, dividir_conta: true, assinaturas: true,
  simulador: true, viagem: true, importar_foto: true,
  importar_extrato: true,
  termometro: true, cofre_quase: true, previsao_fatura: true,
  vazamentos: true, desafio_dois: true, capsula_tempo: true,
  modo_salario: true, dia_perfeito: true,
  horas_vida: true, arvore_patrimonio: true,
  orcamentos: true, metas: true, calendario: true,
  parcelamentos: true, perfil_publico: true, central_financeira: true,
  organizacao: true, expansao: true,
});

/** Migra a configuração antiga de fatura única (card_configs) para a
    tabela de vários cartões, uma única vez: cada conta com config
    antiga ganha um cartão "Meu cartão" sem texto de identificação
    (pega todos os lançamentos no crédito, como antes). O marcador em
    app_settings impede recriar o cartão se o dono excluí-lo depois.
    Tudo num lote só, junto do índice da coluna nova (que só pode ser
    criado depois da migração de colunas) e do marcador de schema
    pronto. */
async function finishSchemaSetup() {
  const now = Date.now();
  await db().batch(
    [
      {
        sql: `INSERT INTO cards
                (user_id, name, match_text, closing_day, due_day, limit_cents,
                 pending_previous_cents, created_at, updated_at)
              SELECT user_id, 'Meu cartão', NULL, closing_day, due_day,
                     limit_cents, 0, ?, ?
              FROM card_configs
              WHERE NOT EXISTS (
                SELECT 1 FROM app_settings WHERE key = 'cards_migrated_v1'
              ) AND NOT EXISTS (
                SELECT 1 FROM cards WHERE cards.user_id = card_configs.user_id
              )`,
        args: [now, now],
      },
      `INSERT INTO app_settings (key, value) VALUES ('cards_migrated_v1', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`,
      // Índice da coluna nova só depois da migração: num banco antigo a
      // coluna ainda não existe quando os CREATE TABLE rodam.
      "CREATE INDEX IF NOT EXISTS idx_tx_caixinha ON transactions(caixinha_id)",
      // Compras no crédito da fatura (coluna payment_method já migrada).
      "CREATE INDEX IF NOT EXISTS idx_tx_user_payment_date ON transactions(user_id, payment_method, date)",
      // Nickname único (só quem tem um; NULL pode repetir). Criado
      // aqui porque em banco antigo a coluna só existe após a
      // migração de colunas acima.
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL",
      {
        sql: `INSERT INTO plans (name, price_cents, features, entitlements, active, sort, created_at, updated_at)
              SELECT 'Grátis', 0, 'Lançamentos, categorias e resumo do mês\nOrçamentos, metas, calendário e parcelamentos\nDividir conta, simulador e importar extrato\nTermômetro, cofre, vazamentos, cápsula, modo salário, dia perfeito, horas de vida e árvore', ?, 1, 0, ?, ?
              WHERE NOT EXISTS (SELECT 1 FROM plans)`,
        args: [ENTITLEMENTS_FREE_JSON, now, now],
      },
      {
        sql: `INSERT INTO plans (name, price_cents, features, entitlements, active, sort, created_at, updated_at)
              SELECT 'PRO', 1990, 'Tudo do Grátis\nCaixinhas, cartões e faturas\nRelatórios, Ano em revista e exportação\nAssinaturas, viagem, importar por foto, previsão de fatura e desafio a dois', ?, 1, 1, ?, ?
              WHERE (SELECT count(*) FROM plans) = 1`,
        args: [ENTITLEMENTS_MID_JSON, now, now],
      },
      {
        sql: `INSERT INTO plans (name, price_cents, features, entitlements, active, sort, created_at, updated_at)
              SELECT 'Business', 4990, 'Tudo do PRO\nGastos públicos\nSuporte prioritário por ticket', ?, 1, 2, ?, ?
              WHERE (SELECT count(*) FROM plans) = 2`,
        args: [ENTITLEMENTS_ALL_JSON, now, now],
      },
      // Categorias padrão de ticket (uma vez; admin edita depois).
      {
        sql: `INSERT INTO ticket_categories
                (slug, name, description, base_priority, active, sort, created_at, updated_at)
              SELECT 'geral', 'Geral', 'Dúvidas gerais sobre o painel', 'media', 1, 0, ?, ?
              WHERE NOT EXISTS (SELECT 1 FROM ticket_categories)`,
        args: [now, now],
      },
      {
        sql: `INSERT INTO ticket_categories
                (slug, name, description, base_priority, active, sort, created_at, updated_at)
              SELECT 'conta', 'Conta', 'Acesso, senha, nickname e perfil', 'media', 1, 1, ?, ?
              WHERE (SELECT count(*) FROM ticket_categories) = 1`,
        args: [now, now],
      },
      {
        sql: `INSERT INTO ticket_categories
                (slug, name, description, base_priority, active, sort, created_at, updated_at)
              SELECT 'pagamento', 'Pagamento', 'Assinatura, plano, cupom e licença', 'alta', 1, 2, ?, ?
              WHERE (SELECT count(*) FROM ticket_categories) = 2`,
        args: [now, now],
      },
      {
        sql: `INSERT INTO ticket_categories
                (slug, name, description, base_priority, active, sort, created_at, updated_at)
              SELECT 'tecnico', 'Técnico', 'Erro, tela quebrada ou algo que não funciona', 'alta', 1, 3, ?, ?
              WHERE (SELECT count(*) FROM ticket_categories) = 3`,
        args: [now, now],
      },
      {
        sql: `INSERT INTO ticket_categories
                (slug, name, description, base_priority, active, sort, created_at, updated_at)
              SELECT 'sugestao', 'Sugestão', 'Ideia de melhoria para o painel', 'baixa', 1, 4, ?, ?
              WHERE (SELECT count(*) FROM ticket_categories) = 4`,
        args: [now, now],
      },
      {
        sql: `INSERT INTO ticket_categories
                (slug, name, description, base_priority, active, sort, created_at, updated_at)
              SELECT 'outro', 'Outro', 'Qualquer outro assunto', 'media', 1, 5, ?, ?
              WHERE (SELECT count(*) FROM ticket_categories) = 5`,
        args: [now, now],
      },
      // Prioridade de suporte dos planos padrão já existentes.
      // Rebranding 2026-12-21: Painel Financeiro virou Meryw. Só o
      // nome padrão antigo é trocado; nome personalizado pelo admin fica.
      "UPDATE app_settings SET value = 'Meryw' WHERE key = 'site_name' AND trim(value) = 'Painel Financeiro'",
      "UPDATE plans SET support_priority = 'media' WHERE lower(name) = 'pro' AND support_priority = 'baixa'",
      "UPDATE plans SET support_priority = 'alta' WHERE lower(name) = 'business' AND support_priority = 'baixa'",
      // Contadores antigos contavam cada recarregamento; a partir da
      // v11 valem só contas distintas (content_engagement), então os
      // números legados são zerados uma vez para não inflar.
      "UPDATE news SET views = (SELECT count(*) FROM content_engagement e WHERE e.kind = 'news' AND e.item_id = news.id AND e.action = 'view')",
      "UPDATE banners SET views = (SELECT count(*) FROM content_engagement e WHERE e.kind = 'banner' AND e.item_id = banners.id AND e.action = 'view'), clicks = (SELECT count(*) FROM content_engagement e WHERE e.kind = 'banner' AND e.item_id = banners.id AND e.action = 'click')",
      // Índice da viagem vinculada (coluna nova só existe após a
      // migração de colunas em banco antigo).
      "CREATE INDEX IF NOT EXISTS idx_tx_trip ON transactions(trip_id)",
      "CREATE INDEX IF NOT EXISTS idx_tx_source_caixinha ON transactions(source_caixinha_id)",
      // Schema v21: recursos por plano. Planos que já existiam (sem
      // entitlements) recebem o padrão pelo preço UMA vez: grátis =
      // simulador + importar extrato + dividir conta; intermediário
      // (até R$ 29,99) = tudo menos gastos públicos (vitrine pública
      // é o recurso premium); R$ 30,00+ = tudo. O marcador impede
      // sobrescrever o que o admin ajustar depois nos interruptores.
      {
        sql: `UPDATE plans SET entitlements = CASE
                WHEN price_cents <= 0 THEN ?
                WHEN price_cents >= 3000 THEN ?
                ELSE ? END
              WHERE (entitlements IS NULL OR trim(entitlements) = '')
                AND NOT EXISTS (SELECT 1 FROM app_settings
                                WHERE key = 'entitlements_migrated_v21')`,
        args: [ENTITLEMENTS_FREE_JSON, ENTITLEMENTS_ALL_JSON, ENTITLEMENTS_MID_JSON],
      },
      `INSERT INTO app_settings (key, value)
       VALUES ('entitlements_migrated_v21', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`,
      // Schema v18: quem já tinha a visão pública ligada (o admin,
      // único dono possível até aqui) entra como opt-in para a
      // página inicial não esvaziar na atualização. Uma vez só:
      // o marcador impede religar se ele desligar depois.
      `UPDATE users SET public_expenses = 1
       WHERE id = (SELECT id FROM users WHERE role = 'admin' AND suspended = 0
                   ORDER BY id ASC LIMIT 1)
         AND EXISTS (SELECT 1 FROM app_settings
                     WHERE key = 'public_view_enabled' AND value = '1')
         AND NOT EXISTS (SELECT 1 FROM app_settings
                         WHERE key = 'public_expenses_migrated_v18')`,
      `INSERT INTO app_settings (key, value)
       VALUES ('public_expenses_migrated_v18', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`,
      // Schema v20: imagens são PRIVADAS (pedido do Gustavo) — as
      // artes banner/aviso saíram de public/ e vivem só no banco,
      // servidas por /api/media?t=<token aleatório>: sem login
      // (banner público exibe), mas caminho não adivinhável, sem
      // listagem, anti-hotlink e token errado/ausente = 404.
      // Semeia as artes na biblioteca e reescreve referências
      // antigas (raiz e images/...) em avisos/banners/corpo.
      ...BUILTIN_MEDIA.map((m) => ({
        sql: `INSERT INTO media
                (sha256, content_type, byte_size, bytes, source_url,
                 created_at, name, purpose, in_library, added_at, access_token)
              VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, ?)
              ON CONFLICT(sha256) DO UPDATE SET
                name = coalesce(media.name, excluded.name),
                purpose = excluded.purpose, in_library = 1`,
        args: [m.sha256, m.contentType, m.byteSize,
          Buffer.from(m.base64, "base64"), now, m.name, m.purpose, now,
          randomBytes(32).toString("base64url")],
      })),
      ...BUILTIN_MEDIA.flatMap((m) => {
        // Só as artes originais têm caminho público antigo; arte
        // nova do mesmo uso (Natal) não herda o caminho da outra.
        const legacy = m.legacyPaths ?? [];
        const path = `/api/media?h=${m.sha256}`;
        return legacy.flatMap((oldPath) => [
          { sql: "UPDATE banners SET image_url = ? WHERE image_url = ?",
            args: [path, oldPath] },
          { sql: "UPDATE news SET image_url = ? WHERE image_url = ?",
            args: [path, oldPath] },
          { sql: "UPDATE news SET body = replace(body, ?, ?) WHERE instr(body, ?) > 0",
            args: [oldPath, path, oldPath] },
        ]);
      }),
      // Banner de Natal 2026 (schema v24, pedido do Gustavo): as
      // artes de Natal entram na biblioteca acima e o banner nasce
      // ativo UMA única vez, na frente da faixa (os demais descem
      // uma posição, mantendo a ordem entre eles). O marcador
      // impede duplicar e respeita o admin: se ele excluir,
      // suspender, desativar ou editar o banner, a preparação do
      // schema nunca recria nem desfaz. A imagem entra pelo
      // caminho ?h= e o laço de tokens logo abaixo converte para
      // ?t=<token>, como nas demais referências internas.
      ...BUILTIN_MEDIA.filter((m) => m.seedBannerTitle).flatMap((m) => {
        const title = m.seedBannerTitle ?? "";
        const hashPath = `/api/media?h=${m.sha256}`;
        // Já existe um banner igual (ex.: restaurado de backup)?
        // Não duplica. Compara título + imagem (caminho ?h= ou o
        // caminho ?t= atual da arte na biblioteca).
        const notSeeded = `NOT EXISTS (SELECT 1 FROM app_settings
                            WHERE key = 'natal_banner_seeded_2026')
                          AND NOT EXISTS (SELECT 1 FROM banners
                            WHERE title = ?
                              AND image_url IN (?, (SELECT
                                '/api/media?t=' || access_token
                                FROM media WHERE sha256 = ?)))`;
        return [
          {
            sql: `UPDATE banners SET sort = sort + 1 WHERE ${notSeeded}`,
            args: [title, hashPath, m.sha256],
          },
          {
            sql: `INSERT INTO banners
                    (title, description, image_url, link_url, active,
                     sort, views, clicks, ends_on, created_at, updated_at)
                  SELECT ?, ?, ?, NULL, 1, 0, 0, 0, '2026-12-26', ?, ?
                  WHERE ${notSeeded}`,
            args: [title, m.seedBannerDescription ?? "", hashPath,
              now, now, title, hashPath, m.sha256],
          },
          `INSERT INTO app_settings (key, value)
           VALUES ('natal_banner_seeded_2026', '1')
           ON CONFLICT(key) DO UPDATE SET value = '1'`,
        ];
      }),
      // Schema v28: o banner de Natal já semeado em produção ganha
      // data de fim 26/12/2026 (pedido do Gustavo) — uma única vez.
      // Só toca o banner semeado ainda sem prazo; se o admin já
      // excluiu, nada é recriado, e o marcador impede reaplicar se
      // ele limpar/alterar a data depois no admin.
      `UPDATE banners SET ends_on = '2026-12-26'
       WHERE title = 'Feliz Natal' AND ends_on IS NULL
         AND EXISTS (SELECT 1 FROM app_settings
                     WHERE key = 'natal_banner_seeded_2026')
         AND NOT EXISTS (SELECT 1 FROM app_settings
                         WHERE key = 'natal_banner_end_2026')`,
      `INSERT INTO app_settings (key, value)
       VALUES ('natal_banner_end_2026', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`,
    ],
    "write",
  );
  // Tokens de acesso das imagens (v20): toda imagem ganha um token
  // aleatório longo se ainda não tiver, e as referências antigas
  // (/api/media?h=<hash>, inclusive as artes recém-reescritas acima)
  // viram /api/media?t=<token> em banners, avisos e corpo. Depois
  // disso o hash não serve mais como endereço.
  const mediaRows = await db().execute(
    "SELECT sha256, access_token FROM media",
  );
  for (const row of mediaRows.rows) {
    const sha256 = String(row.sha256);
    let token = row.access_token ? String(row.access_token) : "";
    if (!/^[A-Za-z0-9_-]{43,64}$/.test(token)) {
      token = randomBytes(32).toString("base64url");
      await db().execute({
        sql: "UPDATE media SET access_token = ? WHERE sha256 = ?",
        args: [token, sha256],
      });
    }
    const oldPath = `/api/media?h=${sha256}`;
    const newPath = `/api/media?t=${token}`;
    await db().batch([
      { sql: "UPDATE banners SET image_url = ? WHERE image_url = ?",
        args: [newPath, oldPath] },
      { sql: "UPDATE news SET image_url = ? WHERE image_url = ?",
        args: [newPath, oldPath] },
      { sql: "UPDATE news SET body = replace(body, ?, ?) WHERE instr(body, ?) > 0",
        args: [oldPath, newPath, oldPath] },
    ], "write");
  }
  await db().execute(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_media_access_token ON media(access_token) WHERE access_token IS NOT NULL",
  );
  // Marcador só no fim: se algo acima falhar, a próxima requisição
  // tenta a preparação de novo (tudo idempotente).
  await db().execute({
    sql: `INSERT INTO app_settings (key, value) VALUES (?, '1')
          ON CONFLICT(key) DO UPDATE SET value = '1'`,
    args: [SCHEMA_MARKER],
  });
}

// Marcador de "schema pronto" gravado no banco. Numa instância fria da
// Vercel (o caso comum com pouco tráfego), conferir o schema inteiro
// custava ~22 idas sequenciais ao Turso antes de qualquer dado — era a
// maior parte do atraso ao abrir o painel. Com o marcador, a instância
// fria faz 1 consulta e segue. Ao mudar o schema, suba a versão do
// marcador para a preparação completa rodar de novo uma vez.
// v32: migração da coluna ticket_categories.suspended (e
// users.suspended) em bancos antigos — sem subir o marcador, a
// preparação completa não rodaria de novo em produção e o backup
// continuaria falhando.
// v33: coluna caixinhas.gross_unknown (bruto opcional, só líquido).
// v34: tabela expansion_records (Expansão Meryw).
// v35: coluna users.tour_seen_at (tour visto/pulado na conta).
// v36: coluna users.account_prefs (layout/filtros/primeiros passos/
// alertas dispensados registrados na conta, não só no aparelho).
const SCHEMA_MARKER = "schema_ready_v36";

export function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      try {
        const marker = await db().execute({
          sql: "SELECT value FROM app_settings WHERE key = ?",
          args: [SCHEMA_MARKER],
        });
        if (marker.rows.length > 0) return;
      } catch {
        // Banco novo (app_settings ainda não existe): preparação completa.
      }
      // CREATE TABLE/INDEX em lote: uma ida ao banco, não uma por comando.
      await db().batch(SCHEMA_STATEMENTS, "write");
      await addMissingColumns();
      await finishSchemaSetup();
    })().catch((err) => {
      // Permite tentar de novo na próxima requisição se algo falhar.
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}
