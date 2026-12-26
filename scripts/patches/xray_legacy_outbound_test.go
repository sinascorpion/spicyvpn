package conf

import (
	"encoding/json"
	"testing"
)

func TestSpicyLegacyOutbound(t *testing.T) {
	for _, raw := range []string{
		`{"protocol":"vless","settings":{"vnext":[{"address":"127.0.0.1","port":443,"users":[{"id":"7815ef90-b6d4-4660-bcd4-1868cccb700b","encryption":"none"}]}]}}`,
		`{"protocol":"vmess","settings":{"vnext":[{"address":"127.0.0.1","port":443,"users":[{"id":"7815ef90-b6d4-4660-bcd4-1868cccb700b","security":"auto","alterId":0}]}]}}`,
		`{"protocol":"trojan","settings":{"servers":[{"address":"127.0.0.1","port":443,"password":"test"}]}}`,
		`{"protocol":"shadowsocks","settings":{"servers":[{"address":"127.0.0.1","port":443,"method":"aes-256-gcm","password":"test"}]}}`,
		`{"protocol":"socks","settings":{"servers":[{"address":"127.0.0.1","port":1080,"users":[{"user":"test","pass":"test"}]}]},"proxySettings":{"tag":"first","transportLayer":true}}`,
		`{"protocol":"http","settings":{"servers":[{"address":"127.0.0.1","port":8080}]}}`,
	} {
		var config OutboundDetourConfig
		if err := json.Unmarshal([]byte(raw), &config); err != nil { t.Fatal(err) }
		if _, err := config.Build(); err != nil { t.Fatalf("%s: %v", config.Protocol, err) }
	}
}

func TestSpicyLegacyRejectAmbiguous(t *testing.T) {
	var config OutboundDetourConfig
	if err := json.Unmarshal([]byte(`{"protocol":"socks","settings":{"servers":[{},{}]}}`), &config); err != nil { t.Fatal(err) }
	if _, err := config.Build(); err == nil { t.Fatal("multiple servers silently accepted") }
}

func TestSpicyLegacyExplicitPlaintext(t *testing.T) {
	for _, security := range []string{"none", ""} {
		var config OutboundDetourConfig
		raw := `{"protocol":"vless","settings":{"vnext":[{"address":"8.8.8.8","port":443,"users":[{"id":"7815ef90-b6d4-4660-bcd4-1868cccb700b","encryption":"none"}]}]},"streamSettings":{"security":"` + security + `"}}`
		if err := json.Unmarshal([]byte(raw), &config); err != nil { t.Fatal(err) }
		_, err := config.Build()
		if (err == nil) != (security == "none") { t.Fatalf("security %q: %v", security, err) }
	}
}
