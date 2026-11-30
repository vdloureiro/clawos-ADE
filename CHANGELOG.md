# Changelog

## 0.20.0

- **Rotinas agendadas**: trabalhos que rodam sozinhos num horário recorrente (todo dia, dias da semana escolhidos ou a cada N horas). Na hora marcada, o pedido vai para o gerente do projeto, e o resultado de cada execução chega em Decisões como um relato curto, para você marcar como lido. Tela "Rotinas" na barra lateral para criar, pausar, rodar na hora e ver o histórico.
- **Horário perdido**: se o Clawos estava fechado na hora, a rotina roda sozinha quando o atraso é de até 1 hora; acima disso, aparece em Decisões com as opções de rodar agora ou pular.
- **O maestro agenda**: peça "todo dia às 8h, verifique os erros e corrija o que achar" e ele propõe a rotina; você aprova com um clique. Ele também lista, pausa, altera e roda rotinas.
- **Abrir ao ligar o computador**: ligado por padrão (as rotinas só rodam com o Clawos aberto); a opção fica em Configurações → Inicialização.
- **Modo voz do maestro**: na tela do maestro, alterne entre "Texto" e "Voz". Você fala e ele responde em voz alta, de mãos livres: o Clawos percebe quando você começou e parou de falar, e falar por cima interrompe a resposta. A transcrição é local e a voz é a do macOS, então nada do áudio sai do computador. Enquanto o modo voz está ligado, o maestro responde curto e usa um modelo mais rápido.
- **Esfera de partículas**: a tela do modo voz mostra uma esfera de pontos de luz que respira parada, se contrai quando você fala, acelera com os anéis quando ele pensa e pulsa no ritmo da voz dele.

## 0.19.0

- **Projeto novo a partir de uma frase**: diga ao maestro o que você quer ("o site da padaria, em HTML, precisa testar no navegador") e ele propõe o projeto inteiro de uma vez: nome, conexões, subdomínio e e-mail (com a hospedagem conectada) e o primeiro pedido para o gerente. Você aprova a proposta com um clique em Decisões; o Clawos cria a pasta, liga as conexões, cria o subdomínio e o e-mail e entrega o pedido ao gerente.

## 0.18.0

- **Revisor antes da entrega**: quando o gerente de um projeto diz que terminou, um agente Revisor confere a entrega contra a definição de pronto (vê o que mudou, roda o que for preciso) antes de ela chegar em você. Se faltar algo, devolve ao gerente com os pontos, até 2 vezes; depois disso a decisão é sua. A entrega aprovada aparece em Decisões com o parecer do Revisor. Ligado por padrão nos projetos autônomos; em Configurações do projeto → Autonomia dá para desligar ou escolher quem revisa. Respostas a perguntas, sem trabalho feito, não passam por revisão.

## 0.17.1

- **Histórico mais leve**: quando um agente lia uma imagem (uma captura de tela, por exemplo), o conteúdo dela era gravado como texto na saída da ferramenta, e o banco de conversas crescia centenas de megabytes. Agora a imagem fica de fora do registro (o agente continua vendo normalmente) e saídas enormes são cortadas, com o aviso de quanto ficou de fora.

## 0.17.0

- **Pasta padrão dos projetos**: o Clawos passa a ter uma pasta própria para os projetos (`Documentos/Clawos`; no Mac, fora da sincronização do iCloud). Ela é criada na primeira abertura e pode ser trocada em Configurações → Pasta dos projetos.
- **Projeto novo sem escolher pasta**: no assistente, basta o nome ("Projeto novo") ou o link do repositório ("Do Git", o Clawos clona). "Pasta existente" continua disponível.
- **O maestro cria projetos**: quando você pede, ou quando um pedido não cabe em nenhum projeto, ele propõe criar um; a autorização chega em Decisões. O projeto nasce autônomo com limites, com o gerente pronto.
- **Escritório**: o pontilhado do canvas mantém a mesma distância na tela em qualquer zoom e ficou mais discreto.

## 0.16.0

