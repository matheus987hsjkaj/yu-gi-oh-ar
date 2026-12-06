package com.ks.yugiohar

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Biblioteca de modelos do AR nativo. Vem embutida no APK (assets) e é atualizada pela internet quando houver: modelo novo ou
 * substituído (hash diferente em nativo.json) é baixado uma vez e fica no aparelho; a lista de artes das cartas idem.
 * "Meus modelos" (importados do celular) valem mais que tudo.
 */
class ModelStore(private val ctx: Context) {
    class Model(val id: String, val passcode: Int, val name: String, val file: String, val hash: String, val scale: Double, val defShift: DoubleArray?, val defYaw: DoubleArray?)

    private val dir = File(ctx.filesDir, "biblioteca").apply { mkdirs() }
    private val mine = File(ctx.filesDir, "meus").apply { mkdirs() }

    private fun asset(path: String): ByteArray? = try { ctx.assets.open(path).use { it.readBytes() } } catch (_: Exception) { null }
    private fun local(name: String): ByteArray? = File(dir, name).takeIf { it.isFile }?.readBytes()

    private fun parse(text: String): List<Model> {
        val a: JSONArray = JSONObject(text).getJSONArray("modelos")
        return (0 until a.length()).map { i ->
            val m = a.getJSONObject(i)
            val yaw = m.optJSONObject("defYaw")?.let { y -> doubleArrayOf(y.getDouble("dy"), y.getJSONArray("ci").getDouble(0), y.getJSONArray("ci").getDouble(1), y.getJSONArray("cd").getDouble(0), y.getJSONArray("cd").getDouble(1)) }
            val shift = m.optJSONArray("defShift")?.let { doubleArrayOf(it.getDouble(0), it.getDouble(1)) }
            Model(m.getString("id"), m.optInt("passcode", 0), m.optString("nome", m.getString("id")), m.getString("arquivo"), m.getString("hash"), m.getDouble("escala"), shift, yaw)
        }
    }

    /** Lista em uso: a baixada, se houver e for legível; senão a do APK. */
    @Synchronized fun models(): List<Model> {
        for (bytes in listOf(local(LIST), asset("modelos/$LIST"))) {
            if (bytes == null) continue
            try { return parse(String(bytes)) } catch (e: Exception) { Log.e(TAG, "lista ilegível", e) }
        }
        return emptyList()
    }

    fun cardIndex(): String? = (local(INDEX) ?: asset(INDEX))?.let { String(it) }

    fun forCard(passcode: Int): Model? = models().firstOrNull { it.passcode == passcode }

    private fun hashOf(b: ByteArray) = MessageDigest.getInstance("SHA-1").digest(b).joinToString("") { "%02x".format(it) }.take(10)

    /** Bytes do .glb: o importado, o já baixado, o do APK ou baixa agora. Chamar fora da thread da tela. */
    fun bytes(m: Model): ByteArray {
        File(mine, "${m.id}.glb").takeIf { it.isFile }?.let { return it.readBytes() }
        local(m.file)?.let { if (hashOf(it) == m.hash) return it }
        asset("modelos/${m.file}")?.let { if (hashOf(it) == m.hash) return it }
        val b = download("modelos/${m.file}?h=${m.hash}")
        check(hashOf(b) == m.hash) { "${m.file}: download incompleto ou diferente da lista" }
        save(m.file, b)
        return b
    }

    /** Busca lista, artes e os modelos que mudaram. Devolve um resumo para a tela. Fora da thread da tela. */
    fun refresh(progress: (String) -> Unit): String = try {
        val before = models().associate { it.id to it.hash }
        val text = download("modelos/$LIST?t=${System.currentTimeMillis()}")
        val fresh = parse(String(text))
        require(fresh.isNotEmpty()) { "lista vazia" }
        val index = download("$INDEX?t=${System.currentTimeMillis()}")
        require(JSONObject(String(index)).getJSONArray("cards").length() > 0) { "índice de cartas vazio" }
        save(INDEX, index)
        val changed = fresh.filter { before[it.id] != it.hash }
        changed.forEachIndexed { i, m -> progress("Baixando ${m.name} (${i + 1}/${changed.size})"); bytes(m) }
        save(LIST, text)                                  // só depois dos arquivos: lista nunca aponta para o que faltou
        if (changed.isEmpty()) "Modelos em dia (${fresh.size})" else "${changed.size} modelo(s) novo(s) ou trocado(s)"
    } catch (e: Exception) { Log.w(TAG, "sem atualização", e); "Sem atualização (${e.javaClass.simpleName}); usando os ${models().size} modelos do aparelho" }

    /** Importa um .glb do celular no lugar do modelo cujo nome de arquivo combina. */
    fun import(fileName: String, data: ByteArray): String {
        val stem = fileName.lowercase().removeSuffix(".glb").trim().replace(Regex("[\\s_-]v\\d+$"), "").replace(Regex("[^a-z0-9]+"), "_").trim('_')
        val m = models().firstOrNull { it.id == stem } ?: return "\"$stem\" não é o nome de um modelo da lista. Para carta nova, publique o modelo na biblioteca."
        require(data.size > 20 && String(data, 0, 4) == "glTF") { "não é um .glb" }
        File(mine, "${m.id}.glb").writeBytes(data)
        return "Modelo de ${m.name} substituído pelo seu arquivo"
    }

    fun clearImported() { mine.listFiles()?.forEach { it.delete() } }

    private fun save(name: String, b: ByteArray) {
        val tmp = File(dir, "$name.tmp"); tmp.writeBytes(b)
        check(tmp.renameTo(File(dir, name))) { "não gravou $name" }
    }

    private fun download(path: String): ByteArray {
        val c = URL(BASE + path).openConnection() as HttpURLConnection
        c.connectTimeout = 8000; c.readTimeout = 20000; c.useCaches = false
        try {
            check(c.responseCode == 200) { "HTTP ${c.responseCode} em $path" }
            return c.inputStream.use { it.readBytes() }
        } finally { c.disconnect() }
    }

    companion object {
        private const val TAG = "YGOModelos"
        /** Onde a biblioteca é publicada (arquivos, não a página). */
        const val BASE = "https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/"
        const val LIST = "nativo.json"
        const val INDEX = "cartas-indice.json"
    }
}
