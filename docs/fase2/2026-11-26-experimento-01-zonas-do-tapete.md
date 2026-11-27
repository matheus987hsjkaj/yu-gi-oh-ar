# Experimento 01 — Detecção automática das zonas de um tapete (imagem de referência)

> Fase 2 (antecipado, exploratório) · 2026-11-26 · Script: `vision/prototype-py/detect_zones.py`

## Entrada
Imagem do tapete duplo enviada pelo responsável (`data/mats/tapete_duplo_egipcio/referencia.webp`, 860×771 px).
Aparenta ser a **arte digital** do tapete (perspectiva perfeita), não uma foto. **Pendente:** confirmar e enviar uma foto real.

## Método
Binarizações em vários limiares → contornos → retângulos mínimos → filtro por proporção de carta (59/86 ≈ 0,686, em pé ou deitado) e por "preenchimento" (≥ 85%) → remoção de duplicatas pelo centro.

## Resultado (testado)
- **32 de 32 zonas encontradas**, nenhum falso positivo nesta imagem (ver `2026-11-26-zonas-detectadas-tapete-duplo.png`).
- Estrutura do tapete: 5 linhas — [Deck, S/T×5, Extra] · [GY, Monster×5, Field] · [Banished, EMZ, EMZ, Banished] · espelhado para o outro jogador.

## Problemas observados
1. **Inconsistência de borda:** em algumas zonas foi escolhido o retângulo externo (moldura dourada, ~154×112 px), em outras o interno (verso desenhado, ~86×118 px). Correção prevista: depois de achar a grade, padronizar todas pelo retângulo interno.
2. **As zonas são desenhadas como versos de carta.** Uma carta física virada para baixo sobre a zona pode ser confundida com a zona vazia. Mitigação: comparar com a imagem do tapete vazio registrado (o verso físico difere em cor, borda, brilho e sombra); a testar com fotos reais.

## Oportunidade descoberta
Cada tipo de zona tem **uma cor própria** (laranja = Monster, azul = S/T, verde = Field, cinza escuro = GY, branco = Banished, roxo = Extra Deck, azul-escuro = EMZ, marrom = Main Deck). Os rótulos podem ser sugeridos **automaticamente pela cor + posição**, e o jogador só confirma.

## O que este experimento NÃO prova
Nada sobre fotos reais (perspectiva, luz, reflexo, cartas por cima). É só a prova de que o cadastro automático de um tapete a partir da arte/foto de cima é viável.