- **Pausar, retomar e encerrar**: na tela do maestro, cada projeto ganhou botões de pausar (interrompe os agentes e segura as filas; ao retomar, continuam de onde pararam) e de encerrar o trabalho em andamento. "Pausar tudo" vale para todos os projetos. Também dá para pedir ao maestro.
- **Time do tamanho do plano**: o plano aprovado lista os agentes que serão usados. Se o gerente quiser chamar um agente a mais, você decide em Decisões.
- **Limite da assinatura**: quando um agente bate no limite, o Clawos segura o time e retoma sozinho no horário de renovação, com a opção de retomar antes.
- **Escritório como canvas livre**: arraste para mover, use a roda do mouse ou a pinça do trackpad para aproximar e afastar. Sem barras de rolagem; botões de zoom e "Enquadrar" no canto.
- **Barras de rolagem discretas**: finas, no tom do tema e visíveis só com o mouse sobre a área, no app inteiro. Corrige a barra branca que aparecia no tema escuro.

## 0.15.0

- **Escritório virtual**: a Mesa deu lugar a um escritório em pixel art (item "Escritório" na barra lateral, ou ⌘⇧M). A sala do maestro e uma sala por projeto, com o gerente e os agentes de função nas suas mesas. Cada um mostra a função e o estado: trabalhando, livre, esperando você, chegando ou parado. Clicar num agente abre o chat dele ao lado, para ver o que está fazendo e pedir algo direto. Um painel no canto conta agentes e projetos em atividade. O visual segue o tema do app (preto ou branco, pontilhado como um canvas), com o laranja da marca destacando quem lidera e quem está em atividade.
- A Mesa (conversas arrastadas de vários projetos) foi removida.

## 0.14.0

- **Maestro**: um agente acima de todos os projetos, com tela própria (no topo da barra lateral). Você pede a ele; ele descobre de qual projeto é, entrega ao gerente do projeto e fica livre para o próximo pedido, mesmo de outro projeto. Ao lado da conversa, o quadro da equipe mostra quem está trabalhando em qual projeto.
- **Gerente e agentes por função em cada projeto**: cada projeto tem um gerente fixo, que guarda o contexto, monta o plano e distribui para agentes de função (Front-end, Testes, Revisor…). Os agentes surgem conforme o trabalho e ficam no projeto. Quando terminam, o relato sobe sozinho: agente → gerente → maestro → você.
- **Plano aprovado sem travar**: pedidos maiores chegam como plano na caixa de Decisões; enquanto você não aprova, o maestro segue aceitando outros pedidos.
- **Projeto como equipe**: na barra lateral, o projeto mostra o gerente e os agentes em vez de uma lista de chats. As conversas anteriores continuam em "Conversas avulsas". Abrir um agente mostra o que ele está fazendo e aceita um pedido direto.
- **Fila de mensagens**: dá para escrever para um agente ocupado; a mensagem vira o próximo turno dele.

## 0.13.0

- **Decisões**: novo item no topo da barra lateral que reúne tudo que espera você, de todas as conversas de todos os projetos: aprovações, pedidos de chave e perguntas dos agentes. Cada pedido mostra o projeto e a conversa e é respondido ali mesmo, com um clique, sem abrir o chat. O número ao lado mostra quantos agentes estão parados esperando.
- **Perguntas com opções**: quando uma decisão é sua, o agente pergunta com respostas prontas (ferramenta `ask_user`) e continua o trabalho assim que você escolhe, em vez de encerrar e esperar você escrever.
- **Entregas para revisar**: quando um agente informa que terminou, o resumo do que foi entregue aparece em Decisões; dá para pedir um ajuste dali ou marcar como visto.

## 0.12.0

- **Autonomia por projeto**: nova aba "Autonomia" nas configurações do projeto, com três níveis. **Supervisionado** (pede autorização, como antes), **Autônomo com limites** (o agente trabalha sozinho e o Clawos só para para pedir aprovação em pagamentos novos, exclusões sem volta e comandos que exporiam chaves, mostrando o motivo) e **Livre**. Projetos novos nascem autônomos com limites; os existentes só mudam quando você escolher.
- **Definição de pronto**: marque o que precisa ser verdade para uma tarefa estar entregue (testes, build, commit, publicado…). O agente confere antes de dizer que terminou, em vez de parar para perguntar "posso publicar?".
- **Continuar sozinho**: se o agente parar no meio do trabalho sem informar que terminou, o Clawos manda continuar (até 3 vezes por pedido, ajustável).
- **Sempre pedir aprovação**: além das regras embutidas, cada projeto pode listar trechos de comando que sempre passam por você.

## 0.11.0

