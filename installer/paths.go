package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	electronVersion = "44.5.1"
	electronSHA256  = "9b382492dcfee91f8f9e92c91f7972550a1b95d2299cac72279dab33a600d7db"
	electronURL     = "https://github.com/electron/electron/releases/download/v" + electronVersion + "/electron-v" + electronVersion + "-win32-x64.zip"
	appName         = "DaevaMeter"
	publisher       = "Nemesis"
	uninstallKey    = `Software\Microsoft\Windows\CurrentVersion\Uninstall\DaevaMeter`
	runKey          = `Software\Microsoft\Windows\CurrentVersion\Run`

	npcapVersion = "1.89"
	npcapURL     = "https://npcap.com/dist/npcap-" + npcapVersion + ".exe"
	npcapSize    = 1325224
	npcapSHA256  = "8aed85e900d783d1308506e919587d3e540451947af8a82f2d04f819e44305cc"
	npcapPage    = "https://npcap.com/#download"
)

type paths struct {
	base, rt, app, exe, uninstaller, log string
}

var localAppData = func() string { return os.Getenv("LOCALAPPDATA") }

func installPaths() paths {
	base := localAppData()
	if base == "" {
		if up := os.Getenv("USERPROFILE"); up != "" {
			base = filepath.Join(up, "AppData", "Local")
		}
	}
	dir, err := filepath.Abs(filepath.Join(base, appName))
	if err != nil {
		dir = filepath.Join(base, appName)
	}
	return pathsUnder(dir)
}

func pathsUnder(base string) paths {
	rt := filepath.Join(base, "runtime")
	return paths{
		base:        base,
		rt:          rt,
		app:         filepath.Join(rt, "resources", "app"),
		exe:         filepath.Join(rt, appName+".exe"),
		uninstaller: filepath.Join(base, "Uninstall DaevaMeter.exe"),
		log:         filepath.Join(base, "setup.log"),
	}
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

var runtimeFiles = []string{"electron.exe", "resources.pak", "icudtl.dat", "v8_context_snapshot.bin",
	"snapshot_blob.bin", "ffmpeg.dll", "chrome_100_percent.pak", filepath.Join("locales", "en-US.pak")}

func runtimeComplete(p paths) bool {
	if !exists(filepath.Join(p.rt, "electron-"+electronVersion+".txt")) {
		return false
	}
	for _, f := range runtimeFiles {
		if !exists(filepath.Join(p.rt, f)) {
			return false
		}
	}
	return true
}

func installedVersion(p paths) string {
	b, err := os.ReadFile(filepath.Join(p.rt, "resources", "app-meta.json"))
	if os.IsNotExist(err) {
		b, err = os.ReadFile(filepath.Join(p.app, "package.json"))
	}
	if err != nil {
		return ""
	}
	var pkg struct{ Version string }
	if json.Unmarshal(b, &pkg) != nil {
		return ""
	}
	return pkg.Version
}

func versionLess(a, b string) bool {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x < y
		}
	}
	return false
}

func olderThanInstalled(installed, mine string) bool {
	return installed != "" && versionLess(mine, installed)
}

func setupWhat(installed, mine string, needRuntime bool) string {
	var s string
	switch {
	case installed == "":
		s = "Installs DaevaMeter v" + mine
	case versionLess(installed, mine):
		s = "Updates DaevaMeter from v" + installed + " to v" + mine
	case olderThanInstalled(installed, mine):
		return "DaevaMeter v" + installed + " is installed, newer than this Setup (v" + mine + "). The latest Setup is on the DaevaMeter project page."
	default:
		s = "Repairs DaevaMeter v" + mine
	}
	if needRuntime {
		s += " and downloads the app runtime (about 160 MB) from GitHub"
	}
	if installed == "" {
		return s + "."
	}
	return s + ". Your settings and saved fights are kept."
}

func setupButton(installed, mine string) string {
	switch {
	case installed == "":
		return "Install"
	case versionLess(installed, mine):
		return "Update"
	default:
		return "Repair"
	}
}

func missingParts(p paths, want string, registered bool, shortcut string) []string {
	var m []string
	if !runtimeComplete(p) {
		m = append(m, "runtime")
	}
	if !exists(p.exe) {
		m = append(m, "DaevaMeter.exe")
	}
	if v := installedVersion(p); v == "" || versionLess(v, want) {
		m = append(m, "app "+want+" (installed: "+v+")")
	} else {
		base := p.app
		files := []string{filepath.Join("bin", "a2cap.exe"), filepath.Join("src", "main", "main.js"), filepath.Join("src", "worker", "engine-worker.js")}
		hashes := map[string]string{}
		if meta := filepath.Join(p.rt, "resources", "app-meta.json"); exists(meta) {
			base = filepath.Join(p.rt, "resources")
			files = []string{"app.asar", "asar-integrity.json", filepath.Join("bin", "a2cap.exe")}
			var am struct{ AsarSha256, HelperSha256 string }
			if b, err := os.ReadFile(meta); err == nil && json.Unmarshal(b, &am) == nil {
				hashes["app.asar"] = am.AsarSha256
				hashes[filepath.Join("bin", "a2cap.exe")] = am.HelperSha256
			}
		}
		for _, f := range files {
			if !exists(filepath.Join(base, f)) {
				m = append(m, "app file "+f)
			} else if want := hashes[f]; want != "" && !fileHashIs(filepath.Join(base, f), want) {
				m = append(m, "app file "+f+" (damaged)")
			}
		}
	}
	if !exists(p.uninstaller) || !registered {
		m = append(m, "uninstall entry")
	}
	if shortcut != "" && !exists(shortcut) {
		m = append(m, "Start menu shortcut")
	}
	return m
}

func fileHashIs(path, want string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return false
	}
	return hex.EncodeToString(h.Sum(nil)) == want
}
