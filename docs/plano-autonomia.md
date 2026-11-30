# Plano: Clawos autônomo

Objetivo: você dá um objetivo, o Clawos monta o time, conecta o que precisa, executa, revisa e só chama você para decisões que são suas. Menos chats para vigiar, menos "pode publicar".

Este plano é para ser executado em fases, cada uma entregável sozinha (uma versão por fase). Tamanho: **P** (dias), **M** (uma a duas semanas), **G** (várias semanas).

## Visão geral

| Fase | Entrega                                              | Tamanho | Depende de |
| ---- | ---------------------------------------------------- | ------- | ---------- |
| 0    | Fundação: ferramentas do Clawos para os agentes      | M       | —          |
| 1    | Campo seguro para chaves                             | P       | 0          |
| 2    | Hostinger e HostGator (cPanel) como conexões globais | M       | 1 (cPanel) |
| 3    | Política de autonomia e definição de pronto          | M       | —          |
| 4    | Caixa de decisões                                    | M       | 3          |
| 5    | Agente maestro e time de trabalhadores               | G       | 0, 3, 4    |
| 6    | Revisor antes da entrega                             | M       | 5          |
| 7    | Projeto novo a partir de uma frase                   | M       | 2, 5       |
| 8    | Visão do time                                        | M       | 5          |

As fases 1 a 4 já resolvem as dores do dia a dia (chaves, domínios, e-mails, ficar aprovando) sem depender do maestro. As fases 5 a 8 são a mudança de modelo: de "vários chats" para "objetivos".

---

## Fase 0 — Fundação: ferramentas do Clawos para os agentes

Hoje o agente só enxerga a pasta do projeto e os MCPs. Ele não consegue pedir nada ao Clawos. Tudo que vem depois (campo seguro, maestro, criar projeto) precisa desse canal.

**O que construir**

- Um servidor MCP interno do Clawos, embutido em toda sessão, com um token por sessão para o Clawos saber quem está chamando.
- O compilador de sessão ([ConfigCompiler.ts](../src/main/compiler/ConfigCompiler.ts)) passa a incluir esse MCP automaticamente, para Claude e Codex.
- Primeira ferramenta, só para validar o canal: `clawos_info` (projeto, pasta, MCPs e variáveis disponíveis, sem valores).

**Decisão técnica a validar num teste curto antes de começar**

- Servidor HTTP local (127.0.0.1) ou processo stdio que conversa com o app. O HTTP é mais simples, mas é preciso confirmar que os dois agentes aceitam MCP HTTP local pelo ACP. Se um não aceitar, usa-se stdio para os dois.

**Pronto quando**

- Uma conversa nova de Claude e uma de Codex listam e chamam `clawos_info`.
- Uma sessão não consegue agir em nome de outra (teste automatizado do token).

**Estado (2026-11-30)**

- Feito: servidor em [ClawosMcpServer.ts](../src/main/clawos/ClawosMcpServer.ts), ferramentas em [tools.ts](../src/main/clawos/tools.ts), ligado em toda sessão. Decisão técnica: HTTP local com um token por sessão.
- Verificado: Claude chama `clawos_info` numa conversa real; isolamento por token coberto por teste.
- Pendente: confirmar no Codex. O login do Codex neste computador estava expirado no dia do teste ("Authentication required", igual com e sem esta mudança).

---

## Fase 1 — Campo seguro para chaves

**Fluxo**

1. O agente chama `request_secret` com o nome da variável (ex.: `STRIPE_SECRET_KEY`), para que serve e onde conseguir.
2. Aparece um cartão no chat com campo de senha, opção "só neste projeto" ou "todos os projetos", e botão de pular.
3. O valor vai para o cofre que já existe ([SecretStore.ts](../src/main/secrets/SecretStore.ts), criptografado pelo sistema). O agente recebe só "variável disponível".
4. O agente usa a variável pelo nome: `.env` com referência, configuração de MCP, scripts.

**O que construir**

- Ferramenta `request_secret` e `list_secrets` (só nomes) no MCP interno.
- Novo tipo de item no chat (`secret_request`), no mesmo molde do cartão de permissão que já existe.
- Injeção das variáveis do projeto no ambiente da sessão e do terminal integrado.
- Ferramenta `write_env_file`: o Clawos escreve o `.env` com os valores, sem o agente ver o conteúdo, e garante que o arquivo está no `.gitignore`.
- Instrução de sistema: nunca pedir chave no chat, sempre usar `request_secret`; nunca imprimir variáveis.

