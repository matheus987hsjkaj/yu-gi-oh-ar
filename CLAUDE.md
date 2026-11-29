# Yu-Gi-Oh! AR

## Regras
- Português, curtíssimo: só resultado, sem explicação salvo se pedir.
- Economizar tokens: `grep`/trechos, testes curtos, sem resumos.
- **Nunca pedir para compactar ou abrir conversa nova.** Se não der para reduzir mais, seguir trabalhando assim.
- Neste arquivo: só estado atual, erros a não repetir e próximos passos (sem histórico de versões).
- Nunca inventar resultado de teste. Só ferramentas gratuitas. Não expor chaves.
- Sem modelos extraídos de jogos oficiais. E-mail, fotos pessoais e `.glb` fora do repo.
- Commit/push só testado; não testado vai em `wip-*`, nunca no `main`.

## Projeto
- AR web com cartas físicas e monstros 3D, sem regras de jogo. Final: Unity 6 + Quest 3.
- Celular: Poco X6 Pro (sem ARCore, só camera 0, Brave). PC: RX 5700, sem CUDA.
- `main` = Pages: https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/ (repo matheus987hsjkaj/yu-gi-oh-ar).
- Calculadora de PV: `apps/calculadora-pv/`. Docs: `docs/fase3/`, `docs/decisoes/`.

## Código (`web-ar-teste/`)
- `mat.js` (OpenCV.js 4.10, scripts globais): `findCandidates`, `registerNearHalf` (Analisar tapete), `registerFromH` (campo virtual), `snapGrid` (Fixar campo; nota ≥ 35), `trackFrame`/`acceptKey` (ORB), `readZone`, `identifyCard` (LSH; ≥ 12 pontos, 2º ≤ 1º/2), `findCardNear`/`cardQuad`/`trackCard` (carta como âncora).
- `app.js`: câmera, menu, `vf`/`vfH`, `processFrame` → `onZoneChange`, `identifyZone`, `proposeTracking` (mantém grade se rastreio falha; corrige deriva com `gOff`).
- `ar3d.js` (three.js 0.160): `setGrid`/`updatePose` (FOV 68°), `summon`, `setAnchor`.
- `modelos-config.js`: escalas. `cartas-indice.json`: artes (`tools/card-data/build_art_index.js`).
- Modelos em `content/modelos-teste/` (fora do git).

## Testar
- `python -m http.server 8766` na raiz. Visão em Node: `require('lib/opencv-4.10.0.js')` + `require('mat.js')`.
- Câmera falsa no Chromium: `--use-file-for-fake-video-capture=x.mjpeg` (yuvj420p, 30 fps) ou canvas.

## Estado (2026-11-28)
- `main` = v1.6. GitHub `wip-v1.7` = dc7b42c (v1.7.2, mas com o `index.html` antigo `?v=1.7`: o celular pode ter usado scripts velhos do cache). No disco: v1.7.3, sem commit. Pages aponta para `wip-v1.7`. Git do PC: identidade configurada só no repo.
- v1.7 no disco, sem commit:
  - "Analisar tapete" com celular baixo/perto: `registerAuto` endireita o quadro pela inclinação (`tiltRectifier`, K·R·K⁻¹; sensor + 90/62/52/44/37°) antes de `registerNearHalf`; casas fora da imagem só desempatam a coluna; empate → `monsterSpread` (as 5 Zonas de Monstro têm a mesma cor).
  - Zonas do Pêndulo (ST_1/ST_5): só carta de Pêndulo invoca (sempre ATK); magia/armadilha ou carta não reconhecida ali não invoca nada. Tipo vem de `cartas-tipos.json` (gerado por `tools/card-data/build_card_types.py` a partir de `data/decks` + `data/cards/initial_set.json`). Deck Shark atual não tem Pêndulo.
  - Escala real das casas: `fieldPitchMM` (moldura detectada ≈ 55 × 79 mm no tapete do responsável → passo ≈ 80 × 90 mm; virtual = 72 × 102) → `setPitchMM`. Antes era fixo 72 × 102 e a carta deitada era descartada por tamanho.
  - Identificação 1º pela arte recortada na posição fixa dentro da carta (`identifyCardArt`, `ART_BOX`, 0°/180°; nota = maior grupo de correspondências com o mesmo deslocamento ≤ 70 px; aceita ≥ 10 pontos e 3× o 2º; casa vazia dá até 7), testando a medida e o tamanho nominal encostado em cada lado (`cardVariants`); depois pela carta inteira; depois pela casa.
  - ATK/DEF ao girar a carta (casa continua ocupada, nada avisava): `checkPositions` a cada 0,5 s confere 1 casa com monstro (rodízio), 2 leituras iguais e casa parada → `AR3D.setPosition`; refaz o molde da carta. `track[k].pos` guarda a posição atual.
  - Câmera parada (`fixedCam`), guarda de deformação (`quadDeform` > 15%), `findCardNear` → `def`, posição pela carta (`cardPosition`).
  - AnimationMixer Summon → Defense → Defense_Idle; saída por crossfade para Idle; sem Defense → gira 90°.
  - `modelos-config.js`: 8 modelos animados novos com passcode (do `cartas-indice.json`, carta deduzida pelo nome do arquivo); `canonicalId` ignora `_vN`/` vN`. Scripts com `?v=1.7` (cache do celular).
