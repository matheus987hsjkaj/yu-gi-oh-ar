package com.ks.yugiohar

import org.opencv.core.Mat

/**
 * Estado das casas de monstro: quem está em cada uma, ATK/DEF, quando entra e quando sai. Usa uma casa por chamada.
 * Entrada: 1 leitura forte (≥ [SURE] pontos) ou 2 iguais seguidas. Saída: 3 leituras (ao longo de ≥ 0,8 s) em que a casa mudou e a carta não é achada.
 */
class Zones(private val id: CardId, private val listener: Listener) {
    interface Listener {
        fun entered(zone: Field.Zone, card: CardId.Card, defense: Boolean)
        fun turned(zone: Field.Zone, defense: Boolean)
        fun left(zone: Field.Zone)
        fun read(zone: Field.Zone, result: CardId.Result?)
    }

    private class State {
        var card: CardId.Card? = null
        var defense = false
        var look: Mat? = null            // retrato da casa quando a carta foi lida
        var seen: Mat? = null            // retrato da última leitura sem carta
        var seenAt = 0L
        var pending: CardId.Result? = null
        var misses = 0
        var missedAt = 0L
        var checks = 0
    }

    private val states = HashMap<String, State>()
    private var next = 0

    fun reset() { states.values.forEach { it.look?.release(); it.seen?.release() }; states.clear() }

    /** Lê a próxima casa visível. [w], [h] = tamanho de [gray]; [now] em ms. */
    fun step(gray: Mat, hField: DoubleArray, now: Long) {
        val all = Field.MONSTER_ZONES
        for (i in all.indices) {
            val zone = all[(next + i) % all.size]
            val q = Field.cardCorners(zone, 0).map { Field.apply(hField, it[0], it[1]) }.toTypedArray()
            if (!Field.inside(q, gray.cols(), gray.rows(), 4.0)) continue
            next = (next + i + 1) % all.size
            if (read(zone, gray, hField, now)) return          // casa sem novidade é barata: segue para a próxima
        }
    }

    /** true se rodou o reconhecimento (caro). */
    private fun read(zone: Field.Zone, gray: Mat, hField: DoubleArray, now: Long): Boolean {
        val s = states.getOrPut(zone.name) { State() }
        val look = id.patch(gray, hField, zone)
        val card = s.card
        if (card != null) {
            val same = s.look?.let { id.similarity(it, look) } ?: 0.0
            if (same > SAME && ++s.checks % 8 != 0) { s.misses = 0; look.release(); return false }
        } else if (s.pending == null && s.seen?.let { id.similarity(it, look) > UNCHANGED } == true && now - s.seenAt < RETRY_MS) { look.release(); return false }
        val r = id.identify(gray, hField, zone)
        listener.read(zone, r)
        if (r != null && r.accepted) {
            s.misses = 0
            val confirmed = r.score >= SURE || s.pending?.card?.passcode == r.card.passcode || card?.passcode == r.card.passcode
            if (!confirmed) { s.pending = r; look.release(); return true }
            s.pending = null
            if (card == null || card.passcode != r.card.passcode) {
                if (card != null) listener.left(zone)
                s.card = r.card; s.defense = r.defense; listener.entered(zone, r.card, r.defense)
            } else if (s.defense != r.defense) { s.defense = r.defense; listener.turned(zone, r.defense) }
            s.look?.release(); s.look = look
            return true
        }
        s.pending = null
        if (s.card != null) {
            val same = s.look?.let { id.similarity(it, look) } ?: 0.0
            // casa parecida com a da carta: reflexo ou ângulo ruim, não é retirada
            if (same >= GONE) s.misses = 0
            else { if (s.misses++ == 0) s.missedAt = now }
            // borrão dura pouco: só sai se continuar sumida por um tempo
            if (s.misses >= 3 && now - s.missedAt >= GONE_MS) { s.card = null; s.misses = 0; s.look?.release(); s.look = null; listener.left(zone) }
            look.release()
        } else { s.seen?.release(); s.seen = look; s.seenAt = now }
        return true
    }

    companion object {
        const val SURE = 14
        const val SAME = 0.6
        const val GONE = 0.45
        const val GONE_MS = 800L
        const val UNCHANGED = 0.85
        const val RETRY_MS = 2500L
    }
}
