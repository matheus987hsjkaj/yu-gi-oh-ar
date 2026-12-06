package com.ks.yugiohar

import org.opencv.core.Mat
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import java.util.concurrent.Callable
import java.util.concurrent.Executors

/**
 * Estado das casas de monstro: quem está em cada uma, ATK/DEF, quando entra e quando sai. Cada chamada lê até [PARALLEL] casas
 * ao mesmo tempo, primeiro as que mudaram (carta posta, virada ou tirada).
 * Entrada: 1 leitura forte (≥ [SURE] pontos) ou 2 iguais em até 1,5 s. Saída: a casa voltar a parecer vazia (rápido) ou mudar e a carta não ser achada por 3 s (8 s se a casa vazia é conhecida).
 */
class Zones(private val id: CardId, private val listener: Listener) {
    interface Listener {
        fun entered(zone: Field.Zone, card: CardId.Card, defense: Boolean)
        fun turned(zone: Field.Zone, defense: Boolean)
        fun left(zone: Field.Zone)
        fun read(zone: Field.Zone, result: CardId.Result?)
        /** Palpite ainda fraco: hora de ir carregando o modelo. */
        fun likely(card: CardId.Card) {}
    }

    private class State {
        var card: CardId.Card? = null
        var defense = false
        var look: Mat? = null            // retrato da casa quando a carta foi lida
        var seen: Mat? = null            // retrato da última leitura sem carta
        var readAt = -1_000_000L
        var empty: Mat? = null           // retrato da casa antes de a carta chegar
        var pending: CardId.Result? = null
        var pendingAt = 0L
        var misses = 0
        var missedAt = 0L
    }

    private class Job(val zone: Field.Zone, val state: State, val look: Mat, val priority: Int)

    private val states = HashMap<String, State>()
    private val pool = Executors.newFixedThreadPool(PARALLEL)

    fun reset() { states.values.forEach { it.look?.release(); it.seen?.release(); it.empty?.release() }; states.clear() }
    fun close() { reset(); pool.shutdown() }

    /** [gray] = quadro; [hField] = campo(mm) -> pixels dele; [now] em ms. */
    fun step(gray: Mat, hField: DoubleArray, now: Long) {
        val jobs = ArrayList<Job>()
        // retratos tirados de uma versão reduzida com média: na imagem grande o serrilhado faria a casa "mudar" sozinha
        val k = minOf(1.0, LOOK_WIDTH / gray.cols())
        val low = Mat(); if (k < 1) Imgproc.resize(gray, low, Size(), k, k, Imgproc.INTER_AREA) else gray.copyTo(low)
        val hLow = Field.mul(doubleArrayOf(k, 0.0, 0.0, 0.0, k, 0.0, 0.0, 0.0, 1.0), hField)
        for (zone in Field.MONSTER_ZONES) {
            val q = Field.cardCorners(zone, 0).map { Field.apply(hField, it[0], it[1]) }.toTypedArray()
            if (!Field.inside(q, gray.cols(), gray.rows(), 4.0)) continue
            val s = states.getOrPut(zone.name) { State() }
            val look = id.patch(low, hLow, zone)
            val occupied = s.card != null
            val old = if (occupied) s.look else s.seen
            val changed = old != null && id.similarity(old, look) < (if (occupied) CHANGED_CARD else UNCHANGED)
            val priority = when {
                s.pending != null -> 0
                old == null -> 1
                changed -> 2
                now - s.readAt >= (if (occupied) RECHECK_MS else RETRY_MS) -> 3
                else -> -1
            }
            if (priority < 0) look.release() else jobs.add(Job(zone, s, look, priority))
        }
        low.release()
        // as mais urgentes primeiro; entre iguais, a que espera há mais tempo
        jobs.sortWith(compareBy<Job> { it.priority }.thenBy { it.state.readAt })
        jobs.drop(PARALLEL).forEach { it.look.release() }
        val batch = jobs.take(PARALLEL)
        if (batch.isEmpty()) return
        val results = pool.invokeAll(batch.map { j -> Callable { id.identify(gray, hField, j.zone) } }).map { it.get() }
        batch.forEachIndexed { i, j -> apply(j, results[i], now) }
    }

    private fun apply(job: Job, r: CardId.Result?, now: Long) {
        val zone = job.zone; val s = job.state; val look = job.look
        s.readAt = now
        listener.read(zone, r)
        val card = s.card
        if (r != null && r.accepted) {
            s.misses = 0
            val confirmed = r.score >= SURE || s.pending?.card?.passcode == r.card.passcode || card?.passcode == r.card.passcode
            if (!confirmed) { s.pending = r; s.pendingAt = now; listener.likely(r.card); look.release(); return }
            s.pending = null
            if (card == null || card.passcode != r.card.passcode) {
                if (card != null) listener.left(zone)
                else s.seen?.let { if (id.similarity(it, look) < GONE) { s.empty?.release(); s.empty = it; s.seen = null } }
                s.card = r.card; s.defense = r.defense; listener.entered(zone, r.card, r.defense)
            } else if (s.defense != r.defense) { s.defense = r.defense; listener.turned(zone, r.defense) }
            s.look?.release(); s.look = look
            return
        }
        if (now - s.pendingAt > CONFIRM_MS) s.pending = null          // uma leitura ruim no meio não apaga o palpite
        if (card == null) {
            if (r != null && r.score >= LIKELY && r.score >= 2 * r.second) listener.likely(r.card)
            s.seen?.release(); s.seen = look
            return
        }
        val same = s.look?.let { id.similarity(it, look) } ?: 0.0
        // casa parecida com a da carta: reflexo ou ângulo ruim, não é retirada
        if (same >= GONE) s.misses = 0 else { if (s.misses++ == 0) s.missedAt = now }
        val bare = s.empty?.let { id.similarity(it, look) > BARE } == true
        // voltou a ser a casa vazia: sai logo. Só "diferente" (longe, reflexo, mão): sai se continuar assim por um tempo
        val gone = if (bare) s.misses >= 2 && now - s.missedAt >= BARE_MS else s.misses >= 5 && now - s.missedAt >= (if (s.empty == null) GONE_MS else GONE_KNOWN_MS)
        if (gone) {
            s.card = null; s.misses = 0; s.look?.release(); s.look = null; s.seen?.release(); s.seen = look
            listener.left(zone)
        } else look.release()
    }

    companion object {
        const val SURE = 14
        const val CHANGED_CARD = 0.75
        const val GONE = 0.45
        const val GONE_MS = 3000L
        const val GONE_KNOWN_MS = 8000L     // conheço a casa vazia e não é ela: quase certo que a carta continua ali
        const val BARE = 0.7
        const val BARE_MS = 300L
        const val UNCHANGED = 0.85
        const val RETRY_MS = 1200L
        const val RECHECK_MS = 1000L
        const val LIKELY = 6
        const val PARALLEL = 3
        const val CONFIRM_MS = 1500L
        const val LOOK_WIDTH = 800.0
    }
}