- **HostGator (cPanel) como conexão global**: em Configurações → HostGator (cPanel), conecte a conta uma vez (servidor, usuário e token de API) e os agentes de qualquer projeto passam a listar domínios, criar caixas de e-mail e redirecionamentos, criar subdomínios e criar ou alterar registros DNS. O token fica no cofre e não é entregue aos agentes. Senhas de e-mail são geradas pelo Clawos e vão direto para o cofre do projeto. Alterações de DNS guardam o valor anterior; apagar uma caixa de e-mail pede aprovação no chat; registros NS e SOA não são alterados.
- **Hostinger** no catálogo de MCPs (servidor oficial): domínios, DNS, caixas de e-mail, hospedagem e VPS, com o token da API guardado no cofre.

## 0.10.0

- **Campo seguro para chaves**: quando o agente precisa de uma chave, token ou senha, aparece um cartão no chat com um campo protegido. O valor vai direto para o cofre do Clawos (criptografado), só neste projeto ou em todos; ele não entra na conversa nem no histórico, e o agente fica sabendo só o nome da variável. O agente grava a chave no `.env` do projeto sem ver o valor, e o arquivo entra no `.gitignore` sozinho.
- **Ferramentas do Clawos para os agentes**: toda conversa passa a ter o MCP interno `clawos`, o canal por onde o agente pede coisas ao app. Primeiras ferramentas: `clawos_info` (projeto, pasta, MCPs, nomes das variáveis e tarefas abertas), `request_secret` e `write_env_file`. Cada conversa tem um token próprio e o servidor só atende a própria máquina.
- Primeira etapa do plano de autonomia (docs/plano-autonomia.md).

## 0.9.1

- **Desempenho com muitos agentes e painéis**: o histórico em andamento era regravado inteiro no banco a cada segundo, por agente; agora só o que mudou é gravado. Os eventos de streaming são aplicados em lotes (a tela atualiza no máximo ~25×/s, não a cada pedaço de texto), painéis escondidos (abas inativas, outros projetos, Mesa fechada) ficam congelados e atualizam ao reaparecer, só a mensagem que está mudando é redesenhada, e mensagens fora da tela não entram no layout — o que alivia também redimensionar e arrastar painéis com conversas longas.
- **Divisão vazia depois de fechar um painel**: ao fechar uma conversa, vagas vazias (de presets como a Grade 2×2 ou de conversas apagadas num layout salvo) somem junto, em vez de deixar a linha de divisão com "Nenhum agente neste painel".
- **Arrastar abas e conversas**: o campo de mensagem reagia a qualquer arraste como se fosse um arquivo (piscando e atrapalhando soltar a aba ali); agora só arquivos ativam a área de anexo.

## 0.9.0

- **Tarefas ao lado das conversas**: novo botão ao lado de "Maximizar" (e "Tarefas" na barra do projeto, ou ⌘⇧T) abre um painel à direita com as tarefas do projeto. Dá para adicionar (data e prioridade aparecem ao digitar), filtrar (Abertas, Hoje, Atrasadas, Delegadas), concluir, reordenar arrastando, delegar a um agente e editar, sem sair do chat. Recolhe pelo mesmo botão; a largura é ajustável arrastando a borda e fica lembrada.
- **Mesa: conversas de vários projetos lado a lado**: novo item "Mesa" abaixo de "Todas as tarefas" (ou ⌘⇧M). Arraste conversas da barra lateral para a Mesa — soltar na borda de um painel divide a tela — ou clique nelas com a Mesa aberta. Cada aba mostra a cor e o nome do projeto. A barra da Mesa tem busca em todas as conversas, presets de layout e "Limpar"; fechar uma aba só tira a conversa da Mesa (o agente continua no projeto). A Mesa é lembrada entre as sessões.

## 0.8.3

- **/permissions no chat do Claude**: no terminal, o `/permissions` do Claude Code abre uma tela interativa que não existe dentro de uma conversa. Agora o Clawos atende o comando (digitado ou escolhido no menu do "/") com uma tela própria: abas **Permitir**, **Perguntar** e **Negar**, com as regras atuais, botão de remover e campo para adicionar (ex.: `Bash(npm run test:*)`, `Edit`, `Read(./.env)`, `mcp__github`). A regra é gravada onde você escolher: só neste computador (`.claude/settings.local.json`), compartilhada no git (`.claude/settings.json`) ou em todos os projetos (`~/.claude/settings.json`). O resto das configurações nesses arquivos é mantido.

## 0.8.2

