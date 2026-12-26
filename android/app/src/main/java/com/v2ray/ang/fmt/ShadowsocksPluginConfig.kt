package com.v2ray.ang.fmt

import com.v2ray.ang.dto.entities.ProfileItem
import com.v2ray.ang.util.JsonUtil

/** SIP002 plugins are real transports in Mihomo, not approximated by Xray headers. */
object ShadowsocksPluginConfig {
    fun options(spec: String): Pair<String, Map<String, Any>> {
        val parts=mutableListOf<String>()
        val current=StringBuilder()
        var escaped=false
        spec.forEach { ch ->
            when {
                escaped -> { current.append(ch); escaped=false }
                ch=='\\' -> escaped=true
                ch==';' -> { parts.add(current.toString());current.clear() }
                else -> current.append(ch)
            }
        }
        require(!escaped)
        parts.add(current.toString())
        val name = parts.first()
        val values = parts.drop(1).filter { it.isNotBlank() }.associate {
            it.substringBefore('=') to it.substringAfter('=', "")
        }
        return when (name) {
            "obfs-local", "simple-obfs" -> {
                require(values["obfs"] in listOf("http", "tls"))
                require(values.keys.all { it in listOf("obfs", "obfs-host") })
                "obfs" to buildMap {
                    put("mode", requireNotNull(values["obfs"]))
                    values["obfs-host"]?.let { put("host", it) }
                }
            }
            "v2ray-plugin" -> {
                require(values["mode"].orEmpty() in listOf("", "websocket"))
                require(values.keys.all { it in listOf("mode", "host", "path", "tls", "mux", "fingerprint", "name-cert-verify", "skip-cert-verify", "v2ray-http-upgrade", "headers") })
                "v2ray-plugin" to buildMap {
                    put("mode", "websocket")
                    values["host"]?.let { put("host", it) }
                    values["path"]?.let { put("path", it) }
                    put("tls", values.containsKey("tls") && values["tls"] !in listOf("0", "false"))
                    put("mux", values["mux"] in listOf("1", "true"))
                    listOf("fingerprint","name-cert-verify").forEach { key -> values[key]?.let { put(key,it) } }
                    listOf("skip-cert-verify","v2ray-http-upgrade").forEach { key ->
                        if(values.containsKey(key)) put(key,values[key] !in listOf("0","false"))
                    }
                    values["headers"]?.let { raw ->
                        val obj=org.json.JSONObject(raw)
                        put("headers",obj.keys().asSequence().associateWith { key -> obj.get(key) as String })
                    }
                }
            }
            else -> error("Unsupported Shadowsocks plugin")
        }
    }

    fun requiresBridge(profile: ProfileItem): Boolean =
        !profile.ssPlugin.isNullOrBlank() || profile.ssUdpOverTcp == true || profile.ssMux == true

    fun build(profile: ProfileItem): String {
        val proxy = mutableMapOf<String, Any>(
            "name" to "ss-plugin", "type" to "ss", "server" to requireNotNull(profile.server),
            "port" to requireNotNull(profile.serverPort).toInt(),
            "cipher" to requireNotNull(profile.method), "password" to requireNotNull(profile.password),
            "udp" to true
        )
        profile.ssPlugin?.takeIf { it.isNotBlank() }?.let {
            val (plugin, opts) = options(it)
            proxy["plugin"] = plugin
            proxy["plugin-opts"] = opts
        }
        if (profile.ssUdpOverTcp == true) proxy["udp-over-tcp"] = true
        if (profile.ssMux == true) proxy["smux"] = mapOf("enabled" to true)
        return JsonUtil.toJson(mapOf("proxies" to listOf(proxy), "rules" to listOf("MATCH,ss-plugin")))
    }
}
