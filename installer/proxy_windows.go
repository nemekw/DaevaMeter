package main

import (
	"net/http"
	"net/url"
	"os"
	"strings"
)

func proxyFunc() func(*http.Request) (*url.URL, error) {
	for _, k := range []string{"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"} {
		if os.Getenv(k) != "" {
			return http.ProxyFromEnvironment
		}
	}
	const key = `Software\Microsoft\Windows\CurrentVersion\Internet Settings`
	if regGetDword(key, "ProxyEnable") == 0 {
		return nil
	}
	server := strings.TrimSpace(regGetString(key, "ProxyServer"))
	if server == "" {
		return nil
	}
	pick := server
	if strings.Contains(server, "=") {
		pick = ""
		for _, part := range strings.Split(server, ";") {
			kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
			if len(kv) == 2 && (strings.EqualFold(kv[0], "https") || (pick == "" && strings.EqualFold(kv[0], "http"))) {
				pick = kv[1]
			}
		}
		if pick == "" {
			return nil
		}
	}
	if !strings.Contains(pick, "://") {
		pick = "http://" + pick
	}
	u, err := url.Parse(pick)
	if err != nil || u.Host == "" {
		return nil
	}
	logf("using the Windows proxy %s", u.Host)
	return http.ProxyURL(u)
}