- **Mudar o local da pasta do projeto**: moveu a pasta do projeto no computador? Em Configurações do projeto → Geral → **Local da pasta**, clique em "Alterar…" e escolha o novo local. O projeto continua com as conversas, tarefas, segredos e configurações. As conversas abertas são encerradas e religam na pasta nova ao serem reabertas; as worktrees isoladas são religadas ao repositório e o Claude continua as conversas com o contexto anterior. Se a pasta de uma conversa não for encontrada, a mensagem agora indica essa opção.

## 0.8.1

- **PostHog** e **Resend** no catálogo de MCPs (servidores oficiais), nos projetos e em "MCPs em todos os projetos". PostHog: analytics, funis, feature flags, gravações de sessão, erros e SQL. Resend: enviar e-mails, domínios, contatos, audiências e broadcasts. Os dois conectam com login na sua conta pelo navegador.

## 0.8.0

- **Comandos com "/" no chat, como no VS Code**: ao digitar "/", aparece o menu com todos os comandos que o agente oferece nesta conversa (no Claude: /compact, /review, /init, skills…; no Codex: /plan, /review, /status, skills $…), com busca e navegação pelas setas. Enter ou Tab escolhe.
- **/mcp**: abre o painel "MCPs desta conversa", com o status de cada MCP, o botão "Fazer login" para os que entram pelo navegador, "Reconectar" (no Claude o próprio agente reconecta, sem perder o histórico; no Codex o agente reinicia) e o atalho para adicionar ou configurar MCPs. No Claude, "Ver status pelo Claude" mostra o status real da sessão.

## 0.7.1

- **"spawn … ENOENT / ACP connection closed" depois de reiniciar o computador**: logo após o login, pastas na Mesa sincronizada com o iCloud podem demorar alguns segundos para ficar disponíveis, e as conversas reabertas falhavam. Agora o Clawos espera a pasta (até 30 s) antes de iniciar o agente; se a pasta realmente não existir, a mensagem diz qual é ("A pasta desta conversa não foi encontrada: …").
- **Conversa que caiu religa sozinha**: numa conversa com erro ou encerrada, dá para escrever normalmente: ao enviar, o Clawos religa o agente e manda a mensagem (sem precisar clicar em "Reiniciar sessão").
- **Fechar arquivos abertos ao lado**: o X da aba do arquivo agora fica sempre visível, o cabeçalho do arquivo ganhou o botão Fechar, o grupo de arquivos tem um X para fechar todos de uma vez, e ⌘W fecha a aba de arquivo ativa (perguntando antes se houver alterações não salvas).

## 0.7.0

