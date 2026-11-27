# 08 — Conjunto inicial de cartas para testes

> Fase 1 · Status: **RASCUNHO PARA REVISÃO** · Dados obtidos da YGOPRODeck API v7 em 2026-11-26

## O que foi verificado e o que não foi

- ✅ **Verificado pela API:** cada carta existe com este **nome exato em inglês**, e o **passcode, tipo, atributo, nível/rank/link, ATK/DEF e número de artes** são os listados. Nenhum desses valores foi escrito de memória: tudo vem de `data/cards/initial_set.json`, gerado pelo script em `tools/card-data/`.
- ⚠️ **NÃO verificado:** se cada carta foi de fato usada por Yuya, Shark ou Nash no anime. A API não tem essa informação. A seleção segue o arquétipo e o tema (Performapal/Odd-Eyes/Magician; WATER/Fish/Shark/Numbers do Shark e do Nash), e **a associação com o personagem precisa ser revisada** (tarefa sugerida ao ChatGPT, com conferência na Yugipedia).
- ⚠️ **Não é uma decklist legal nem otimizada**: é um conjunto de teste com variedade visual (dragões, humanoides, quadrúpedes, peixes, objetos flutuantes) e de mecânicas (Pêndulo, Fusão, Sincro, Xyz, Link, magias e armadilhas de vários subtipos).
- ⚠️ Nenhum texto de efeito foi copiado para a documentação. Quando for necessário, ele será lido da API e mantido só em cache local.

## Resumo

| Grupo | Cartas | Monstros | Magias/Armadilhas |
|---|---|---|---|
| Yuya — Pêndulo | 27 | 23 | 4 |
| Shark / Nash | 22 | 20 | 2 |
| Genéricas | 12 | 8 | 4 |
| **Total** | **61** | **51** | **10** |

## Família de esqueleto sugerida (primeira proposta, para revisão visual)

| Família | Cartas |
|---|---|
| `dragon_winged` | Odd-Eyes Pendulum, Rebellion, Absolute, Vortex, Meteorburst, Venom, Raging, Wing; Number 32 / C32 Shark Drake (Veiss); Number 37 Hope Woven Dragon Spider Shark |
| `humanoid` | Stargazer, Timegazer, Skullcrobat Joker, Pendulum Sorcerer, Trump Witch, Smile Sorcerer; Number 73 / C73; Crystalzero (?); Ash Blossom; Ghost Belle; Effect Veiler; Masquerena; S:P Little Knight; Accesscode Talker; Abyss Dweller (?) |
| `quadruped` | Hip Hippo, Silver Claw, Monkeyboard (?), Gumgumouton, Odd-Eyes Unicorn, Lizardraw, Cat Shark (?) |
| `serpent_fish` | Big Jaws, Shark Stickers, Hammer Shark, Double Fin Shark, Gazer Shark, Saber Shark, Spear Shark, Abyss Shark, Sword Fish, Bahamut Shark, Nightmare Shark |
| `floating_rigid` | Silent Honor ARK / DARK (?), Shark Fortress, Gatlinghoul (?) |
| `insectoid` | Kaleidoscorp, Maxx "C" |

"(?)" = depende do design real; é preciso olhar a arte. **Revisão sugerida para o ChatGPT e para você.**

## Tabela completa (gerada automaticamente)

Arquivo: [`08-tabela-cartas.generated.md`](08-tabela-cartas.generated.md). Não edite à mão: rode `tools/card-data/build_initial_set.py`.

## Como alterar a lista

1. Edite `tools/card-data/selection.tsv` (grupo + TAB + nome exato em inglês).
2. Rode `tools/card-data/fetch_selection.sh` e depois `python3 tools/card-data/build_initial_set.py`.
3. O script **para com erro** se o nome retornado pela API for diferente do pedido.

## Verificação no anime (2026-11-26)

Fonte: **Yugipedia** (listas de deck das páginas "Yuya Sakaki" e "Reginald Kastle"; Shark e Nash são o mesmo personagem). Resultado completo em `data/cards/anime_usage.json`.

| Grupo | Usadas no anime | Não usadas pelo personagem |
|---|---|---|
| Yuya (27) | **20** | Performapal Skullcrobat Joker, Performapal Smile Sorcerer, Pendulum Call, Odd-Eyes Fusion, Odd-Eyes Absolute Dragon, Odd-Eyes Vortex Dragon, Odd-Eyes Meteorburst Dragon |
| Shark/Nash (22) | **15** | Cat Shark, Abyss Shark, Bahamut Shark, Number 47: Nightmare Shark, Number 37: Hope Woven Dragon Spider Shark, Rank-Up-Magic Barian's Force, Rank-Up-Magic Doom Double Force |

### Trocas sugeridas (todas cartas reais, usadas pelo personagem no anime; ainda NÃO aplicadas)

| Sai | Entra (passcode) | Por quê |
|---|---|---|
| Odd-Eyes Absolute Dragon | **Dark Rebellion Xyz Dragon** (16195942) | Icônico no arco, em 6 listas de deck |
| Odd-Eyes Vortex Dragon | **Beast-Eyes Pendulum Dragon** (72378329) | Fusão de Yuya no anime |
| Odd-Eyes Meteorburst Dragon | **Rune-Eyes Pendulum Dragon** (1516510) | Primeira fusão dele no anime |
| Performapal Skullcrobat Joker | **Performapal Whip Snake** (79967395) | 6 listas |
| Performapal Smile Sorcerer | **Performapal Skeeter Skimmer** (42562690) | 5 listas; anatomia de inseto aquático |
| Pendulum Call | **Hippo Carnival** (18027138) | Magia usada por ele |
| Odd-Eyes Fusion | **Xiangke Magician** (71692913) | 4 listas |
| Cat Shark | **Black Ray Lancer** (74416224) | Xyz clássico do Shark |
| Abyss Shark | **Skull Kraken** (98649372) | 3 listas |
| Bahamut Shark | **Submersible Carrier Aero Shark** (5014629) | Xyz da estratégia de dano |
| Number 47: Nightmare Shark | **Shark Caesar** (14306092) | Xyz do Shark |
| Number 37: Hope Woven Dragon Spider Shark | **Panther Shark** (70101178) | 3 listas |
| Rank-Up-Magic Barian's Force | **Rank-Up-Magic - The Seventh One** (57734012) | Usada por ele |
| Rank-Up-Magic Doom Double Force | **Silent Angler** (90303176) | 3 listas (deck antigo de Nash) |

Observação: o mais importante para os testes de reconhecimento é usar as **cartas físicas que o responsável tem**. A lista final deve ser montada a partir do deck real dele.
