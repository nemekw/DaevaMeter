//go:build !windows

package main

import "fmt"

func startCapture(mode string, out *output) status {
	out.log("error", "live capture is only supported on Windows")
	return status{Mode: mode, Error: "unsupported platform"}
}

func isAdmin() bool { return false }

func watchGameWindow(out *output) {}

func watchForeground(out *output) {}

func watchClicks(out *output) {}

func watchCursor(out *output) {}

func listDevices() { fmt.Println("live capture is only supported on Windows") }

func frontGame() { fmt.Println(`{"found":false}`) }
