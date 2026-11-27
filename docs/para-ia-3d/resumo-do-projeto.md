# Resumo do projeto — para uma IA de modelagem 3D

> Copie o bloco abaixo para a IA de modelos 3D (Tripo, Meshy, Hunyuan3D, Rodin etc.). Se a ferramenta só aceita prompts curtos, use a seção "Prompts por monstro".

---

## Contexto

Projeto **pessoal e não comercial** de **Yu-Gi-Oh! em realidade aumentada**: os jogadores usam cartas físicas sobre um tapete de duelo, e o celular (e depois um Meta Quest 3) mostra **monstros 3D em pé sobre as cartas**, como hologramas do anime. Os modelos serão vistos **de cima e em ângulo de ~45°, a 50–70 cm**, sobre uma área do tamanho de uma carta (≈ 6 × 9 cm), com altura virtual de ~15–25 cm.

## O que preciso de cada modelo

- **Um único personagem**, corpo inteiro, **sem base/pedestal, sem cenário, sem efeitos** (água, raios, brilhos, partículas) — os efeitos serão feitos à parte.
- **Pose neutra** e simétrica quando possível (asas abertas de forma natural, boca fechada ou levemente aberta), para depois receber esqueleto e animações (invocação, ataque, dano, destruição).
- Fiel à **arte oficial da carta** (silhueta, cores, materiais, detalhes marcantes).
- Formato **.glb** (glTF), com **texturas PBR** (cor base, normal, roughness/metal) em **1024×1024** (2048 só se necessário).
- **Malha leve para celular:** 15–25 mil triângulos (até ~40 mil nos chefes), sem partes soltas flutuando, sem buracos, sem faces internas.
- Escala real coerente, **pivô no centro da base** (pés/barriga), frente do monstro olhando para +Z.
- Se a ferramenta oferecer: topologia em quads/retopologia limpa e auto-rig (quadrúpede/serpente/humanoide conforme o caso).

## Monstros prioritários (primeiro lote)

Imagem oficial de cada um (use como referência de imagem → 3D): `https://images.ygoprodeck.com/images/cards_cropped/<ID>.jpg`

| # | Monstro | ID | Tipo de corpo | Notas |
|---|---|---|---|---|
| 1 | **Number C32: Shark Drake LeVeiss** | 7628844 | dragão-serpente marinho | corpo longo enrolado azul-escuro com escamas, placas brancas/prateadas, chifres-lâmina brancos curvos, nadadeiras com espinhos, orbes rosa/vermelhos brilhantes, número "32" no peito |
| 2 | **Number 101: Silent Honor ARK - Soul Asylum** | 2419596 | nave/criatura mecânica | casco arredondado branco e azul, faixas vermelhas/brancas/azuis, núcleo circular vermelho no centro, barbatanas em lâmina, detalhes dourados/marrons |
| 3 | **Surfacing Big Jaws** | 55697723 | tubarão | tubarão grande saindo da água (modelar **só o tubarão**, sem o jato d'água) — conferir cores na arte |
| 4 | **Buzzsaw Shark** | 7150545 | tubarão | tubarão com lâmina de serra circular — descrever a partir da arte (não inventar) |
| 5 | **Full Armored Dark Knight Lancer** | 67630394 | humanoide de armadura | cavaleiro de armadura preta e magenta, lança vermelha/magenta, asas de lâminas prateadas |
| 6 | **N.As.H. Knight** | 34876719 | nave/cavaleiro mecânico | estilo submarino-nave branco/azul com detalhes vermelhos e dourados |

## Prompts por monstro (texto → 3D, em inglês)

1. *Single serpentine sea dragon, long coiling dark-blue scaled body, white and silver armor plates, multiple curved white horn-blades, spiky fins, glowing red-pink orbs, "32" mark on chest plate, anime monster design, full body, neutral pose, no base, no background, no effects, game-ready, PBR textures, 20k triangles.*
2. *Single mechanical sky battleship creature, rounded white and blue armored hull, red-white-blue striped panels, glowing red circular core at the center, swept-back blade fins, gold and brown accent plates, anime mecha design, full object, no base, no background, no effects, game-ready, PBR textures.*
3. *Single giant shark leaping, stylized anime monster, colors and details from the reference image, full body, neutral pose, no water, no splash, no base, no background, game-ready, PBR textures.*
4. *Single shark with a circular saw blade, colors and details from the reference image, full body, neutral pose, no base, no background, game-ready, PBR textures.*
5. *Single armored knight, black and magenta full armor, red-magenta lance, wings made of silver blades, anime design, full body, neutral standing pose, no base, no background, no effects, game-ready, PBR textures.*

## Avaliação que vou fazer

Silhueta e cores fiéis à carta (1–5), qualidade técnica (buracos, partes derretidas, textura borrada), número de triângulos, tamanho do arquivo. Referência de qualidade desejada: figuras de impressão 3D de fãs (ex.: Number 101 no Cults3D) — **mas com cores**.

## Restrições

Uso pessoal, não comercial. Designs pertencem à Konami/Kazuki Takahashi. Não usar modelos extraídos de jogos oficiais.