- **Terminal integrado**: botão "Terminal" na barra do projeto (ou ⌃\`) abre um terminal na pasta do projeto, embaixo dos painéis, como no VS Code. Várias abas, altura ajustável arrastando a borda, e os terminais continuam rodando quando o painel é escondido.
- **Copiar e fixar respostas**: no fim de cada resposta do agente, "Copiar" copia a resposta inteira (em Markdown) e "Fixar" prende a mensagem no topo da conversa, como no Instagram. Clicar na faixa leva até a mensagem; dá para fixar várias e navegar entre elas.
- **Organizar em tarefas**: o botão no fim da resposta pede ao agente para transformar as atividades em tarefas. Elas aparecem num cartão (com prioridade e detalhes) para você desmarcar o que não quiser e adicionar ao quadro do projeto com um clique.
- **"Erro ao ler project.yaml: EINTR"**: em projetos numa pasta sincronizada com o iCloud, a leitura de arquivos que estavam só na nuvem era interrompida. O Clawos agora tenta de novo nesses casos (project.yaml, instruções, arquivos abertos e anexos).

## 0.6.0

- **Idioma das respostas**: nova etapa "Idioma" no assistente de novo projeto (e o mesmo campo nas configurações do projeto): Português (Brasil), English, Español ou "Mesmo idioma da pergunta". A escolha vai como instrução de sistema para o Claude e o Codex, então vale em toda resposta, mesmo com código, arquivos, logs e ferramentas em inglês. Projetos sem escolha respondem em português.
- **Google Drive** no catálogo de MCPs (servidor oficial do Google): buscar, ler e criar arquivos com login na sua conta Google. Como o Google não libera login automático para apps de terceiros, a conexão usa um Client ID do seu projeto no Google Cloud; o Clawos explica o passo a passo e guarda o Client ID e o Client Secret no cofre do sistema.

## 0.5.3

- **Supabase (e outros MCPs via npx) parados de conectar**: em projetos guardados numa pasta sincronizada com o iCloud ("Otimizar armazenamento do Mac"), o `npx` lia o package.json e o node_modules do projeto, que estavam só na nuvem, e travava esperando o download. Agora os MCPs que rodam com `npx -y` partem de uma pasta própria do Clawos e conectam em segundos, nas conversas e no teste de conexão.
- **Status dos MCPs guardado**: as configurações abrem direto com o "✓ Conectado" do último teste, sem passar por "Conectando…" toda vez. O Clawos só testa de novo o que nunca conectou, o que falhou ou o que mudou de configuração; depois de 30 minutos, confere em segundo plano sem trocar o selo.

## 0.5.2

- **Railway** no catálogo de MCPs (servidor oficial): projetos, serviços, deploys, logs, variáveis e bancos, com login na sua conta pelo navegador. Disponível nos projetos e em "MCPs em todos os projetos".

## 0.5.1

- **Meta Ads** no catálogo de MCPs (servidor oficial da Meta): campanhas, conjuntos, anúncios, públicos, catálogos e métricas do Facebook e Instagram Ads. A Meta só libera o login para clientes aprovados, como o Claude: o botão "fazer login" abre o login oficial do Claude Code e as conversas com o Claude passam a usar esse acesso (o Clawos não vê o token). Com um token de usuário da Meta, funciona também no Codex.
- **ClickUp** no catálogo de MCPs (servidor oficial): tarefas, listas, documentos, comentários e controle de tempo, com login na sua conta pelo navegador.

## 0.5.0

- **Skills prontas**: na aba Skills (configurações do projeto e assistente de novo projeto), 30 skills de fontes abertas e conhecidas para adicionar com um clique: programação (TDD, depuração sistemática, planos, React/Next.js), design (front-end, revisão de interface, temas), marketing (copywriting, SEO, CRO, anúncios, e-mail, redes sociais, precificação) e escrita. Fontes: Anthropic, Superpowers, Vercel e Marketing Skills, cada uma presa a uma versão; cada arquivo baixado é conferido antes de instalar em `.clawos/skills/`.
- **MCPs que ficavam "Conectando…" para sempre**: o teste de conexão agora sempre termina (conectado ou com o erro), mostra há quanto tempo está tentando e inclui a mensagem do servidor no erro. A espera para MCPs com token subiu para 90 s (a primeira conexão baixa o servidor), e cada teste fica registrado em `logs/mcp-tests.log`, sem tokens.

## 0.4.1

- **Higgsfield** no catálogo de MCPs (projetos e "MCPs em todos os projetos"): gere imagens e vídeos com IA direto da conversa. Conecta com login na sua conta Higgsfield, pelo servidor oficial (mcp.higgsfield.ai).

## 0.4.0

- **Catálogo de MCPs com logos**: GitHub, Supabase, Vercel, Linear, Notion, Stripe, Sentry, Cloudflare, Context7, Playwright, Filesystem e Memory, com os logos das marcas em preto e branco. Cada um mostra como conecta (token, login no navegador ou local).
- **✓ Conectado**: ao adicionar um MCP, o Clawos testa a conexão de verdade e mostra o check (ou o erro, com "tentar de novo"). Vercel e Cloudflare conectam com login no navegador.
- **MCPs em todos os projetos**: em Configurações, conecte uma vez (ex.: GitHub) e o MCP fica disponível em todas as conversas. Cada projeto pode desligar um MCP global nas configurações dele. Os tokens ficam no cofre do sistema.

## 0.3.3

- Ícone do Clawos ao adicionar à tela de início do celular ou tablet: versão própria para iPhone/iPad e Android, que preenche o formato do ícone (sem a borda escura).
- Pareamento pelo app da tela de início: além do QR code, dá para colar o link de pareamento (o Clawos do computador mostra o link com botão Copiar).

## 0.3.2

- Acesso remoto: a interface agora se ajusta de verdade à tela do celular (antes o navegador desenhava a página como um desktop e ela ficava minúscula). Campos de texto não dão mais zoom ao tocar no iPhone, a altura acompanha a barra do navegador e há margens para o notch.
- Dá para adicionar o Clawos à tela de início do celular ("Adicionar à Tela de Início") e abrir como app, em tela cheia.

## 0.3.1

- Acesso remoto: quando o Tailscale pede para autorizar o recurso Serve na sua rede (primeira vez), o Clawos explica o passo e mostra os botões "Autorizar no Tailscale" e "Já autorizei — tentar de novo".

## 0.3.0

- **Acesso remoto**: use o Clawos do seu computador pelo celular, tablet ou outro computador, pelo navegador. Ligue em Configurações → Acesso remoto. As conversas, os agentes e os arquivos continuam no seu computador.
  - Conexão pela sua rede **Tailscale** (botão "Publicar na minha rede Tailscale"): HTTPS e acesso só para os seus aparelhos, sem abrir nenhuma porta para a internet. O Clawos escuta apenas no próprio computador.
  - **Pareamento por QR code** (código de uso único, válido por 10 minutos). Cada aparelho recebe uma chave própria e pode ser desconectado a qualquer momento.
  - Funções que agiriam na tela do computador (janelas do sistema, Finder) ficam bloqueadas para aparelhos remotos; anexos são enviados do aparelho e pastas são escolhidas por um navegador de pastas.
  - O computador não entra em repouso enquanto o acesso remoto estiver ligado.
- **Modo celular**: em telas pequenas, a barra lateral vira um menu e a tela mostra uma conversa por vez; arquivos abrem em tela cheia.

## 0.2.1

- **Pastas na barra lateral** para organizar projetos (ex.: uma pasta por cliente). Crie pelo ícone de pasta ao lado de "Projetos", arraste projetos para dentro, para fora ou para reordenar, e abra/feche cada pasta. Também dá para mover pelo menu do projeto ("Mover para pasta"). Renomeie com duplo clique; excluir uma pasta não apaga nenhum projeto.
- **Permissão padrão por projeto**: o assistente de novo projeto ganhou a etapa "Permissões" — Automático (o agente não pede autorização) ou Pedir autorização. Vale para todas as conversas novas do projeto, com qualquer agente, e pode ser trocada nas configurações do projeto ou em cada conversa.

## 0.2.0

- **Assistente de primeiro acesso**: no primeiro uso, o Clawos guia em três passos — instalar os agentes, entrar com sua conta e criar o primeiro projeto. Reabra quando quiser pela busca (⌘K → "Primeiros passos").
- **Instalação dos agentes dentro do app**: o botão "Instalar" roda o instalador oficial num terminal do próprio Clawos, sem copiar comandos. O Codex agora usa o instalador oficial da OpenAI, que não precisa de Node.js/npm.
- O status dos agentes se atualiza sozinho depois de instalar ou entrar (e ao voltar para a janela); antes era preciso reiniciar o app para ele enxergar um agente recém-instalado.
- Copiar um comando confirma a cópia (✓ Copiado), e "Verificar novamente" mostra que está verificando e quando terminou.

## 0.1.9

- A mensagem enviada, o fim de cada resposta e os pedidos de permissão são gravados no disco na hora (antes, em até 1 segundo). Mesmo se o app for fechado à força ou travar, nada do que você enviou se perde.
- Ao desligar ou reiniciar o Mac com agentes rodando, o Clawos grava tudo e fecha sem a pergunta de sessões ativas (que podia bloquear o desligamento).

## 0.1.8

- **Editar arquivos na aba**: o arquivo aberto a partir do chat agora é editável (editor com destaque, número de linha, desfazer, busca com ⌘F). ⌘S ou o botão Salvar grava no disco; a aba mostra ● enquanto houver alteração não salva e pergunta antes de fechar.
- Markdown abre formatado, com o botão **Editar** para mudar o texto.
- Se o agente alterar o arquivo enquanto você edita, aparece um aviso para escolher entre a versão do disco e a sua; nada é sobrescrito sem perguntar.

## 0.1.7

- **Arquivos viram links no chat**, como no VS Code: arquivos que o agente cria, edita ou lê, nomes de arquivo citados na resposta (ex.: `consultas/clientes.sql`, `NOTAS.md`, `app.ts:42`) e anexos abrem numa aba ao lado da conversa.
- A aba mostra o código com destaque de sintaxe e número de linha (vai direto para a linha citada), Markdown formatado (com opção de ver o código) e imagens. Atualiza sozinha quando o arquivo muda e tem atalhos para copiar, abrir no app padrão e mostrar no Finder.
- As abas de arquivo ficam salvas no layout do projeto.

## 0.1.6

- Barra de mensagem responsiva: com muitos painéis abertos, os seletores de modelo e permissão encolhem (ficam só com o ícone) em vez de sobrepor os botões, e os menus abrem por cima do painel, sempre inteiros na tela.

## 0.1.5

- **Seleção de modelo** na barra do chat (ex.: Opus, Sonnet, Haiku no Claude; os modelos do Codex), com o nível de raciocínio. A lista vem do próprio CLI, então modelos novos aparecem sozinhos.
- **Permissões**: escolha entre Automático (faz tudo sem pedir), Automático com revisão, Editar sem pedir, Pedir permissão ou Só planejar. A escolha fica salva na conversa e vira o padrão das próximas com o mesmo agente.
- **Anexar arquivos** pelo clipe, ou colando (⌘V) arquivos copiados no Finder e prints de tela. Imagens vão direto para o modelo.
- **Ditado por voz**: grave pelo microfone e o texto aparece no campo para revisar e enviar. A transcrição (Whisper) roda no seu computador; o modelo de voz é baixado uma única vez.
- Correção: conversas do Codex que não podiam ser retomadas agora abrem uma sessão nova em vez de falhar.

## 0.1.4

- Logos reais dos agentes (Claude e Codex), em preto e branco, no lugar das letras: abas, cabeçalho da conversa, menu de novo agente, tarefas e configurações.

## 0.1.3

- **Tarefas por projeto**, estilo Todoist: adição rápida, prioridade P1–P4, datas (Hoje, Amanhã, atrasadas), descrição, reordenar arrastando e concluídas recolhidas. O item **Tarefas** fica logo abaixo do nome do projeto na barra lateral, com a contagem de abertas.
- **Todas as tarefas**: todas as tarefas de todos os projetos numa tela, agrupadas por projeto, com filtros (Hoje, Atrasadas, Delegadas).
- **Delegar para um agente**: escolha o agente e o modo (mesma pasta ou worktree) e o Clawos abre uma conversa nova com a tarefa já enviada. A tarefa fica em andamento e mostra o status da conversa ao vivo.

## 0.1.2

- **Novo projeto em 5 passos:** pasta, nome e cor; agentes (padrão e habilitados) e instruções; MCPs; skills; e revisão. A configuração existente da pasta é detectada e pré-preenchida, assim como os arquivos de instruções e as skills do projeto.
- **Catálogo de MCPs** para adicionar com um clique: Filesystem, GitHub (servidor remoto oficial), Supabase, Playwright, Context7, Notion, Stripe e Memory. Tokens vão direto para o cofre do sistema; o `project.yaml` só guarda a referência.
- Opção de abrir uma conversa com o agente padrão assim que o projeto é criado.

## 0.1.1

- **Corrigido:** conversas que ficavam presas em "Resource not found" ao reabrir o app ou clicar em _Reiniciar sessão_. Acontecia quando a conversa era criada e encerrada antes da primeira mensagem (o Claude só grava a sessão depois dela). Agora, se o agente não conhecer a sessão anterior, o Clawos abre uma nova automaticamente — e avisa no chat apenas se havia contexto a perder.
- Mensagem clara quando a mesclagem de uma worktree é bloqueada por alterações não commitadas nos mesmos arquivos.
- macOS: pronto para assinatura Developer ID e notarização (ativadas pelos secrets do repositório).

## 0.1.0 — primeira versão

- Chat estruturado com agentes via ACP: streaming, ações como cards, diffs inline, pedidos de permissão, plano e pensamento.
- Agentes: Claude (adaptador ACP oficial + seu CLI `claude`), Codex (adaptador + seu CLI `codex`) e Gemini (`gemini --acp`, com API key).
- Detecção de instalação/login e botão **Entrar** com o login oficial de cada CLI.
- Projetos com `.clawos/project.yaml`: MCPs, skills, instruções e agentes por projeto, com isolamento dos MCPs globais em todos os agentes; segredos com a criptografia do sistema.
- Vários agentes em paralelo em painéis (dockview), layouts salvos por projeto e presets; sessões continuam rodando ao trocar de projeto; notificações do sistema.
- Worktrees isoladas por sessão: diff, abrir no editor, mesclar e descartar; aviso de edições concorrentes na mesma pasta.
- Histórico persistido (SQLite) e retomada de conversas.
- `@` para mencionar arquivos, arrastar para anexar, busca rápida (⌘K), atalhos, tema claro/escuro/sistema.
- Instaladores para macOS (arm64/x64), Windows e Linux.
