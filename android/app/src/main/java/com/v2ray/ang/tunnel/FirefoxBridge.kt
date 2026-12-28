package com.v2ray.ang.tunnel

import android.content.Context
import java.io.File
import java.net.ServerSocket
import java.util.UUID
import org.json.JSONObject

object FirefoxBridge {
    @Volatile private var manager: Process? = null

    @Synchronized fun closeManager() {
        manager?.destroy()
        manager = null
    }

    fun manage(context: Context): Accounts {
        val dir = File(context.noBackupFilesDir, "firefox").apply { mkdirs() }
        val p = synchronized(this) {
            check(child?.isAlive != true) { "Disconnect Firefox first" }
            closeManager()
            ProcessBuilder(File(context.applicationInfo.nativeLibraryDir, "libfirefox.so").absolutePath,
                dir.absolutePath, "manage").directory(dir).redirectErrorStream(true).start().also { manager = it }
        }
        val address = java.util.concurrent.ArrayBlockingQueue<String>(1)
        Thread({
            try {
                p.inputStream.bufferedReader().useLines { lines ->
                    lines.filter { it.startsWith("dashboard ") }.forEach { address.offer(it.substringAfter(' ')) }
                }
            } catch (_: java.io.IOException) {
                // Android closes this pipe when the owner stops the native process.
            }
        }, "firefox-accounts").apply { isDaemon = true; start() }
        try {
            val host = address.poll(20, java.util.concurrent.TimeUnit.SECONDS) ?: error("Firefox account manager unavailable")
            require(host.matches(Regex("127[.]0[.]0[.]1:[0-9]{1,5}")))
            check(manager === p && p.isAlive)
            val token = File(dir, "local-api.token").readText().trim()
            require(token.isNotBlank())
            return Accounts(p, "http://$host/api", token)
        } catch (problem: Exception) {
            synchronized(this) { if (manager === p) closeManager() }
            throw problem
        }
    }

    class Accounts internal constructor(
        private val process: Process, private val base: String, private val token: String
    ) : AutoCloseable {
        override fun close() = synchronized(FirefoxBridge) {
            if (manager === process) closeManager()
        }

        private fun id(value: String) = value.also { require(it.matches(Regex("[A-Za-z0-9_-]+"))) }
        fun list() = request("/accounts").getJSONArray("accounts")
        fun signIn(email: String, password: String) =
            request("/signin", JSONObject().put("email", email).put("password", password))
        fun poll(session: String) = request("/signin/${id(session)}")
        fun verify(session: String, value: String) =
            request("/signin/${id(session)}", JSONObject().put("value", value))
        fun cancel(session: String) = request("/signin/${id(session)}", delete = true)
        fun remove(account: String) = request("/accounts/${id(account)}", delete = true)
        fun enable(account: String, enabled: Boolean) =
            request("/accounts/${id(account)}/enabled", JSONObject().put("enabled", enabled))
        fun refresh(account: String) = request("/accounts/${id(account)}/refresh", JSONObject())
        fun order(ids: List<String>) = request("/accounts/order", JSONObject().put("ids", org.json.JSONArray(ids.map(::id))))

        private fun request(route: String, body: JSONObject? = null, delete: Boolean = false): JSONObject {
            check(manager === process && process.isAlive)
            val api = java.net.URL(base + route).openConnection(java.net.Proxy.NO_PROXY) as java.net.HttpURLConnection
            try {
                api.instanceFollowRedirects = false
                api.connectTimeout = 5000
                api.readTimeout = 20000
                api.useCaches = false
                api.requestMethod = if (delete) "DELETE" else if (body == null) "GET" else "POST"
                api.setRequestProperty("X-Local-Token", token)
                api.setRequestProperty("Content-Type", "application/json")
                if (body != null) {
                    api.doOutput = true
                    api.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                }
                val code = api.responseCode
                val stream = if (code in 200..299) api.inputStream else api.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (code !in 200..299) throw java.io.IOException(
                    runCatching { JSONObject(text).getString("error") }.getOrNull() ?: "Firefox ($code)"
                )
                return if (text.isBlank()) JSONObject() else JSONObject(text)
            } finally { api.disconnect() }
        }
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
            try {
                process.inputStream.bufferedReader().useLines { lines ->
                    lines.forEach { if (it == "proxy 127.0.0.1:$port") ready.countDown() }
                }
            } catch (_: java.io.IOException) {
                // Android closes this pipe when the owner stops the native process.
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
