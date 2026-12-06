package com.ks.yugiohar

import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import android.view.TextureView
import com.google.android.filament.Camera
import com.google.android.filament.Engine
import com.google.android.filament.EntityManager
import com.google.android.filament.IndirectLight
import com.google.android.filament.LightManager
import com.google.android.filament.Renderer
import com.google.android.filament.Scene
import com.google.android.filament.SwapChain
import com.google.android.filament.View
import com.google.android.filament.Viewport
import com.google.android.filament.android.DisplayHelper
import com.google.android.filament.android.UiHelper
import com.google.android.filament.gltfio.Animator
import com.google.android.filament.gltfio.AssetLoader
import com.google.android.filament.gltfio.FilamentAsset
import com.google.android.filament.gltfio.Gltfio
import com.google.android.filament.gltfio.ResourceLoader
import com.google.android.filament.gltfio.UbershaderProvider
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.cos
import kotlin.math.sin

/**
 * Monstros 3D desenhados pelo Filament numa TextureView transparente sobre a câmera. Tudo na thread da tela.
 * Animações e regras iguais às de ar3d.js: Summon na entrada; ATK em Idle; DEF toca Defense e fica em Defense_Idle, com o giro
 * e o desvio da guarda desfeitos (medidas em nativo.json); Destroy remove.
 */
class Monsters3D(private val view3d: TextureView) {
    init { Gltfio.init(); com.google.android.filament.Filament.init() }

