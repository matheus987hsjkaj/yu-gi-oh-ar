# Resumo de decisão — Fase 1 (2026-11-26)

## O que foi decidido (proposto, aguardando aprovação)
Unity 6 LTS; tapete com marcadores fiduciais como referência espacial comum; núcleo de visão computacional em C++/OpenCV (protótipo antes em Python); identificação por embedding restrita ao deck registrado; .glb + KTX2 sob demanda; animação procedural + famílias de esqueleto; LAN com host autoritativo; nenhum asset ripado. Lista completa: `docs/decisoes/README.md`.

## Por que foi decidido
- O Godot não acessa a câmera no Quest; a Meta oferece caminho oficial (e com amostras) em Unity.
- O tapete com marcadores transforma "achar cartas no mundo" em "olhar 18 retângulos fixos", e dá um sistema de coordenadas comum para o celular e o Quest sem internet.
- Restringir a busca ao deck reduz de ~14.900 artes para ~60 candidatos.
- A animação procedural garante as 4 categorias para qualquer carta desde o primeiro dia.

## Alternativas avaliadas
Unreal, Godot; ARCore Cloud Anchors, Meta Shared Spatial Anchors, detecção sem marcadores; hash perceptual, OCR puro, YOLO; Photon; FBX/AssetBundles; Mixamo, AccuRIG, Rigify, Auto-Rig Pro; Meshy, Tripo, TRELLIS.2, Hunyuan3D 2.1, Stable Fast 3D, TripoSR.

## Arquivos criados
`README.md`, `.gitignore`, `docs/fase1/01…08`, `docs/fase1/08-tabela-cartas.generated.md`, `docs/decisoes/README.md`, `docs/para-chatgpt/*`, `data/cards/initial_set.json`, `tools/card-data/{selection.tsv, fetch_selection.sh, build_initial_set.py}`.

## O que já foi testado
- ✅ Scripts de dados das cartas: 61/61 cartas baixadas da YGOPRODeck, nomes conferidos automaticamente; JSON e tabela gerados.
- ✅ Contagem do catálogo completo: 14.709 cartas, 9.453 monstros, 14.881 artes.
- ❌ Nenhum teste de visão computacional, de desempenho ou de dispositivo foi feito ainda: **todas as metas de precisão, fps e tamanho são estimativas.**

## Problemas que permanecem
Associação das cartas com os personagens não verificada; experiência de declarar ataques indefinida; hardware do responsável desconhecido; questão jurídica de IP; reprodução de clips em .glb carregados em tempo de execução não validada; resolução da câmera do Quest para identificação não medida.

## Próximo passo recomendado
Aprovar ou ajustar as decisões → responder as perguntas abertas (doc 07) → iniciar o M2.1 (gerador do tapete) e o M2.3 (protótipo Python).
