package com.v2ray.ang.tunnel

import android.content.Context
import android.content.Intent
import android.net.Ikev2VpnProfile
import android.net.VpnManager
import android.os.Build
import com.v2ray.ang.dto.entities.ProfileItem
import java.io.ByteArrayInputStream
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate

object Ikev2PlatformController {
    @Volatile var connected = false
    @Volatile var active = false

    fun available(context: Context) = Build.VERSION.SDK_INT >= 30 &&
        context.packageManager.hasSystemFeature("android.software.ipsec_tunnels")

    @androidx.annotation.RequiresApi(30)
    fun buildProfile(profile: ProfileItem): Ikev2VpnProfile {
        require(!profile.server.isNullOrBlank() && !profile.username.isNullOrBlank() && !profile.password.isNullOrBlank())
        val ca = profile.nativeConfig?.takeIf { it.isNotBlank() }?.let(::parseCa)
        return Ikev2VpnProfile.Builder(profile.server!!, profile.sni ?: profile.username!!)
            .setAuthUsernamePassword(profile.username!!, profile.password!!, ca)
            .setBypassable(false).setMetered(false).build()
    }

    fun parseCa(value: String): X509Certificate {
        val data = if (value.contains("-----BEGIN CERTIFICATE-----")) value.toByteArray(Charsets.UTF_8)
            else android.util.Base64.decode(value, android.util.Base64.DEFAULT)
        val certificates = CertificateFactory.getInstance("X.509").generateCertificates(ByteArrayInputStream(data))
        require(certificates.size == 1) { "IKEv2 requires one trusted CA certificate" }
        return certificates.single() as X509Certificate
    }

    @androidx.annotation.RequiresApi(30)
    fun prepare(context: Context, profile: ProfileItem): Intent? {
        check(available(context)) { "IKEv2 requires Android 11 or later with IPsec tunnel support" }
        return context.getSystemService(VpnManager::class.java).provisionVpnProfile(buildProfile(profile))
    }

    fun start(context: Context) {
        androidx.core.content.ContextCompat.startForegroundService(context, Intent(context, Ikev2PlatformService::class.java))
    }

    fun stop(context: Context) {
        if (Build.VERSION.SDK_INT >= 30 && active) runCatching {
            context.getSystemService(VpnManager::class.java).stopProvisionedVpnProfile()
        }
        active = false; connected = false
        context.stopService(Intent(context, Ikev2PlatformService::class.java))
    }
}
