# Experimento 10 — Primeiros monstros 3D animados sobre o tapete (navegador)

> 2026-11-27 · Código: `web-ar-teste/ar3d.js`, `web-ar-teste/modelos.html` · Modelos: 4 arquivos .glb enviados pelo responsável (origem a confirmar — **não publicados**)

## Modelos recebidos (medidos)
| Modelo | Triângulos | Arquivo | Texturas | Ossos | Animações |
|---|---|---|---|---|---|
| Abyss Shark | 24.992 | 4,9 MB | 51 | 9 | Summon, Idle, Attack, Damage, Destroy |
| Surfacing Big Jaws | 24.991 | 3,2 MB | 42 | 9 | idem |
| Buzzsaw Shark | 24.994 | 5,3 MB | 24 | 12 | idem |
| N.As.H. Knight | 25.766 | 2,1 MB | 3 | 3 | idem (+ efeito de onda de choque) |
Seguem as especificações do projeto: escala em metros, pivô na base, ~25 mil triângulos, as 4 categorias de animação + Idle, nomes de ossos padronizados (root/body/spine_NN/head). **A otimizar:** muitas texturas separadas nos tubarões (atlas único).

## O que foi feito
1. **Visualizador** (`modelos.html`): escolher monstro, tocar animações, girar/aproximar, carta 59×86 mm como referência, enquadramento automático, abrir .glb do aparelho.
2. **Camada 3D na página de AR** (`ar3d.js`): pose da câmera calculada da homografia do cadastro (zona ≈ 62×89 mm; lente estimada 68° horizontal, ajustável por `?fov=`), monstro em pé sobre a zona, olhando para o oponente; Summon ao entrar, giro para DEF, Destroy ao sair; botões Atacar/Dano/Destruir; anel de invocação.
3. **Modelos do próprio aparelho**: botão "Carregar meus modelos (.glb)" — os arquivos não saem do celular (permite testar sem publicar modelos de origem incerta).

## Resultados (testados — Chromium automatizado, WebGL por software, câmera falsa)
- Os 4 modelos carregam em < 0,4 s, sem erros; 5 animações cada.
- Sequência: carta entra em M3 → **Summon**; carta girada → **DEF** (monstro de lado); carta sai → **Destroy**; carta no lado do oponente → nada (cada aparelho cuida da sua metade).
- Modelo carregado do "aparelho" (input de arquivo) aparece corretamente.
- Leitura das zonas: ~11–21 ms/quadro, ~7 leituras/s com WebGL por software.

## Limitações
- Lente (campo de visão) **estimada**: tamanho/inclinação do monstro podem ficar um pouco errados no celular real.
- Monstro de teste escolhido manualmente (ainda sem identificação da carta).
- Mão sobre a zona ainda pode invocar se ficar > ~0,5 s.
- Tudo testado com câmera falsa; falta o teste no Poco.
