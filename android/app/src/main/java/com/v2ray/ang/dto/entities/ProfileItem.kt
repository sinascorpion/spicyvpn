package com.v2ray.ang.dto.entities

import com.v2ray.ang.AppConfig
import com.v2ray.ang.enums.EConfigType
import com.v2ray.ang.util.Utils

data class ProfileItem(
    val configVersion: Int = 4,
    val configType: EConfigType,
    var subscriptionId: String = "",
    var addedTime: Long = System.currentTimeMillis(),

    var remarks: String = "",
    var description: String? = null,
    var dnsOnlyResolver: String? = null,
    var nativeConfig: String? = null,
    var amneziaOptions: Map<String, String>? = null,
    var server: String? = null,
    var serverPort: String? = null,

    var password: String? = null,
    var method: String? = null,
    var ssPlugin: String? = null,
    var ssUdpOverTcp: Boolean? = null,
    var ssMux: Boolean? = null,
    var flow: String? = null,
    var username: String? = null,

    var network: String? = null,
    var headerType: String? = null,
    var host: String? = null,
    var path: String? = null,
    var seed: String? = null,
    var kcpMtu: Int? = null,
    var kcpTti: Int? = null,

    var quicSecurity: String? = null,
    var quicKey: String? = null,
    var mode: String? = null,
    var serviceName: String? = null,
    var authority: String? = null,
    var xhttpMode: String? = null,
    var xhttpExtra: String? = null,
    var finalMask: String? = null,
    var security: String? = null,
    var sni: String? = null,
    var alpn: String? = null,
    var fingerPrint: String? = null,
    var cipherSuites: String? = null,
    var insecure: Boolean? = null,
    var echConfigList: String? = null,
    var verifyPeerCertByName: String? = null,
    var pinnedCA256: String? = null,

    var publicKey: String? = null,
    var sshPrivateKey: String? = null,
    var sshKeyPassphrase: String? = null,
    var sshUdpGatewayHost: String? = null,
    var sshUdpGatewayPort: Int? = null,
    var sshUpstreamProxy: String? = null,
    var shortId: String? = null,
    var spiderX: String? = null,
    var mldsa65Verify: String? = null,

    var secretKey: String? = null,
    var preSharedKey: String? = null,
    var localAddress: String? = null,
    var reserved: String? = null,
    var mtu: Int? = null,

    var obfsPassword: String? = null,
    var portHopping: String? = null,
    var portHoppingInterval: String? = null,
    var pinSHA256: String? = null,
    var bandwidthDown: String? = null,
    var bandwidthUp: String? = null,

    var policyGroupType: String? = null,
    var policyGroupSubscriptionId: String? = null,
    var policyGroupFilter: String? = null,
    var proxyChainProfiles: String? = null,

    var browserDialerMode: String? = null,

    ) {
    companion object {
        fun create(configType: EConfigType): ProfileItem {
            return ProfileItem(configType = configType)
        }
    }

    fun getServerAddressAndPort(): String {
        if (server.isNullOrEmpty() && configType == EConfigType.CUSTOM) {
            return "${AppConfig.LOOPBACK}:${AppConfig.PORT_SOCKS}"
        }
        return Utils.getIpv6Address(server) + ":" + serverPort
    }

    // Duplicate detection compares connection behavior, not display metadata.
    private fun connectionIdentity(): List<Any?> = listOf(
        configType, server, serverPort, username, password, method, ssPlugin, ssUdpOverTcp, ssMux, flow,
        network, headerType, host, path, seed, kcpMtu, kcpTti, quicSecurity, quicKey, mode, serviceName,
        authority, xhttpMode, xhttpExtra, finalMask, security, sni, alpn, fingerPrint, cipherSuites,
        insecure, echConfigList, verifyPeerCertByName, pinnedCA256, publicKey, shortId, spiderX, mldsa65Verify,
        secretKey, preSharedKey, localAddress, reserved, mtu, amneziaOptions, obfsPassword, portHopping,
        portHoppingInterval, pinSHA256, bandwidthDown, bandwidthUp, sshPrivateKey, sshKeyPassphrase,
        sshUdpGatewayHost, sshUdpGatewayPort, sshUpstreamProxy, nativeConfig, dnsOnlyResolver,
        policyGroupType, policyGroupSubscriptionId, policyGroupFilter, proxyChainProfiles, browserDialerMode
    )

    override fun equals(other: Any?): Boolean = other is ProfileItem && connectionIdentity() == other.connectionIdentity()
    override fun hashCode(): Int = connectionIdentity().hashCode()
}
