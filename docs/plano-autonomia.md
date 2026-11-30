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

## Fase 5 — Agente maestro e time de trabalhadores

**Conceito novo: objetivo.** Um objetivo tem descrição, definição de pronto, orçamento, um maestro e N trabalhadores. É gravado no banco (tabela nova) e liga as conversas e tarefas que nasceram dele.

**Ferramentas do maestro (no MCP interno)**

- `create_task`, `update_task`: usa o quadro de tarefas que já existe.
- `spawn_worker`: abre um trabalhador com papel, instruções e agente escolhido, sempre em worktree isolada (já existe).
- `worker_status`, `read_worker_result`, `send_to_worker`.
- `merge_worker`: mescla a worktree; conflito volta para o maestro resolver ou escalar.
- `note_write`, `note_read`: memória compartilhada do objetivo (um arquivo Markdown por objetivo), para decisões e contexto não se perderem entre agentes.
- `ask_user`: vai para a caixa de decisões.

**Fluxo**

1. Você escreve o objetivo. O maestro devolve um plano (tarefas, quem faz o quê, estimativa de consumo).
2. Você aprova o plano (decisão 3: no começo, todo plano passa por você). O Clawos registra quantos planos foram aprovados sem alteração, para embasar a hora de afrouxar isso.
3. O maestro abre os trabalhadores, acompanha, mescla e reporta.

**Limites obrigatórios**

- Sem teto fixo de trabalhadores (decisão 4): o maestro dimensiona o time pelo que o objetivo precisa para sair bom, funcional, bonito e seguro, e mostra o tamanho do time no plano que você aprova.
- O limite real é o da sua assinatura de Claude e Codex. Ao bater nele, o Clawos pausa os trabalhadores, avisa na caixa de decisões e retoma sozinho quando o limite renova, em vez de falhar.
- Trava contra descontrole: um objetivo que passar muito do tamanho de time aprovado no plano para e pede nova aprovação.
- Um trabalhador não cria outros trabalhadores.
- Botão de pausar e de encerrar o objetivo inteiro.

**Pronto quando**

- Um objetivo real de tamanho médio (ex.: "adicione login com Google e a tela de perfil") é dividido em pelo menos dois trabalhadores, mesclado e entregue cumprindo a definição de pronto, com no máximo a aprovação do plano.

---

## Fase 6 — Revisor antes da entrega

- Ao final de cada trabalhador e do objetivo, um agente revisor (por padrão de outro modelo: Codex revisa Claude e vice-versa) confere o diff contra a definição de pronto e roda os testes.
- Reprovou: volta para o autor com os pontos, até um limite de rodadas; depois escala para você.
- Aprovou: a entrega chega na caixa de decisões com um resumo do que foi feito, do que foi testado e do que ficou de fora.

**Pronto quando**

- Uma entrega com defeito plantado de propósito é barrada pelo revisor antes de chegar em você.

---

## Fase 7 — Projeto novo a partir de uma frase

- Ferramentas novas: `create_project` (pasta, git, `project.yaml`), `enable_mcp` (escolhe entre as conexões globais), mais as das fases 1 e 2.
- Fluxo: "novo projeto: landing page do cliente X com formulário e e-mail de contato". O maestro propõe pasta, stack, conexões, subdomínio e e-mail; você aprova; ele cria tudo e já abre o primeiro objetivo.
- O assistente atual de novo projeto continua existindo para quem quer configurar à mão.

**Pronto quando**

- Uma frase gera um projeto com pasta, repositório, MCPs ligados, subdomínio e e-mail criados e variáveis no cofre, com uma única aprovação.

---

## Fase 8 — Visão do time

- Uma tela por objetivo: uma linha por agente com papel, o que está fazendo agora, progresso nas tarefas, consumo e onde travou.
- Resumo "enquanto você estava fora": o que foi concluído, o que precisa de você, o que falhou.
- Clicar numa linha abre a conversa daquele agente; a Mesa continua servindo para acompanhar vários de perto.

**Pronto quando**

- Dá para entender o estado de um objetivo com cinco agentes em menos de um minuto, sem abrir conversa.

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
