//go:build !windows

package main

import (
	"fmt"
	"os"
)

func grabLoop(string) int {
	fmt.Fprintln(os.Stderr, "only on Windows")
	return 2
}
