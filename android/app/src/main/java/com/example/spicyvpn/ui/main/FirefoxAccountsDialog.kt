package com.example.spicyvpn.ui.main

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.v2ray.ang.R
import com.v2ray.ang.tunnel.FirefoxBridge
import kotlinx.coroutines.*
import org.json.JSONObject

private data class FirefoxAccount(val id: String, val email: String, val enabled: Boolean)

@Composable
internal fun FirefoxAccountsDialog(editing: Boolean, onClose: () -> Unit, onSave: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var client by remember { mutableStateOf<FirefoxBridge.Accounts?>(null) }
    var accounts by remember { mutableStateOf(emptyList<FirefoxAccount>()) }
    var challenge by remember { mutableStateOf<JSONObject?>(null) }
    var email by remember { mutableStateOf("") }
    // Credentials and verification answers must not enter saved instance state.
    var password by remember { mutableStateOf("") }
    var answer by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf<FirefoxAccount?>(null) }
    val unavailable = stringResource(R.string.fx_unavailable)
    val success = stringResource(R.string.fx_added)
    val disconnected = stringResource(R.string.fx_disconnect)
    val codeLabel = stringResource(R.string.fx_code)
    val formScroll = rememberScrollState()
    var pending by remember { mutableStateOf<Job?>(null) }

    suspend fun reload(api: FirefoxBridge.Accounts) {
        accounts = withContext(Dispatchers.IO) {
            val rows = api.list()
            List(rows.length()) { i ->
                val a = rows.getJSONObject(i)
                FirefoxAccount(a.getString("id"), a.getString("email"), a.optBoolean("enabled", true))
            }
        }
    }

    fun execute(block: suspend (FirefoxBridge.Accounts) -> Unit) {
        if (busy) return
        busy = true
        message = ""
        pending = scope.launch {
            try {
                var api = client
                if (api == null) {
                    // Own the process even if the dialog closes during startup.
                    withContext(NonCancellable + Dispatchers.IO) { api = FirefoxBridge.manage(context) }
                    if (!isActive) { api?.close(); return@launch }
                    client = api
                }
                block(checkNotNull(api))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                message = when (e) {
                    is IllegalStateException -> disconnected
                    is java.io.IOException -> e.message ?: unavailable
                    else -> unavailable
                }
            } finally { if (isActive) busy = false }
        }
    }
    fun change(action: (FirefoxBridge.Accounts) -> Unit) = execute { api ->
        withContext(Dispatchers.IO) { action(api) }
        reload(api)
    }
    LaunchedEffect(Unit) { execute { reload(it) } }
    DisposableEffect(Unit) { onDispose { pending?.cancel(); client?.close() } }

    suspend fun follow(api: FirefoxBridge.Accounts, initial: JSONObject, previous: JSONObject? = null) {
        var view = initial
        var unchanged = 0
        val id = view.getString("id")
        while (true) {
            val step = view.getString("step")
            val stale = previous != null && previous.optString("step") == step &&
                previous.optString("updated") == view.optString("updated") && unchanged++ < 20
            if (!stale && step != "working") break
            challenge = view
            delay(if (stale) 400L else 750L)
            view = withContext(Dispatchers.IO) { api.poll(id) }
        }
        message = view.optString("error").ifBlank { view.optString("message") }
        when (view.getString("step")) {
            "done", "failed", "cancelled" -> {
                challenge = null
                if (view.getString("step") == "done") {
                    email = ""
                    message = success
                    reload(api)
                }
            }
            else -> challenge = view
        }
    }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(
        usePlatformDefaultWidth = false, securePolicy = SecureFlagPolicy.SecureOn
    )) {
        Surface(Modifier.fillMaxWidth().padding(12.dp).imePadding(), shape = MaterialTheme.shapes.large) {
            Column(Modifier.padding(16.dp).verticalScroll(formScroll), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Firefox", style = MaterialTheme.typography.titleLarge)
                Text(stringResource(R.string.firefox_accounts_hint), style = MaterialTheme.typography.bodyMedium)
                val step = challenge
                if (step == null) {
                    OutlinedTextField(email, { email = it }, Modifier.fillMaxWidth(), enabled = !busy,
                        label = { Text(stringResource(R.string.fx_email)) }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
                    OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(), enabled = !busy,
                        label = { Text(stringResource(R.string.fx_password)) }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                    Button(enabled = !busy && email.isNotBlank() && password.isNotEmpty(), onClick = {
                        execute { api ->
                            val address = email.trim()
                            val secret = password
                            password = ""
                            val login = withContext(Dispatchers.IO) { api.signIn(address, secret) }
                            follow(api, login)
                        }
                    }) { Text(stringResource(R.string.fx_add)) }
                } else if (!busy) {
                    if (message != step.optString("message")) Text(step.optString("message"))
                    if (step.optString("step") == "need_captcha") {
                        val bitmap = remember(step) {
                            runCatching {
                                val bytes = Base64.decode(step.getString("captcha").substringAfter(','), Base64.DEFAULT)
                                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                            }.getOrNull()
                        }
                        if (bitmap != null) Image(bitmap, "CAPTCHA", Modifier.fillMaxWidth().heightIn(max = 170.dp))
                    }
                    val link = step.optString("step") == "need_email_link"
                    if (!link) OutlinedTextField(answer, { answer = it }, Modifier.fillMaxWidth(),
                        singleLine = true, label = { Text(codeLabel) })
                    Button(enabled = link || answer.isNotBlank(), onClick = {
                        val input = answer.trim()
                        answer = ""
                        execute { api ->
                            val response = withContext(Dispatchers.IO) { api.verify(step.getString("id"), input) }
                            follow(api, response, step)
                        }
                    }) { Text(stringResource(R.string.fx_verify)) }
                }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (message.isNotBlank()) Text(message)
                if (step != null) {
                    TextButton(onClick = {
                        pending?.cancel()
                        busy = false
                        challenge = null
                        answer = ""
                        execute { api -> withContext(Dispatchers.IO) { api.cancel(step.getString("id")) } }
                    }) { Text(stringResource(R.string.cancel)) }
                } else {
                    TextButton(enabled = !busy, onClick = { execute { reload(it) } }) { Text(stringResource(R.string.fx_refresh)) }
                    accounts.forEachIndexed { index, account ->
                        HorizontalDivider()
                        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            TextButton(modifier = Modifier.weight(1f), enabled = !busy, onClick = {
                                email = account.email
                                password = ""
                                scope.launch { formScroll.animateScrollTo(0) }
                            }) { Text("${index + 1}. ${account.email}") }
                            Switch(checked = account.enabled, enabled = !busy, onCheckedChange = { enabled ->
                                change { it.enable(account.id, enabled) }
                            })
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            for (offset in listOf(-1, 1)) {
                                val to = index + offset
                                TextButton(enabled = !busy && to in accounts.indices, onClick = {
                                    val ids = accounts.map { it.id }.toMutableList()
                                    java.util.Collections.swap(ids, index, to)
                                    change { it.order(ids) }
                                }, modifier = Modifier.width(44.dp), contentPadding = PaddingValues(0.dp)) {
                                    Text(if (offset < 0) "↑" else "↓")
                                }
                            }
                            TextButton(enabled = !busy, onClick = { change { it.refresh(account.id) } }) {
                                Text(stringResource(R.string.fx_refresh))
                            }
                            TextButton(enabled = !busy, onClick = { removing = account }) {
                                Text(stringResource(R.string.fx_remove), color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onClose) { Text(stringResource(R.string.cancel)) }
                    Button(enabled = !busy && step == null && accounts.any { it.enabled }, onClick = onSave) {
                        Text(stringResource(if (editing) R.string.fx_done else R.string.firefox_add_config))
                    }
                }
            }
        }
    }
    removing?.let { account ->
        AlertDialog(onDismissRequest = { removing = null }, title = { Text(stringResource(R.string.fx_remove)) },
            text = { Text(account.email) },
            confirmButton = { TextButton(onClick = { removing = null; change { it.remove(account.id) } }) {
                Text(stringResource(R.string.fx_remove))
            } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(stringResource(R.string.cancel)) } })
    }
}