**Estado (2026-11-30)**

- Feito e verificado com o Claude numa conversa real: o agente pede a chave, o cartão aparece (sem o "Permitir?" antes), o valor vai para o cofre e para o `.env`, o `.gitignore` é atualizado, e o valor não aparece no histórico, na tela nem em texto puro no banco.
- Ferramentas: `request_secret` e `write_env_file` ([tools.ts](../src/main/clawos/tools.ts)); cartão em [SecretCard.tsx](../src/renderer/components/chat/SecretCard.tsx).
- Mudança em relação ao desenho: as chaves **não** são injetadas no ambiente da sessão nem do terminal. O caminho é o `.env` (funciona no meio da conversa, sem reiniciar o agente, e expõe menos). MCPs continuam usando `${secret:NOME}`.
- `list_secrets` virou parte do `clawos_info` (nomes das variáveis).
- Pendente: confirmar no Codex (login expirado, veja a fase 0) e o bloqueio de comandos que imprimem variáveis, que entra com a política da fase 3.

**Limite conhecido**

- Se o agente rodar um comando que imprime a variável, o valor entra na conversa. Mitigação: regra de negar comandos óbvios (`env`, `printenv`, `echo $VAR`, `cat .env`) na política da fase 3. Não é garantia absoluta.

**Pronto quando**

- Pedir ao agente "configure o Stripe" abre o cartão, e a chave não aparece em nenhum ponto do histórico salvo (teste automatizado procurando o valor no banco).
- A variável funciona na sessão, no terminal e no `.env`.

---

## Fase 2 — Hostinger e HostGator como conexões globais

### Hostinger (P)

- Adicionar o MCP oficial da Hostinger ao catálogo ([mcpCatalog.ts](../src/shared/mcpCatalog.ts)), com o token da API guardado no cofre global.
- Cobre domínios, DNS e caixas de e-mail (criar, aliases, redirecionamentos).
- Pronto quando: numa conversa de qualquer projeto, "crie o subdomínio X apontando para Y e o e-mail contato@" funciona de ponta a ponta numa conta de teste.

### HostGator via cPanel (M)

Não existe MCP oficial, então é um conector próprio do Clawos.

- **Primeiro passo:** olhar como o cPanel está conectado hoje no projeto em que você já fez isso, e promover essa configuração a conexão global, em vez de recomeçar do zero.
- Conector com as operações: listar/criar/remover conta de e-mail, trocar senha, criar redirecionamento; listar/criar subdomínio; ler e editar registros DNS.
- Uma conta cPanel (a sua), guardada como conexão global. O formato já aceita um apelido por conta, para dar para acrescentar outras depois sem refazer nada.
- Senhas de e-mail criadas vão direto para o cofre (mesmo mecanismo da fase 1), não para o chat.
- Fora do alcance: registrar domínio novo e cobrança, que não passam pelo cPanel.

### Estado (2026-11-30)

- **Hostinger:** entrada no catálogo de MCPs (servidor oficial `hostinger-api-mcp`, token no cofre). Não testada com uma conta real: falta um token da API.
- **cPanel:** conexão global em Configurações → HostGator (cPanel), em [CpanelSettings.tsx](../src/renderer/components/settings/CpanelSettings.tsx). Ferramentas em [cpanelTools.ts](../src/main/cpanel/cpanelTools.ts), oferecidas a toda conversa depois de conectar: domínios, e-mails (listar, criar, trocar senha, apagar, redirecionar), subdomínios, DNS (listar, criar/alterar, remover) e `cpanel_read` para qualquer consulta.
- Decisão: as ferramentas de cPanel ficam dentro do MCP interno do Clawos, em vez de um servidor separado. Assim o token nunca chega ao agente e as aprovações usam o cartão do chat.
- Verificado contra uma conta real, só com leituras (domínios, caixas de e-mail, zona DNS e redirecionamentos). Criação, alteração e exclusão estão cobertas por testes com um cPanel simulado; nenhuma escrita foi feita na conta real.
- Alterações de DNS ficam registradas em `cpanel-historico.jsonl`, na pasta de dados do Clawos, com o valor anterior.
- Pendente: ler a caixa de e-mail para códigos de confirmação (item opcional) e o cartão de aprovação conferido numa conversa real.

