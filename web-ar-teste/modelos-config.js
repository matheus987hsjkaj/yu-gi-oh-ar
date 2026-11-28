/* Ajustes visuais por monstro (equivale ao campo "scale" de card_visual no banco planejado — doc fase1/04).
 * size: multiplica o tamanho padrão (maior medida no chão ≈ 1,2× a carta).
 * Valores escolhidos pelo responsável olhando o visualizador (2026-11-27):
 * "o Big Jaws está muito grande e o N.As.H. Knight muito pequeno — inverte os tamanhos".
 * Tamanho aparente antes do ajuste: Big Jaws ≈ 1,8× o do N.As.H. → trocar = ×0,55 e ×1,8. */
export const MODEL_CONFIG = {
  big_jaws: { size: 0.55, passcode: 55697723, aliases: ["surfacing_big_jaws", "surfacing big jaws"] },      // Surfacing Big Jaws
  nash_knight: { size: 1.8, passcode: 34876719, aliases: ["n.as.h._knight", "nash"] },    // N.As.H. Knight
  buzzsaw_shark: { size: 0.7, passcode: 7150545, aliases: ["serra", "buzzsaw"] },   // "serra pode ser menor também" (responsável, 2026-11-27)
  abyss_shark: { size: 1.0, passcode: 61496006, aliases: ["abyss"] },
};
export function sizeOf(id) { return (MODEL_CONFIG[id] && MODEL_CONFIG[id].size) || 1; }

/** Modelo 3D de uma carta (pelo passcode oficial), ou null se ainda não há modelo. */
export function modelForPasscode(pc) {
  for (const [id, c] of Object.entries(MODEL_CONFIG)) if (c.passcode === pc) return id;
  return null;
}

/** Nome de arquivo (ex.: "Abyss_Shark", "serra") -> id do modelo na configuração (ou o próprio nome). */
export function canonicalId(fileBase) {
  const n = fileBase.toLowerCase().trim();
  for (const [id, c] of Object.entries(MODEL_CONFIG)) if (id === n || (c.aliases || []).includes(n)) return id;
  return n;
}
