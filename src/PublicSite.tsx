/* Página pública do Meryw (fase 1 das melhorias aprovadas em
   2026-12-26): identidade, benefícios, recursos, planos, segurança
   e perguntas frequentes para quem chega sem login.

   Regras que esta tela NÃO quebra:
   - nenhum dado de conta aparece aqui (o painel de exemplo é
     ilustrativo e rotulado como exemplo);
   - gastos públicos continuam opt-in por conta e aparecem abaixo
     desta página, no painel somente leitura que já existia;
   - planos vêm do servidor (ação pública publicPlans: só nome,
     preço, textos e recursos liberados — sem contagem de usuários
     nem qualquer dado pessoal);
   - entrar/criar conta continua no fluxo de login existente. */
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight, BadgeCheck, CalendarClock, Check, ChevronDown,
  CreditCard, EyeOff, Fingerprint, KeyRound, Landmark, Lock,
  MonitorSmartphone, PiggyBank, Plane, Receipt, Scale, ShieldCheck,
  Sparkles, Split, TrendingUp, Users, Wallet, X, Zap,
} from "lucide-react";
import { api } from "./api";
import { BrandLogo, BrandName } from "./Brand";
import { LegalFooter } from "./LegalFooter";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

type PublicSiteProps = {
  siteName: string;
  siteDescription: string;
  canRegister: boolean;
  onLogin: () => void;
  /** Dentro do painel público (visão pública ligada): sem cabeçalho
      nem rodapé próprios, e com atalho para os gastos públicos. */
  embedded?: boolean;
};

/* Linha de picos âmbar: o desenho da logo (M em picos) virando
   assinatura visual da página, sem imagem externa. */
