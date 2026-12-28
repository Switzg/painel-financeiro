/* Versões vigentes dos documentos legais exibidos no site.
 *
 * Ao alterar a Política de Privacidade ou a Política de Cookies,
 * atualize a versão e a data abaixo e acrescente um item em
 * LEGAL_CHANGELOG (mais recente primeiro). O cadastro envia as
 * versões que a pessoa aceitou e o servidor só aceita as versões
 * vigentes daqui — assim o registro no banco prova exatamente qual
 * texto foi apresentado. Este arquivo é puro (sem dependências)
 * para poder ser importado tanto pelo servidor quanto pela página. */

export const PRIVACY_POLICY_VERSION = "1.24";
export const COOKIES_POLICY_VERSION = "1.6";
export const LEGAL_EFFECTIVE_DATE = "28 de dezembro de 2026";
export const PRIVACY_EFFECTIVE_DATE = LEGAL_EFFECTIVE_DATE;
/* Cookies v1.6 entrou em 28/12/2026 (layout, filtros salvos,
   primeiros passos e alertas dispensados passaram para a conta,
   com cópia local): data própria. */
export const COOKIES_EFFECTIVE_DATE = "28 de dezembro de 2026";

export type LegalChange = {
  date: string;
  privacyVersion: string;
  cookiesVersion: string;
  summary: string[];
};

/* Resumo público das alterações ("O que mudou"), mais recente
   primeiro. Cada revisão diária que mudar o tratamento de dados
   deve ganhar uma entrada aqui, mesmo que pequena. */
