# ADR 0019 — Estado do campo + comandos de voz + calculadora de Pontos de Vida

**Status:** APROVADA pelo responsável em 2026-11-26 · Substitui as ADRs 0009 e 0011

## Decisão
1. **Sem sistema de regras.** O jogador joga; o app dá vida ao campo.
2. **Estado do campo (obrigatório, automático pela câmera):** qual carta está em cada zona, posição (ataque/defesa), face para cima/para baixo, entradas e saídas. É o que define onde aparece cada monstro e qual animação toca, e é o que os aparelhos sincronizam entre si.
3. **Comandos de voz (principal) + toque (plano B):** "*<monstro> ataca <monstro>*", "ativo *<carta>*", "destruir *<monstro>*", "fim de turno". O reconhecimento só precisa entender os **nomes das cartas presentes no campo** naquele momento (+ apelidos cadastrados) → vocabulário pequeno e mais robusto. Candidato: **Vosk** (Apache-2.0, offline, PT-BR, Android/Quest) — **precisão ainda a medir**.
4. **Calculadora de Pontos de Vida na tela:**
   - PV de cada jogador sempre visíveis (início 8000, configurável).
   - Somar/subtrair com teclado numérico e botões rápidos (ex.: −100, −500, −1000, ÷2, +1000).
   - **Desfazer** e **histórico** (quem alterou, quanto, quando).
   - Opcional por voz: "*perdi 2100*", "*ganhei 1000*", "*metade*".
   - **Sincronizada** entre os aparelhos (faz parte do estado compartilhado). Se dois alterarem ao mesmo tempo, as duas alterações entram no histórico em ordem de chegada, e o histórico permite corrigir.
   - Animação visual de dano/cura nos PV; ao chegar a 0, animação de fim de duelo, confirmada pelo jogador (o app não declara vencedor sozinho).
   - **Nenhum cálculo automático** de dano de batalha: o jogador informa o valor.

## Alternativas consideradas
- Sistema de regras em níveis (ADR 0011): mais complexo e com risco de sair de sincronia com a mesa física.
- Motor completo de efeitos (ocgcore, licença AGPL): descartado desde a ADR 0011.
- Só animações, sem PV: rejeitado pelo responsável, porque os PV são úteis no duelo.

## Consequências
- A Fase 5 (multiplayer) fica mais simples: sincroniza estado do campo + PV + eventos.
- Nova trilha de pesquisa: **reconhecimento de voz offline em PT-BR** (precisão com nomes de cartas em inglês e português, ruído da mesa, duas pessoas falando).
- A calculadora de PV pode ser feita cedo, porque não depende da câmera, e já é útil sozinha.