### Regras de segurança (valem para os dois)

- Criar subdomínio, e-mail e registro DNS novo: automático.
- Qualquer operação que gere cobrança (registrar domínio, contratar caixa de e-mail ou plano extra): sempre pede aprovação (decisão 2).
- Alterar registro DNS existente: automático, guardando o valor anterior para desfazer.
- Apagar caixa de e-mail (perde as mensagens) e qualquer exclusão sem volta: sempre pede aprovação.

### Contas em serviços de terceiros

Não entra como automação completa (captcha, SMS, termos de uso). Entra como roteiro assistido: o agente cria o e-mail no seu domínio, você faz o cadastro, o agente lê o código de confirmação na caixa e guarda a chave gerada pelo campo seguro. Ler a caixa depende do acesso de leitura do provedor (Hostinger tem; no cPanel é por IMAP) e fica como item opcional desta fase.

---

## Fase 3 — Política de autonomia e definição de pronto

É o que acaba com o "pode publicar".

**O que construir**

- Nova seção no `project.yaml` e uma aba "Autonomia" nas configurações do projeto, com três partes:
  - **Nível:** Supervisionado (como hoje), Autônomo com limites (**padrão para projetos novos**, decisão 1), Livre.
  - **Sempre pedir:** lista de ações que nunca são automáticas. Padrão (decisão 2): tudo que envolve **pagamento novo** — contratar serviço ou ferramenta que ainda não está conectada, subir de plano, comprar domínio, créditos ou qualquer cobrança extra. Usar o que já está conectado e pago não pede aprovação. Quando o agente não consegue saber se uma ação gera cobrança, ele para e pergunta. Também pedem aprovação: apagar dados e qualquer exclusão irreversível (veja "Regra para ações irreversíveis").
  - **Definição de pronto:** itens marcáveis mais texto livre. Ex.: testes passam, build ok, commit feito, PR aberto, publicado em homologação.
- Resposta automática de permissões: os pedidos de permissão já passam pelo Clawos ([AgentSession.ts](../src/main/agents/AgentSession.ts)); com a política, o Clawos responde sozinho o que a regra permite e registra o que aprovou.
- Continuação automática: quando o agente termina o turno sem cumprir a definição de pronto e sem ter uma pergunta real, o Clawos manda "continue até cumprir: …", com limite de repetições para não entrar em laço.
- A definição de pronto e a lista "sempre pedir" entram na instrução de sistema da sessão.
- Um registro do que foi aprovado automaticamente, visível na conversa.

**Pronto quando**

- Uma tarefa "implemente X e publique em homologação" vai do início ao fim sem nenhum clique seu, e para pedindo aprovação ao tentar produção.
- O limite de continuações interrompe um agente que não avança e avisa você.

---

### Estado da fase 3 (2026-11-30)

- Política em [autonomy.ts](../src/shared/autonomy.ts): níveis, classificador de ações, instruções e regra de continuação. Aba "Autonomia" nas configurações do projeto ([AutonomyTab.tsx](../src/renderer/components/settings/AutonomyTab.tsx)); grava em `autonomy` no `project.yaml`.
- **Como o "autônomo com limites" funciona:** o agente roda no modo que pede permissão, e o Clawos responde na hora o que a política permite. Só chega um cartão para você no que é sensível, com o motivo. O chat mostra quantas ações foram aprovadas sozinhas.
- **O que para sozinho:** pagamento novo (compra, contratação, subida de plano, inclusive em ferramentas de MCP), exclusão sem volta (`rm -rf` fora de pastas descartáveis, arquivos fora do projeto, SQL destrutivo, push forçado, destruir infraestrutura) e comandos que exporiam chaves (`printenv`, `cat .env`, `echo $CHAVE`). Regras extras do projeto entram como trechos de texto.
- **Continuação automática:** o agente informa o estado com a ferramenta `report_status` (pronto, precisa de você, travado). Se trabalhou e parou sem informar, o Clawos manda continuar, até o limite do projeto (padrão 3).
- **Projetos novos** nascem "autônomo com limites" (o assistente de novo projeto agora mostra os três níveis). **Projetos existentes não mudam** até você escolher um nível na aba Autonomia.
- Verificado com o Claude numa conversa real: comando comum aprovado sozinho; `rm -rf src` barrado com o motivo; antes disso, o próprio agente parou e pediu confirmação por causa da instrução; `report_status` chamado ao final.
- Limites conhecidos: o classificador olha comandos e argumentos, então um pagamento feito por um caminho que ele não reconhece depende da instrução ao agente. Ler um `.env` pela ferramenta de leitura do Claude não passa por permissão, então não é barrado. No nível "Livre" nada é barrado.
- Simplificação em relação ao desenho: o registro das aprovações automáticas é um contador no chat, não uma lista. A lista entra com a caixa de decisões (fase 4).
- Pendente: confirmar no Codex e ver a continuação automática acontecer numa conversa real (está coberta por teste, mas nos testes ao vivo o agente sempre informou o estado).

