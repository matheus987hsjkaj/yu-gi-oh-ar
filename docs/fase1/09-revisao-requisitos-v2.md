# 09 — Revisão dos requisitos (versão 2): Quest 3 × 3S, sistema de regras e interação natural

> Fase 1 · Status: **PROPOSTA** · 2026-11-26
> Motivo: o responsável enviou uma nova versão dos requisitos. Este documento trata **apenas do que mudou**; o restante continua válido nos docs 01–08.
> ⚠️ A mensagem chegou **incompleta** (cortada em "O ideal é compartilhar: Banco de dados de cartas. Sistema de regras"). Itens posteriores ainda não foram considerados.

## 1. O que mudou em relação à versão 1

| Requisito novo ou reforçado | Impacto |
|---|---|
| Comparar Quest 3S × Quest 3; **não recomendar compra antes de validar** | Seção 2. Nenhuma recomendação de compra até o fim da Fase 2 |
| "Sistema de regras" compartilhado entre os modos | Seção 3. **Revisa a ADR 0009** |
| "Interagir naturalmente sem menus constantes" | Seção 4 |
| "O sistema não deve executar decisões que cabem ao jogador" | Reforça a ADR 0009 (ele assiste, não decide) |
| Sem Cardboard/VR Box; passthrough colorido | Já atendido: só Quest 3/3S (doc 06) |
| Arquitetura compartilhada entre os modos | Já atendido (doc 01 §2): só a camada de dispositivo muda |

## 2. Quest 3 × Quest 3S

Fontes: sites de análise (secundários), em geral concordantes. As especificações oficiais da Meta precisam ser conferidas antes de qualquer compra.

| Critério | Quest 3 | Quest 3S | Importa para nós? |
|---|---|---|---|
| Chip / RAM | Snapdragon XR2 Gen 2 / 8 GB | **Igual** | Desempenho de CV + render igual |
| Lentes | Pancake (nitidez em toda a lente) | Fresnel (ponto ideal menor, "god rays") | Sim: legibilidade dos monstros e da interface |
| Resolução por olho | 2064 × 2208 (~25 PPD, estimativa) | 1832 × 1920 (~20 PPD, estimativa) | Média: detalhe dos modelos |
| Campo de visão horizontal | ~110° | ~96° | Média: com a mesa a 60 cm, um campo menor corta parte da arena |
| Passthrough colorido | Sim | Sim | Ambos atendem |
| **Passthrough Camera API** | Suportada | **Suportada** (a documentação da Meta cita os dois) | **Crítico: ambos atendem** |
| Resolução da API de câmera | 1280×960 / 1280×1280 (v83+) | Igual, segundo a documentação | Igual para o reconhecimento |
| Sensor de profundidade dedicado | **Sim** | Não (as fontes divergem sobre a estimativa de profundidade) | Oclusão de mãos e objetos reais sobre os monstros |
| Ajuste de IPD | Contínuo (as fontes divergem sobre a faixa) | 3 posições fixas | Conforto |
| Bateria | ~2,2 h | ~2,5 h | Duelos longos → cabo/bateria externa |
| Preço (EUA, 2026) | US$ 599,99 (512 GB) | US$ 349,99 (128 GB) / 449,99 (256 GB) | Custo-benefício |

**Avaliação preliminar (sem recomendação de compra):**
- Para o **nosso pipeline de reconhecimento**, os dois parecem equivalentes: mesmo chip e mesma API de câmera.
- O Quest 3 se destaca na **qualidade visual** e na **oclusão** (sensor de profundidade).
- **O que precisa ser validado antes de decidir:** (1) se 1280×960 basta para identificar cartas a ~50–70 cm (teste possível na Fase 2 simulando a resolução com o celular, **sem comprar nada**); (2) se a oclusão sem sensor de profundidade é aceitável no 3S (só testável com o aparelho).

## 3. Sistema de regras: proposta de revisão da ADR 0009

A ADR 0009 dizia: "o sistema não arbitra as regras". O novo requisito pede um sistema de regras compartilhado. Propomos **níveis de profundidade**, e a escolha fica com o responsável:

| Nível | O que faz | Viável com cartas físicas? | Esforço |
|---|---|---|---|
| **R0 — Representação** | Mostra o que está na mesa | ✅ | Baixo |
| **R1 — Estado estrutural** | Turno, fase, LP, zonas, contagem de materiais Xyz, quem é o dono; cálculo de batalha por ATK/DEF (**sugere** o dano, o jogador confirma) | ✅ | Médio |
| **R2 — Validação leve** | Avisos não bloqueantes: "Odd-Eyes Rebellion veio do Extra Deck — invocação Xyz?", "zona já ocupada", "Pêndulo fora da escala" | ✅ com limites | Médio-alto |
| **R3 — Motor completo de efeitos** | Resolve cadeias e efeitos automaticamente | ❌ **Não recomendado** | Muito alto |

**Por que o R3 não serve aqui (mesmo existindo motores prontos):**
- O motor aberto mais completo é o **ocgcore do EDOPro/YGOPro** (C++ + scripts Lua para milhares de cartas), licenciado sob **AGPL-3.0** (confirmar no arquivo LICENSE do repositório).
- Um motor completo precisa conhecer **informação oculta**: mão, ordem do deck, cartas viradas para baixo. Com cartas físicas, a câmera não sabe disso, e o motor sairia de sincronia com a mesa real logo na primeira carta comprada.
- Ele tomaria decisões que cabem ao jogador (alvos, respostas em cadeia), o que **contradiz** o seu requisito.
- A AGPL impõe obrigações de abertura do código que afetam toda a arquitetura.

**Proposta:** implementar **R1 na Fase 5** e **R2 de forma incremental na Fase 7**, numa biblioteca C# pura (`DuelState`), **sem dependência da Unity**, compartilhada pelos dois modos e testável com testes unitários. O jogador sempre confirma; o sistema **sugere e registra, nunca decide**.

Nova ADR proposta: **0011 — Sistema de regras em níveis (R1 + R2 assistivos); motor completo descartado.** Ela substitui a 0009 se aprovada.

## 4. Interação natural, com poucos menus

Princípio: **a mesa é a interface principal.** O app só pergunta quando a câmera não tem como saber.

| Ação | Interação proposta (a refinar com o ChatGPT e testar) |
|---|---|
| Invocar, mudar de posição, virar, remover | Automático pela câmera (nenhum toque) |
| Fase / passar o turno | **Carta-gatilho física** ou área do tapete: tocar a área "fim de turno" com o dedo (detecção de mão na zona). Alternativa: comando de voz |
| Declarar ataque | Celular: um toque no monstro e outro no alvo. Quest: apontar com a mão e pinçar. Opcional físico: deslizar a carta 2–3 cm para frente e voltar |
| Ativar efeito de monstro | Toque longo no monstro / pinça longa no Quest |
| Confirmar uma identificação incerta | Aparece só quando necessário: um cartão flutuante com 2–3 opções |
| LP e dano | Calculado automaticamente a partir do ataque declarado (R1), confirmado com 1 toque |

Isso entra como trilha de **design de experiência** e será prototipado na Fase 4 (celular) e na Fase 6 (Quest).

## Fontes
- [Quest 3 vs 3S (vr.org)](https://vr.org/quest-3-vs-quest-3s) · [tech-insider (2026)](https://tech-insider.org/quest-3s-vs-quest-3-2026/) · [vreddie](https://www.vreddie.com/compare/meta-quest-3-vs-meta-quest-3s) · [The Virtual Reviewer](https://thevirtualreviewer.com/vr-guides/meta-quest-3-vs-quest-3s/)
- [Meta — Passthrough Camera (Android apps)](https://developers.meta.com/horizon/documentation/android-apps/passthrough-camera) · [Meta — PCA Unity overview](https://developers.meta.com/horizon/documentation/unity/unity-pca-overview/)
- [edo9300/ygopro-core (README: AGPL-3.0+)](https://github.com/edo9300/ygopro-core) · [ProjectIgnis](https://github.com/ProjectIgnis) · [ProjectIgnis FAQ](https://projectignis.github.io/faq.html)
