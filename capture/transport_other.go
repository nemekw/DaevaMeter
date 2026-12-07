//go:build !windows

package main

import (
	"fmt"
	"io"
	"net"
	"time"
)

func connectMeter(address string) (io.ReadWriteCloser, error) {
	host, _, err := net.SplitHostPort(address)
	if err != nil || (host != "127.0.0.1" && host != "::1") {
		return nil, fmt.Errorf("meter address must be local")
	}
	return net.DialTimeout("tcp", address, 5*time.Second)
}
