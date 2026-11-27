# 02 — Reconhecimento de cartas

> Fase 1 · Status: **PROPOSTA** · 2026-11-26

## 1. O problema dividido em partes

| Requisito | Como resolvemos | Custo computacional |
|---|---|---|
| Onde está o campo? | Marcadores ArUco/AprilTag no tapete → homografia | Muito baixo |
| Há uma carta nesta zona? | Diferença entre a zona retificada e o fundo conhecido do tapete | Muito baixo |
| Ataque ou defesa? | Proporção e orientação do retângulo da carta dentro da zona (retrato × paisagem) | Muito baixo |
| Face para cima ou para baixo? | Classificador simples do verso padrão da carta (padrão marrom conhecido) | Baixo |
| **Qual carta é?** | Embedding da ilustração + busca entre os candidatos | Médio, mas **só quando algo muda** |
| Cartas com ilustrações parecidas ou artes alternativas | Top-2 com margem pequena → OCR do nome ou cor da moldura | Médio, ocasional |
| Movimentação | Máquina de estados por zona com histerese temporal | Muito baixo |

**Ideia central de desempenho:** a IA de identificação **não roda em todos os quadros**. Ela só roda quando o estado de uma zona muda (carta nova ou carta virada). No resto do tempo, só fazemos checagens baratas de "nada mudou nesta zona".

## 2. Pipeline detalhado

```
Quadro da câmera
  │
  ├─► (a) Detectar marcadores do tapete ── falhou? → manter última pose válida (até X s)
  │
  ├─► (b) Retificar o tapete para uma imagem de cima, em escala fixa (ex.: 4 px/mm)
  │
  ├─► (c) Para cada zona (posições fixas em mm):
  │        • diferença contra o fundo → ocupada/vazia
  │        • retângulo mínimo da carta → orientação (0°/90°) e "inclinação" real
  │        • verso detectado? → FACE_DOWN
  │
  ├─► (d) Só se a zona mudou: recortar a ilustração (região conhecida da carta:
  │        o quadro da arte tem posição fixa nas cartas padrão; Pêndulo e Link têm layouts diferentes)
  │        → embedding (ex.: 384 dimensões) → similaridade de cosseno
  │
  ├─► (e) Candidatos: primeiro o DECK REGISTRADO do jogador (~40–75 cartas),
  │        depois o índice completo (~14.900 artes) se a confiança for baixa
  │
  └─► (f) Desempate (top-1 vs top-2 próximos): moldura (cor = tipo de carta),
           OCR do nome; o código de 8 dígitos (passcode) costuma ser pequeno demais
           para o celular a uma distância normal (ver seção 4)
```

### 2.1 Por que restringir ao deck registrado

Antes do duelo, o jogador cadastra a decklist no app (por arquivo `.ydk`, que é o formato comunitário padrão, ou escaneando carta por carta). Com isso, o problema de identificação cai de **~14.900 artes** para **~60 cartas**. A precisão sobe muito e o custo cai. O índice completo continua lá como alternativa.

### 2.2 Por que embedding em vez de hash perceptual ou OCR puro

- **Hash perceptual** (pHash/dHash): rápido, mas projetos públicos relatam falhas com reflexo de luz e cartas holográficas. Sleeves (protetores) brilhantes agravam o problema. Pode servir como **pré-filtro**, não como decisão final.
- **OCR puro:** depende de texto pequeno e legível. Em resolução de celular a 50–70 cm da mesa, o nome tem poucos pixels de altura (conta na seção 4). Serve como **desempate**, não como método principal.
- **Embedding** (DINOv2-small, Apache-2.0, ou uma CNN menor com fine-tuning): robusto a iluminação, perspectiva residual e pequenos reflexos. Projetos públicos de scanners de cartas usam exatamente esse pipeline (detectar → corrigir perspectiva → DINOv2 → busca por similaridade).
- **Detector YOLO:** **não é necessário** no nosso caso, porque o tapete já diz onde as cartas estão. Isso evita a licença AGPL do Ultralytics e economiza dezenas de milissegundos por quadro.

### 2.3 Índice de referência

- Para cada arte (`card_images[].id` da YGOPRODeck, incluindo artes alternativas), gerar o embedding **no PC durante a construção do pacote de conteúdo** e guardar só o vetor (float16, 384 dimensões ≈ 768 bytes).
- 14.881 artes × 768 B ≈ **11 MB** para o índice global inteiro. Cabe tranquilamente no aparelho.
- As imagens das cartas **não precisam ir para o aparelho** para o reconhecimento funcionar.

