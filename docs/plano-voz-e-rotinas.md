# Plano: rotinas agendadas e modo voz do maestro

Duas funcionalidades independentes, cada uma entregável sozinha. As rotinas vêm primeiro: são menores e não dependem de nada novo. Tamanho: **P** (dias), **M** (uma a duas semanas), **G** (várias semanas).

| Etapa | Entrega                                                                  | Tamanho | Depende de |
| ----- | ------------------------------------------------------------------------ | ------- | ---------- |
| R1    | Rotinas: agendar, rodar na hora, e perguntar quando o horário passou     | M       | —          |
| R2    | Tela "Rotinas" e histórico de execuções                                  | P       | R1         |
| R3    | O maestro cria e gerencia rotinas; abrir o Clawos junto com o computador | P       | R1         |
| V1    | Voz do maestro: resposta falada pela voz do sistema                      | M       | —          |
| V2    | Conversa de mãos livres: escuta, envio automático, interrupção           | M       | V1         |
| V3    | Tela do modo voz, com a esfera de partículas reagindo à escuta e à fala  | M       | V1, V2     |

---

## Parte 1 — Rotinas agendadas

Uma rotina é um pedido escrito, um projeto e um horário. Na hora marcada, o Clawos entrega o pedido ao gerente do projeto, como se viesse do maestro. Daí em diante vale o que já existe: autonomia do projeto, Revisor e entrega em Decisões.

### R1 — Agendar e rodar

**O que construir**

- Tabela `routines` (migração nova): projeto, título, pedido, quando roda, ligada ou não, próxima execução, última execução e o resultado dela. Tabela `routine_runs` para o histórico.
- Formas de horário, sem expressão técnica: todo dia às HH:MM; dias da semana escolhidos às HH:MM; a cada N horas. Cálculo da próxima execução numa função pura, testada (virada de dia, horário de verão, dias da semana).
- Agendador no processo principal: confere a cada minuto o que venceu e entrega ao gerente pela fila que já existe (`OrgManager.delegate`). Ao acordar do repouso (`powerMonitor`), confere de novo.
- **Horário perdido** (Clawos fechado, computador desligado ou dormindo): ao abrir ou acordar, cada rotina vencida vira um cartão em Decisões, "A rotina X deveria ter rodado às 8h", com as opções rodar agora e pular. Só a execução mais recente de cada rotina é oferecida; as anteriores são registradas como perdidas.
- Rodada anterior ainda em andamento quando chega a próxima: a nova é pulada e registrada, para não empilhar.
- Projeto pausado ou limite da assinatura atingido: a rotina espera, como qualquer pedido.
- **Resultado silencioso:** o pedido da rotina instrui o gerente a informar "nada a fazer" quando não encontra nada. Esse resultado fica só no histórico; a entrega só vai para Decisões quando houve trabalho ou algo precisa de você.

**Pronto quando**

- Uma rotina "todo dia às HH:MM" entrega o pedido ao gerente no minuto certo, com o Clawos aberto.
- Fechar o Clawos antes do horário e abrir depois gera o cartão em Decisões; "rodar agora" entrega o pedido e "pular" só registra.
- Uma rotina que não acha nada não gera aviso.

### R2 — Tela "Rotinas"

- Item na barra lateral. Lista por projeto: título, quando roda, próxima execução, resultado da última, chave de ligar e desligar, "rodar agora".
- Formulário de criar e editar: projeto, pedido, horário.
- Histórico de cada rotina: data, resultado (concluída, nada a fazer, pulada, perdida, com erro) e atalho para a conversa do gerente.

**Pronto quando:** dá para criar, editar, pausar, rodar na hora e ver o histórico sem falar com nenhum agente.

### R3 — Maestro e abertura automática

- Ferramentas do maestro: `create_routine`, `list_routines`, `update_routine` (pausar, mudar horário ou pedido) e `run_routine`. Criar uma rotina pede a sua aprovação em Decisões, mostrando o pedido e o horário, porque ela vai rodar sem ninguém olhando.
- Opção em Configurações: abrir o Clawos junto com o computador (`app.setLoginItemSettings`), desligada por padrão.

**Pronto quando:** "todo dia às 8h, verifique o PostHog do projeto X e corrija o que achar" dito ao maestro cria a rotina, com uma aprovação.

### Cuidados

- Cada execução consome o limite da assinatura, mesmo quando não acha nada. A tela mostra quantas execuções por dia as rotinas ligadas somam.
- A rotina corrige código sem ninguém olhando. As travas da autonomia continuam valendo; para projetos em produção, recomenda-se uma definição de pronto que pare antes de publicar.

---

## Parte 2 — Modo voz do maestro

Caminho escolhido: o intermediário. A conversa passa por texto (transcrever, o maestro responder, ler a resposta), com ajustes para a pausa cair de cerca de 5 segundos para algo entre 1,5 e 3. Não usa modelo de voz em tempo real; a sensação é de conversa, não de instantâneo.

### V1 — A voz do maestro

**O que construir**

- Serviço de fala no processo principal, com dois provedores atrás da mesma interface:
  - **Na nuvem** (voz natural): a chave fica no cofre global e nunca vai para a tela. O áudio chega em fluxo, para começar a tocar na primeira frase.
  - **Do sistema** (reserva, sem chave e sem internet): a voz do próprio sistema operacional.
