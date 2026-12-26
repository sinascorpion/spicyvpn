package conf

import (
	"encoding/json"
	"fmt"
	"strings"
)

func spicyExplicitPlaintext(c *OutboundDetourConfig) bool {
	return strings.EqualFold(c.Protocol, "vless") && c.StreamSetting != nil &&
		strings.EqualFold(c.StreamSetting.Security, "none") &&
		c.StreamSetting.TLSSettings == nil && c.StreamSetting.REALITYSettings == nil
}

// Normalize the single-server profiles emitted by older SpicyVPN releases.
func spicyNormalizeOutbound(c *OutboundDetourConfig) error {
	protocol := strings.ToLower(c.Protocol)
	if protocol == "wireguard" {
		if c.StreamSetting == nil { c.StreamSetting = &StreamConfig{} }
		if c.Settings != nil {
			var settings map[string]json.RawMessage
			if err := json.Unmarshal(*c.Settings, &settings); err != nil { return err }
			if _, exists := settings["noKernelTun"]; !exists {
				settings["noKernelTun"] = json.RawMessage("true")
			}
			raw, err := json.Marshal(settings)
			if err != nil { return err }
			result := json.RawMessage(raw)
			c.Settings = &result
		}
	}
	key := ""
	switch protocol {
	case "vless", "vmess":
		key = "vnext"
	case "trojan", "shadowsocks", "socks", "http":
		key = "servers"
	}
	if key != "" && c.Settings != nil {
		var settings map[string]json.RawMessage
		if err := json.Unmarshal(*c.Settings, &settings); err != nil {
			return err
		}
		if raw, ok := settings[key]; ok {
			var servers []map[string]json.RawMessage
			if err := json.Unmarshal(raw, &servers); err != nil || len(servers) != 1 {
				return fmt.Errorf("legacy %s requires exactly one server", protocol)
			}
			delete(settings, key)
			server := servers[0]
			if raw, ok := server["users"]; ok {
				var users []map[string]json.RawMessage
				if err := json.Unmarshal(raw, &users); err != nil || len(users) > 1 {
					return fmt.Errorf("legacy %s requires at most one user", protocol)
				}
				delete(server, "users")
				if len(users) == 1 {
					for k, v := range users[0] {
						server[k] = v
					}
				}
			}
			if raw, ok := server["alterId"]; ok && string(raw) != "0" {
				return fmt.Errorf("legacy VMess alterId must be zero")
			}
			for k, v := range server {
				if _, exists := settings[k]; exists {
					return fmt.Errorf("conflicting legacy %s setting %s", protocol, k)
				}
				settings[k] = v
			}
		}
		if len(c.LegacyMux) > 0 && (protocol == "vless" || protocol == "vmess") {
			var mux struct {
				Enabled bool `json:"enabled"`
				Concurrency int `json:"concurrency"`
				XudpConcurrency int `json:"xudpConcurrency"`
				XudpProxyUDP443 string `json:"xudpProxyUDP443"`
			}
			if err := json.Unmarshal(c.LegacyMux, &mux); err != nil {
				return err
			}
			if mux.Enabled {
				if _, exists := settings["multiplex"]; exists {
					return fmt.Errorf("conflicting multiplex settings")
				}
				if mux.Concurrency == 0 { mux.Concurrency = 8 }
				if mux.Concurrency < 0 { mux.Concurrency = 0 }
				if mux.XudpConcurrency < 0 { mux.XudpConcurrency = 0 }
				raw, err := json.Marshal(map[string]interface{}{
					"maxInnerConns": mux.Concurrency,
					"xudpMaxInnerConns": mux.XudpConcurrency,
					"xudpProxyUDP443": mux.XudpProxyUDP443,
				})
				if err != nil { return err }
				settings["multiplex"] = raw
			}
			c.LegacyMux = nil
		}
		raw, err := json.Marshal(settings)
		if err != nil { return err }
		result := json.RawMessage(raw)
		c.Settings = &result
	}
	if c.ProxySettings != nil {
		var proxy struct {
			Tag string `json:"tag"`
			TransportLayer bool `json:"transportLayer"`
		}
		if err := json.Unmarshal(*c.ProxySettings, &proxy); err != nil { return err }
		if proxy.Tag == "" { return fmt.Errorf("missing legacy proxy tag") }
		if c.StreamSetting == nil { c.StreamSetting = &StreamConfig{} }
		if c.StreamSetting.SocketSettings == nil { c.StreamSetting.SocketSettings = &SocketConfig{} }
		socket := c.StreamSetting.SocketSettings
		if socket.DialerProxy != "" && socket.DialerProxy != proxy.Tag {
			return fmt.Errorf("conflicting proxy chain tags")
		}
		socket.DialerProxy = proxy.Tag
		c.ProxySettings = nil
	}
	return nil
}
