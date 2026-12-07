//go:build !windows

package main

func setFpsWatch(on bool, out *output) {
	if on {
		out.sendJSON(msgFps, fpsMsg{Err: "unsupported"})
	}
}

func stopFps() {}

func fpsCleanStart() {}
