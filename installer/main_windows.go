package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"time"
)

func main() {
	if len(os.Args) == 3 && strings.EqualFold(os.Args[1], "/brand-setup") {
		if brandSetup(os.Args[2]) != nil {
			os.Exit(1)
		}
		return
	}
	defer func() {
		if r := recover(); r != nil {
			p := installPaths()
			closeLog := openLog(p)
			logf("CRASH: %v\r\n%s", r, debug.Stack())
			closeLog()
			messageBox(0, fmt.Sprintf("DaevaMeter Setup ran into a problem: %v\n\nDetails are in %s", r, p.log), "DaevaMeter Setup", mbOK|mbIconError)
			os.Exit(1)
		}
	}()
	if len(os.Args) == 3 && strings.EqualFold(os.Args[1], "/brand") {
		os.Exit(runBrand(os.Args[2]))
	}
	args := strings.ToLower(strings.Join(os.Args[1:], " "))
	self, _ := os.Executable()
	if strings.Contains(args, "/uninstall") || strings.Contains(strings.ToLower(filepath.Base(self)), "uninstall") {
		runUninstall(strings.Contains(args, "/quiet"))
		return
	}
	p := installPaths()
	quiet := strings.Contains(args, "/update")
	if !quiet && focusSetupWindow(0) {
		return
	}
	lock, err := takeInstallLock(5*time.Minute, nil)
	if err != nil {
		messageBox(0, err.Error(), "DaevaMeter Setup", mbOK|mbIconError)
		return
	}
	lock.release()
	installed := installedVersion(p)
	if olderThanInstalled(installed, version) {
		startNewer(p, installed)
		return
	}
	if !strings.Contains(args, "/install") && !exists(pendingUpdate(p)) && payloadInstalled(p, appZip) {
		if len(missingParts(p, version, regKeyExists(uninstallKey), "")) == 0 && launchAndWatch(p) == nil {
			return
		}
	}
	if !takeSetupWindow() && !quiet && focusSetupWindow(3*time.Second) {
		return
	}
	runWindow(!runtimeComplete(p), quiet, installed)
}

func startNewer(p paths, installed string) {
	err := launchAndWatch(p)
	if err == nil {
		return
	}
	closeLog := openLog(p)
	logf("setup %s: DaevaMeter %s is installed (newer) and didn't start: %v", version, installed, err)
	closeLog()
	messageBox(0, "DaevaMeter v"+installed+" is installed, but it didn't start: "+withoutRunSetupAgain(err)+".\n\nThis Setup (v"+version+") is older, so it doesn't install over it. To repair DaevaMeter, get the latest Setup from the DaevaMeter project page and run it.", "DaevaMeter Setup", mbOK|mbIconInfo)
}