## Fase 4 — Caixa de decisões

**O que construir**

- Um item "Decisões" na barra lateral, com contador, reunindo de todas as conversas e projetos: permissões pendentes, pedidos de chave, perguntas do agente e entregas prontas para revisão.
- Cada item mostra projeto, agente, o que está sendo pedido e o contexto mínimo, com resposta em um clique e atalho para abrir a conversa.
- Ferramenta `ask_user` no MCP interno, para o agente fazer uma pergunta objetiva com opções em vez de parar o turno com texto solto.
- A mesma fila no acesso pelo celular, com notificação.

**Pronto quando**

- Com cinco agentes rodando, você resolve tudo que está pendente sem abrir nenhum chat.

---

### Estado da fase 4 (2026-11-30)

- Item "Decisões" no topo da barra lateral, com contador do que trava algum agente. Tela em [DecisionsView.tsx](../src/renderer/components/decisions/DecisionsView.tsx): cada pedido mostra projeto, agente e conversa, e é respondido ali mesmo com os mesmos cartões do chat (permissão, chave, pergunta). "Abrir" leva à conversa.
- Ferramenta `ask_user`: o agente pergunta com opções prontas e fica esperando sem encerrar o turno; a resposta volta para ele continuar. Cartão em [QuestionCard.tsx](../src/renderer/components/chat/QuestionCard.tsx).
- Avisos de estado (`report_status`): "Travado" e "Precisa de você" entram como pendentes; "Entregue" fica numa seção separada, "Entregas para revisar", sem contar no número. Dá para responder dali (vira mensagem na conversa) ou marcar como visto.
- A lista é montada no processo principal, a partir de todas as conversas ativas, então inclui conversas que não estão abertas na tela.
- Verificado com o Claude numa conversa real: a pergunta apareceu na caixa com as opções, a resposta por um clique voltou ao agente, ele criou o arquivo com a opção escolhida e a entrega apareceu para revisar.
- A mesma tela está ligada no modo celular, mas não foi conferida num aparelho. A notificação do sistema já existia e passou a valer também para perguntas.
- Limite: a caixa cobre conversas com o agente ativo. Pedidos pendentes não sobrevivem a fechar o app (o agente é encerrado junto e o pedido é cancelado).

## Fase 5 — Maestro, gerentes e agentes (redesenhada em 2026-11-30)

O workspace deixa de ser "projetos com vários chats" e passa a ser uma empresa: um **maestro** (o COO) acima de tudo, um **gerente** por projeto e **agentes por função** dentro de cada projeto. Você fala com o maestro; quem trabalha em paralelo são os agentes dos projetos.

**Como funciona**

- **Maestro:** um agente único, global, com tela própria. Recebe o pedido, decide de qual projeto é e entrega ao gerente daquele projeto. Como só despacha, fica livre em segundos para o próximo pedido, de qualquer projeto.
- **Gerente do projeto:** agente fixo, que guarda o contexto do projeto. Recebe o pedido do maestro, propõe o plano e distribui para os agentes de função.
- **Agentes de função:** fixos por função dentro do projeto (ex.: Front-end, Back-end, Revisor). Surgem conforme o gerente precisa e ficam no projeto, com o histórico deles.
- **Relatos sobem sozinhos:** quando um agente termina ou trava, o gerente é avisado; quando o gerente fecha o pedido, o maestro é avisado; o que depende de você cai na caixa de Decisões.
- **Plano passa por você** (decisão 3), como cartão em Decisões: o gerente espera a aprovação, mas o maestro segue aceitando outros pedidos.
- **Falar direto com um agente** continua possível: abrir o agente dentro do projeto mostra o que ele está fazendo e aceita um pedido direto, como checar algo com um funcionário.