function PeaksLine({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 720 120" preserveAspectRatio="none" aria-hidden
      className={className} focusable="false">
      <polyline points="0,104 90,104 150,44 205,88 275,18 340,78 405,30 470,92 540,52 610,104 720,104"
        fill="none" stroke="rgb(242 168 29 / 0.55)" strokeWidth="3" vectorEffect="non-scaling-stroke"
        strokeLinejoin="round" strokeLinecap="round" />
      <polyline points="0,114 110,114 180,66 240,102 320,42 390,96 460,56 530,106 620,76 720,114"
        fill="none" stroke="rgb(143 184 232 / 0.35)" strokeWidth="2" vectorEffect="non-scaling-stroke"
        strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/* Painel de exemplo do hero: números inventados para ilustração,
   rotulados — nunca dados de uma conta de verdade. */
function ExamplePanel() {
  const bars = [38, 52, 44, 66, 58, 82, 74];
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-md">
      <div className="absolute -inset-3 rounded-[2rem] bg-[rgb(242_168_29/0.14)] blur-xl" />
      <div className="relative overflow-hidden rounded-[1.6rem] border border-white/15 bg-[#0d2748]/95 p-4 shadow-[0_30px_60px_-24px_rgb(0_0_0/0.65)] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="inline-flex min-w-0 items-center gap-2 text-sm font-black leading-tight text-white">
            <BrandLogo size={28} /> Seu mês, de relance
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-extrabold text-amber-200">
            exemplo ilustrativo
          </span>
        </div>
        <p className="eyebrow mt-5 text-sky-200/80">Saldo do mês</p>
        <p className="num mt-1 whitespace-nowrap text-[2rem] font-black leading-tight tracking-tight text-white sm:text-4xl">R$ 3.842,10</p>
        <p className="mt-1 flex items-center gap-1 text-xs font-bold text-emerald-300">
          <TrendingUp size={13} aria-hidden /> 12% melhor que o mês passado
        </p>
        <div className="mt-4 flex h-20 items-end gap-2 sm:mt-5 sm:h-24" role="presentation">
          {bars.map((h, i) => (
            <span key={i} style={{ height: `${h}%` }}
              className={`flex-1 rounded-t-md ${i === bars.length - 1 ? "bg-[#f2a81d]" : "bg-sky-300/45"}`} />
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 text-left sm:mt-5">
          <div className="rounded-2xl bg-white/[0.07] p-3 sm:p-3.5">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-sky-200/80">
              <CreditCard size={13} /> Fatura
            </p>
            <p className="num mt-1 whitespace-nowrap text-base font-black text-white">R$ 1.240,00</p>
            <p className="text-[11px] font-bold text-white/60">vence dia 26 · previsão pronta</p>
          </div>
          <div className="rounded-2xl bg-white/[0.07] p-3 sm:p-3.5">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-sky-200/80">
              <PiggyBank size={13} /> Caixinha
            </p>
            <p className="num mt-1 whitespace-nowrap text-base font-black text-white">R$ 8.930,55</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
              <span className="block h-full w-[64%] rounded-full bg-[#f2a81d]" />
            </div>
            <p className="mt-1 text-[11px] font-bold text-white/60">64% da meta</p>
          </div>
        </div>
        <p className="mt-4 flex items-center gap-2 rounded-2xl bg-[#f2a81d]/15 px-3.5 py-2.5 text-xs font-bold leading-snug text-amber-100">
          <Zap size={14} className="shrink-0" />
          Pix de R$ 80 lançado — saiu da caixinha, sem duplicar o saldo.
        </p>
      </div>
    </div>
  );
}

const FEATURES = [
  {
    icon: Wallet, title: "O mês inteiro numa tela",
    text: "Saldo, receitas, despesas, pendências e calendário de vencimentos — sem planilha e sem caçar número em aba escondida.",
  },
  {
    icon: CreditCard, title: "Fatura sob controle",
    text: "Fechamento, vencimento, parcelamentos abertos, previsão de como a fatura vai fechar e pagamento que zera o ciclo certo.",
  },
  {
    icon: PiggyBank, title: "Caixinhas que rendem",
    text: "Acompanhe o guardado com rendimento estimado pelo CDI. Pix e fatura perguntam se o dinheiro saiu da caixinha — e abatem sem duplicar.",
  },
  {
    icon: Zap, title: "Lançamento em segundos",
    text: "Escreva “mercado 80 pix” e o Meryw entende. Importe extrato ou foto de comprovante com revisão antes de salvar — a foto não sai do aparelho.",
  },
  {
    icon: Split, title: "Dividir conta sem constrangimento",
    text: "Divida pelo @ da pessoa: ela aceita ou recusa, e os lançamentos só entram nos painéis depois do aceite.",
  },
  {
    icon: TrendingUp, title: "Entenda para onde vai",
    text: "Central financeira com resumo semanal, previsão de saldo, comparador de meses, mapa do dinheiro, orçamento inteligente, radar de assinaturas e alertas proativos.",
  },
  {
    icon: Plane, title: "Modo viagem e metas",
    text: "Orçamento da viagem separado do mês, metas com marcos de 25% a 100%, simuladores avançados e desafios a dois para guardar junto.",
  },
  {
    icon: Users, title: "Família, grupos e objetivos a dois",
    text: "Espaço de casal/família com permissões, grupo de divisão com acerto calculado e meta comum com contribuições separadas — sem misturar painéis pessoais.",
  },
  {
    icon: Receipt, title: "Organização que perdoa erro",
    text: "Lixeira de 30 dias, modelos de um toque, regras automáticas de categoria, comprovantes privados, lembretes e assistente que responde com os seus dados.",
  },
  {
    icon: Sparkles, title: "Expansão Meryw",
    text: "Juros compostos, SAC x Price, cartões e milhas, compras e preços, carro, casa, desafios, carteira e proventos, IR, MEI, clientes, humor e retrospectiva anual.",
  },
  {
    icon: EyeOff, title: "Privado por padrão",
    text: "Ninguém vê suas finanças sem login. Gastos públicos são uma escolha sua, conta por conta — e dá para mascarar os valores.",
  },
] as const;

const SECURITY = [
  {
    icon: Fingerprint, title: "Passkey e 2FA",
    text: "Entre com biometria/passkey ou senha + código do autenticador. Códigos de recuperação guardam a conta se você trocar de aparelho.",
  },
  {
    icon: MonitorSmartphone, title: "Aparelhos confiáveis",
    text: "Celular e computador fixados uma vez; o alerta só aparece quando um aparelho nunca visto entra na sua conta.",
  },
  {
    icon: Lock, title: "Sessão protegida",
    text: "Cookie de sessão que o JavaScript não lê, proteção contra CSRF, limite de tentativas e senhas guardadas com hash forte.",
  },
  {
    icon: ShieldCheck, title: "Backup criptografado",
    text: "Cópia de segurança cifrada fora do servidor, para seus dados sobreviverem a qualquer imprevisto.",
  },
  {
    icon: Users, title: "Cada conta, só os seus dados",
    text: "Perfil privado por padrão, sem e-mail nem finanças expostos. O que é público, você escolhe item a item.",
  },
  {
    icon: Scale, title: "LGPD sem letra miúda escondida",
    text: "Política de Privacidade e de Cookies públicas, em português claro, com resumo do que mudou a cada atualização.",
  },
] as const;

const FAQ = [
  {
    q: "Preciso pagar para usar?",
    a: "Não para começar: o plano gratuito já libera o essencial do dia a dia. Planos pagos liberam recursos extras, como gastos públicos e previsão de fatura. Hoje a ativação é por licença ou cupom, dentro do painel — ainda não há pagamento dentro do site, e isso fica escrito na tela de planos.",
  },
  {
    q: "Meus dados ficam visíveis para outras pessoas?",
    a: "Não. Sem login, ninguém vê suas finanças. Existe uma opção de deixar os gastos públicos na página inicial, somente leitura e com valores mascaráveis — ela nasce desligada e só liga se você marcar nas configurações da sua conta.",
  },
  {
    q: "Funciona no celular?",
    a: "Sim: o site se adapta ao aparelho e há aplicativo Android que abre o mesmo painel, com verificação de atualização dentro dele. Seus dados ficam na sua conta, não presos num aparelho só.",
  },
  {
    q: "Consigo trazer meu histórico de outro lugar?",
    a: "Sim. Dá para importar extrato/fatura em arquivo de qualquer banco, planilha ou foto de comprovante, sempre com uma prévia editável para você conferir antes de salvar. A leitura da foto acontece no seu aparelho.",
  },
  {
    q: "E se eu esquecer a senha?",
    a: "Você pode guardar códigos de recuperação gerados na sua conta e entrar com passkey/biometria. Por segurança, não existe recuperação automática sem esses códigos — guarde-os num lugar seguro.",
  },
] as const;

function SectionHead({ eyebrow, title, text }: {
  eyebrow: string; title: string; text: string;
}) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="eyebrow text-[var(--amber)]">{eyebrow}</p>
      <h2 className="mt-2 text-[1.65rem] font-black leading-[1.15] tracking-tight sm:text-4xl">{title}</h2>
      <p className="mt-3 text-[15px] font-semibold leading-relaxed text-[var(--dim)] sm:text-base">{text}</p>
    </div>
  );
}

function PlansSection({ canRegister, onLogin }: {
  canRegister: boolean; onLogin: () => void;
}) {
  const plansQuery = useQuery({
    queryKey: ["public-plans"],
    queryFn: () => api.publicPlans({}),
    staleTime: 5 * 60_000,
  });
  const data = plansQuery.data;
  const plans = [...(data?.plans ?? [])].sort((a, b) => a.priceCents - b.priceCents);
  const includedCount = (entitlements: Record<string, boolean>) =>
    Object.values(entitlements).filter(Boolean).length;
  const topId = plans.length
    ? [...plans].sort((a, b) =>
        includedCount(b.entitlements) - includedCount(a.entitlements)
        || b.priceCents - a.priceCents)[0]?.id
    : null;

  return (
    <section id="planos" aria-label="Planos" className="scroll-mt-28 py-10 sm:py-20">
      <SectionHead eyebrow="Planos" title="Comece grátis. Cresça quando fizer sentido."
        text="Os mesmos planos e recursos que você vê dentro do painel, sem preço escondido. A ativação hoje é por licença ou cupom — sem cobrança surpresa no site." />
      {plansQuery.isPending && (
        <div className="mt-7 grid gap-4 sm:mt-10 md:grid-cols-3" role="status" aria-label="Carregando planos">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-64 md:h-80" aria-hidden />)}
        </div>
      )}
      {plansQuery.isError && (
        <div className="card mx-auto mt-7 max-w-xl p-5 text-center sm:mt-10 sm:p-6">
          <p className="font-black">Não foi possível carregar os planos agora.</p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            Eles continuam disponíveis dentro do painel, em Mais ações → Meu plano.
          </p>
          <button type="button" onClick={onLogin}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)]">
            <Lock size={16} /> Entrar
          </button>
        </div>
      )}
      {data && plans.length === 0 && (
        <p className="mx-auto mt-7 max-w-xl text-center text-sm font-semibold leading-relaxed text-[var(--dim)] sm:mt-10">
          Nenhum plano ativo no momento. Entre no painel para ver as opções da sua conta.
        </p>
      )}
      {data && plans.length > 0 && (
        <div className={`mt-7 grid items-stretch gap-4 sm:mt-10 ${plans.length >= 3 ? "md:grid-cols-3" : "mx-auto max-w-3xl md:grid-cols-2"}`}>
          {plans.map((pl) => {
            const included = data.catalog.filter((item) => pl.entitlements[item.key]);
            const excluded = data.catalog.filter((item) => !pl.entitlements[item.key]);
            const featured = pl.id === topId && pl.priceCents > 0;
            return (
              <article key={pl.id}
                className={`relative flex min-w-0 flex-col rounded-[1.6rem] border p-5 sm:p-6 ${
                  featured
                    ? "border-[#f2a81d] bg-[var(--surface)] shadow-[0_24px_48px_-24px_rgb(232_163_23/0.65)] ring-1 ring-[#f2a81d]"
                    : "border-[var(--border)] bg-[var(--surface)]"}`}>
                {featured && (
                  <span className="absolute -top-3 left-5 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#f2a81d] px-3 py-1 text-[11px] font-black uppercase tracking-wide text-[#231600] sm:left-6">
                    <Sparkles size={12} aria-hidden /> Mais completo
                  </span>
                )}
                <h3 className="text-lg font-black tracking-tight">{pl.name}</h3>
                <p className="num mt-2 whitespace-nowrap text-[2rem] font-black leading-tight tracking-tight sm:text-4xl">
                  {pl.priceCents === 0 ? "Grátis" : brl.format(pl.priceCents / 100)}
                  {pl.priceCents > 0 && (
                    <span className="text-sm font-bold text-[var(--dim)]">/mês</span>
                  )}
                </p>
                <p className="mt-1 text-sm font-bold text-[var(--dim)]">
                  {included.length} de {data.catalog.length} recursos liberados
                </p>
                <ul className="mt-5 space-y-2 text-[15px] font-semibold leading-snug sm:text-sm">
                  {included.slice(0, 9).map((item) => (
                    <li key={item.key} className="flex items-start gap-2">
                      <Check size={16} className="mt-0.5 shrink-0 text-[var(--income)]" aria-hidden />
                      <span>{item.label}</span>
                    </li>
                  ))}
                  {included.length > 9 && (
                    <li className="pl-6 text-[var(--dim)]">
                      e mais {included.length - 9} recursos
                    </li>
                  )}
                  {excluded.slice(0, 3).map((item) => (
                    <li key={item.key} className="flex items-start gap-2 text-[var(--dim)] opacity-75">
                      <X size={16} className="mt-0.5 shrink-0 text-[var(--expense)]" aria-hidden />
                      <span>{item.label}</span>
                    </li>
                  ))}
                </ul>
                {pl.features.length > 0 && (
                  <ul className="mt-4 space-y-1.5 border-t border-[var(--border)] pt-4 text-[13px] font-semibold text-[var(--dim)]">
                    {pl.features.map((f) => (
                      <li key={f} className="flex gap-1.5">
                        <BadgeCheck size={14} className="mt-0.5 shrink-0 text-[var(--amber)]" aria-hidden />
                        {f}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-auto pt-6">
                  <button type="button" onClick={onLogin}
                    className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-center text-sm font-extrabold leading-tight ${
                      featured
                        ? "bg-[#f2a81d] text-[#231600] shadow-[0_12px_24px_-12px_rgb(232_163_23/0.9)]"
                        : "border border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--text)]"}`}>
                    {pl.priceCents === 0
                      ? (canRegister ? "Criar conta grátis" : "Entrar")
                      : `Quero o ${pl.name}`}
                    <ArrowRight size={16} aria-hidden />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <p className="mx-auto mt-6 max-w-2xl text-center text-[13px] font-semibold leading-relaxed text-[var(--dim)]">
        Ler os dados que já são seus nunca é bloqueado por plano: se um plano
        vencer, seu histórico continua visível e exportável conforme os recursos da conta.
      </p>
    </section>
  );
}

function StatusSection() {
  const status = useQuery({
    queryKey: ["public-status"],
    queryFn: () => api.publicStatus({}),
    staleTime: 30_000,
  });
  return (
    <section id="status" aria-label="Status e novidades"
      className="scroll-mt-28 py-8 sm:py-14">
      <SectionHead eyebrow="Status e novidades"
        title="Tudo funcionando, sem letra miúda"
        text="O estado do serviço conferido na hora e as melhorias mais recentes do Meryw." />
      <div className="mx-auto mt-7 grid max-w-4xl gap-4 sm:mt-10 md:grid-cols-2">
        <article className="card p-5">
          <h3 className="font-black">Status agora</h3>
          {status.isPending && (
            <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
              Conferindo…
            </p>
          )}
          {status.isError && (
            <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
              Não foi possível conferir agora.
            </p>
          )}
          {status.data && (
            <>
              <ul className="mt-3 space-y-2 text-sm font-bold">
                {status.data.services.map((service) => (
                  <li key={service.id}
                    className="flex items-center justify-between gap-2">
                    <span className="min-w-0">{service.label}</span>
                    <span className={`shrink-0 whitespace-nowrap ${service.status === "operacional"
                      ? "text-[var(--income)]" : "text-[var(--amber)]"}`}>
                      {service.status === "operacional" ? "Operacional"
                        : service.status === "manutencao"
                          ? "Em manutenção"
                          : service.status === "atencao" ? "Atenção"
                          : "Indisponível"}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs font-semibold text-[var(--dim)]">
                Checado em {new Date(status.data.checkedAt)
                  .toLocaleString("pt-BR")}.
              </p>
            </>
          )}
        </article>
        <article className="card p-5">
          <h3 className="font-black">Novidades recentes</h3>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm font-semibold leading-relaxed">
            <li>Expansão Meryw: calculadoras, milhas, carro, casa,
              desafios, carteira, IR, MEI, humor e retrospectiva.</li>
            <li>Organização avançada: lixeira, modelos, regras,
              comprovantes privados e lembretes.</li>
            <li>Família/casal com permissões, grupos com acerto e
              objetivos a dois.</li>
            <li>Central financeira com previsão, comparador e alertas.</li>
            <li>Ajuda dentro do painel e exportação premium.</li>
          </ul>
        </article>
      </div>
    </section>
  );
}

export function PublicSite({
  siteName, siteDescription, canRegister, onLogin, embedded = false,
}: PublicSiteProps) {
  const nav = [
    ["#recursos", "Recursos"],
    ["#planos", "Planos"],
    ["#seguranca", "Segurança"],
    ["#status", "Status"],
    ["#perguntas", "Perguntas"],
    ...(embedded ? [["#gastos-publicos", "Gastos públicos"] as const] : []),
  ] as const;

  const content = (
    <>
      {/* Hero */}
      <section aria-label="Apresentação" className="hero-panel relative overflow-hidden rounded-[calc(var(--radius)+14px)] px-4 pb-9 pt-7 sm:px-10 sm:pb-14 sm:pt-12">
        <PeaksLine className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full opacity-70 sm:h-32" />
        <div className="relative grid items-center gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10">
          <div className="min-w-0 text-center lg:text-left">
            <p className="eyebrow inline-flex max-w-full items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-center leading-snug text-amber-200">
              <Sparkles size={13} aria-hidden /> Finanças pessoais, sem planilha
            </p>
            <h1 className="mt-5 text-[2rem] font-black leading-[1.08] tracking-tight sm:text-5xl">
              {siteDescription || "Suas finanças, só suas."}
              <span className="block text-[#f2a81d]">E finalmente claras.</span>
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-[15px] font-semibold leading-relaxed text-white/85 sm:text-base lg:mx-0">
              O {siteName} junta lançamentos, fatura do cartão, caixinhas que
              rendem, orçamento e metas num painel só — rápido no celular,
              completo no computador e privado por padrão.
            </p>
            {/* Empilhados e da mesma largura no celular: lado a lado eles
              quebravam desiguais a 360px. */}
            <div className="mt-7 flex flex-col items-stretch justify-center gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 lg:justify-start">
              <button type="button" onClick={onLogin}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#f2a81d] px-5 py-3 text-base font-black text-[#231600] shadow-[0_16px_32px_-14px_rgb(232_163_23/0.95)] transition hover:brightness-105 sm:w-auto sm:px-6">
                {canRegister ? "Começar agora" : "Entrar no painel"}
                <ArrowRight size={18} aria-hidden />
              </button>
              <a href="#planos"
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-white/30 bg-white/10 px-5 py-3 text-base font-extrabold text-white transition hover:bg-white/15 sm:w-auto sm:px-6">
                Ver planos
              </a>
              {embedded && (
                <a href="#gastos-publicos"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-3 py-3 text-sm font-extrabold text-amber-200 underline-offset-4 hover:underline sm:w-auto">
                  <Users size={16} aria-hidden /> Gastos públicos
                </a>
              )}
            </div>
            <ul className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-2 text-[13px] font-bold text-white/80 sm:mt-7 sm:gap-x-5 lg:justify-start">
              <li className="inline-flex items-center gap-1.5">
                <EyeOff size={15} className="text-amber-300" aria-hidden /> Privado por padrão
              </li>
              <li className="inline-flex items-center gap-1.5">
                <Fingerprint size={15} className="text-amber-300" aria-hidden /> Passkey e 2FA
              </li>
              <li className="inline-flex items-center gap-1.5">
                <ShieldCheck size={15} className="text-amber-300" aria-hidden /> Backup criptografado
              </li>
            </ul>
          </div>
          <ExamplePanel />
        </div>
      </section>

      {/* Faixa de diferenciais */}
      <section aria-label="Diferenciais" className="py-6 sm:py-8">
        <ul className="flex flex-wrap items-center justify-center gap-2.5 text-[13px] font-extrabold text-[var(--dim)]">
          {[
            [Receipt, "Pix pergunta a caixinha"],
            [CalendarClock, "Calendário de vencimentos"],
            [Landmark, "Caixinhas pelo CDI"],
            [Split, "Dividir conta pelo @"],
            [KeyRound, "Licença ou cupom num campo só"],
          ].map(([Icon, label]) => {
            const I = Icon as typeof Receipt;
            return (
              <li key={label as string}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-center leading-snug sm:px-3.5 sm:py-2">
                <I size={14} className="text-[var(--amber)]" aria-hidden />
                {label as string}
              </li>
            );
          })}
        </ul>
      </section>

      {/* Recursos */}
      <section id="recursos" aria-label="Recursos" className="scroll-mt-28 py-8 sm:py-14">
        <SectionHead eyebrow="Recursos" title="Tudo que o seu dinheiro faz, num lugar só"
          text="Nada de cinco aplicativos e uma planilha: o Meryw foi desenhado para a rotina real — Pix, fatura, caixinha, conta dividida e o fechamento do mês." />
        <div className="mt-7 grid gap-4 sm:mt-10 sm:grid-cols-2 xl:grid-cols-4">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <article key={title}
              className="card group p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_18px_36px_-24px_rgb(11_35_64/0.55)]">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)] transition group-hover:bg-[var(--amber-soft)] group-hover:text-[var(--amber)]">
                <Icon size={20} aria-hidden />
              </span>
              <h3 className="mt-4 text-base font-black tracking-tight">{title}</h3>
              <p className="mt-1.5 text-[15px] font-semibold leading-relaxed text-[var(--dim)] sm:text-sm">{text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Como funciona */}
      <section aria-label="Como funciona" className="py-4 sm:py-10">
        <div className="card overflow-hidden p-5 sm:p-10">
          <SectionHead eyebrow="Como funciona" title="Do primeiro lançamento ao mês fechado"
            text="Sem configuração infinita: você entra, lança do seu jeito e o painel organiza o resto." />
          <ol className="mt-7 grid gap-5 sm:mt-10 md:grid-cols-3 md:gap-6">
            {[
              ["1", "Entre e lance em segundos",
                "Texto rápido, formulário completo ou importação com revisão. Pix e fatura perguntam se o dinheiro saiu de alguma caixinha."],
              ["2", "Veja o mês se organizar",
                "Calendário, orçamento, fatura e caixinhas se atualizam juntos — sem duplicar saldo nem perder vencimento."],
              ["3", "Feche o mês sabendo",
                "Resumo, comparações, ano em revista e relatório imprimível mostram o que mudou e o que fazer no próximo mês."],
            ].map(([n, title, text]) => (
              <li key={n} className="relative min-w-0">
                <span aria-hidden className="num grid h-11 w-11 place-items-center rounded-full bg-[var(--accent)] text-base font-black text-[var(--on-accent)]">
                  {n}
                </span>
                <h3 className="mt-4 text-base font-black tracking-tight">{title}</h3>
                <p className="mt-1.5 text-[15px] font-semibold leading-relaxed text-[var(--dim)] sm:text-sm">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <PlansSection canRegister={canRegister} onLogin={onLogin} />

      {/* Segurança */}
      <section id="seguranca" aria-label="Segurança" className="scroll-mt-28 py-8 sm:py-14">
        <SectionHead eyebrow="Segurança" title="Seu dinheiro, suas regras"
          text="Segurança de verdade, explicada em português claro — sem transformar sua conta numa vitrine e sem criar atrito toda vez que você entra." />
        <div className="mt-7 grid gap-4 sm:mt-10 sm:grid-cols-2 lg:grid-cols-3">
          {SECURITY.map(({ icon: Icon, title, text }) => (
            <article key={title} className="card-list p-5">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[var(--amber-soft)] text-[var(--amber)]">
                <Icon size={20} aria-hidden />
              </span>
              <h3 className="mt-4 text-base font-black tracking-tight">{title}</h3>
              <p className="mt-1.5 text-[15px] font-semibold leading-relaxed text-[var(--dim)] sm:text-sm">{text}</p>
            </article>
          ))}
        </div>
        <p className="mt-6 text-center text-sm font-semibold leading-relaxed text-[var(--dim)]">
          Leia também a{" "}
          <a href="/privacidade" className="font-extrabold text-[var(--brand)] underline-offset-4 hover:underline">
            Política de Privacidade
          </a>{" "}
          e a{" "}
          <a href="/cookies" className="font-extrabold text-[var(--brand)] underline-offset-4 hover:underline">
            Política de Cookies
          </a>
          .
        </p>
      </section>

      <StatusSection />

      {/* Perguntas frequentes */}
      <section id="perguntas" aria-label="Perguntas frequentes" className="scroll-mt-28 py-8 sm:py-14">
        <SectionHead eyebrow="Perguntas frequentes" title="Antes de entrar"
          text="Respostas diretas, do mesmo jeito que o painel fala com você." />
        <div className="mx-auto mt-7 max-w-3xl space-y-3 sm:mt-10">
          {FAQ.map(({ q, a }) => (
            <details key={q}
              className="group rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 open:shadow-[0_14px_30px_-24px_rgb(11_35_64/0.5)] sm:px-5">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-3 py-4 text-base font-black leading-snug tracking-tight [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1">{q}</span>
                <ChevronDown size={18} aria-hidden
                  className="shrink-0 text-[var(--dim)] transition group-open:rotate-180" />
              </summary>
              <p className="pb-4 text-[15px] font-semibold leading-relaxed text-[var(--dim)] sm:text-sm">{a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Chamada final */}
      <section aria-label="Começar" className="hero-panel relative overflow-hidden rounded-[calc(var(--radius)+14px)] px-5 py-10 text-center sm:px-10 sm:py-12">
        <PeaksLine className="pointer-events-none absolute inset-x-0 bottom-0 h-20 w-full opacity-60" />
        <div className="relative mx-auto max-w-2xl">
          <BrandLogo size={56} className="mx-auto" />
          <h2 className="mt-5 text-[1.65rem] font-black leading-[1.15] tracking-tight sm:text-4xl">
            Seu próximo mês pode ser o primeiro sem adivinhar para onde o dinheiro foi.
          </h2>
          <p className="mt-3 text-[15px] font-semibold leading-relaxed text-white/85 sm:text-base">
            Entre, lance o primeiro gasto e veja o painel trabalhar por você.
          </p>
          <button type="button" onClick={onLogin}
            className="mt-7 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#f2a81d] px-6 py-3 text-base font-black text-[#231600] shadow-[0_16px_32px_-14px_rgb(232_163_23/0.95)] transition hover:brightness-105 sm:w-auto sm:px-7">
            {canRegister ? "Criar minha conta" : "Entrar no Meryw"}
            <ArrowRight size={18} aria-hidden />
          </button>
        </div>
      </section>
    </>
  );

  if (embedded) {
    return (
      <div className="view-enter">
        <nav aria-label="Página pública"
          className="mb-4 flex items-center gap-1 overflow-x-auto text-sm font-extrabold text-[var(--dim)] [mask-image:linear-gradient(to_right,black_92%,transparent)] lg:[mask-image:none]">
          {nav.map(([href, label]) => (
            <a key={href} href={href}
              className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-3 py-2 transition hover:bg-[var(--brand-soft)] hover:text-[var(--text)]">
              {label}
            </a>
          ))}
        </nav>
        {content}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/92 backdrop-blur pt-safe">
        <div className="mx-auto flex w-full max-w-[80rem] flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          <a href="/" aria-label={`${siteName} — página inicial`} className="flex min-h-[44px] min-w-0 max-w-[60vw] items-center sm:max-w-none">
            <BrandName size={40} name={siteName} />
          </a>
          <nav aria-label="Página pública"
            className="order-3 -mx-4 flex w-[calc(100%+2rem)] items-center gap-1 overflow-x-auto px-4 text-sm font-extrabold text-[var(--dim)] [mask-image:linear-gradient(to_right,black_92%,transparent)] sm:order-none sm:mx-0 sm:ml-4 sm:w-auto sm:flex-1 sm:px-0 lg:[mask-image:none]">
            {nav.map(([href, label]) => (
              <a key={href} href={href}
                className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-3 py-2 transition hover:bg-[var(--brand-soft)] hover:text-[var(--text)]">
                {label}
              </a>
            ))}
          </nav>
          <button type="button" onClick={onLogin}
            className="ml-auto inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)] sm:ml-0">
            <Lock size={16} aria-hidden /> Entrar
          </button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[80rem] px-4 pb-10 pt-4 sm:px-6 sm:pb-14 sm:pt-5">
        {content}
      </main>
      <LegalFooter />
    </div>
  );
}