## 3. Rastreamento e eventos

Cada zona tem uma máquina de estados:

```
VAZIA ──(ocupada por N quadros)──► IDENTIFICANDO ──(confiança ≥ limiar)──► CONFIRMADA(carta, posição)
  ▲                                       │                                   │
  └──────────(vazia por M quadros)────────┴───────────────────────────────────┘
CONFIRMADA ──(orientação mudou por N quadros)──► evento PositionChanged
CONFIRMADA ──(verso aparece / some)──► evento Flipped
```

Valores iniciais de N e M (ex.: N = 5 quadros a 15 fps ≈ 0,3 s) serão calibrados com vídeos reais na Fase 2. **A mão do jogador** sobre a carta é o caso mais comum de oclusão: a histerese impede que uma mão passando "destrua" um monstro.

## 4. Conta de resolução (precisa ser validada na prática)

Suposições: tapete de ~60 cm visto inteiro na largura da imagem de 1920 px.

- ≈ 32 px/cm → carta (5,9 × 8,6 cm) ≈ **190 × 275 px**. É suficiente para embedding da ilustração.
- Nome da carta (≈ 3 mm de altura de letra) ≈ **10 px**. OCR é possível, mas no limite.
- Passcode (≈ 1,5 mm) ≈ **5 px**. **Não é confiável.**
- **Quest:** a câmera passthrough entrega 1280×960 (ou 1280×1280 desde Horizon OS v83). Com a cabeça a ~50–70 cm do campo, a resolução por carta pode ser parecida ou menor. **Risco a medir na Fase 6.** Mitigação: no Quest, a identificação pode ser "emprestada" do estado compartilhado pelo celular, quando houver um na sessão, e o jogador pode aproximar o olhar da carta.

## 5. Casos difíceis conhecidos

| Caso | Abordagem |
|---|---|
| Carta virada para baixo (defesa ou magia baixada) | Não dá para identificar. Se a carta já foi vista antes, a continuidade do rastreamento mantém a identidade. Se não foi, aparece como "carta baixada" (sem modelo), e o dono pode revelá-la no app |
| Sleeves com reflexo | Coletar vídeos com e sem sleeve na Fase 2; avaliar filtros de reflexo e luz difusa |
| Artes alternativas | Todas no índice (a YGOPRODeck lista os IDs das imagens alternativas) |
| Cartas Pêndulo nas zonas de Pêndulo | Layout de arte diferente (mais largo); recorte específico por tipo de moldura |
| Monstros Link e Xyz com materiais embaixo | Materiais Xyz ficam sob a carta: identificar só a de cima; o número de materiais pode ser informado no app |
| Ataque declarado | **Não é observável na mesa.** Exige interação: tocar na tela, gesto, voz ou um "empurrão" da carta para frente. Decisão de experiência a discutir (ver documento 05 e o relatório para o ChatGPT) |

## 6. Ferramentas avaliadas

| Ferramenta | Licença | Papel | Integra? |
|---|---|---|---|
| OpenCV 4.x (`objdetect.aruco`) | Apache-2.0 | Marcadores, homografia, contornos | **Sim**, núcleo |
| AprilTag 3 | BSD-2 | Alternativa ao ArUco (mais robusto a ruído) | Testar na Fase 2 |
| DINOv2-small | Apache-2.0 | Embedding | **Candidato principal** |
| ONNX Runtime | MIT | Executar o embedding no aparelho | Candidato |
| Unity Inference Engine | Licença Unity | Executar o embedding no aparelho | Candidato |
| Tesseract / PaddleOCR | Apache-2.0 | OCR de desempate | Candidatos (PaddleOCR tem modelos mobile) |
| Ultralytics YOLO | **AGPL-3.0** | Detecção | **Evitar** (desnecessário e com licença restritiva) |
| Projetos de referência: `tcg-vision`, `tcg-scan`, `mtg_card_detector` | Variadas | Estudo de arquitetura | Ler, não copiar sem checar a licença |

## Fontes

- [tcg-vision](https://github.com/IfanTsai/tcg-vision) · [tcg-scan](https://github.com/dafepro/tcg-scan) · [Card-Scanner (MTG)](https://github.com/IsaacAGz/Card-Scanner) · [mtg_card_detector](https://github.com/hj3yoo/mtg_card_detector) · [card-scanner (Pokémon)](https://github.com/jslok/card-scanner)
- [Passthrough Camera API Overview](https://developers.meta.com/horizon/documentation/unity/unity-pca-overview/)
