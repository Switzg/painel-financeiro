import { useEffect, type ReactNode } from "react";
import { ArrowLeft, Cookie, ShieldCheck } from "lucide-react";
import { BrandName } from "./Brand";
import { LegalFooter, type LegalPageKind } from "./LegalFooter";
import {
  COOKIES_EFFECTIVE_DATE,
  COOKIES_POLICY_VERSION,
  LEGAL_CHANGELOG,
  PRIVACY_EFFECTIVE_DATE,
  PRIVACY_POLICY_VERSION,
} from "../server/legal";

/* Páginas públicas de Privacidade e Cookies (LGPD): legíveis sem
   login, inclusive em manutenção, porque são renderizadas na raiz
   antes de qualquer chamada à API. No topo vai o resumo "O que
   mudou" (data e versões) e abaixo o texto completo. As versões
   vêm de server/legal.ts — a mesma fonte que o cadastro registra
   no aceite, para a página nunca divergir do que foi aceito. */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7 first:mt-0">
      <h2 className="text-lg font-black tracking-tight">{title}</h2>
      {/* 15px no celular: text-sm valia só ~12px com o html fluido,
          miúdo para texto legal longo. */}
      <div className="mt-2 space-y-3 text-[15px] leading-[1.65] text-[var(--dim)] [&_strong]:text-[var(--text)] sm:text-sm sm:leading-relaxed">
        {children}
      </div>
    </section>
  );
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5 sm:space-y-1.5">
      {items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  );
}