**Decisões do usuário**

1. Agentes fixos por função dentro do projeto.
2. Ao abrir um projeto aparece só o gerente; os outros agentes surgem conforme o trabalho. As conversas antigas ficam como histórico.
3. Plano como cartão em Decisões, sem travar o maestro.
4. A Mesa atual sai e dá lugar a um **escritório virtual em pixel art**: todos os agentes à vista, com o estado de cada um; clicar num agente abre o chat dele.

**Etapas**

| Etapa | Entrega                                                                                                                                               |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5a    | Organograma no banco, maestro que delega sem travar, gerente que distribui, relatos subindo, tela do maestro (pedido + quadro de agentes por projeto) |
| 5b    | Projeto como lista de agentes na barra lateral: gerente primeiro, agentes de função, conversas antigas recolhidas                                     |
| 5c    | Escritório virtual em pixel art no lugar da Mesa                                                                                                      |
| 5d    | Limites: teto de time aprovado no plano, pausa ao bater o limite da assinatura, pausar e encerrar um pedido inteiro                                   |

**Estado das etapas 5a e 5b (2026-11-30)**

- Organograma em [OrgManager.ts](../src/main/org/OrgManager.ts); ferramentas de delegação em [orgTools.ts](../src/main/org/orgTools.ts); instruções de cada papel em [org.ts](../src/shared/org.ts). O maestro vive num projeto interno, fora da lista de projetos.
- Ferramentas: o maestro tem `org_overview`, `delegate` e `message_agent`; o gerente tem `team`, `propose_plan` e `assign`. Nenhuma espera o trabalho terminar. Os relatos sobem por `report_status`.
- Mensagens entre agentes entram numa fila por agente; mandar um pedido ao maestro enquanto ele despacha outro também entra na fila.
- Tela do maestro em [MaestroView.tsx](../src/renderer/components/maestro/MaestroView.tsx): conversa de um lado, quadro da equipe por projeto do outro. Item "Maestro" no topo da barra lateral.
- Barra lateral do projeto: gerente primeiro, agentes de função em seguida, "Conversas avulsas" recolhidas (as antigas continuam lá). Painel vazio do projeto oferece "Falar com o Gerente".
- Verificado com o Claude em conversas reais: dois pedidos de projetos diferentes despachados em cerca de 5 segundos cada e executados em paralelo; um pedido maior passou por plano em Decisões, aprovação, dois agentes de função criados (Conteúdo e Testes) e relato final ao maestro, com um segundo pedido entrando na fila no meio.
- Pendente (etapa 5d): teto de time, pausa ao bater o limite da assinatura, pausar ou encerrar um pedido inteiro, pasta isolada automática quando dois agentes mexem no mesmo código. Hoje os agentes de um projeto trabalham na mesma pasta.
- Atenção: os agentes seguem a política de autonomia do projeto. Num projeto sem nível definido, o gerente e os agentes pedem permissão a cada ação, e os pedidos caem em Decisões.

**Estado da etapa 5c (2026-11-30)**

- Escritório virtual em [OfficeView.tsx](../src/renderer/components/office/OfficeView.tsx), no lugar da Mesa (que foi removida, junto com o arrastar de conversas). Item "Escritório" na barra lateral e atalho ⌘⇧M.
- Pixel art desenhada no código ([sprites.tsx](../src/renderer/components/office/sprites.tsx)): cada personagem e móvel é uma grade de pixels; não há imagens externas. Cada agente tem sempre a mesma aparência.
- Sala do maestro e uma sala por projeto com equipe. Cada agente na sua mesa, com a plaquinha da função e o estado: trabalhando (digita, tela acesa), livre, esperando você (balão piscando), chegando, com erro, parado (dormindo). Gerentes usam coroa. Projetos sem equipe aparecem como "salas vazias"; clicar chama o gerente.
- Clicar num agente abre o chat dele ao lado, para ver o que está fazendo e pedir algo. Painel de controle no canto com as contagens.
- Canvas livre, sem barras de rolagem: arrastar move, a roda do mouse ou a pinça do trackpad aproximam em torno do cursor, rolar com dois dedos move. Botões de zoom e "Enquadrar" no canto.
- Verificado no app com agentes reais em estados diferentes (trabalhando, livre, esperando, parado) e com a abertura do chat pelo clique.
- Visual na identidade do Clawos: fundo do tema (preto ou branco) pontilhado como um canvas, traço na cor do texto e o laranja da marca como único destaque (maestro, gerentes, quem está trabalhando ou esperando você). Conferido nos temas claro e escuro.
- Diferenças em relação à imagem de referência: a vista é de frente, não isométrica, e os agentes ficam nas mesas (não andam pelo escritório).

