package com.ks.yugiohar

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import kotlin.math.atan

/** Lente usada no AR (id do Camera2), guardada no aparelho. Padrão: a traseira de maior campo de visão (0,6x). */
object Lens {
    private const val KEY = "lente_ar"
    fun get(ctx: Context): String {
        val p = ctx.getSharedPreferences("ygo", Context.MODE_PRIVATE)
        p.getString(KEY, null)?.let { return it }
        return widestBack(ctx) ?: "0"
    }
    fun set(ctx: Context, id: String) { ctx.getSharedPreferences("ygo", Context.MODE_PRIVATE).edit().putString(KEY, id).apply() }

    /** ids traseiros que o sistema descreve (0..15, inclusive fora da lista oficial) com o campo de visão. */
    fun backCameras(ctx: Context): List<Pair<String, Double>> {
        val cm = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        return (cm.cameraIdList.toList() + (0..15).map { it.toString() }).distinct().mapNotNull { id ->
            try {
                val ch = cm.getCameraCharacteristics(id)
                if (ch.get(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) return@mapNotNull null
                val fl = ch.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return@mapNotNull null
                val w = ch.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)?.width ?: return@mapNotNull null
                id to Math.toDegrees(2 * atan((w / (2f * fl)).toDouble()))
            } catch (_: Exception) { null }
        }
    }
    private fun widestBack(ctx: Context) = backCameras(ctx).maxByOrNull { it.second }?.first
}
