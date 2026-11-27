"""Modelo padrão da disposição das zonas (Master Rule atual), independente de cor ou arte do tapete.

Cada metade do campo (um jogador) é uma grade de 2 linhas x 7 colunas, vista pelo próprio jogador:
  linha 0 (mais perto do centro da mesa): [Field] [Monster 1..5] [Graveyard]
  linha 1 (mais perto do jogador):        [Extra Deck] [Spell/Trap 1..5] [Main Deck]
As zonas de Pêndulo são a S/T 1 e a S/T 5 (extremidades), conforme as regras atuais.
Entre os dois jogadores: 2 Extra Monster Zones, alinhadas com as colunas dos Monsters 2 e 4 (colunas 2 e 4).
Banished: não é padronizada entre tapetes; tratamos como opcional.

Coordenadas "de grade" de uma metade: (col, row) com col 0..6 e row 0..1, no referencial DO JOGADOR DAQUELA METADE.
"""

ROLE_GRID = {
    (0, 0): "FIELD", (1, 0): "MONSTER_1", (2, 0): "MONSTER_2", (3, 0): "MONSTER_3",
    (4, 0): "MONSTER_4", (5, 0): "MONSTER_5", (6, 0): "GY",
    (0, 1): "EXTRA_DECK", (1, 1): "ST_1_PENDULUM_L", (2, 1): "ST_2", (3, 1): "ST_3",
    (4, 1): "ST_4", (5, 1): "ST_5_PENDULUM_R", (6, 1): "MAIN_DECK",
}
EMZ_COLS = (2, 4)          # colunas (no referencial do jogador de baixo) das Extra Monster Zones
CARD_W_MM, CARD_H_MM = 59.0, 86.0
CARD_RATIO = CARD_W_MM / CARD_H_MM
