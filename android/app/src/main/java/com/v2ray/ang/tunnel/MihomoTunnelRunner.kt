package com.v2ray.ang.tunnel

import android.app.Service
import com.v2ray.ang.dto.entities.ProfileItem
import com.v2ray.ang.fmt.MihomoFmt
import com.v2ray.ang.util.JsonUtil
import java.io.File
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.InetAddress
import java.util.UUID
import java.io.DataInputStream

/** Runs the official native core behind the existing VPN's local SOCKS bridge. */
class MihomoTunnelRunner(private val profile: ProfileItem, private val service: Service,
                         private val diagnosticLogging: Boolean = false) {
    @Volatile private var stopped = false
    @Volatile private var process: Process? = null
    private var directory: File? = null

    fun start(): Int {
        // A native child can die during startup on translated ARM environments.
        // Retry only before handing its port to the VPN, with the exact same profile.
        repeat(3) { attempt ->
            check(!stopped) { "Mihomo start cancelled" }
            try { return startAttempt() }
            catch (error: EarlyExit) {
                if (attempt == 2 || stopped) throw error
            }
        }
        error("Mihomo did not start")
    }

    private class EarlyExit(message: String) : IllegalStateException(message)

    private fun startAttempt(): Int {
        check(!stopped) { "Mihomo start cancelled" }
        val binary = File(service.applicationInfo.nativeLibraryDir, "libmihomo.so")
        check(binary.isFile) { "Mihomo core is not installed for this device ABI" }
        val port = ServerSocket(0).use { it.localPort }
        val raw = if (profile.configType == com.v2ray.ang.enums.EConfigType.SHADOWSOCKS) {
            com.v2ray.ang.fmt.ShadowsocksPluginConfig.build(profile)
        } else if (profile.configType == com.v2ray.ang.enums.EConfigType.AMNEZIAWG) {
            com.v2ray.ang.fmt.AmneziaMihomoConfig.build(profile)
        } else requireNotNull(profile.nativeConfig)
        val config = MihomoFmt.readConfig(raw)
        // Never let an imported file expose a listener or create a second TUN.
        config["mixed-port"] = port
        config["port"] = 0
        config["socks-port"] = 0
        config["redir-port"] = 0
        config["tproxy-port"] = 0
        config["allow-lan"] = false
        config["bind-address"] = "127.0.0.1"
        config["tun"] = mapOf("enable" to false)
        config["listeners"] = emptyList<Any>()
        config["tunnels"] = emptyList<Any>()
        config["authentication"] = emptyList<Any>()
        (config["dns"] as? Map<*, *>)?.let { dns ->
            config["dns"] = dns.entries.associate { it.key.toString() to it.value }.toMutableMap().apply { this["listen"] = "" }
        }
        config["external-controller"] = ""
        config["external-controller-unix"] = ""
        config["external-controller-pipe"] = ""
        config["external-ui"] = ""
        config["log-level"] = if (diagnosticLogging) "debug" else "warning"
        // Mihomo opens listeners before OnRunning; a TCP connect alone can succeed
        // while the engine still drops every incoming request.
        val readiness = if (profile.configType == com.v2ray.ang.enums.EConfigType.SHADOWSOCKS)
            ShadowsocksReadiness(config) else null
        val dir = File(service.cacheDir, "mihomo-session-${System.nanoTime()}").apply { mkdirs() }
        directory = dir
        try {
            val file = File(dir, "config.json").apply { writeText(JsonUtil.toJson(config)) }
            val started = ProcessBuilder(binary.absolutePath, "-d", dir.absolutePath, "-f", file.absolutePath)
                .redirectErrorStream(true).redirectOutput(File(dir, "core.log")).start()
            process = started
            repeat(150) {
                check(!stopped) { "Mihomo start cancelled" }
                if (!started.isAlive) throw EarlyExit("Mihomo core stopped before its proxy was ready (exit ${started.exitValue()})")
                val ready = readiness?.verify(port) ?: runCatching {
                    Socket().use { it.connect(InetSocketAddress("127.0.0.1", port), 100) }
                }.isSuccess
                if (ready) {
                    monitorNativeChild(service, started, "Mihomo") { stopped }
                    return port
                }
                Thread.sleep(100)
            }
            error("Mihomo local proxy did not become ready")
        } catch (error: Exception) {
            val diagnostics = if (diagnosticLogging) runCatching { File(dir, "core.log").readText().takeLast(4000) }.getOrDefault("") else ""
            releaseChild()
            if (error is EarlyExit) throw EarlyExit("${error.message}\n$diagnostics")
            if (diagnostics.isNotBlank()) throw IllegalStateException("${error.message}\n$diagnostics", error)
            throw error
        } finally { readiness?.close() }
    }

    fun stop() {
        stopped = true
        releaseChild()
    }

    private fun releaseChild() {
        process?.destroy()
        process?.let {
            if (!it.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) {
                it.destroyForcibly()
                it.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)
            }
        }
        process = null
        directory?.deleteRecursively()
        directory = null
    }
}

/** Private one-shot loopback probe; no internet access or user credentials needed. */
private class ShadowsocksReadiness(config: MutableMap<String, Any?>) : AutoCloseable {
    private val host = "ready-${UUID.randomUUID()}.invalid"
    private val token = UUID.randomUUID().toString().toByteArray(Charsets.US_ASCII)
    private val listener = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
    private val worker = Thread {
        while (!listener.isClosed) {
            runCatching {
                listener.accept().use { socket ->
                    socket.soTimeout = 500
                    val received = ByteArray(token.size)
                    DataInputStream(socket.getInputStream()).readFully(received)
                    if (received.contentEquals(token)) socket.getOutputStream().apply { write(token); flush() }
                }
            }
        }
    }.apply { isDaemon = true; start() }

    init {
        config["mode"] = "rule"
        config["hosts"] = mapOf(host to "127.0.0.1")
        config["rules"] = listOf("AND,((DOMAIN,$host),(DST-PORT,${listener.localPort})),DIRECT", "MATCH,ss-plugin")
    }

    fun verify(proxyPort: Int): Boolean = runCatching {
        Socket().use { socket ->
            socket.connect(InetSocketAddress("127.0.0.1", proxyPort), 200)
            socket.soTimeout = 500
            val input = DataInputStream(socket.getInputStream())
            val output = java.io.DataOutputStream(socket.getOutputStream())
            output.write(byteArrayOf(5, 1, 0)); output.flush()
            check(input.readUnsignedByte() == 5 && input.readUnsignedByte() == 0)
            val name = host.toByteArray(Charsets.US_ASCII)
            output.write(byteArrayOf(5, 1, 0, 3, name.size.toByte())); output.write(name)
            output.writeShort(listener.localPort); output.flush()
            check(input.readUnsignedByte() == 5 && input.readUnsignedByte() == 0)
            input.readUnsignedByte()
            val addressLength = when (input.readUnsignedByte()) { 1 -> 4; 4 -> 16; 3 -> input.readUnsignedByte(); else -> error("Invalid SOCKS address") }
            input.readFully(ByteArray(addressLength + 2))
            output.write(token); output.flush()
            ByteArray(token.size).also(input::readFully).contentEquals(token)
        }
    }.getOrDefault(false)

    override fun close() { listener.close(); worker.join(1000) }
}