- Leitura frase por frase: o texto do maestro é cortado em frases conforme chega, e cada frase vai para a fila de fala. Formatação que não se fala (listas, código, links) é limpa antes.
- Configurações → Voz: provedor, chave, escolha da voz com botão de ouvir uma amostra, velocidade.
- Botão "ouvir" numa resposta do maestro, para usar a voz mesmo fora do modo voz.

**Pronto quando:** uma resposta do maestro começa a ser falada em menos de um segundo depois da primeira frase escrita, nos dois provedores.

### V2 — Conversa de mãos livres

**O que construir**

- Escuta contínua com detecção de fala: percebe quando você começou e quando parou de falar, e envia sozinho. A transcrição é a local que o Clawos já tem (Whisper), então o áudio da sua fala não sai do computador.
- **Interrupção:** falar por cima faz o maestro parar de falar e ouvir. Usa o cancelamento de eco do microfone; se ainda assim a voz dele disparar a escuta em caixas de som, o limiar sobe enquanto ele fala.
- **Para a pausa ficar curta:**
  - o maestro troca para um modelo mais rápido enquanto o modo voz está ligado e volta ao anterior ao sair;
  - uma confirmação curta ("certo, já vejo") é falada na hora quando a resposta demora mais de um segundo;
  - a fala começa na primeira frase, sem esperar a resposta inteira.
- **Fala de quem conversa:** no modo voz, o maestro recebe a instrução de responder curto, sem formatação, e de avisar em voz quando um gerente termina.
- Controles: silenciar o microfone, e "segurar para falar" como alternativa às mãos livres.

**Pronto quando:** dá para fazer três pedidos seguidos ao maestro, de projetos diferentes, só falando, com menos de 3 segundos entre o fim da fala e o começo da resposta, e interrompê-lo no meio de uma frase.

### V3 — A tela do modo voz

**O que construir**

- Alternância na tela do maestro entre "Texto" e "Voz". O quadro da equipe continua ao lado.
- **Esfera de partículas** no centro, em laranja sobre preto, desenhada do zero (a imagem de referência serve de inspiração para o estilo, não é copiada): alguns milhares de pontos de luz numa esfera, com anéis e traços em volta. Feita em WebGL, sem biblioteca nova.
- **Ela se move com o que está acontecendo:**
  - **parada:** gira devagar e respira;
  - **ouvindo:** as partículas reagem ao volume da sua voz, puxadas para o centro a cada sílaba;
  - **pensando:** a esfera acelera e os anéis orbitam;
  - **falando:** pulsa no ritmo da voz dele, com ondas saindo do centro.
- Embaixo, a transcrição do que você disse e a frase que ele está falando, em texto discreto. A conversa completa continua no modo texto.
- A tela do modo voz é sempre escura, mesmo no tema claro: as partículas são luz, e sobre branco o efeito some.
- Com "reduzir movimento" ligado no sistema, a esfera fica estática e só muda de brilho.

**Pronto quando:** as quatro fases (parada, ouvindo, pensando, falando) são distinguíveis de relance, e a animação mantém 60 quadros por segundo com o maestro trabalhando.

### Limites conhecidos

- A pausa não some: o maestro pensa e chama ferramentas antes de responder. O modelo rápido pode errar mais ao escolher o projeto de um pedido ambíguo; nesses casos ele pergunta.
- Com o provedor na nuvem, o texto das respostas sai do computador para virar áudio. A sua fala continua local.
- A voz é escolhida do catálogo do provedor. Não se clona a voz de uma pessoa real, incluindo a de personagens de filmes.

---

## Decisões tomadas

| #   | Decisão                               | Escolha                                                                                       |
| --- | ------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | Rotina atrasada                       | Atraso de até 1 hora roda sozinho; acima disso, pergunta em Decisões (rodar agora ou pular)   |
| 2   | Resultado da rotina                   | Toda execução deixa um relato curto em Decisões, sem pedir permissão; você só marca como lido |
| 3   | Abrir o Clawos junto com o computador | Ligado por padrão, com a opção em Configurações                                               |
| 4   | Voz                                   | Só a voz do macOS (sem provedor na nuvem, sem chave)                                          |
| 5   | Escuta                                | Mãos livres: detecta quando você começa e para de falar                                       |

## Estado

Tudo implementado na v0.20.0.

- **Rotinas (R1 a R3):** tabelas `routines` e `routine_runs`, agendador no processo principal (confere a cada 30 s, ao abrir e ao acordar do repouso), tela "Rotinas" com histórico, cartões em Decisões e as ferramentas do maestro (`create_routine`, `list_routines`, `update_routine`, `run_routine`).
- **Modo voz (V1 a V3):** fala pela voz do sistema, gerada frase por frase; escuta contínua com detecção de fala e transcrição local; interrupção ao falar por cima; modelo mais rápido só enquanto o modo voz está ligado; esfera de partículas em WebGL.

Diferenças em relação ao plano original:

- Não há provedor de voz na nuvem nem tela de chave: a voz e a velocidade são escolhidas no próprio modo voz.
- "Segurar para falar" não foi feito; o controle é ligar e desligar o microfone.
- O botão "ouvir" em respostas fora do modo voz não foi feito.
- Perguntas do maestro (aprovar uma rotina, um projeto) aparecem como cartão na tela do modo voz e são respondidas com um clique, não por voz.
- O modo voz só funciona com a tela do maestro aberta: ao trocar de tela, o microfone fecha.

Não verificado: escuta com microfone e caixas de som reais (os testes usaram áudio sintético no lugar do microfone, com a saída muda), e o modo voz fora do macOS.