**Estado da etapa 5d (2026-11-30)**

- **Teto do time:** o plano aprovado passa a listar as funções; é esse o time que o gerente pode chamar. Uma função fora do plano pede sua aprovação em Decisões. Sem plano, o gerente chama um agente por conta própria; o segundo já pede aprovação. Concluído o pedido, o time zera.
- **Pausar e retomar:** por projeto ou tudo de uma vez, pela tela do maestro (ou pedindo ao maestro). Pausar interrompe quem está no meio de um turno e segura as filas; retomar manda continuar de onde parou. O maestro não é pausado.
- **Encerrar o trabalho de um projeto:** para os agentes e descarta o que estava na fila. O que já foi feito continua.
- **Limite da assinatura:** quando um agente recebe o aviso de limite, o Clawos segura as filas de todo o time e retoma sozinho no horário citado na mensagem (ou em 15 minutos, se não houver). Há um "Retomar agora". Regras em [limits.ts](../src/shared/limits.ts).
- Verificado com o Claude: pausa, retomada e encerramento com um gerente trabalhando de verdade. O teto do time e o limite da assinatura estão cobertos por testes; o limite não foi provocado ao vivo, então o reconhecimento da mensagem real do Claude e do Codex ainda precisa ser confirmado no uso.
- **Não feito:** pasta isolada automática quando dois agentes mexem no mesmo código. Juntar o trabalho de volta sozinho é arriscado demais para automatizar agora; o gerente é instruído a dar essas tarefas uma depois da outra, e o aviso de edição simultânea continua existindo.

**Limites que continuam valendo**

- O maestro processa uma mensagem por vez; um pedido enviado enquanto ele despacha outro entra numa fila curta.
- Cada agente trabalhando é um processo e consome o limite da assinatura.
- Agentes do mesmo projeto trabalham na mesma pasta; quando dois precisarem mexer no mesmo código ao mesmo tempo, o gerente usa pasta isolada (worktree) para um deles.

**Pronto quando**

- Dois pedidos de projetos diferentes, enviados em seguida ao maestro, são entregues aos gerentes certos e executados em paralelo, e os resultados voltam para você sem abrir nenhum chat de projeto.

## Fase 6 — Revisor antes da entrega

**Estado (2026-11-30): feita.**

- O Revisor é mais um agente fixo do projeto. Quando o gerente informa que terminou e houve trabalho de verdade (ele editou ou executou algo, ou distribuiu para agentes), a entrega fica retida e vai para o Revisor, que confere contra a definição de pronto olhando o que mudou no projeto. Lógica em [OrgManager.ts](../src/main/org/OrgManager.ts).
- **Aprovada:** a entrega é liberada para a caixa de Decisões e para o maestro, com o parecer junto.
- **Com ajustes:** os pontos voltam para o gerente corrigir. São até 2 rodadas; depois disso a decisão vai para o usuário.
- **Não revisa:** resposta a uma pergunta (sem trabalho feito), bloqueios, projetos sem autonomia definida ou com a revisão desligada.
- **Revisor indisponível** (erro, ou 15 minutos sem responder): a entrega é liberada marcada como "não revisada", para nada ficar preso.
- Configuração na aba Autonomia: ligada por padrão nos níveis autônomos; dá para desligar e escolher quem revisa.
- **Diferença em relação ao plano:** o padrão é o mesmo agente do gerente numa conversa nova, não outro modelo. O login do Codex neste computador falhou nos testes anteriores, e um revisor que não inicia atrasaria toda entrega. "Sempre o Codex" é uma opção por projeto.
- Verificado com o Claude: uma entrega com defeito plantado (arquivo com 41 onde a definição de pronto pedia 17 + 25) foi barrada; o gerente corrigiu e a segunda rodada foi aprovada. Quando o pedido do usuário contradizia a definição de pronto, o gerente levou a decisão para Decisões em vez de entregar errado. Uma entrega correta foi aprovada e chegou à caixa com o parecer em 18 segundos.

