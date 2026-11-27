/* Ajustes visuais por monstro (equivale ao campo "scale" de card_visual no banco planejado — doc fase1/04).
 * size: multiplica o tamanho padrão (maior medida no chão ≈ 1,2× a carta).
 * Valores escolhidos pelo responsável olhando o visualizador (2026-11-27):
 * "o Big Jaws está muito grande e o N.As.H. Knight muito pequeno — inverte os tamanhos".
 * Tamanho aparente antes do ajuste: Big Jaws ≈ 1,8× o do N.As.H. → trocar = ×0,55 e ×1,8. */
export const MODEL_CONFIG = {
  big_jaws: { size: 0.55 },
  nash_knight: { size: 1.8 },
  buzzsaw_shark: { size: 0.7 },   // "serra pode ser menor também" (responsável, 2026-11-27)
  abyss_shark: { size: 1.0 },
};
export function sizeOf(id) { return (MODEL_CONFIG[id] && MODEL_CONFIG[id].size) || 1; }