- Testes da v1.7 (fora do celular): cadastro em 9 vistas simuladas (60–27 cm, de lado, girado) + 2 fotos reais do tapete do usuário (inclinadas, Campo/Cemitério cortados): todos certos. Chrome headless com a foto real como câmera: cadastro 2,5 s, carta deitada na M3 → DEF → Abyss_Shark em Defense_Idle; Zona do Pêndulo: carta desconhecida e magia não invocam, Pêndulo invoca (reconhecimento simulado).
- Foto real do usuário (carta deitada Drake Shark na M3, 1920×1080): v1.6 não achava a carta (escala) e a casa dizia ATK; v1.7 acha (59 × 86 mm, def), reconhece pela arte (17 pontos) e o drake_shark_v1 fica em Defense_Idle (Chrome headless, foto como câmera).
- v1.7.3 (Chrome headless, foto real e versões giradas no plano do tapete): deitada p/ esquerda → DEF; em pé → ATK; deitada p/ direita → DEF; em pé → ATK; entrar já deitada p/ direita → reconhecida e DEF. As imagens giradas são reamostradas (piores que uma foto real).
- Não testado no celular: v1.4 a v1.7.3.

## Erros a não repetir
- Mesa lisa/escura: ORB falha (pouca textura); não depender dele.
- `cardQuad` já saiu espelhado (arte nunca batia).
- Recortar a CARTA, não só a casa (casa deslocada = nome errado).
- Celular baixo: carta parece quadrada; não filtrar 59:86 na imagem.
- Não buscar arte no quadro inteiro (só ruído).
- Moldura impressa do tapete (~69×100 mm) não é carta (aceitar 50–67 × 76–95).
- Foto perto com reflexo: "Analisar tapete" falha; saturação e ORB no tapete aprendido não resolveram.
- Cadastro do tapete com celular inclinado: casas achatadas na imagem (proporção e direção erradas); sempre endireitar pela inclinação antes de procurar casas.
- Penalizar casas fora da imagem desloca a grade 1 coluna quando o campo não cabe na tela.
- Medidas em mm fixas (72 × 102) erram em tapete maior: medir o passo pelo cadastro.
- Posição ATK/DEF pela forma da casa (`readZone`) erra com carta deitada em perspectiva; usar a carta achada.

## Próximos passos
1. Commit em `wip-v1.7` e push; Pages já aponta para `wip-v1.7`. Usuário testa no Poco: Analisar tapete de perto, carta deitada, modelos via "Carregar meus modelos". Se ok: merge no `main` e Pages de volta para `main`.
2. Xyz Remora (43138260): ligada a `xyz_remora` em `modelos-config.js`, mas falta entrar no índice: `python tools/card-data/add_cards.py 43138260` no PC (baixa arte/tipo do YGOPRODeck; o ambiente do Claude não alcança esse site). Script testado só com imagem local (`--img`). Confirmar as cartas deduzidas dos outros 8.
3. Depois: Zonas de Monstro Extra; PV na página; ataque com alvo; magias/armadilhas; sincronizar 2 celulares.