export const LEGAL_CHANGELOG: LegalChange[] = [
  {
    date: "28 de dezembro de 2026",
    privacyVersion: "1.24",
    cookiesVersion: "1.6",
    summary: [
      "Preferências da conta: a ordem e os blocos ocultos do painel personalizável e do resumo, os filtros salvos do extrato (nome, busca, tipo, situação, categoria, ordenação e agrupamento), o registro de que você dispensou os primeiros passos e quais alertas do painel você já dispensou agora ficam registrados na sua conta, para valerem em aparelho novo ou navegação anônima e não vazarem entre contas no mesmo aparelho. Antes ficavam só no aparelho — e os alertas dispensados nem eram separados por conta. Quem já tinha essas escolhas neste aparelho tem cada uma migrada para a conta no próximo login, sem refazer nada; a lista antiga de alertas dispensados, que não separava por conta, migra para a primeira conta que entrar neste aparelho e a chave antiga é apagada. As preferências ficam enquanto a conta existir, entram no backup completo do administrador e são apagadas junto com a conta.",
      "Tema e acessibilidade, olho de privacidade e modo foco continuam só no aparelho, porque fazem sentido por tela. A Política de Cookies subiu para a versão 1.6 só para refletir isso: as chaves pf-phase2-* no aparelho passaram a ser cópia local dessas preferências da conta (mais o modo foco e a cópia do tour, que continuam locais), e a chave antiga pf-alerts-dismissed deixou de ser usada. Nenhum cookie novo.",
    ],
  },
  {
    date: "28 de dezembro de 2026",
    privacyVersion: "1.23",
    cookiesVersion: "1.5",
    summary: [
      "Tour guiado: concluir ou pular o tour agora fica registrado na sua conta (só a data), para ele não reaparecer a cada login em aparelho novo ou navegação anônima. Antes esse registro ficava só no aparelho. Quem já tinha visto/pulado o tour neste aparelho tem o registro migrado para a conta no próximo login, sem o tour aparecer de novo. O registro fica enquanto a conta existir, entra no backup completo do administrador e é apagado junto com a conta. Rever o tour pelas ações rápidas continua possível e não muda a data guardada.",
      "A Política de Cookies subiu para a versão 1.5 só para refletir isso: o tour-visto no aparelho passou a ser uma cópia local desse registro da conta; as demais preferências locais continuam só no aparelho, sem envio ao servidor. Nenhum cookie novo.",
    ],
  },
  {
    date: "28 de dezembro de 2026",
    privacyVersion: "1.22",
    cookiesVersion: "1.4",
    summary: [
      "Revisão diária de 28/12/2026: as seções de prazo de guarda e de exclusão da conta passaram a citar nominalmente os registros da Expansão Meryw — eles ficam guardados enquanto a conta existir, entram no backup completo do administrador e são apagados junto com a conta, como já acontecia no código. Nenhuma coleta nova: é só o texto completo alcançando o que a Expansão já guardava desde hoje.",
      "A Política de Cookies não mudou (segue na versão 1.4): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "28 de dezembro de 2026",
    privacyVersion: "1.21",
    cookiesVersion: "1.4",
    summary: [
      "Expansão Meryw: a conta passou a guardar os registros que você criar nela — cartões em comparação e milhas/pontos, cofrinho de viagem e contribuições anotadas, lista de compras e preços anotados, abastecimentos e manutenção do carro, contas da casa e quem divide, desafios, arredondamentos e metas de sonho, fotos do patrimônio, carteira manual de investimentos e proventos, documentos e deduções do IR, perfil/faturamento MEI, clientes, recebíveis e recibos emitidos, e gastos anotados com humor e teto por humor. Tudo fica só na sua conta; contribuir, aplicar arredondamento e emitir recibo são registros de organização e não movimentam dinheiro de verdade.",
      "Calculadoras (juros compostos, SAC/Price, poder de compra, renda passiva e comparação de IR), gasto por dia da semana/hora, detector de impulsos, linha do tempo, inflação pessoal pela sua cesta de preços e retrospectiva anual são cálculos sobre dados que você já tem; a retrospectiva só sai do painel se você copiar, baixar ou compartilhar. A lista de recursos por plano passou a incluir a Expansão Meryw. A Política de Cookies não mudou: nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "27 de dezembro de 2026",
    privacyVersion: "1.20",
    cookiesVersion: "1.4",
    summary: [
      "Revisão diária de 27/12/2026: a Política de Cookies passou a listar armazenamentos que já existiam no seu aparelho desde 26/12 e faltavam no texto — pf-appearance (tema automático/claro/escuro, tamanho do texto, contraste alto e reduzir movimento) e as chaves pf-phase2-*, separadas por conta (ordem e blocos ocultos do painel personalizável e do resumo, filtros salvos do extrato, primeiros passos dispensados, modo foco e tour já visto). Tudo fica só no seu aparelho e nada disso é enviado ao servidor.",
      "Também entrou na lista o pf-update-reload, um registro temporário da aba (sessionStorage) com os nomes dos arquivos da versão nova do site, para recarregar uma única vez por versão e evitar loop de atualização; some ao fechar a aba. Nenhuma coleta nova surgiu: é só o texto alcançando o que o site já guardava no aparelho. A Política de Privacidade ganhou a mesma menção curta.",
    ],
  },
  {
    date: "26 de dezembro de 2026",
    privacyVersion: "1.19",
    cookiesVersion: "1.3",
    summary: [
      "Organização avançada: lixeira guarda foto do lançamento excluído por 30 dias para restaurar; modelos e regras automáticas guardam o padrão que você criar; comprovantes (foto ou PDF) ficam só na sua conta, sem link público, e só você baixa depois de entrar; lembretes guardam título, data e repetição.",
      "Família/casal, grupos de divisão e objetivos a dois: quem participa vê nome, @, lançamentos do espaço/grupo, partes, acertos e contribuições dos participantes — sem misturar com o painel pessoal de ninguém. Histórico de atividades mostra entradas e ações relevantes da sua conta; assistente de perguntas, status, novidades e ajuda respondem só com dados da sua conta e do serviço, sem enviar nada para fora.",
      "A lista de recursos por plano passou a incluir organização avançada. A Política de Cookies não mudou: nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "26 de dezembro de 2026",
    privacyVersion: "1.18",
    cookiesVersion: "1.3",
    summary: [
      "Central financeira: resumo semanal/mensal, previsão de saldo, comparador de meses, mapa do dinheiro, orçamento inteligente, metas com marcos, radar de assinaturas, alertas proativos e simuladores avançados são cálculos e visualizações sobre lançamentos, categorias, orçamentos, metas, caixinhas, faturas e recorrências que você já tem. Aplicar um orçamento sugerido grava o teto da categoria, como já acontecia ao definir orçamento manualmente; dispensar uma assinatura no radar guarda a dispensa, como já acontecia. Nenhum dado novo é coletado e os cálculos dos simuladores acontecem no seu aparelho.",
      "A lista de recursos configuráveis por plano passou a incluir a central financeira, e os nomes de radar de assinaturas e simuladores avançados foram atualizados. A Política de Cookies não mudou: nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "26 de dezembro de 2026",
    privacyVersion: "1.17",
    cookiesVersion: "1.3",
    summary: [
      "Caixinha no Pix e na fatura, agora completa: a pergunta é obrigatória (sem resposta pré-marcada), dá para informar só uma parte do valor que saiu da caixinha e um Pix recebido também pode ser destinado a uma caixinha — fica guardado qual caixinha e quanto mexeu nela, para ajustar o saldo dela sem duplicar no saldo total. Nenhum dado novo além dessa escolha que você informa.",
      "A Política de Cookies não mudou (segue na versão 1.3): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "26 de dezembro de 2026",
    privacyVersion: "1.16",
    cookiesVersion: "1.3",
    summary: [
      "Origem em caixinha: ao lançar uma despesa paga no Pix ou registrar o pagamento de uma fatura, o site pergunta se o dinheiro saiu de alguma caixinha e, se você escolher uma, guarda essa origem junto do lançamento/pagamento para abater o saldo dela (sem duplicar a saída no saldo total). Desfazer o pagamento da fatura devolve o valor à caixinha. Nenhum dado novo além dessa origem que você informa.",
      "A Política de Cookies não mudou (segue na versão 1.3): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "24 de dezembro de 2026",
    privacyVersion: "1.15",
    cookiesVersion: "1.3",
    summary: [
      "Revisão diária de 24/12/2026: o corpo da Política de Privacidade passou a listar, nas seções do que é coletado, do que outros membros veem, do prazo de guarda e da exclusão da conta, os dados dos recursos novos que já estavam descritos neste resumo — cofre do quase comprei, cápsula do tempo, desafio a dois, dia perfeito e preço em horas de vida (renda mensal e horas de trabalho informadas). Nenhuma coleta nova: é só o texto completo alcançando o que os recursos já guardavam.",
      "A lista de recursos configuráveis por plano ficou completa também com orçamentos por categoria, metas e conquistas, calendário financeiro, parcelamentos abertos e perfil público de membro. Nenhuma coleta nova.",
      "A Política de Cookies não mudou (segue na versão 1.3): nenhum cookie ou armazenamento novo no seu aparelho. Só a data de vigência dela foi corrigida para 23 de dezembro de 2026, dia em que a versão 1.3 entrou.",
    ],
  },
  {
    date: "24 de dezembro de 2026",
    privacyVersion: "1.14",
    cookiesVersion: "1.3",
    summary: [
      "Preço em horas de vida: se você informar sua renda mensal e quantas horas trabalha por mês, esses dois valores ficam guardados na sua conta para converter preços e compras em horas de trabalho. Sem informar, o cálculo sugere a renda pelo seu último salário ou pela média das receitas — só cálculo sobre lançamentos que você já tem. Árvore do patrimônio é só uma visualização do saldo e das caixinhas, sem coleta nova.",
      "A Política de Cookies não mudou (segue na versão 1.3): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "23 de dezembro de 2026",
    privacyVersion: "1.13",
    cookiesVersion: "1.3",
    summary: [
      "Novos recursos guardam dados novos na sua conta: cofre do quase comprei (o que você desistiu de comprar e quanto custava), cápsula do tempo (sua previsão e a nota, escondidas até a data de revelar), desafio a dois (convite pelo @ — a outra pessoa vê seu nome, @, título e meta; aportes de cada lado ficam visíveis para os dois) e dia perfeito (itens e custos do seu dia ideal). Termômetro de liberdade, previsão de fatura, mapa de vazamentos e modo salário são só cálculos sobre os lançamentos que você já tem, sem coleta nova.",
      "Cupom de 100%: ao ativar um plano com cupom de 100%, fica registrado o resgate na sua conta (qual cupom, qual plano e quando), porque cada conta só pode resgatar o mesmo cupom uma vez. Cupom de 100% agora precisa estar vinculado a um plano específico pelo administrador.",
      "Dividir conta sem spam: para evitar enxurrada de pedidos e notificações entre as mesmas duas contas, o site conta os pedidos de divisão recentes entre o par (últimas 24 horas) e limita novos pedidos/cancelamentos repetidos nesse período. É só uma contagem a partir dos pedidos que já existem; nenhum dado novo é coletado.",
      "Máscara dos gastos públicos mais forte: com os valores mascarados, o visitante também não recebe descrições dos lançamentos, nomes de categorias, caixinhas e cartões nem percentuais de progresso — continuam visíveis apenas datas, tipo (receita/despesa), situação (pago/pendente), forma de pagamento e contagens.",
      "A Política de Cookies subiu para a versão 1.3 por um item novo no armazenamento local, pf-auth-event: um aviso interno entre abas do mesmo navegador (só tipo do evento e horário, sem dado da conta) para a aba antiga limpar o cache quando você entra ou sai em outra aba. Nenhum cookie novo.",
    ],
  },
  {
    date: "23 de dezembro de 2026",
    privacyVersion: "1.13",
    cookiesVersion: "1.2",
    summary: [
      "Suspensão de conta com motivo e prazo: se o administrador suspender uma conta, ficam guardados o motivo informado, a data da suspensão e o prazo (temporário, em dias, ou permanente). O motivo e o prazo aparecem para a própria pessoa ao tentar entrar; suspensão temporária termina sozinha no fim do prazo e reativar apaga motivo e prazo guardados.",
      "Pagar fatura do cartão: ao registrar o pagamento de uma fatura, ficam guardados o valor, a data e a conta de origem que você informar (forma e nome da conta). É só um registro interno para zerar a fatura e mostrar a do mês seguinte — o site não movimenta dinheiro nem acessa sua conta bancária.",
      "Dividir conta pelo @: ao dividir uma conta, a outra pessoa recebe uma notificação e vê seu nome, seu @, a descrição, o valor total, a parte dela, a data e a categoria informados — mesmo com o perfil privado. Se ela aceitar, nasce um lançamento de despesa para cada lado; se recusar ou você cancelar, nenhum lançamento é criado e você é avisado do desfecho. Excluir uma das contas apaga os pedidos de divisão dos dois lados, mas o lançamento já criado na conta de quem ficou permanece.",
      "Importar por foto ou extrato: a leitura da foto (OCR) e do arquivo de extrato acontece no seu próprio aparelho. A foto e o arquivo não são enviados ao servidor; só os lançamentos que você revisar e confirmar na prévia são gravados na sua conta.",
      "Planos e recursos: cada plano libera um conjunto de recursos (exportação, relatórios, caixinhas, faturas, gastos públicos, dividir conta, assinaturas detectadas, simulador, modo viagem e importações), configurável pelo administrador. Campo único de código: licença ativa o plano; cupom de 100% ativa o plano por 30 dias e consome um uso; cupom abaixo de 100% só confere o desconto, sem consumir uso. Viagens (nome, destino, orçamento e datas), lançamentos vinculados a uma viagem e assinaturas recorrentes detectadas/dispensadas passam a fazer parte dos seus dados financeiros guardados.",
      "A Política de Cookies não mudou (segue na versão 1.2): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.8",
    cookiesVersion: "1.2",
    summary: [
      "Imagens protegidas: as imagens de banners, avisos e da biblioteca ficam guardadas só dentro do site, em endereço com código aleatório longo que não dá para adivinhar — sem o código certo o acesso dá erro, outro site embutindo a imagem é bloqueado e nenhum arquivo de imagem fica em endereço público comum do site.",
      "Biblioteca de imagens do administrador: imagens enviadas do aparelho dele (ou copiadas de link) ficam guardadas no próprio site, com nome e uso (banner, aviso ou geral), para escolher ao criar banners e avisos sem depender de hospedagem externa. Só o administrador envia, organiza e exclui; imagem em uso não pode ser excluída.",
      "A Política de Cookies não mudou (segue na versão 1.2): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.6",
    cookiesVersion: "1.2",
    summary: [
      "Gastos públicos por escolha da própria conta: em Configurações da conta, cada pessoa pode marcar se quer deixar os próprios gastos públicos. Quem marca entra na página inicial (nome, @ e bio) e qualquer pessoa com o link vê o painel dela somente leitura, com a opção de mascarar os valores; quem não marca continua privado e não aparece. A chave geral do administrador continua valendo: desligada, nenhum painel público aparece. Desmarcar tira a conta da página inicial na hora.",
      "A Política de Cookies não mudou (segue na versão 1.2): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.5",
    cookiesVersion: "1.2",
    summary: [
      "Baixar e atualizar o aplicativo Android agora acontece pelo próprio site (/baixar-apk): quem busca o arquivo é o servidor, então seu aparelho não fala mais com o GitHub nessa hora e nenhum dado seu (nem o endereço IP) é enviado para lá. A verificação de atualização dentro do aplicativo também passou a perguntar a versão mais recente ao próprio site.",
      "A Política de Cookies não mudou (segue na versão 1.2): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.4",
    cookiesVersion: "1.2",
    summary: [
      "Aparelhos confiáveis: cada celular, PC e navegador que entra na conta ganha um identificador aleatório persistente (cookie essencial pf_device, com cópia no armazenamento local), guardado no servidor só como hash, com nome aproximado do aparelho e primeiro/último acesso. Entrar de aparelho conhecido não gera mais alerta de novo acesso; aparelho desconhecido gera o alerta uma vez e fica reconhecido. Você vê, renomeia e esquece aparelhos em Configurações da conta → Segurança; esquecer encerra as sessões dele. O identificador não é senha nem entra sozinho na conta.",
      "A Política de Cookies subiu para a versão 1.2 por causa do cookie essencial pf_device e da cópia pf-device-id no armazenamento local.",
    ],
  },
  {
    date: "21 de dezembro de 2026",
    privacyVersion: "1.3",
    cookiesVersion: "1.1",
    summary: [
      "O backup criptografado no OneDrive do administrador passou a ser completo: além das finanças dele, o arquivo (que só abre com a senha de backup) guarda todas as contas e o conteúdo do site — dados financeiros de todas as contas, tickets, avisos, banners, imagens, planos/licenças e registros de segurança, incluindo hash de senha e segredo de 2FA ativo, para uma restauração recuperar o site inteiro. Sessões ativas, desafios temporários, tentativas de login e o token do OneDrive continuam fora do arquivo, e esse token agora fica criptografado também no banco de dados.",
      "A Política de Cookies não mudou (segue na versão 1.1): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.2",
    cookiesVersion: "1.1",
    summary: [
      "Nova verificação manual de atualização do aplicativo Android (Mais ações → Conta → Verificar atualização do app): ao tocar nela, seu aparelho consulta a versão mais recente publicada no GitHub, sem enviar dado nenhum da sua conta; o GitHub pode registrar dados técnicos dessa requisição (como endereço IP e navegador), e o mesmo vale se você baixar o APK por lá, conforme a política do GitHub.",
      "A Política de Cookies não mudou (segue na versão 1.1): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.1",
    cookiesVersion: "1.1",
    summary: [
      "O site mudou de nome e de identidade visual: Painel Financeiro agora é Meryw (logo nova no site e no aplicativo).",
      "Nenhum dado novo passou a ser coletado e nenhum cookie novo foi criado com a mudança de nome; os textos foram apenas atualizados para o novo nome.",
    ],
  },
  {
    date: "22 de dezembro de 2026",
    privacyVersion: "1.0",
    cookiesVersion: "1.0",
    summary: [
      "Publicação inicial da Política de Privacidade e da Política de Cookies.",
      "O cadastro passou a pedir aceite explícito dos dois documentos, com data e versões registradas na conta.",
      "Os links para os dois documentos ficaram visíveis no rodapé do site, com ou sem login.",
    ],
  },
];