function ChangeSummary() {
  return (
    <section aria-label="O que mudou" className="card mt-5 p-5">
      <h2 className="text-base font-black tracking-tight">O que mudou</h2>
      <div className="mt-3 space-y-4">
        {LEGAL_CHANGELOG.map((change) => (
          <div key={`${change.date}-${change.privacyVersion}-${change.cookiesVersion}`}>
            <p className="text-xs font-extrabold uppercase leading-relaxed tracking-wide text-[var(--dim)]">
              {change.date} · Privacidade v{change.privacyVersion} · Cookies v{change.cookiesVersion}
            </p>
            <ul className="mt-1.5 list-disc space-y-1.5 pl-5 text-[15px] leading-[1.6] text-[var(--dim)] sm:space-y-1 sm:text-sm sm:leading-relaxed">
              {change.summary.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function PrivacyText() {
  return (
    <>
      <Section title="1. Quem é o responsável pelos seus dados">
        <p>
          O <strong>controlador</strong> dos dados pessoais tratados neste site é o
          <strong> administrador do Meryw</strong> (a pessoa que mantém o
          site e libera os acessos). É ele quem decide por que e como os dados são
          usados, nos limites descritos aqui, e quem responde pelos pedidos feitos
          com base na Lei Geral de Proteção de Dados Pessoais (LGPD, Lei nº 13.709/2018).
        </p>
        <p>
          <strong>Canal de contato:</strong> quem já tem conta pode falar com o
          administrador pelo ticket de suporte dentro do próprio painel
          (Mais ações → Suporte), informando que o assunto é privacidade/LGPD.
          Quem ainda não tem conta deve usar o mesmo canal pelo qual recebeu o
          convite ou a liberação de acesso ao site. O administrador é também o
          canal de atendimento ao titular (encarregado), salvo se outra pessoa for
          indicada nesta página.
        </p>
      </Section>

      <Section title="2. O que o site coleta e por quê">
        <p>
          O Meryw só coleta o que é necessário para a conta funcionar,
          para você organizar suas finanças e para manter o site seguro. Não há
          venda de dados, publicidade direcionada nem rastreamento de navegação
          para fins de marketing.
        </p>
        <Bullets items={[
          <><strong>Conta e acesso:</strong> nome, nickname (@), e-mail, senha guardada apenas como hash (nunca em texto puro), papel na conta (usuário ou administrador), data de criação e o registro do aceite desta política e da de cookies (data e versões aceitas). Servem para criar e proteger a conta e para você entrar com e-mail ou @.</>,
          <><strong>Segurança da conta (opcional):</strong> se você ativar, o segredo do 2FA (guardado só no servidor), códigos de recuperação guardados como hash e a chave pública da passkey (a chave privada nunca sai do seu aparelho). Servem para confirmar que é você ao entrar.</>,
          <><strong>Seus dados financeiros, lançados por você:</strong> receitas e despesas (valor, data, descrição, categoria, forma de pagamento, cartão, parcelas, recorrência e situação pago/pendente), categorias, orçamentos, cartões cadastrados (nome, dias de fechamento/vencimento e limite) e pagamentos de fatura registrados por você (valor, data, conta de origem informada e, se você informar, a caixinha de onde o dinheiro saiu e quanto saiu dela — o mesmo vale para o Pix fora de Investimentos: despesa que saiu de uma caixinha e receita destinada a uma caixinha guardam qual foi e quanto mexeu nela, para ajustar o saldo dela sem duplicar no saldo total), caixinhas (nome, tipo, valores, meta e vencimento), metas pessoais, viagens (nome, destino, orçamento, datas e os lançamentos vinculados a elas), pedidos de divisão de conta (descrição, valor total, parte da outra pessoa, data, categoria e situação) e as assinaturas recorrentes que você dispensou na detecção automática. Servem para montar seu painel, relatórios, projeções e exportações. O site não acessa sua conta bancária nem movimenta dinheiro.</>,
          <><strong>Recursos de metas que guardam o que você informa:</strong> cofre do quase comprei (o que você desistiu de comprar e quanto custava), cápsula do tempo (sua previsão de saldo e a nota, escondidas até a data de revelar que você escolher), desafio a dois (título, meta, prazo e os aportes registrados por cada lado — a outra pessoa vê seu nome, seu @, o título, a meta e os aportes dos dois), dia perfeito (itens e custos estimados do seu dia ideal) e preço em horas de vida (a renda mensal e as horas de trabalho por mês que você informar, para converter preços em horas de trabalho; sem informar, a renda é só sugerida pelo seu último salário ou pela média das receitas). Termômetro de liberdade, previsão de fatura, mapa de vazamentos, modo salário, árvore do patrimônio e a central financeira (resumo semanal/mensal, previsão de saldo, comparador de meses, mapa do dinheiro, orçamento inteligente, metas com marcos, radar de assinaturas e alertas proativos) são só cálculos e visualizações sobre lançamentos, saldo, categorias, orçamentos, metas, caixinhas, faturas e recorrências que você já tem, sem coleta nova. Os simuladores avançados calculam no seu aparelho; aplicar um orçamento sugerido grava o teto escolhido na categoria e dispensar uma assinatura no radar guarda essa dispensa.</>,
          <><strong>Organização avançada:</strong> lixeira (foto do lançamento excluído por 30 dias, para restaurar), modelos de lançamento, regras automáticas de categoria, comprovantes privados que você anexar (foto ou PDF, só na sua conta, sem link público), lembretes, espaços de família/casal com papéis (leitor/editor/dono) e lançamentos próprios do espaço, grupos de divisão (membros por nome ou @, despesas, partes e acertos) e objetivos a dois (meta e contribuições separadas de cada lado). Quem participa de um espaço, grupo ou objetivo vê nome, @ e os registros compartilhados dele — nunca o painel pessoal dos outros. Histórico de atividades, assistente de perguntas, página de status, novidades e ajuda usam só dados da sua conta e do serviço.</>,
          <><strong>Expansão Meryw:</strong> registros que você criar nela — cartões em comparação (anuidade, cashback, pontos e benefícios informados) e milhas/pontos (programa, saldo e vencimento); cofrinho de viagem (meta, destino, participantes por nome e contribuições anotadas); lista de compras e preços anotados (produto, loja, preço, quantidade e data); carro (abastecimentos com litros, valor e quilometragem, e manutenção programada por data/km); contas da casa (valor mensal, vencimento e nomes de quem divide); desafios, configuração e aplicações de arredondamento e metas de sonho; fotos do patrimônio (saldo, caixinhas e carteira no dia); carteira manual (investimento, classe, valor atual, total investido, quantidade, alocação ideal e instituição) e proventos previstos/recebidos; IR (documentos/informes anotados, podendo ligar um comprovante privado já guardado, e deduções com tipo, valor, data e se há comprovante); MEI (atividade, limite anual e DAS informados por você, meses pagos e faturamentos); clientes (nome, contato e documento opcionais), recebíveis e recibos simples emitidos (número, pagador, serviço, valor e data); e humor (gasto anotado com humor, hora aproximada e marca de impulso, e teto mensal por humor). Calculadoras, padrões de gasto, detector de impulsos, inflação pessoal pela cesta de preços anotados e retrospectiva anual são cálculos sobre esses dados e os lançamentos existentes; nada é enviado para fora e a retrospectiva só é compartilhada se você copiar, baixar ou usar o compartilhamento do aparelho. Contribuir em cofrinho/meta/desafio, aplicar arredondamento e marcar recebível como recebido são registros de organização: o site não movimenta dinheiro nem acessa banco, cartão, corretora, Receita ou programa de milhas.</>,
          <><strong>Preferências da sua conta:</strong> ordem e blocos ocultos do painel personalizável e do resumo, filtros salvos do extrato (nome que você deu, busca, tipo, situação, categoria, ordenação e agrupamento), o registro de que você dispensou os primeiros passos e quais alertas do painel você já dispensou ficam registrados na sua conta, para valerem em qualquer aparelho e não vazarem entre contas no mesmo aparelho (uma cópia separada por conta também fica no aparelho). Quem já tinha essas escolhas só neste aparelho tem cada uma migrada para a conta no próximo login; a lista antiga de alertas dispensados, que não separava por conta, migra para a primeira conta que entrar neste aparelho e a chave antiga é apagada.</>,
          <><strong>Preferências que ficam só no seu aparelho:</strong> tema (automático, claro ou escuro) e acessibilidade (tamanho do texto, contraste alto e reduzir movimento), olho de privacidade e modo foco ficam guardados apenas no navegador/app deste aparelho e <strong>não são enviados ao servidor</strong>, porque fazem sentido por tela. A lista completa está na Política de Cookies.</>,
          <><strong>Tour guiado:</strong> quando você conclui ou pula o tour de apresentação, fica registrada na sua conta a data disso, para o tour não reaparecer a cada login em aparelho novo ou navegação anônima (uma cópia desse registro também fica no aparelho). Se você já tinha visto/pulado o tour neste aparelho antes desse registro existir na conta, ele é migrado para a conta no próximo login, sem mostrar o tour de novo. Rever o tour pelas ações rápidas é sempre possível e não muda a data guardada.</>,
          <><strong>Importar por foto ou extrato (leitura no seu aparelho):</strong> ao importar por foto, a leitura do texto da imagem (OCR) acontece no seu próprio aparelho; ao importar extrato/fatura em arquivo, a leitura do arquivo também é feita no aparelho. <strong>A foto e o arquivo não são enviados ao servidor.</strong> Só os lançamentos que você revisar e confirmar na prévia são gravados na sua conta, como qualquer lançamento manual.</>,
          <><strong>Dividir conta com outra pessoa:</strong> ao dividir uma conta pelo @ de outra conta, você compartilha com essa pessoa o seu nome, o seu @, a descrição, o valor total, a parte dela, a data e a categoria informados — ela vê esses dados na notificação e na lista de divisões, mesmo que o seu perfil seja privado (e você vê nome e @ dela). Se ela aceitar, nasce um lançamento de despesa para cada lado; se recusar ou você cancelar, nenhum lançamento é criado. Para evitar enxurrada de pedidos e notificações entre as mesmas duas contas, o site conta os pedidos de divisão recentes entre o par (últimas 24 horas, a partir dos pedidos que já existem) e limita novos pedidos/cancelamentos repetidos nesse período. Não divida conta com descrição que você não queira que a outra pessoa leia.</>,
          <><strong>Perfil de membro (opcional):</strong> bio, links sociais e e-mail de contato que você informar, selo de verificado, quem você segue e quem segue você. O perfil nasce <strong>privado</strong>; só fica visível para outros membros se você mudar para público. Dados financeiros nunca fazem parte do perfil.</>,
          <><strong>Suporte e comunidade:</strong> tickets e mensagens trocadas com o administrador, denúncias feitas ou recebidas, notificações e suas preferências de notificação, e o registro de quais avisos/banners cada conta já viu ou clicou (para contar visualizações uma vez por conta).</>,
          <><strong>Plano e assinatura:</strong> plano atual, validade, situação da assinatura (gratuita, paga ou atrasada), os recursos que o seu plano libera (exportação, relatórios, caixinhas, faturas, gastos públicos, dividir conta, radar de assinaturas, simuladores avançados, modo viagem, importações, central financeira e os recursos de metas — termômetro de liberdade, cofre do quase comprei, previsão de fatura, mapa de vazamentos, desafio a dois, cápsula do tempo, modo salário, dia perfeito, preço em horas de vida, árvore do patrimônio, orçamentos por categoria, metas e conquistas, calendário financeiro, parcelamentos abertos, perfil público de membro, central financeira, organização avançada e Expansão Meryw — configuráveis pelo administrador), cupons e licenças resgatados e pagamentos de assinatura registrados pelo administrador (valor, forma e observação). No campo único de código, uma licença ativa o plano e um cupom de 100% ativa por 30 dias o plano ao qual ele está vinculado pelo administrador, consumindo um uso; ao resgatar, fica registrado na sua conta qual cupom foi resgatado, para qual plano e quando, porque cada conta só pode resgatar o mesmo cupom uma vez (esse registro é apagado com a conta). Cupom abaixo de 100% só confere o desconto, sem consumir uso. Não há cobrança automática nem coleta de dados de cartão de pagamento pelo site.</>,
          <><strong>Registros de segurança:</strong> sessões ativas (rótulo aproximado do aparelho/navegador, último uso e um hash do endereço IP — o IP em texto puro não fica gravado nesses registros), aparelhos confiáveis (identificador aleatório do navegador/app guardado só como hash, nome aproximado/renomeado por você, primeiro e último acesso e nº de entradas — serve para não repetir o alerta de novo acesso no mesmo celular ou PC; você pode esquecer um aparelho em Configurações da conta → Segurança, o que encerra as sessões dele), eventos de login, tentativas de login/registro (para bloquear força bruta, a chave da tentativa pode conter o e-mail/@ ou IP usado) e o log de auditoria de ações relevantes (quem fez, o quê, quando e o hash do IP). Servem para proteger as contas e investigar abuso.</>,
          <><strong>Conteúdo publicado pelo administrador:</strong> avisos, banners e imagens. Imagens enviadas pelo administrador do aparelho dele ou informadas por link externo ficam guardadas dentro do próprio site, na biblioteca de imagens (bytes da imagem, nome, uso e, no caso de link, o endereço de origem), para os membros não carregarem imagem de fora. As imagens ficam só dentro do site, em endereço com código aleatório longo que não dá para adivinhar: sem o código certo o acesso dá erro e outro site embutindo a imagem é bloqueado.</>,
          <><strong>Backup (somente administrador):</strong> se o administrador conectar o OneDrive, ficam guardados o nome da conta Microsoft conectada, o token de acesso protegido no servidor e o histórico dos backups. O arquivo de backup é criptografado (só abre com a senha de backup do administrador) e é uma cópia completa do site: todas as contas (nome, @, e-mail, hash de senha — nunca a senha em texto puro —, segredo de 2FA ativo, códigos de recuperação como hash e chave pública de passkey), os dados financeiros de todas as contas, tickets e mensagens, avisos, banners, imagens, planos, cupons, licenças, notificações, denúncias, seguidores, metas, preferências, pagamentos de assinatura e registros de segurança (eventos de login e log de auditoria). Não contém sessões ativas, desafios temporários, tentativas de login nem o token do OneDrive — e esse token fica criptografado também no banco de dados do site.</>,
        ]} />
      </Section>

      <Section title="3. Bases legais (LGPD)">
        <Bullets items={[
          <><strong>Execução do contrato e procedimentos preliminares</strong> (art. 7º, V): criar e manter a conta, guardar seus lançamentos e entregar as funções do painel que você pede ao usar o site.</>,
          <><strong>Legítimo interesse</strong> (art. 7º, IX): segurança, prevenção a fraude e abuso (limites de tentativas, sessões, auditoria), estatísticas internas de uso em números agregados e melhoria do serviço, sempre com o mínimo de dados.</>,
          <><strong>Consentimento</strong> (art. 7º, I): tornar o perfil público, deixar os gastos públicos, dividir uma conta compartilhando os dados da divisão com a outra pessoa (e aceitar uma divisão, o que cria o lançamento na sua conta), receber os tipos de notificação que você deixar ligados e o aceite registrado no cadastro. Você pode mudar essas escolhas quando quiser; revogar o consentimento não apaga automaticamente o que é necessário para a conta existir.</>,
          <><strong>Cumprimento de obrigação legal ou regulatória</strong> (art. 7º, II) e <strong>exercício regular de direitos</strong> (art. 7º, VI), quando aplicáveis: guardar o mínimo necessário para responder a uma ordem válida ou a uma disputa.</>,
        ]} />
      </Section>

      <Section title="4. Quem mais trata os dados (operadores e terceiros)">
        <p>
          Para o site funcionar, alguns fornecedores tratam dados em nome do
          administrador, só para as finalidades acima:
        </p>
        <Bullets items={[
          <><strong>Vercel</strong> — hospedagem do site e das funções do servidor; como toda hospedagem, processa endereço IP e dados técnicos da requisição para entregar as páginas e manter registros operacionais e de segurança.</>,
          <><strong>Turso (libSQL/SQLite)</strong> — banco de dados onde ficam contas, lançamentos e os demais registros descritos nesta política.</>,
          <><strong>Microsoft OneDrive</strong> — somente se o administrador ativar o backup: recebe o arquivo de backup criptografado, na pasta própria do aplicativo, sem acesso ao restante do OneDrive dele.</>,
          <><strong>Google Fonts</strong> — as fontes do site são carregadas do Google; ao abrir uma página, o navegador pede a fonte e o Google recebe dados técnicos dessa requisição (como IP e navegador). Nenhum dado da sua conta ou dos seus lançamentos é enviado ao Google.</>,
          <><strong>Banco Central do Brasil</strong> — o servidor consulta índices públicos (CDI e IPCA) para estimar rendimentos; nenhum dado pessoal é enviado nessa consulta.</>,
          <><strong>GitHub</strong> — é onde o arquivo do aplicativo Android fica guardado, mas quem busca esse arquivo é o servidor do site: ao tocar em “Verificar atualização do app” dentro do aplicativo ou em “Baixar o aplicativo (APK)” no navegador de um celular Android (Mais ações → Conta), seu aparelho fala só com este site (/baixar-apk) e nenhum dado seu — nem o endereço IP — é enviado ao GitHub nessa hora.</>,
        ]} />
        <p>
          Links externos (por exemplo, links sociais de um perfil ou o destino de
          um banner) levam a sites de terceiros, que têm as próprias políticas.
          Alguns fornecedores podem processar dados fora do Brasil; nesses casos o
          tratamento segue as regras de transferência internacional da LGPD
          (arts. 33 a 36) e as garantias contratuais do fornecedor.
        </p>
      </Section>

      <Section title="5. O que outros membros e visitantes veem">
        <Bullets items={[
          <>Cada conta enxerga <strong>somente os próprios dados financeiros</strong>. O administrador vê a lista de contas (nome, @, e-mail, plano, situação e quantidade de lançamentos), tickets, denúncias, estatísticas agregadas e o log de auditoria, para operar o site — ele não navega nos lançamentos financeiros das outras contas pelo painel.</>,
          <>Perfil <strong>privado</strong> (padrão) não aparece para outros membros. Perfil <strong>público</strong> mostra nome, @, bio, links sociais, plano, selo e seguidores — nunca e-mail de login. Valores financeiros só aparecem com os gastos públicos ligados (abaixo).</>,
          <>Os <strong>gastos públicos</strong> nascem desligados em cada conta. Se a pessoa marcar essa opção em Configurações da conta, o nome dela entra na página inicial e qualquer pessoa com o link vê o painel, lançamentos, caixinhas e ano em revista dela em modo somente leitura, com a opção de mascarar os valores (a máscara geral do administrador também pode escondê-los). Com a máscara ligada, o visitante também não recebe descrições dos lançamentos nem nomes de categorias, caixinhas e cartões — continuam visíveis apenas datas, tipo (receita/despesa), situação (pago/pendente), forma de pagamento e contagens. Desmarcar tira a conta da página inicial na hora.</>,
          <>A <strong>visão pública do site</strong> é a chave geral do administrador e nasce desligada: desligada, nenhum painel público aparece, mesmo de quem optou; ligada, aparecem só as contas que optaram.</>,
          <>As imagens de avisos e banners ficam em endereço interno com código aleatório longo: sem o código certo o acesso dá erro, outro site embutindo a imagem é bloqueado e buscadores não indexam essas imagens.</>,
          <>Avisos e banners publicados aparecem para os membros; conteúdo suspenso some para os membros sem ser excluído.</>,
          <>Se o administrador <strong>suspender uma conta</strong>, o motivo e o prazo (temporário ou permanente) ficam guardados e aparecem para a própria pessoa ao tentar entrar — para mais ninguém. Suspensão temporária termina sozinha no fim do prazo; reativar apaga o motivo e o prazo guardados.</>,
          <>Na <strong>divisão de conta</strong>, a outra pessoa vê seu nome, seu @, a descrição, o valor total, a parte dela, a data e a categoria do pedido — e você vê nome e @ dela — independentemente de o perfil ser público ou privado. Nenhum outro dado financeiro seu aparece para ela: nem saldo, nem outros lançamentos, nem e-mail.</>,
          <>No <strong>desafio a dois</strong>, a pessoa convidada pelo @ vê seu nome, seu @, o título e a meta do desafio; aceitando, os aportes registrados por cada lado ficam visíveis para os dois. Nenhum outro dado financeiro seu aparece para ela.</>,
          <>Em <strong>família/casal, grupos de divisão e objetivos a dois</strong>, participantes veem nome, @ e os registros compartilhados daquele espaço/grupo/objetivo (lançamentos do espaço, despesas e partes do grupo, acertos e contribuições). Comprovantes anexados são privados da sua conta: não têm link público e ninguém mais baixa.</>,
        ]} />
      </Section>

      <Section title="6. Por quanto tempo os dados ficam guardados">
        <Bullets items={[
          <><strong>Conta e dados financeiros:</strong> enquanto a conta existir — incluindo viagens, pedidos de divisão de conta, assinaturas dispensadas, lixeira (até 30 dias), modelos, regras, comprovantes, lembretes, espaços de família/casal, grupos de divisão, objetivos a dois, os registros dos recursos de metas (cofre do quase comprei, cápsulas do tempo, desafios a dois e seus aportes, itens do dia perfeito e a renda/horas do preço em horas de vida) os registros da Expansão Meryw (cartões e milhas, viagem, compras e preços, carro, contas da casa, desafios, metas de sonho, carteira e proventos, IR, MEI, clientes, recebíveis, recibos e humor) a data em que você concluiu ou pulou o tour guiado e as preferências da conta (layout do painel/resumo, filtros salvos, primeiros passos e alertas dispensados). Você pode excluir lançamentos e viagens (excluir a viagem só desvincula os lançamentos, não os apaga) e, ao excluir a conta, os dados dela são apagados em cascata (veja a seção 8).</>,
          <><strong>Sessões:</strong> expiram após 7 dias sem uso (renovam com o uso) e podem ser revogadas por você a qualquer momento. <strong>Aparelhos confiáveis:</strong> ficam reconhecidos até você esquecê-los em Segurança (ou excluir a conta); o cookie do aparelho dura até 400 dias e é renovado pelo uso.</>,
          <><strong>Desafios temporários</strong> (código de login, passkey, conexão do OneDrive): minutos, e são apagados ao expirar ou serem usados.</>,
          <><strong>Tentativas de login/registro:</strong> usadas nas janelas de bloqueio (15 minutos no login, 1 hora no registro) e limpas quando uma nova verificação da mesma chave acontece após 24 horas.</>,
          <><strong>Log de auditoria:</strong> mantém apenas os registros mais recentes (cerca de 1.000); os antigos são apagados automaticamente.</>,
          <><strong>Eventos de login, notificações, tickets, denúncias e registros de visualização:</strong> enquanto a conta existir, para histórico de segurança, suporte e contagem correta — e são apagados com a conta.</>,
          <><strong>Backups no OneDrive:</strong> os 12 arquivos mais recentes são mantidos; os mais antigos são apagados na limpeza automática. Um backup antigo pode conter os dados do site da época em que foi gerado (inclusive de contas depois excluídas), até sair da retenção.</>,
          <><strong>Imagens da biblioteca:</strong> enquanto o administrador não excluí-las (imagem em uso em aviso/banner não pode ser excluída); cópias fora da biblioteca e sem uso são removidas automaticamente após um período de carência.</>,
        ]} />
        <p>
          Depois do prazo ou da exclusão, os dados são apagados ou anonimizados,
          salvo o mínimo que precise ser mantido por obrigação legal ou para
          exercício regular de direitos, pelo tempo necessário.
        </p>
      </Section>

      <Section title="7. Seus direitos como titular">
        <p>Nos termos do art. 18 da LGPD, você pode pedir, a qualquer momento:</p>
        <Bullets items={[
          "confirmação de que seus dados são tratados e acesso a eles;",
          "correção de dados incompletos, inexatos ou desatualizados (muito disso você mesmo edita no painel);",
          "anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade com a LGPD;",
          "portabilidade dos dados a outro fornecedor, observados os segredos comercial e industrial — a exportação dos lançamentos já está disponível no painel;",
          "eliminação dos dados tratados com consentimento, quando aplicável;",
          "informação sobre com quem os dados foram compartilhados;",
          "informação sobre a possibilidade de não consentir e as consequências disso;",
          "revogação do consentimento, quando o tratamento se basear nele.",
        ]} />
        <p>
          Faça o pedido pelo canal da seção 1. Para proteger a conta, o
          administrador pode confirmar sua identidade antes de atender. Você
          também pode peticionar à Autoridade Nacional de Proteção de Dados
          (ANPD) e aos órgãos de defesa do consumidor.
        </p>
      </Section>

      <Section title="8. Excluir a conta e o que acontece depois">
        <p>
          Em Configurações da conta você pode <strong>excluir a própria conta</strong>,
          confirmando com a senha. A exclusão apaga em cascata lançamentos,
          categorias, orçamentos, caixinhas, cartões, viagens, assinaturas
          dispensadas, cofre do quase comprei, cápsulas do tempo, desafios a
          dois e seus aportes, itens do dia perfeito, renda e horas do preço
          em horas de vida, lixeira, modelos, regras, comprovantes, lembretes,
          espaços de família/casal seus, sua participação nos espaços e grupos
          de outras pessoas, objetivos a dois e suas contribuições, os
          registros da Expansão Meryw, sessões,
          aparelhos confiáveis, códigos, passkeys,
          notificações, metas, preferências, tickets, denúncias, seguidores, o
          registro de aceite, a data do tour guiado concluído/pulado e as
          preferências da conta (layout, filtros salvos, primeiros passos
          e alertas dispensados). Os pedidos de divisão de conta são apagados dos
          dois lados, mas o lançamento de uma divisão já aceita que ficou na
          conta da outra pessoa permanece lá (é um lançamento dela). Conteúdo compartilhado que precisa continuar
          existindo perde o vínculo com você (por exemplo, um aviso publicado
          fica sem autor) e o log de auditoria é anonimizado. O único
          administrador não pode excluir a conta sem deixar outro administrador.
        </p>
        <p>
          Arquivos que você mesmo exportou ou baixou, e backups antigos ainda
          dentro da retenção descrita na seção 6, não são apagados retroativamente
          pela exclusão da conta.
        </p>
      </Section>

      <Section title="9. Segurança">
        <p>
          As medidas incluem: senha guardada só como hash forte; sessão em cookie
          protegido (veja a Política de Cookies); proteção contra falsificação de
          requisições; limites de tentativas de login e registro; 2FA e passkey
          opcionais; lista de sessões e de aparelhos confiáveis com revogação; alerta de novo acesso só para aparelho desconhecido; log de
          auditoria; backup criptografado; e imagens externas copiadas para dentro
          do site com verificações de segurança. Nenhum sistema é 100% seguro: se
          houver incidente relevante com dados pessoais, o administrador adotará as
          providências da LGPD, incluindo comunicação à ANPD e aos titulares
          afetados quando exigido.
        </p>
        <p>
          Você também ajuda: use senha única e longa, ative o 2FA ou a passkey,
          guarde os códigos de recuperação fora do site e não compartilhe sua conta.
        </p>
      </Section>

      <Section title="10. Crianças e adolescentes">
        <p>
          O site é voltado a pessoas capazes de administrar as próprias finanças.
          Dados de crianças e adolescentes só devem ser tratados com o cuidado e,
          quando exigido, o consentimento específico e em destaque de pelo menos
          um dos pais ou responsável legal (art. 14 da LGPD). Se uma conta tiver
          sido criada sem isso, o responsável pode pedir a exclusão pelo canal da
          seção 1.
        </p>
      </Section>

      <Section title="11. Mudanças nesta política">
        <p>
          Esta política é revisada sempre que o site passar a coletar, usar ou
          compartilhar dados de um jeito novo — e conferida ao menos uma vez por
          dia em que houver mudança no site, para acompanhar o que for inserido.
          Cada alteração ganha nova versão e entra no resumo “O que mudou”, no topo
          desta página, com a data. Mudanças relevantes serão avisadas no próprio
          site (aviso aos membros ou notificação) e, quando a lei exigir novo
          consentimento, ele será pedido antes de o novo tratamento valer para você.
        </p>
      </Section>
    </>
  );
}

function CookiesText() {
  return (
    <>
      <Section title="1. O que são cookies e tecnologias parecidas">
        <p>
          Cookies são pequenos arquivos que o site guarda no seu navegador. Este
          site também usa o <strong>armazenamento local</strong> do navegador
          (localStorage) para preferências simples e para reconhecer o aparelho,
          e o <strong>armazenamento da aba</strong> (sessionStorage) para um
          registro temporário de atualização, que some ao fechar a aba. Esta política lista tudo
          o que é usado — se algo novo entrar, a lista e a versão são atualizadas
          e a mudança aparece no resumo “O que mudou”, no topo desta página.
        </p>
      </Section>

      <Section title="2. Cookies que o site usa (somente essenciais)">
        {/* No celular a tabela vira blocos empilhados (nome, uso,
            duração e tipo um embaixo do outro): rolar 34rem de tabela
            em 360px escondia metade sem nenhuma indicação. */}
        <div className="overflow-x-auto max-sm:overflow-visible">
          <table className="w-full border-collapse text-left text-sm max-sm:block sm:min-w-[34rem] [&_tbody]:max-sm:block [&_thead]:max-sm:hidden [&_tbody_tr]:max-sm:block [&_tbody_tr]:max-sm:border-b [&_tbody_tr]:max-sm:border-[var(--border)] [&_tbody_tr]:max-sm:py-3 [&_tbody_tr:last-child]:max-sm:border-b-0 [&_td]:align-top [&_td]:max-sm:block [&_td]:max-sm:py-0.5 [&_td]:sm:border-b [&_td]:sm:border-[var(--border)] [&_td]:sm:py-2.5 [&_td]:sm:pr-3">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--text)]">
                <th className="py-2 pr-3 font-black">Nome</th>
                <th className="py-2 pr-3 font-black">Para quê</th>
                <th className="py-2 pr-3 font-black">Duração</th>
                <th className="py-2 font-black">Tipo</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="num font-bold text-[var(--text)]">pf_session</td>
                <td>Manter você logado com segurança. É <strong>httpOnly</strong>: o código da página não consegue ler o token, o que protege contra roubo de sessão.</td>
                <td><span className="font-bold text-[var(--text)] sm:hidden">Duração: </span>7 dias, renovado pelo uso</td>
                <td><span className="font-bold text-[var(--text)] sm:hidden">Tipo: </span>Essencial, próprio</td>
              </tr>
              <tr>
                <td className="num font-bold text-[var(--text)]">pf_device</td>
                <td>Reconhecer este celular/PC/navegador como aparelho já conhecido, para o alerta de novo acesso não repetir a cada entrada. Guarda um identificador aleatório (no servidor fica só o hash dele); <strong>não</strong> é senha e não entra sozinho na conta. É <strong>httpOnly</strong>.</td>
                <td><span className="font-bold text-[var(--text)] sm:hidden">Duração: </span>Até 400 dias, renovado pelo uso; fica mesmo ao sair da conta</td>
                <td><span className="font-bold text-[var(--text)] sm:hidden">Tipo: </span>Essencial, próprio</td>
              </tr>
              <tr>
                <td className="num font-bold text-[var(--text)]">pf_csrf</td>
                <td>Proteger contra falsificação de requisições (CSRF): a página repete esse valor em um cabeçalho e o servidor confere se bate.</td>
                <td><span className="font-bold text-[var(--text)] sm:hidden">Duração: </span>7 dias, renovado pelo uso</td>
                <td><span className="font-bold text-[var(--text)] sm:hidden">Tipo: </span>Essencial, próprio</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Os cookies de sessão são criados somente ao entrar ou criar a conta,
          valem só para este site, usam <strong>SameSite=Lax</strong> e, em produção,
          <strong> Secure</strong> (só via HTTPS). Ao sair da conta, os de sessão são
          apagados; o <strong>pf_device</strong> fica, justamente para reconhecer o
          mesmo aparelho na próxima entrada (apague os dados do site no navegador
          ou esqueça o aparelho em Segurança para removê-lo). Sem os essenciais,
          não é possível manter o login nem o reconhecimento do aparelho — por
          isso não dependem de consentimento para publicidade ou medição.
        </p>
      </Section>

      <Section title="3. Armazenamento local (preferências no seu aparelho)">
        <Bullets items={[
          <><span className="num font-bold text-[var(--text)]">pf-hide-values</span> — lembra se você ligou o “olho de privacidade” que esconde os valores da tela.</>,
          <><span className="num font-bold text-[var(--text)]">pf-device-id</span> — cópia do identificador do aparelho confiável (o mesmo do cookie pf_device), para o reconhecimento sobreviver se um dos dois for limpo. Não é senha.</>,
          <><span className="num font-bold text-[var(--text)]">pf-auth-event</span> — aviso interno entre abas do mesmo navegador de que houve login ou saída em outra aba (só o tipo do evento e o horário, sem nenhum dado da conta), para a aba antiga limpar o cache e não seguir mostrando dados da conta anterior.</>,
          <><span className="num font-bold text-[var(--text)]">pf-appearance</span> — tema e acessibilidade escolhidos neste aparelho: tema automático, claro ou escuro, tamanho do texto, contraste alto e reduzir movimento. Vale para o aparelho, com ou sem login.</>,
          <><span className="num font-bold text-[var(--text)]">pf-phase2-*</span> — escolhas do painel separadas por conta (o nome da chave traz o número da conta, ou “publico” para visitante): <span className="num font-bold text-[var(--text)]">layout-painel</span> e <span className="num font-bold text-[var(--text)]">layout-resumo</span> (ordem e blocos ocultos do painel personalizável e do resumo), <span className="num font-bold text-[var(--text)]">filtros</span> (filtros salvos do extrato: nome que você deu, busca, tipo, situação, categoria, ordenação e agrupamento), <span className="num font-bold text-[var(--text)]">onboarding-escondido</span> (primeiros passos dispensados) e <span className="num font-bold text-[var(--text)]">alertas-dispensados</span> (alertas do painel já dispensados) são cópia local das preferências registradas na sua conta, no servidor — o registro que vale é o da conta, para as escolhas acompanharem você em aparelho novo ou navegação anônima e não vazarem entre contas (ver a Política de Privacidade). <span className="num font-bold text-[var(--text)]">prefs-pendentes</span> guarda uma dessas escolhas só até o servidor confirmar o registro na conta. Já <span className="num font-bold text-[var(--text)]">foco</span> (modo foco ligado ou desligado) fica só neste aparelho, e <span className="num font-bold text-[var(--text)]">tour-visto</span> é a cópia local de que o tour já foi concluído/pulado (o registro que vale também fica na conta).</>,
          <><span className="num font-bold text-[var(--text)]">pf-update-reload</span> — registro temporário da aba (sessionStorage, não é cookie): guarda os nomes dos arquivos da versão nova do site para recarregar uma única vez por versão e evitar loop de atualização. É apagado quando não há versão nova e some ao fechar a aba.</>,
          <><span className="num font-bold text-[var(--text)]">pf-alerts-dismissed</span> — chave antiga dos alertas dispensados, sem separação por conta: não é mais usada. Na primeira conta que entrar neste aparelho, a lista migra para as preferências dessa conta e a chave é apagada, para nenhuma outra conta herdar as dispensas.</>,
          <><span className="num font-bold text-[var(--text)]">painel-financeiro-token</span> — resíduo de versões antigas do site: se existir, é usado uma única vez para migrar sua sessão para o cookie protegido e depois é apagado do navegador.</>,
        ]} />
        <p>
          As preferências que são só do aparelho (olho de privacidade, tema e
          acessibilidade e modo foco) podem ser apagadas limpando os dados do
          site no navegador. Layout, filtros salvos, primeiros passos, alertas
          dispensados e o tour têm o registro que vale na sua conta: as cópias
          locais podem ser apagadas do navegador sem apagar o registro da
          conta, justamente para as escolhas acompanharem você em outro
          aparelho.
        </p>
      </Section>

      <Section title="4. O que o site não usa">
        <p>
          <strong>Não há</strong> cookies de publicidade, remarketing, redes sociais,
          medição de audiência (analytics) ou rastreamento entre sites instalados
          por este site, e nenhum dado de navegação é vendido ou usado para montar
          perfil de consumo. As estatísticas que o administrador vê são contagens
          internas do próprio banco (contas, logins, lançamentos), sem ferramenta
          externa de medição.
        </p>
        <p>
          Atenção a dois pontos honestos: as <strong>fontes</strong> do site são
          carregadas do Google Fonts, e essa requisição entrega dados técnicos
          (como IP e navegador) ao Google, que pode usar cookies próprios conforme
          a política dele; e <strong>links externos</strong> (perfil social, banner)
          levam a sites que podem usar os cookies deles. Imagens de avisos e
          banners, ao contrário, são copiadas para dentro do site justamente para
          o seu navegador não falar com o site de origem.
        </p>
      </Section>

      <Section title="5. Como controlar cookies e preferências">
        <Bullets items={[
          <>Sair da conta apaga os cookies de sessão deste site (o pf_device fica, para reconhecer o aparelho na volta).</>,
          <>Em Configurações da conta → Segurança você vê os aparelhos confiáveis, renomeia e esquece qualquer um — esquecer encerra as sessões dele e o próximo login dele volta a gerar alerta.</>,
          <>Nas configurações do navegador você pode bloquear ou apagar cookies e dados de sites; bloquear os essenciais impede manter o login.</>,
          <>Apagar os dados do site no navegador remove as preferências só do aparelho (olho de privacidade, tema e acessibilidade e modo foco voltam ao padrão) e as cópias locais das preferências da conta — layout, filtros salvos, primeiros passos, alertas dispensados e tour continuam registrados na conta e voltam no próximo login.</>,
          <>No aplicativo Android, os cookies são os do próprio app; limpar os dados do app ou desinstalá-lo os remove (seus dados financeiros ficam no servidor, não no aparelho).</>,
        ]} />
      </Section>

      <Section title="6. Mudanças nesta política">
        <p>
          Se um cookie ou preferência nova for criada, ou algum deixar de ser
          usado, esta página é atualizada com nova versão e a mudança entra no
          resumo “O que mudou”, no topo. Se algum dia entrar cookie que não seja
          essencial, ele só será ativado com o seu consentimento prévio, com opção
          real de recusar sem perder o acesso ao essencial do site.
        </p>
      </Section>
    </>
  );
}

export function LegalPage({ kind }: { kind: LegalPageKind }) {
  const isPrivacy = kind === "privacidade";
  const title = isPrivacy ? "Política de Privacidade" : "Política de Cookies";
  const version = isPrivacy ? PRIVACY_POLICY_VERSION : COOKIES_POLICY_VERSION;
  const effectiveDate = isPrivacy
    ? PRIVACY_EFFECTIVE_DATE : COOKIES_EFFECTIVE_DATE;
  const Icon = isPrivacy ? ShieldCheck : Cookie;
  useEffect(() => {
    document.title = `${title} · Meryw`;
  }, [title]);
  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-12">
        <a href="/" className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-extrabold">
          <ArrowLeft size={16} aria-hidden /> Voltar ao painel
        </a>

        <section className="hero-panel mt-5 overflow-hidden rounded-[calc(var(--radius)+8px)] px-5 py-6 shadow-lg sm:px-6 sm:py-7">
          <BrandName size={44} />
          {/* flex (não inline-flex): a marca acima também é inline e
              os dois disputavam a mesma linha. Ícone alinhado à
              primeira linha quando o título quebra no celular. */}
          <h1 className="mt-3 flex items-start gap-2.5 text-3xl font-black leading-tight tracking-tight">
            <Icon size={30} aria-hidden className="mt-[3px] shrink-0" />
            <span className="min-w-0">{title}</span>
          </h1>
          <p className="mt-2 text-sm leading-relaxed opacity-90">
            Versão {version} · vigente desde {effectiveDate}.{" "}
            {isPrivacy
              ? "Como seus dados são coletados, usados, compartilhados e protegidos, conforme a LGPD."
              : "Quais cookies e preferências o site usa — somente o essencial para funcionar."}
          </p>
        </section>

        <ChangeSummary />

        <article className="card mt-5 p-5 sm:p-7" aria-label={`${title} — texto completo`}>
          {isPrivacy ? <PrivacyText /> : <CookiesText />}
        </article>

        <LegalFooter className="mt-6 sm:mt-8" />
      </main>
    </div>
  );
}
