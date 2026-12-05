/* Ajustes visuais por monstro (equivale ao campo "scale" de card_visual no banco planejado — doc fase1/04).
 * size: multiplica o tamanho padrão (maior medida no chão, animado, ≈ comprimento da carta; altura ≤ 9 cm).
 * Atualização 2026-12-04 (diagnóstico 21h15): nash_knight 1.8 → 1.0 (o .glb atual mede 8,6 cm no chão sem fator; com 1.8 ficava 15 cm, "muito grande"); silent_honor_ark 1.0 → 1.25 (é baixo: 3,5 cm de altura, "muito pequeno").
 * Valores escolhidos pelo responsável olhando o visualizador (2026-11-27):
 * "o Big Jaws está muito grande e o N.As.H. Knight muito pequeno — inverte os tamanhos".
 * Tamanho aparente antes do ajuste: Big Jaws ≈ 1,8× o do N.As.H. → trocar = ×0,55 e ×1,8. */
export const MODEL_CONFIG = {
  big_jaws: { size: 0.55, passcode: 55697723, aliases: ["surfacing_big_jaws", "surfacing big jaws"] },      // Surfacing Big Jaws
  nash_knight: { size: 1.0, passcode: 34876719, aliases: ["n.as.h._knight", "nash"] },    // N.As.H. Knight
  buzzsaw_shark: { size: 0.7, passcode: 7150545, aliases: ["serra", "buzzsaw"] },   // "serra pode ser menor também" (responsável, 2026-11-27)
  abyss_shark: { size: 1.0, passcode: 61496006, aliases: ["abyss"] },
  // Modelos animados de 2026-11-28 (Downloads\Modelos 3D\animados). Passcodes tirados de cartas-indice.json pelo nome
  // da carta; a carta de cada arquivo foi deduzida pelo nome do arquivo (confirmar com o responsável).
  cristal_shark: { size: 1.0, passcode: 98881700, aliases: ["crystal_shark"] },                 // Crystal Shark
  drake_shark: { size: 1.0, passcode: 81096431 },                                                // Drake Shark
  hydrojato: { size: 1.0, passcode: 90315086, aliases: ["hydrojet", "hydrojet_shark"] },        // Hydrojet Shark
  hope_ray_lancer: { size: 1.0, passcode: 1269512 },                                             // Full Armored Utopic Ray Lancer
  shark_drake: { size: 1.0, passcode: 65676461 },                                                // Number 32: Shark Drake
  shark_drake_leveiss: { size: 1.0, passcode: 7628844 },                                         // Number C32: Shark Drake LeVeiss
  number101_dark: { size: 1.0, passcode: 12744567 },                                             // Number C101: Silent Honor DARK
  silent_honor_ark: { size: 1.25, passcode: 2419596, aliases: ["silent honor ark"] },            // Number 101: Silent Honor ARK
  bahamut_shark: { size: 1.0, passcode: 440556, aliases: ["bahamut"] },                         // Bahamut Shark
  // 2026-12-05: animados no Blender (7 ações: Idle, Summon, Attack, Defense, Defense_Idle, Damage, Destroy); tamanho do .glb normalizado pelo ar3d.
  dark_knight_lancer: { size: 1.3, passcode: 67630394, aliases: ["full_armored_dark_knight_lancer"] },   // Full Armored Dark Knight Lancer (121.384 tris; texturas 4096→1024 na v1.34)
  armor_fortress: { size: 1.65, passcode: 20145685, aliases: ["xyz_armor_fortress"] },                    // Xyz Armor Fortress (19.503 tris, 3,5 MB)
  xyz_remora: { size: 1.0, passcode: 43138260 },                                                 // Xyz Remora (precisa estar no índice: tools/card-data/add_cards.py)
  // 2026-12-05: pasta "animados cd". Spider Shark N37/S37, Crystalzero e Zereort ainda sem arte no índice (não são reconhecidos pela câmera).
  veiss_shark: { size: 1.0, passcode: 613013 },                                                  // Veiss Shark
  spider_shark_n37: { size: 1.0, passcode: 37279508 },                                           // Number 37: Hope Woven Dragon Spider Shark
  spider_shark_s37: { size: 1.15, passcode: 79625003 },                                          // Number S37: Spider Shark (evolução: um pouco maior)
  cristalzero: { size: 1.2, passcode: 62070231, aliases: ["crystalzero"] },                      // Number 94: Crystalzero
  zereot_mygratori: { size: 1.0, passcode: 87640391, aliases: ["zereot mygratori", "migratory_zereort"] },   // Migratory Zereort
};
export function sizeOf(id) { return (MODEL_CONFIG[id] && MODEL_CONFIG[id].size) || 1; }

/** Modelo 3D de uma carta (pelo passcode oficial), ou null se ainda não há modelo. */
export function modelForPasscode(pc) {
  for (const [id, c] of Object.entries(MODEL_CONFIG)) if (c.passcode === pc) return id;
  return null;
}

/** Nome de arquivo (ex.: "Abyss_Shark", "serra") -> id do modelo na configuração (ou o próprio nome). */
export function canonicalId(fileBase) {
  const n = fileBase.toLowerCase().trim().replace(/[\s_-]v\d+$/, "");   // "serra_v5", "Abyss_Shark_v4": versão não faz parte do id
  for (const [id, c] of Object.entries(MODEL_CONFIG)) if (id === n || (c.aliases || []).includes(n)) return id;
  return n;
}
