package com.v2ray.ang.util

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.GlobalHistogramBinarizer
import com.google.zxing.qrcode.QRCodeReader

/** Reconnect separated dots before locating the three finder patterns. */
internal object StyledQr {
    fun decode(pixels: IntArray, width: Int, height: Int, hints: Map<DecodeHintType, *>): String? {
        if (width < 21 || height < 21 || width.toLong() * height > 5_000_000L) return null
        val stride = width + 32
        val rows = height + 32
        val dark = BooleanArray(rows * stride)
        val tmp = BooleanArray(dark.size)
        val output = IntArray(dark.size)
        for (threshold in intArrayOf(225, 190)) {
            for (y in 0 until height) {
                var pos = (y + 16) * stride + 16
                for (x in 0 until width) {
                    val c = pixels[y * width + x]
                    dark[pos++] = ((c ushr 16 and 255) + (c ushr 8 and 255) + (c and 255)) < 3 * threshold
                }
            }
            // Separable 3x3 closing preserves size and alignment of square markers.
            for (expand in booleanArrayOf(true, false)) {
                for (i in 1 until dark.lastIndex)
                    tmp[i] = if (expand) dark[i-1] || dark[i] || dark[i+1] else dark[i-1] && dark[i] && dark[i+1]
                for (i in stride until dark.size - stride)
                    dark[i] = if (expand) tmp[i-stride] || tmp[i] || tmp[i+stride] else tmp[i-stride] && tmp[i] && tmp[i+stride]
            }
            for (i in dark.indices) output[i] = if (dark[i]) 0xff000000.toInt() else -1
            val source = RGBLuminanceSource(stride, rows, output)
            val result = runCatching {
                QRCodeReader().decode(BinaryBitmap(GlobalHistogramBinarizer(source)), hints).text
            }.getOrNull()
            if (!result.isNullOrEmpty()) return result
        }
        return null
    }
}
