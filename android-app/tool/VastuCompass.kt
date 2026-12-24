package com.shreedeshik.sdi_employee

import android.app.Activity
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.content.Context
import android.os.SystemClock
import android.view.Surface
import io.flutter.plugin.common.EventChannel
import kotlin.math.sqrt

/**
 * Streams the phone's heading to Flutter (channel "sdi/compass") while the Vastu Compass screen is open.
 * h = magnetic heading 0-360 of the top of the phone, x/y/z = which way is up (for the level bubble),
 * a = accuracy in degrees (-1 unknown), s = sensor status (0 unreliable .. 3 high), f = magnetic field in microtesla.
 */
class VastuCompass(private val activity: Activity) : EventChannel.StreamHandler, SensorEventListener {
    private val sm = activity.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private var sink: EventChannel.EventSink? = null
    private val grav = FloatArray(3)
    private val mag = FloatArray(3)
    private var hasG = false
    private var hasM = false
    private var fused = false
    private var status = 3
    private var acc = -1.0
    private var field = 0f
    private var last = 0L

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        stop()
        val m = sm.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)
        if (m == null) { events?.error("NO_SENSOR", "This phone has no compass sensor", null); return }
        sink = events
        val rate = SensorManager.SENSOR_DELAY_GAME
        val rv = sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) ?: sm.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR)
        fused = rv != null && sm.registerListener(this, rv, rate)
        sm.registerListener(this, m, rate)
        if (!fused) {
            val a = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            if (a == null) { stop(); events?.error("NO_SENSOR", "This phone has no motion sensor", null); return }
            sm.registerListener(this, a, rate)
        }
    }

    override fun onCancel(arguments: Any?) { stop() }

    private fun stop() { sm.unregisterListener(this); sink = null; hasG = false; hasM = false; last = 0L; acc = -1.0 }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        if (sensor?.type == Sensor.TYPE_MAGNETIC_FIELD) status = accuracy.coerceIn(0, 3)
    }

    override fun onSensorChanged(e: SensorEvent) {
        val r = FloatArray(9)
        when (e.sensor.type) {
            Sensor.TYPE_MAGNETIC_FIELD -> {
                val n = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
                field = if (field == 0f) n else field + 0.1f * (n - field)
                for (i in 0..2) mag[i] = if (hasM) mag[i] + 0.15f * (e.values[i] - mag[i]) else e.values[i]
                hasM = true
                return
            }
            Sensor.TYPE_ACCELEROMETER -> {
                for (i in 0..2) grav[i] = if (hasG) grav[i] + 0.15f * (e.values[i] - grav[i]) else e.values[i]
                hasG = true
                if (!hasM || !SensorManager.getRotationMatrix(r, null, grav, mag)) return
            }
            else -> {
                SensorManager.getRotationMatrixFromVector(r, if (e.values.size > 4) e.values.copyOf(4) else e.values)
                acc = if (e.values.size > 4 && e.values[4] >= 0f) Math.toDegrees(e.values[4].toDouble()) else -1.0
            }
        }
        val now = SystemClock.elapsedRealtime()
        if (now - last < 33) return
        last = now
        @Suppress("DEPRECATION")
        val rot = activity.windowManager.defaultDisplay.rotation
        val axes = when (rot) {
            Surface.ROTATION_90 -> Pair(SensorManager.AXIS_Y, SensorManager.AXIS_MINUS_X)
            Surface.ROTATION_180 -> Pair(SensorManager.AXIS_MINUS_X, SensorManager.AXIS_MINUS_Y)
            Surface.ROTATION_270 -> Pair(SensorManager.AXIS_MINUS_Y, SensorManager.AXIS_X)
            else -> Pair(SensorManager.AXIS_X, SensorManager.AXIS_Y)
        }
        val o = FloatArray(9)
        SensorManager.remapCoordinateSystem(r, axes.first, axes.second, o)
        val v = SensorManager.getOrientation(o, FloatArray(3))
        val h = (Math.toDegrees(v[0].toDouble()) + 360.0) % 360.0
        if (h.isNaN()) return
        sink?.success(mapOf("h" to h, "x" to o[6].toDouble(), "y" to o[7].toDouble(), "z" to o[8].toDouble(), "a" to acc, "s" to status, "f" to field.toDouble()))
    }
}
