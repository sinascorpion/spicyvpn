package com.example.spicyvpn.ui.main

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.v2ray.ang.R
import com.v2ray.ang.util.Utils

@Composable
fun NativeProfileDialog(protocol: String, onDismiss: () -> Unit, onImport: (String, String) -> Boolean, onFile: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var host by remember { mutableStateOf("") }
    var user by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var domain by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var method by remember { mutableStateOf("0") }
    var resolvers by remember { mutableStateOf("1.1.1.1:53\n8.8.8.8:53") }
    var aetherProtocol by remember { mutableStateOf("gool") }
    var aetherH2 by remember { mutableStateOf(true) }
    var aetherScan by remember { mutableStateOf("balanced") }
    var aetherIp by remember { mutableStateOf("v4") }
    var aetherPeer by remember { mutableStateOf("") }
    var aetherOuter by remember { mutableStateOf("") }
    var aetherInner by remember { mutableStateOf("") }
    var aetherDns by remember { mutableStateOf("") }
    var aetherUpstream by remember { mutableStateOf("") }
    var aetherFragment by remember { mutableStateOf(false) }
    var aetherEch by remember { mutableStateOf(false) }
    var raw by remember { mutableStateOf("") }
    var error by remember { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current
    val title = when (protocol) { "openconnect" -> "OpenConnect"; "masterdns" -> "MasterDNS"; "stormdns" -> "StormDNS"; else -> "Aether" }
    AlertDialog(onDismissRequest = onDismiss, title = { Text(title) }, text = {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(name, { name = it }, label = { Text(stringResource(R.string.config_name)) }, modifier = Modifier.fillMaxWidth())
            if (protocol == "aether") {
                listOf("gool" to "Gool (HTTP/2)", "h2" to "MASQUE HTTP/2", "h3" to "MASQUE HTTP/3", "wg" to "WireGuard", "wiw" to "WARP-in-WARP", "mim" to "MASQUE-in-MASQUE").forEach { (value, label) ->
                    Row { RadioButton(aetherProtocol == value, { aetherProtocol = value }); Text(label, Modifier.padding(top = 12.dp)) }
                }
                if (aetherProtocol in listOf("gool", "mim")) Row {
                    Text("HTTP/2", Modifier.weight(1f)); Switch(aetherH2, { aetherH2 = it })
                }
                Text("Scan mode")
                listOf("turbo","balanced","thorough","verified","ironclad").forEach { value ->
                    Row { RadioButton(aetherScan == value, { aetherScan = value }); Text(value, Modifier.padding(top = 12.dp)) }
                }
                Text("IP version")
                Row { listOf("v4","v6","both").forEach { value ->
                    RadioButton(aetherIp == value, { aetherIp = value }); Text(value)
                } }
                OutlinedTextField(aetherPeer, { aetherPeer = it }, label = { Text("Peer (IP:port)") }, modifier = Modifier.fillMaxWidth())
                if (aetherProtocol in listOf("wiw","mim")) {
                    OutlinedTextField(aetherOuter, { aetherOuter = it }, label = { Text("Outer peer") }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(aetherInner, { aetherInner = it }, label = { Text("Inner peer") }, modifier = Modifier.fillMaxWidth())
                }
                if (aetherProtocol == "gool") OutlinedTextField(aetherInner, { aetherInner = it }, label = { Text("WireGuard inner peer") }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(aetherDns, { aetherDns = it }, label = { Text("Tunnel DNS") }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(aetherUpstream, { aetherUpstream = it }, label = { Text("Upstream SOCKS5 proxy") }, modifier = Modifier.fillMaxWidth())
                Row { Text("TLS fragmentation", Modifier.weight(1f)); Switch(aetherFragment, { aetherFragment = it }) }
                Row { Text("ECH", Modifier.weight(1f)); Switch(aetherEch, { aetherEch = it }) }
            } else if (protocol == "openconnect") {
                OutlinedTextField(host, { host = it }, label = { Text(stringResource(R.string.server_address)) }, placeholder = { Text("vpn.example.com:443/group") }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(user, { user = it }, label = { Text(stringResource(R.string.ssh_username)) }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(password, { password = it }, label = { Text(stringResource(R.string.password_optional)) }, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
            } else {
                OutlinedTextField(domain, { domain = it }, label = { Text(stringResource(R.string.dnstt_domain)) }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(key, { key = it }, label = { Text(stringResource(R.string.native_dns_key)) }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(method, { method = it }, label = { Text(stringResource(R.string.native_dns_method)) }, isError = method.toIntOrNull() !in 0..5, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(resolvers, { resolvers = it }, label = { Text(stringResource(R.string.native_dns_resolvers)) }, minLines = 2, modifier = Modifier.fillMaxWidth())
            }
            OutlinedTextField(raw, { raw = it; error = false }, label = { Text(stringResource(R.string.configuration_text)) }, minLines = 3, maxLines = 6, modifier = Modifier.fillMaxWidth())
            Row {
                TextButton(onClick = { raw = clipboard.getText()?.text.orEmpty() }) { Text(stringResource(R.string.import_clipboard)) }
                TextButton(onClick = onFile) { Text(stringResource(R.string.import_file)) }
            }
            if (error) Text(stringResource(R.string.custom_config_invalid), color = MaterialTheme.colorScheme.error)
        }
    }, confirmButton = {
        Button(onClick = {
            val content = runCatching {
                if (raw.isNotBlank()) raw.trim() else when (protocol) {
                    "aether" -> android.net.Uri.Builder().scheme("aether").authority("connect")
                        .appendQueryParameter("protocol", aetherProtocol)
                        .appendQueryParameter("h2", if (aetherH2) "1" else "0")
                        .appendQueryParameter("scan", aetherScan)
                        .appendQueryParameter("ip", aetherIp)
                        .apply {
                            if (aetherPeer.isNotBlank()) appendQueryParameter("peer", aetherPeer.trim())
                            if (aetherProtocol in listOf("wiw","mim")) {
                                if (aetherOuter.isNotBlank()) appendQueryParameter("outer", aetherOuter.trim())
                                if (aetherInner.isNotBlank()) appendQueryParameter("inner", aetherInner.trim())
                            }
                            if (aetherProtocol == "gool" && aetherInner.isNotBlank()) appendQueryParameter("goolPeer", aetherInner.trim())
                            if (aetherDns.isNotBlank()) appendQueryParameter("dns", aetherDns.trim())
                            if (aetherUpstream.isNotBlank()) appendQueryParameter("proxy", aetherUpstream.trim())
                            if (aetherFragment) appendQueryParameter("fragment", "1")
                            if (aetherEch) appendQueryParameter("ech", "auto")
                        }.build().toString()
                    "openconnect" -> {
                        val address = host.trim().removePrefix("https://").removePrefix("openconnect://")
                        require(address.isNotBlank() && !address.contains('@'))
                        "openconnect://${Utils.encodeURIComponent(user)}:${Utils.encodeURIComponent(password)}@$address"
                    }
                    else -> com.v2ray.ang.fmt.NativeDnsFmt.manualPayload(domain.trim(), key.trim(), method.toInt(), resolvers.lines().map(String::trim).filter(String::isNotBlank)).toString()
                }
            }.getOrNull()
            error = content == null || !onImport(content, name.trim())
            if (!error) onDismiss()
        }) { Text(stringResource(R.string.save)) }
    }, dismissButton = { TextButton(onDismiss) { Text(stringResource(R.string.cancel)) } })
}