---

## Pasta padrão dos projetos (2026-11-30)

- Pasta padrão em [projectsHome.ts](../src/main/projects/projectsHome.ts): `Documentos/Clawos.nosync` no macOS, com o atalho `Documentos/Clawos` (fora da sincronização do iCloud); `Documentos/Clawos` nos outros sistemas. Ajustável em Configurações.
- Assistente de novo projeto com três origens: nome (cria a pasta), link do Git (clona) ou pasta existente.
- Ferramenta `create_project` do maestro, com autorização em Decisões. Isto adianta a maior parte da fase 7.
- Verificado com o Claude: o maestro criou um projeto novo, com autorização, e entregou o primeiro pedido ao gerente.

## Fase 7 — Projeto novo a partir de uma frase

**Estado (2026-11-30): feita.**

- O maestro consulta `project_options` (conexões que podem ser ligadas sem pedir nada, as que já são globais, e os domínios da hospedagem) e propõe tudo de uma vez com `create_project`: nome, conexões, subdomínio, e-mail e o primeiro pedido para o gerente. Ferramentas em [orgTools.ts](../src/main/org/orgTools.ts).
- **Uma aprovação:** a proposta inteira aparece num cartão em Decisões. Aprovada, o Clawos cria a pasta (ou clona), grava a configuração com as conexões e a autonomia, cria o subdomínio e o e-mail no cPanel (senha no cofre do projeto) e entrega o primeiro pedido ao gerente.
- Proposta impossível (conexão que pede chave, domínio que não é da hospedagem) é recusada antes de chegar ao usuário. Falha num passo de hospedagem é relatada e o resto do projeto segue.
- Conexões que pedem chave (Supabase, Stripe…) ficam para o gerente, que pede a chave pelo campo seguro. Hostinger também fica para o gerente, pelo MCP dela.
- Verificado com o Claude: "quero o site da Padaria Bom Dia, em HTML puro, vai precisar testar no navegador" gerou o projeto com a conexão do navegador, uma única aprovação, a página feita, testada, commitada e aprovada pelo Revisor, em 100 segundos.
- Não verificado ao vivo: subdomínio e e-mail junto com o projeto (cobertos por testes; criar de verdade exigiria mexer na hospedagem real).

---

## Fase 8 — Visão do time

Absorvida pela fase 5: a tela do maestro (5a) e o escritório virtual (5c) são a visão do time.

---

## Depois (fora deste plano)

- Objetivos agendados (ex.: rodar toda noite) e orçamento por agente.
- Biblioteca de papéis reutilizáveis (front-end, back-end, revisor, redator).
- Canvas visual: custo alto de interface para pouco ganho prático.

## Decisões tomadas (2026-11-30)

1. **Autonomia padrão:** autônomo com limites.
2. **Sempre pedir aprovação:** pagamentos novos (novas contratações, cobranças extras). O que já está conectado não é limitado.
3. **Plano do maestro:** sempre passa por você no começo; afrouxar depois, conforme a assertividade.
4. **Tamanho do time:** sem teto fixo; quantos forem necessários para a entrega sair boa. O limite prático é o da assinatura.
5. **cPanel:** uma conta, a sua.

## Regra para ações irreversíveis (decidido em 2026-11-30)

O critério é **reversibilidade**, não o tipo de ação:

- **Publicar em produção:** automático, desde que dê para voltar atrás (versão anterior disponível para reverter). Se não houver como reverter, pede aprovação.
- **Alterar DNS:** automático. O Clawos guarda o valor anterior para desfazer.
- **Apagar dados:** pede aprovação.
- **Qualquer exclusão irreversível** (caixa de e-mail com mensagens, banco, arquivos fora do git, histórico com `git push --force`): pede aprovação.
