# Meryw — app Android (APK)

APK instalável **fora da Play Store**, sem conta de desenvolvedor e sem custo.
É uma casca leve (Capacitor) que abre o site publicado
<https://painel-financeiro-ebon-five.vercel.app/> em tela cheia, com o mesmo
login, 2FA, passkey e dados do site.

## Como atualizar

- **Conteúdo e funções do painel:** atualizam sozinhos. O app carrega o site,
  então tudo que é publicado no GitHub e sobe para a Vercel aparece no celular
  na próxima abertura, sem reinstalar nada.
- **A casca do app** (ícone, nome, permissões): só muda com um APK novo.
  O workflow `.github/workflows/build-apk.yml` compila o APK gratuitamente no
  GitHub Actions ao rodar manualmente (aba *Actions → Compilar APK Android →
  Run workflow*, o que também publica uma *release* com o arquivo) ou quando
  algo em `android-app/` muda na `main` (aí o APK fica como *artifact* da
  execução).

## Instalar no celular

1. Baixe o `meryw.apk` (release do GitHub ou arquivo recebido).
2. Abra o arquivo no Android.
3. Quando o sistema pedir, permita **instalar aplicativos desta fonte**
   (é o aviso normal para APK fora da Play Store).
4. Confirme a instalação e abra o **Meryw**.
5. Faça login normalmente. Se já usava o site no navegador do celular, é um
   login novo dentro do app (o cookie de sessão é do app).

Para atualizar a casca depois, basta instalar o APK novo por cima — os dados
continuam no servidor, nada se perde.

## Limitações honestas

- **Precisa de internet:** o conteúdo vem do site; sem conexão, o app mostra
  uma tela de aviso com botão para tentar de novo. Não há modo offline com os
  dados (o site também não guarda os lançamentos no aparelho).
- **Assinatura estável:** o APK é assinado com uma chave própria guardada
  nos secrets do GitHub Actions (`MERYW_KEYSTORE_BASE64`,
  `MERYW_KEYSTORE_PASSWORD`, `MERYW_KEY_ALIAS`, `MERYW_KEY_PASSWORD`) —
  nunca no repositório. O `versionCode` é o número da execução do workflow
  (o mesmo da release `apk-N`) e o `versionName` é `1.N`, então cada APK
  novo instala por cima do anterior. O Android pode mostrar avisos do
  Play Protect; é esperado fora da Play Store. Exceção única: quem tinha
  um APK antigo, assinado com chave de depuração descartável (anterior à
  assinatura estável), precisa desinstalar esse uma vez antes de instalar
  o primeiro APK novo — os dados ficam no servidor, é só entrar de novo.
  Sem os secrets configurados, o workflow falha de propósito em vez de
  gerar um APK com chave descartável.
- **Verificar atualização:** dentro do app (e no site), em *Mais ações →
  Verificar atualização do app*, dá para consultar manualmente a última
  release e baixar o APK novo quando houver. A consulta só acontece ao
  tocar no botão.
- **Passkey:** é amarrada ao domínio do site; dentro do app, o login com
  passkey depende do suporte da WebView do aparelho. Senha + 2FA funcionam
  sempre.
- **Notificações:** não há notificações push (o painel não envia alertas para
  o celular; o alerta de novo acesso aparece dentro do painel).
- **Permissões:** só internet. Sem rastreadores, sem analytics, sem acesso a
  arquivos, câmera ou localização.

## Estrutura

- `capacitor.config.json` — nome, identificador (`com.switzg.painelfinanceiro`)
  e o endereço do site carregado (`server.url`).
- `www/index.html` — tela de reserva (sem conexão).
- `android/` — projeto Android gerado pelo Capacitor (ícone e splash
  navy + âmbar do painel).
- `package.json` — dependências do Capacitor (só a casca; o site continua na
  raiz do repositório e não é afetado).
