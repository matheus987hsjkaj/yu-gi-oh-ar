# Registro de decisões (ADR)

Cada decisão importante recebe um número. Uma decisão **não é apagada**: quando muda, criamos uma nova que a substitui.
Status possíveis: PROPOSTA → APROVADA → SUBSTITUÍDA.

| # | Decisão | Status | Documento |
|---|---|---|---|
| 0001 | Unity 6 LTS como motor (Godot eliminado: no Quest não dá acesso à câmera; Unreal pesado em mobile) | PROPOSTA | fase1/01 §3 |
| 0002 | Tapete impresso com marcadores fiduciais como referência espacial comum | PROPOSTA | fase1/01 §2.1, fase1/05 §2 |
| 0003 | Núcleo de visão computacional em C++/OpenCV compartilhado entre Android e Quest; protótipo antes em Python | PROPOSTA | fase1/01 §2.2, fase1/07 |
| 0004 | Identificação por embedding da arte com busca restrita ao deck registrado; OCR só para desempate; sem YOLO | PROPOSTA | fase1/02 |
| 0005 | glTF (.glb) + KTX2 + meshopt como formato da biblioteca de modelos, carregado em tempo de execução | PROPOSTA (validar R8) | fase1/04 |
| 0006 | Animação em duas camadas: procedural universal + clips por família de esqueleto | PROPOSTA | fase1/03 §4 |
| 0007 | Multiplayer em LAN, host autoritativo, fusão de observações; sem internet | PROPOSTA | fase1/05 §3 |
| 0008 | Nenhum asset ripado de jogos oficiais; todo asset com origem e licença registradas | PROPOSTA | fase1/03 §1 |
| 0009 | O sistema representa o duelo, mas não arbitra as regras; ataques e efeitos são declarados pelo jogador | SUBSTITUÍDA pela 0019 | fase1/05 §3.4 |
| 0010 | Texto de efeito e imagens de cartas não são versionados no repositório | PROPOSTA | fase1/04 §7 |
| 0011 | Sistema de regras em níveis: R1 (estado estrutural) + R2 (validação leve), sempre assistivo; motor completo (ocgcore/AGPL) descartado. **Substitui a 0009 se aprovada** | SUBSTITUÍDA pela 0019 | fase1/09 §3 |
| 0013 | Colaboração com o ChatGPT encerrada: as tarefas de revisão, pesquisa de cartas/anime e design de experiência passam ao Claude, com validação do responsável. Os relatórios em `docs/para-chatgpt/` ficam como histórico | APROVADA (2026-11-26) | — |
| 0014 | Referência espacial = tapete comum **registrado** (T1) + detecção genérica (T2) + cartas-marcador opcionais (T3). **Revisa a 0002** | PROPOSTA | fase1/10 §5 |
| 0015 | Modo principal no celular sem depender do ARCore (pose pelo tapete + calibração da câmera) | PROPOSTA | fase1/10 §3 |
| 0016 | Geração 3D via GPU grátis na nuvem (Kaggle/Colab); a GPU local AMD RX 5700 não roda os geradores | PROPOSTA | fase1/10 §2 |
| 0017 | Só dependências compatíveis com uso comercial; conteúdo Konami isolado em pacotes; consulta jurídica antes de qualquer venda | PROPOSTA | fase1/10 §4 |
| 0018 | **Cadastro do deck físico**: o jogador fotografa cada carta uma vez; essas fotos são a referência principal (réplicas, artes alternativas, idioma, sleeve); banco oficial como apoio | PROPOSTA | fase2/experimento-04 |
| 0019 | **Sem sistema de regras.** Estado do campo (pela câmera) + **comandos de voz** offline (toque como plano B) + **calculadora de Pontos de Vida** na tela, sincronizada entre aparelhos. **Substitui a 0009 e a 0011** | APROVADA (2026-11-26) | decisoes/0019 |
| 0020 | **Cadastro do tapete em 2 etapas**: foto de cima → zonas; foto vazia na posição do suporte → mapeamento por pontos da arte (SIFT + homografia). Tapete liso: plano B (tocar nos cantos) | PROPOSTA | fase2/experimento-07 |
| 0021 | **Cada aparelho cuida da sua metade** (ideia do responsável): cadastra e identifica com precisão a metade mais próxima; a posição da metade de longe é estimada pela simetria do tapete (só para desenhar); as cartas do oponente vêm do aparelho dele (sincronizado). Modo de 1 aparelho só continua precisando do campo inteiro | PROPOSTA | fase2/experimento-09 |
| 0012 | Nenhuma recomendação de compra de óculos antes do fim da Fase 2 (teste de resolução simulada) | PROPOSTA | fase1/09 §2 |
