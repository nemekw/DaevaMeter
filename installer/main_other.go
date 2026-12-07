//go:build !windows

package main

import "fmt"

func main() {
	fmt.Println("DaevaMeter Setup runs on Windows only. version", version, len(appZip), len(iconICO))
}
