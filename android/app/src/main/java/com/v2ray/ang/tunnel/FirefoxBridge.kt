package com.v2ray.ang.tunnel

import android.content.Context
import java.io.File
import java.net.ServerSocket
import java.util.UUID
import org.json.JSONObject

object FirefoxBridge {
    private var manager: Process? = null

    @Synchronized fun closeManager() {
        manager?.destroy()
        manager = null
    }

    fun manage(context: Context): String {
        val dir = File(context.noBackupFilesDir, "firefox").apply { mkdirs() }
        val p = synchronized(this) {
            check(child?.isAlive != true) { "Disconnect Firefox first" }
            closeManager()
            ProcessBuilder(File(context.applicationInfo.nativeLibraryDir, "libfirefox.so").absolutePath,
                dir.absolutePath, "manage").directory(dir).redirectErrorStream(true).start().also { manager = it }
        }
        val address = java.util.concurrent.ArrayBlockingQueue<String>(1)
        Thread({
            p.inputStream.bufferedReader().useLines { lines ->
                lines.filter { it.startsWith("dashboard ") }.forEach { address.offer(it.substringAfter(' ')) }
            }
        }, "firefox-accounts").apply { isDaemon = true; start() }
        val host = address.poll(20, java.util.concurrent.TimeUnit.SECONDS) ?: error("Firefox account manager unavailable")
        require(host.matches(Regex("127[.]0[.]0[.]1:[0-9]{1,5}")))
        val base = "http://$host"
        val api = java.net.URL("$base/api/session/link").openConnection(java.net.Proxy.NO_PROXY) as java.net.HttpURLConnection
        val path = try {
            api.instanceFollowRedirects = false
            api.connectTimeout = 5000
            api.readTimeout = 5000
            api.requestMethod = "POST"
            api.setRequestProperty("X-Local-Token", File(dir, "local-api.token").readText().trim())
            api.setRequestProperty("Content-Type", "application/json")
            api.doOutput = true
            api.outputStream.use { it.write("{}".toByteArray(Charsets.UTF_8)) }
            JSONObject(api.inputStream.bufferedReader().use { it.readText() }).getString("path")
        } finally { api.disconnect() }
        require(path.matches(Regex("/app/login/[a-f0-9]{64}")))
        return base + path
    }
    @Volatile private var child: Process? = null
    @Volatile var password = ""
        private set

    @Synchronized fun stop() {
        child?.destroy()
        child = null
        password = ""
    }

    fun connect(context: Context): Int {
        val dir = File(context.noBackupFilesDir, "firefox").apply { mkdirs() }
        val port = ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1")).use { it.localPort }
        val process = synchronized(this) {
            closeManager()
            stop()
            password = UUID.randomUUID().toString()
            val file = File(dir, "config.json")
            val config = if (file.exists()) JSONObject(file.readText()) else JSONObject()
            val proxy = config.optJSONObject("proxy") ?: JSONObject()
            proxy.put("listen", "127.0.0.1:$port").put("username", "spicyvpn").put("password", password)
            val accounts = config.optJSONObject("accounts") ?: JSONObject()
            config.put("version", 2).put("proxy", proxy).put("accounts", accounts.put("switch_threshold_percent", 100))
            val tmp = File(dir, "config.tmp")
            tmp.writeText(config.toString())
            check(tmp.renameTo(file))
            ProcessBuilder(File(context.applicationInfo.nativeLibraryDir, "libfirefox.so").absolutePath,
                dir.absolutePath, "connect").directory(dir).redirectErrorStream(true).start().also { child = it }
        }
        val ready = java.util.concurrent.CountDownLatch(1)
        Thread({
            process.inputStream.bufferedReader().useLines { lines ->
                lines.forEach { if (it == "proxy 127.0.0.1:$port") ready.countDown() }
            }
        }, "firefox-bridge").apply { isDaemon = true; start() }
        repeat(90) {
            if (child !== process || !process.isAlive) error("Firefox stopped during startup")
            if (ready.await(1, java.util.concurrent.TimeUnit.SECONDS)) return port
        }
        synchronized(this) { if (child === process) stop() }
        error("Firefox did not connect. Check your Firefox accounts.")
    }
}