    private val engine: Engine = Engine.create()
    private val renderer: Renderer = engine.createRenderer()
    private val scene: Scene = engine.createScene()
    private val view: View = engine.createView()
    private val cameraEntity = EntityManager.get().create()
    private val camera: Camera = engine.createCamera(cameraEntity)
    private val materials = UbershaderProvider(engine)
    private val loader = AssetLoader(engine, materials, EntityManager.get())
    private val resources = ResourceLoader(engine, true)
    private val ui = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK)
    private val display = DisplayHelper(view3d.context)
    private var swap: SwapChain? = null
    private val sun = EntityManager.get().create()
    private val ambient: IndirectLight
    var width = 0; private set
    var height = 0; private set
    var rendered = 0L; private set
    private var dead = false

    /** Um .glb na GPU. Fica guardado depois de usado, para o monstro voltar sem recarregar. */
    private class Body(val model: ModelStore.Model, var data: ByteBuffer?) {
        var asset: FilamentAsset? = null
        var animator: Animator? = null
        val clips = HashMap<String, Int>()
        var ready = false
        var owner: Monster? = null
    }

    private class Monster(val body: Body, val zone: Field.Zone, var defense: Boolean) {
        val model get() = body.model
        val asked = SystemClock.elapsedRealtime()
        var clip = -1; var time = 0f
        var previous = -1; var previousTime = 0f; var fade = 0f; var fadeLength = 0.12f
        var defK = if (defense) 1.0 else 0.0
        var dying = false
        var ready = false                  // na cena
    }

    private val monsters = HashMap<String, Monster>()
    private val bodies = ArrayList<Body>()             // todos os carregados ou na fila, os usados há mais tempo primeiro
    private val queue = ArrayDeque<Body>()
    private var loading: Body? = null
    var onShown: (zone: String, model: String, ms: Long) -> Unit = { _, _, _ -> }

    init {
        view.scene = scene; view.camera = camera
        view.blendMode = View.BlendMode.TRANSLUCENT
        // o gráfico do emulador (SwiftShader) não compila os shaders de pós-processamento e derrubava o app: lá fica desligado
        // (o modo TRANSLUCENT também exige um desses shaders; sem ele o fundo continua transparente pelo clear)
        if (Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish") { view.blendMode = View.BlendMode.OPAQUE; view.isPostProcessingEnabled = false }
        scene.skybox = null
        renderer.clearOptions = Renderer.ClearOptions().apply { clear = true; clearColor = floatArrayOf(0f, 0f, 0f, 0f) }
        camera.setExposure(16f, 1f / 125f, 100f)
        LightManager.Builder(LightManager.Type.DIRECTIONAL).color(1f, 0.97f, 0.93f).intensity(75_000f).direction(-0.35f, -0.8f, -0.48f).castShadows(false).build(engine, sun)
        scene.addEntity(sun)
        ambient = IndirectLight.Builder().irradiance(1, floatArrayOf(0.85f, 0.88f, 0.95f)).intensity(38_000f).build(engine)
        scene.indirectLight = ambient
        view3d.isOpaque = false
        ui.isOpaque = false
        ui.setRenderCallback(object : UiHelper.RendererCallback {
            override fun onNativeWindowChanged(surface: Surface) {
                swap?.let { engine.destroySwapChain(it) }
                swap = engine.createSwapChain(surface, ui.swapChainFlags)
                view3d.display?.let { display.attach(renderer, it) }
            }
            override fun onDetachedFromSurface() {
                display.detach()
                swap?.let { engine.destroySwapChain(it); engine.flushAndWait() }
                swap = null
            }
            override fun onResized(w: Int, h: Int) { width = w; height = h; view.viewport = Viewport(0, 0, w, h) }
        })
        ui.attachTo(view3d)
    }

    fun has(zone: String) = monsters[zone]?.dying == false
    val count get() = monsters.size
    val readyCount get() = monsters.values.count { it.ready }

    private fun spare(model: ModelStore.Model) = bodies.lastOrNull { it.owner == null && it.model.id == model.id && it.model.hash == model.hash }

    private fun newBody(model: ModelStore.Model, bytes: ByteArray) =
        Body(model, ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).also { it.put(bytes); it.flip() }).also { bodies.add(it) }

    /** Carrega sem mostrar, se ainda não houver um livre. */
    fun prepare(model: ModelStore.Model, bytes: ByteArray) {
        if (dead || spare(model) != null) return
        queue.addLast(newBody(model, bytes))
        trim()
    }

    /** [bytes] = conteúdo do .glb do [model]. */
    fun summon(zone: Field.Zone, model: ModelStore.Model, bytes: ByteArray, defense: Boolean) {
        if (dead) return
        drop(zone.name)
        val body = spare(model) ?: newBody(model, bytes).also { queue.addLast(it) }
        val m = Monster(body, zone, defense)
        body.owner = m
        monsters[zone.name] = m
        bodies.remove(body); bodies.add(body)
        if (body.ready) start(m) else if (queue.remove(body)) queue.addFirst(body)      // quem está na mesa passa na frente
        trim()
    }

    /** Solta os livres mais antigos além do limite. */
    private fun trim() {
        var extra = bodies.count { it.owner == null } - WARM
        for (b in bodies.toList()) {
            if (extra <= 0) break
            if (b.owner == null && b !== loading) { destroyBody(b); extra-- }
        }
    }

    private fun destroyBody(b: Body) {
        bodies.remove(b); queue.remove(b)
        if (loading === b) { resources.asyncCancelLoad(); loading = null }
        b.asset?.let { loader.destroyAsset(it) }
        b.asset = null; b.data = null; b.ready = false
    }

    fun setDefense(zone: String, defense: Boolean) {
        val m = monsters[zone] ?: return
        if (m.defense == defense || m.dying) return
        m.defense = defense
        if (!m.ready) return
        val cur = m.body.clips.entries.firstOrNull { it.value == m.clip }?.key
        if (cur == "Summon" || cur == "Attack" || cur == "Damage") return          // o fim da ação leva à pose certa
        if (defense) { if (!play(m, "Defense", 0.12f)) rest(m, 0.12f) } else rest(m, 0.35f)
    }

    fun play(zone: String, name: String) { val m = monsters[zone] ?: return; if (m.ready && !m.dying) play(m, name, 0.12f) }
    fun playAll(name: String) { monsters.keys.toList().forEach { play(it, name) } }

    /** Destrói com a animação (ou some na hora). */
    fun remove(zone: String) {
        val m = monsters[zone] ?: return
        if (m.ready && play(m, "Destroy", 0.1f)) m.dying = true else drop(zone)
    }

    /** Tira todos da cena; os modelos continuam prontos. */
    fun clear() { monsters.keys.toList().forEach { drop(it) } }

    /** Tira todos e esquece o que estava carregado (modelos trocados). */
    fun flush() { clear(); bodies.toList().forEach { destroyBody(it) } }

    private fun drop(zone: String) {
        val m = monsters.remove(zone) ?: return
        if (m.ready) m.body.asset?.let { scene.removeEntities(it.entities) }
        m.ready = false
        m.body.owner = null
        if (!dead) trim()
    }

    private fun load() {
        loading?.let { b ->
            resources.asyncUpdateLoad()
            if (resources.asyncGetLoadProgress() >= 1f) { loading = null; finish(b) }
            return
        }
        val b = queue.removeFirstOrNull() ?: return
        val a = loader.createAsset(b.data!!)
        if (a == null) { Log.e(TAG, "${b.model.id}: .glb recusado"); fail(b); return }
        b.asset = a
        if (!resources.asyncBeginLoad(a)) { Log.e(TAG, "${b.model.id}: recursos recusados"); fail(b); return }
        loading = b
    }

    private fun fail(b: Body) { b.owner?.let { monsters.remove(it.zone.name) }; destroyBody(b) }

    private fun finish(b: Body) {
        val a = b.asset ?: return
        val animator = a.instance.animator; b.animator = animator
        for (i in 0 until animator.animationCount) b.clips[animator.getAnimationName(i)] = i
        val rm = engine.renderableManager
        for (e in a.renderableEntities) { val i = rm.getInstance(e); rm.setCulling(i, false); rm.setCastShadows(i, false) }   // ossos saem da caixa parada
        a.releaseSourceData(); b.data = null
        b.ready = true
        Log.i(TAG, "${b.model.id} carregado: ${animator.animationCount} animações")
        b.owner?.let { start(it) }
        trim()
    }

    private fun start(m: Monster) {
        val a = m.body.asset ?: return
        m.ready = true
        m.clip = -1; m.previous = -1
        if (!play(m, "Summon", 0f)) rest(m, 0f)
        place(m); step(m, 0f)
        scene.addEntities(a.entities)
        Log.i(TAG, "${m.model.id} em ${m.zone.name}")
        onShown(m.zone.name, m.model.id, SystemClock.elapsedRealtime() - m.asked)
    }

    private fun play(m: Monster, name: String, fade: Float): Boolean {
        val i = m.body.clips[name] ?: return false
        if (m.clip >= 0 && fade > 0f) { m.previous = m.clip; m.previousTime = m.time; m.fade = 0f; m.fadeLength = fade } else m.previous = -1
        m.clip = i; m.time = 0f
        return true
    }

    private fun rest(m: Monster, fade: Float) { if (!(m.defense && play(m, "Defense_Idle", fade))) play(m, "Idle", fade) }

    /** Avança a animação; false = acabou o Destroy. */
    private fun step(m: Monster, dt: Float): Boolean {
        val an = m.body.animator ?: return true
        if (m.clip < 0) return true
        val name = an.getAnimationName(m.clip); val length = an.getAnimationDuration(m.clip)
        m.time += dt
        if (name == "Idle" || name == "Defense_Idle") { if (length > 0f) m.time %= length }
        else if (m.time >= length) {
            if (name == "Destroy") return false
            if (name == "Defense" && !m.defense) rest(m, 0.35f)
            else if (m.defense && name != "Defense" && m.body.clips.containsKey("Defense")) play(m, "Defense", 0.12f)
            else rest(m, 0.12f)
        }
        an.applyAnimation(m.clip, m.time)
        if (m.previous >= 0) {
            m.fade += dt
            if (m.fade >= m.fadeLength) m.previous = -1 else an.applyCrossFade(m.previous, m.previousTime, m.fade / m.fadeLength)
        }
        an.updateBoneMatrices()
        return true
    }

    /** Posição na casa: T(casa) · Ry(180°, de frente para o oponente) · T(desvio da guarda) · Ry(giro da guarda) · escala. */
    private fun place(m: Monster) {
        val a = m.body.asset ?: return
        val s = m.model.scale; val k = m.defK
        var th = 0.0; var px = 0.0; var pz = 0.0
        val yaw = m.model.defYaw; val shift = m.model.defShift
        if (yaw != null) {
            th = -yaw[0] * k
            px = k * (yaw[1] - (cos(th) * yaw[3] + sin(th) * yaw[4])) * s
            pz = k * (yaw[2] - (-sin(th) * yaw[3] + cos(th) * yaw[4])) * s
        } else if (shift != null) { px = -shift[0] * s * k; pz = -shift[1] * s * k }
        val total = Math.PI + th
        val c = (cos(total) * s).toFloat(); val n = (sin(total) * s).toFloat()
        val foot = anchors[m.zone.name]
        val x = ((foot?.get(0) ?: (m.zone.x * 0.001)) - px).toFloat(); val z = ((foot?.get(1) ?: (m.zone.z * 0.001)) - pz).toFloat()
        val t = engine.transformManager
        t.setTransform(t.getInstance(a.root), floatArrayOf(c, 0f, -n, 0f, 0f, s.toFloat(), 0f, 0f, n, 0f, c, 0f, x, 0f, z, 1f))
    }

    /** Lente: foco e centro em pixels desta tela. */
    fun setLens(f: Double, cx: Double, cy: Double) {
        if (width > 0 && height > 0) camera.setCustomProjection(Field.projection(f, cx, cy, width.toDouble(), height.toDouble(), 0.02, 30.0), 0.02, 30.0)
    }

    private var anchors: Map<String, DoubleArray> = emptyMap()

    /** [feet] = ponto da mesa (x, z em metros) de cada casa visto nesta pose. */
    fun setPose(p: Field.Pose, feet: Map<String, DoubleArray>) {
        camera.setModelMatrix(Field.cameraModel(p))
        anchors = feet
        monsters.values.forEach { if (it.ready) place(it) }
    }

    private var last = 0L
    /** Um quadro da tela. */
    fun frame(timeNanos: Long) {
        if (dead) return
        val now = SystemClock.elapsedRealtimeNanos()
        val dt = if (last == 0L) 0f else ((now - last) / 1e9f).coerceAtMost(0.1f)
        last = now
        load()
        for (m in monsters.values.toList()) {
            if (!m.ready) continue
            val goal = if (m.defense) 1.0 else 0.0
            if (m.defK != goal) { val d = dt / DEF_RAMP_S; m.defK = if (goal > m.defK) minOf(goal, m.defK + d) else maxOf(goal, m.defK - d); place(m) }
            if (!step(m, dt)) drop(m.zone.name)
        }
        val s = swap ?: return
        if (ui.isReadyToRender && renderer.beginFrame(s, timeNanos)) { renderer.render(view); renderer.endFrame(); rendered++ }
    }

    fun destroy() {
        flush()
        dead = true
        ui.detach()
        resources.destroy(); loader.destroy(); materials.destroyMaterials(); materials.destroy()
        engine.destroyIndirectLight(ambient); engine.destroyEntity(sun)
        engine.destroyRenderer(renderer); engine.destroyView(view); engine.destroyScene(scene)
        engine.destroyCameraComponent(cameraEntity)
        EntityManager.get().destroy(sun); EntityManager.get().destroy(cameraEntity)
        engine.destroy()
    }

    companion object {
        private const val TAG = "YGO3D"
        /** Modelos livres guardados na GPU. */
        const val WARM = 5
        private const val DEF_RAMP_S = 0.9
    }
}
