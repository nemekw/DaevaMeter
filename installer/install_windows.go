package main

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
)

var logf = func(string, ...any) {}

func openLog(p paths) func() {
	os.MkdirAll(p.base, 0o755)
	f, err := os.OpenFile(p.log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return func() {}
	}
	logf = func(format string, a ...any) {
		fmt.Fprintf(f, "%s %s\r\n", time.Now().Format("2006-01-02 15:04:05"), fmt.Sprintf(format, a...))
	}
	return func() { f.Close() }
}

func sysTool(name string) string {
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	return filepath.Join(root, "System32", name)
}

func hidden(name string, args ...string) *exec.Cmd {
	c := exec.Command(sysTool(name), args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return c
}

func compressTemplate(file string) {
	if !exists(file) {
		return
	}
	c := hidden("compact.exe", "/c", "/exe:xpress8k", "/q", file)
	if err := c.Start(); err != nil {
		logf("compressing %s: %v", filepath.Base(file), err)
		return
	}
	done := make(chan error, 1)
	go func() { done <- c.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			logf("compressing %s: %v", filepath.Base(file), err)
		} else {
			logf("compressed %s", filepath.Base(file))
		}
	case <-time.After(2 * time.Minute):
		c.Process.Kill()
		<-done
		logf("compressing %s took too long: left as it is", filepath.Base(file))
	}
}

const quitSince = "2.5.14"

func quitApp(p paths) {
	installed := installedVersion(p)
	if installed == "" || versionLess(installed, quitSince) || len(appsRunning(p.rt)) == 0 {
		return
	}
	ask := exec.Command(p.exe, "--quit")
	ask.Dir = p.rt
	if err := ask.Start(); err != nil {
		logf("asking DaevaMeter to close: %v", err)
		return
	}
	go ask.Wait()
	for end := time.Now().Add(8 * time.Second); time.Now().Before(end); time.Sleep(200 * time.Millisecond) {
		if len(appsRunning(p.rt)) == 0 {
			logf("DaevaMeter closed by itself")
			return
		}
	}
	logf("DaevaMeter still running after being asked to close")
}

func stopApp() {
	script := "$root=$env:DAEVAMETER_RUNTIME; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) -and ($_.Name -eq 'DaevaMeter.exe' -or $_.Name -eq 'a2cap.exe') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
	c := hidden(filepath.Join("WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", script)
	c.Env = append(os.Environ(), "DAEVAMETER_RUNTIME="+installPaths().rt+string(os.PathSeparator))
	if err := c.Start(); err == nil {
		done := make(chan struct{})
		go func() { c.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(30 * time.Second):
			logf("closing DaevaMeter timed out")
			c.Process.Kill()
			<-done
		}
	}
	time.Sleep(600 * time.Millisecond)
}

func runInstall(u *ui) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	p := installPaths()
	closeLog := openLog(p)
	defer closeLog()
	run := &installRun{guard: &installGuard{p: p, u: u}}
	u.run = run
	defer run.end()
	defer func() {
		if r := recover(); r != nil {
			logf("CRASH: %v\r\n%s", r, debug.Stack())
			fail(u, p, fmt.Errorf("setup crashed (%v)", r))
		}
	}()
	var lockErr error
	run.lock, lockErr = takeInstallLock(10*time.Minute, func() {
		logf("setup %s: another DaevaMeter Setup is installing; waiting for it", version)
		u.Status("Waiting for the other DaevaMeter Setup to finish…")
	})
	if lockErr != nil {
		fail(u, p, lockErr)
		return
	}
	if installed := installedVersion(p); olderThanInstalled(installed, version) {
		logf("setup %s: DaevaMeter %s is installed (newer): starting it instead", version, installed)
		u.Status("DaevaMeter v" + installed + " is installed, newer than this Setup (v" + version + "): starting it…")
		if err := launchAndWatch(p); err != nil {
			fail(u, p, fmt.Errorf("%s.\n\nDaevaMeter v%s is installed, newer than this Setup (v%s): to repair it, get the latest Setup from the DaevaMeter project page and run it", withoutRunSetupAgain(err), installed, version))
			return
		}
		u.Progress(1)
		u.Status("DaevaMeter v" + installed + " is running (newer than this Setup: nothing to install).")
		u.Done(true)
		return
	}
	u.Status("Closing DaevaMeter if it's running…")
	quitApp(p)
	run.guard.on()
	logf("setup %s starting on %s (installed: %q; to do: %s)", version, p.base, installedVersion(p),
		strings.Join(missingParts(p, version, regKeyExists(uninstallKey), ""), ", "))
	recoverAndFail := func(err error) {
		run.guard.on()
		u.Status("Setup didn't finish: restoring the previous version…")
		stopApp()
		fresh := freshInstall(p)
		if recovery := rollbackUpdate(p); recovery != nil {
			err = fmt.Errorf("%v; recovery: %v", err, recovery)
		}
		if fresh && exists(p.exe) {
			registerApp(p)
		}
		fail(u, p, err)
	}
	if err := install(u, p); err != nil {
		recoverAndFail(err)
		return
	}
	u.Status("Starting DaevaMeter…")
	u.Progress(1)
	run.guard.off()
	err := launchAndWatch(p)
	if err != nil && exeBranded {
		logf("branded exe failed (%v); using the plain one", err)
		tmp := p.exe + ".plain.tmp"
		if cerr := copyFile(filepath.Join(p.rt, "electron.exe"), tmp); cerr != nil {
			logf("plain exe: %v", cerr)
		} else if herr := hardenExe(tmp, p); herr != nil {
			os.Remove(tmp)
			err = fmt.Errorf("%v; the plain exe could not be protected either: %v", err, herr)
		} else if rerr := replaceFile(tmp, p.exe); rerr != nil {
			os.Remove(tmp)
			logf("plain exe: %v", rerr)
		} else {
			err = launchAndWatch(p)
		}
	}
	if err != nil {
		recoverAndFail(err)
		return
	}
	registerApp(p)
	if err := finishUpdate(p); err != nil {
		logf("could not clear recovery journal: %v", err)
	}
	run.end()
	logf("done")
	if len(setupWarnings) > 0 {
		u.Status("DaevaMeter is running, but Setup couldn't create: " + strings.Join(setupWarnings, ", ") + ". Details are in setup.log.")
	} else {
		u.Status("All set! DaevaMeter is running.")
	}
	u.Done(true)
}

var setupWarnings []string

var exeBranded bool

func fail(u *ui, p paths, err error) {
	logf("FAILED: %v", err)
	u.run.end()
	u.Status(failureText(err))
	if u.quiet {
		pShowWindow.Call(u.hwnd, 1)
		pSetForegroundWnd.Call(u.hwnd)
	}
	messageBox(u.hwnd, err.Error()+"\n\nDetails are in "+p.log, "DaevaMeter Setup", mbOK|mbIconError)
	u.Done(false)
}

const runSetupAgain = " and run Setup again"

func withoutRunSetupAgain(err error) string {
	return strings.Replace(err.Error(), runSetupAgain, "", 1)
}

func launchAndWatch(p paths) error {
	app := exec.Command(p.exe)
	app.Dir = p.rt
	if err := app.Start(); err != nil {
		logf("start: %v", err)
		return fmt.Errorf("Windows wouldn't start DaevaMeter.exe (%v).\n\nIf you use an antivirus, it may have blocked it: allow the folder %s"+runSetupAgain, err, p.base)
	}
	done := make(chan error, 1)
	go func() { done <- app.Wait() }()
	select {
	case err := <-done:
		code := app.ProcessState.ExitCode()
		logf("app exited right away: code %d (%v)", code, err)
		if code == 0 {
			return nil
		}
		return fmt.Errorf("DaevaMeter closed right after starting (exit code %d).\n\nIf you use an antivirus, it may have blocked it: allow the folder %s"+runSetupAgain, code, p.base)
	case <-time.After(5 * time.Second):
		logf("app running (pid %d)", app.Process.Pid)
		return nil
	}
}

func install(u *ui, p paths) error {
	setupWarnings = nil
	u.Status("Closing DaevaMeter if it's running…")
	u.Progress(0.01)
	stopApp()
	if err := os.MkdirAll(p.base, 0o755); err != nil {
		return fmt.Errorf("can't create %s: %w", p.base, err)
	}
	u.Status("Preserving the previous version for recovery…")
	if err := beginUpdate(p); err != nil {
		return err
	}

	marker := filepath.Join(p.rt, "electron-"+electronVersion+".txt")
	if !runtimeComplete(p) {
		zipPath := filepath.Join(p.base, "electron-v"+electronVersion+"-win32-x64.zip")
		if !fileHashIs(zipPath, electronSHA256) {
			u.Status("Downloading the app runtime (about 160 MB, one time only)…")
			logf("downloading %s", electronURL)
			if err := download(electronURL, zipPath, func(f float64) { u.Progress(0.02 + 0.58*f) }); err != nil {
				return fmt.Errorf("couldn't download the app runtime from GitHub (%v). Check your internet connection and try again", err)
			}
			if !fileHashIs(zipPath, electronSHA256) {
				os.Remove(zipPath)
				return errors.New("the downloaded runtime is damaged (checksum mismatch). Please try again")
			}
		}
		u.Status("Unpacking the runtime…")
		logf("unpacking runtime")
		stagedRuntime := p.rt + ".new"
		os.RemoveAll(stagedRuntime)
		if err := unzipFile(zipPath, stagedRuntime, func(f float64) { u.Progress(0.60 + 0.25*f) }); err != nil {
			return fmt.Errorf("couldn't unpack the runtime: %w", err)
		}
		if err := os.WriteFile(filepath.Join(stagedRuntime, filepath.Base(marker)), []byte(electronVersion), 0o644); err != nil {
			return fmt.Errorf("couldn't write to %s: %w", p.rt, err)
		}
		if err := swapDir(p.rt, stagedRuntime); err != nil {
			return err
		}
		os.Remove(zipPath)
		logf("runtime %s installed", electronVersion)
	}
	u.Progress(0.86)

	u.Status("Installing DaevaMeter " + version + "…")
	logf("installing app files")
	resources := filepath.Join(p.rt, "resources")
	tmpApp := resources + ".new"
	os.RemoveAll(tmpApp)
	if err := unzipBytes(appZip, tmpApp, nil); err != nil {
		return fmt.Errorf("couldn't unpack DaevaMeter: %w", err)
	}
	if !exists(filepath.Join(tmpApp, "app.asar")) || !exists(filepath.Join(tmpApp, "asar-integrity.json")) {
		return errors.New("installer is missing its protected app archive")
	}
	if err := swapDir(resources, tmpApp); err != nil {
		return err
	}
	os.Remove(filepath.Join(p.rt, "resources", "default_app.asar"))
	u.Progress(0.9)

	u.Status("Setting up DaevaMeter.exe…")
	logf("creating DaevaMeter.exe")
	if err := copyFile(filepath.Join(p.rt, "electron.exe"), p.exe+".tmp"); err != nil {
		return fmt.Errorf("couldn't create DaevaMeter.exe: %w", err)
	}
	exeBranded = true
	if err := brandInChild(p.exe + ".tmp"); err != nil {
		exeBranded = false
		logf("branding skipped: %v", err)
		os.Remove(p.exe + ".tmp")
		if err := copyFile(filepath.Join(p.rt, "electron.exe"), p.exe+".plain.tmp"); err != nil {
			return fmt.Errorf("couldn't create DaevaMeter.exe: %w", err)
		}
		if err := replaceFile(p.exe+".plain.tmp", p.exe+".tmp"); err != nil {
			return err
		}
	}
	if err := hardenExe(p.exe+".tmp", p); err != nil {
		return fmt.Errorf("could not enable app integrity protection: %w", err)
	}
	if err := replaceFile(p.exe+".tmp", p.exe); err != nil {
		return fmt.Errorf("couldn't replace DaevaMeter.exe (is it still running? quit it from the tray icon): %w", err)
	}
	compressTemplate(filepath.Join(p.rt, "electron.exe"))
	u.Progress(0.94)

	u.Status("Creating shortcuts…")
	logf("shortcuts")
	icon := filepath.Join(resources, "icon.ico")
	if err := makeShortcuts(p.exe, p.rt, icon); err != nil {
		logf("shortcuts: %v", err)
		setupWarnings = append(setupWarnings, "the shortcuts")
	}
	u.Progress(0.98)

	var m []string
	for _, x := range missingParts(p, version, true, "") {
		if x != "uninstall entry" {
			m = append(m, x)
		}
	}
	if len(m) > 0 {
		hint := ""
		for _, x := range m {
			if strings.Contains(x, "a2cap") || strings.Contains(x, "DaevaMeter.exe") {
				hint = "\n\nYour antivirus may have removed it: allow the folder " + p.base + " and run Setup again."
			}
		}
		return fmt.Errorf("some files are missing after installing: %s%s", strings.Join(m, ", "), hint)
	}

	if !npcapInstalled() && !u.quiet {
		logf("npcap missing")
		if messageBox(u.hwnd, "DaevaMeter needs Npcap (free, the capture driver Wireshark uses) to read game traffic.\n\nDownload Npcap "+npcapVersion+" (the version DaevaMeter is tested with) from npcap.com and run its installer now? Install it with the default options.", "DaevaMeter Setup", mbYesNo|mbIconInfo) == idYes {
			if err := getNpcap(u, p); err != nil {
				logf("npcap: %v", err)
				if messageBox(u.hwnd, "Couldn't install Npcap "+npcapVersion+": "+err.Error()+".\n\nOpen the Npcap download page instead?", "DaevaMeter Setup", mbYesNo|mbIconInfo) == idYes {
					openURL(npcapPage)
				}
			} else {
				logf("npcap installer closed; npcap installed: %v", npcapInstalled())
			}
		}
	}
	return nil
}

func registerApp(p paths) {
	logf("uninstall entry")
	self, _ := os.Executable()
	if self != "" && !strings.EqualFold(filepath.Clean(self), filepath.Clean(p.uninstaller)) {
		if err := copyFile(self, p.uninstaller); err != nil {
			logf("uninstaller copy failed: %v", err)
			setupWarnings = append(setupWarnings, "the uninstaller")
		}
	}
	if err := registerUninstall(p, filepath.Join(p.rt, "resources", "icon.ico")); err != nil {
		logf("uninstall entry: %v", err)
		setupWarnings = append(setupWarnings, "the Apps & features entry")
	}
	os.Remove(filepath.Join(p.base, "uninstall.ps1"))
}

func brandInChild(exe string) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	c := exec.Command(self, "/brand", exe)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := c.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- c.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return fmt.Errorf("branding step: %v", err)
		}
		return nil
	case <-time.After(60 * time.Second):
		c.Process.Kill()
		<-done
		return errors.New("branding step timed out")
	}
}

func runBrand(exe string) int {
	if err := brandExe(exe, iconICO, version); err != nil {
		return 1
	}
	if !branded(exe, iconICO) {
		return 2
	}
	return 0
}

func init() { renameFn = renameRetry }

func renameRetry(src, dst string) error {
	var err error
	for i := 0; i < 40; i++ {
		if err = os.Rename(src, dst); err == nil {
			return nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	return err
}

func swapDir(dst, src string) error {
	old := dst + ".old"
	os.RemoveAll(old)
	if _, err := os.Stat(dst); err == nil {
		if err := renameRetry(dst, old); err != nil {
			return fmt.Errorf("couldn't replace %s (is DaevaMeter still running? quit it from the tray icon): %w", dst, err)
		}
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	if err := renameRetry(src, dst); err != nil {
		os.Rename(old, dst)
		return err
	}
	os.RemoveAll(old)
	return nil
}

func replaceFile(src, dst string) error {
	return renameRetry(src, dst)
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func download(url, dst string, progress func(float64)) error {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = proxyFunc()
	tr.ResponseHeaderTimeout = 60 * time.Second
	client := &http.Client{Transport: tr}
	tmp := dst + ".part"
	var lastErr error
	for attempt := 1; attempt <= 5; attempt++ {
		if attempt > 1 {
			logf("download attempt %d after: %v", attempt, lastErr)
			time.Sleep(time.Duration(attempt*2) * time.Second)
		}
		done, err := downloadOnce(client, url, tmp, progress)
		if err == nil && done {
			return renameRetry(tmp, dst)
		}
		lastErr = err
	}
	return lastErr
}

func downloadOnce(client *http.Client, url, tmp string, progress func(float64)) (bool, error) {
	var have int64
	if fi, err := os.Stat(tmp); err == nil {
		have = fi.Size()
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("User-Agent", "DaevaMeter-Setup/"+version)
	if have > 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", have))
	}
	resp, err := client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	var f *os.File
	var total int64
	switch {
	case resp.StatusCode == http.StatusPartialContent && have > 0:
		f, err = os.OpenFile(tmp, os.O_WRONLY|os.O_APPEND, 0o644)
		total = have + resp.ContentLength
	case resp.StatusCode == http.StatusOK:
		have = 0
		f, err = os.Create(tmp)
		total = resp.ContentLength
	case resp.StatusCode == http.StatusRequestedRangeNotSatisfiable:
		os.Remove(tmp)
		return false, fmt.Errorf("HTTP %d", resp.StatusCode)
	default:
		return false, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if err != nil {
		return false, err
	}
	var last atomic.Int64
	last.Store(time.Now().UnixNano())
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		t := time.NewTicker(5 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-stop:
				return
			case <-t.C:
				if time.Since(time.Unix(0, last.Load())) > 60*time.Second {
					cancel()
					return
				}
			}
		}
	}()
	got := have
	buf := make([]byte, 256*1024)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			last.Store(time.Now().UnixNano())
			if _, werr := f.Write(buf[:n]); werr != nil {
				f.Close()
				return false, fmt.Errorf("writing the download: %w", werr)
			}
			got += int64(n)
			if total > 0 {
				progress(float64(got) / float64(total))
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			f.Close()
			return false, rerr
		}
	}
	if err := f.Close(); err != nil {
		return false, err
	}
	return total <= 0 || got >= total, nil
}

func unzipFile(path, dst string, progress func(float64)) error {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return err
	}
	defer zr.Close()
	return unzip(&zr.Reader, dst, progress)
}

func unzipBytes(b []byte, dst string, progress func(float64)) error {
	zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		return err
	}
	return unzip(zr, dst, progress)
}

func unzip(zr *zip.Reader, dst string, progress func(float64)) error {
	root, _ := filepath.Abs(dst)
	for i, f := range zr.File {
		target := filepath.Join(root, filepath.FromSlash(f.Name))
		if target != root && !strings.HasPrefix(target, root+string(os.PathSeparator)) {
			return fmt.Errorf("bad path in archive: %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(target)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, rc)
		rc.Close()
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
		if progress != nil && i%16 == 0 {
			progress(float64(i) / float64(len(zr.File)))
		}
	}
	return nil
}

func npcapInstalled() bool {
	sys := os.Getenv("SystemRoot")
	for _, p := range []string{filepath.Join(sys, "System32", "Npcap", "wpcap.dll"), filepath.Join(sys, "System32", "wpcap.dll")} {
		if _, err := os.Stat(p); err == nil {
			return true
		}
	}
	return false
}

func dirSizeKB(dir string) uint32 {
	var n int64
	filepath.Walk(dir, func(_ string, fi os.FileInfo, err error) error {
		if err == nil && !fi.IsDir() {
			n += fi.Size()
		}
		return nil
	})
	return uint32(n / 1024)
}

func registerUninstall(p paths, icon string) error {
	k, err := regCreate(uninstallKey)
	if err != nil {
		return err
	}
	defer regClose(k)
	vals := [][2]string{
		{"DisplayName", appName},
		{"DisplayVersion", version},
		{"Publisher", publisher},
		{"DisplayIcon", p.exe + ",0"},
		{"InstallLocation", p.base},
		{"UninstallString", `"` + p.uninstaller + `" /uninstall`},
		{"QuietUninstallString", `"` + p.uninstaller + `" /uninstall /quiet`},
	}
	for _, kv := range vals {
		if err := regSetString(k, kv[0], kv[1]); err != nil {
			return err
		}
	}
	regSetDword(k, "NoModify", 1)
	regSetDword(k, "NoRepair", 1)
	regSetDword(k, "EstimatedSize", dirSizeKB(p.base))
	return nil
}

func runUninstall(quiet bool) {
	p := installPaths()
	if !quiet && messageBox(0, "Remove DaevaMeter from this PC?", "Uninstall DaevaMeter", mbYesNo|mbIconQuestion) != idYes {
		return
	}
	deleteData := !quiet && messageBox(0, "Also delete your settings, logs and saved fights?\n\n(They are in "+p.base+")", "Uninstall DaevaMeter", mbYesNo|mbIconQuestion) == idYes
	lock, lockErr := takeInstallLock(5*time.Minute, nil)
	if lockErr != nil {
		messageBox(0, lockErr.Error(), "DaevaMeter Setup", mbOK|mbIconError)
		return
	}
	defer lock.release()
	quitApp(p)
	stopApp()
	removeShortcuts()
	if k, err := regOpenWrite(runKey); err == nil {
		regDeleteValue(k, appName)
		regClose(k)
	}
	regDeleteTree(uninstallKey)
	var err error
	for i := 0; i < 10; i++ {
		if err = os.RemoveAll(p.rt); err == nil {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	os.RemoveAll(filepath.Join(p.base, "cache"))
	for _, dir := range runtimeLeftovers(p) {
		os.RemoveAll(dir)
	}
	os.Remove(pendingUpdate(p))
	os.Remove(pendingUpdate(p) + ".tmp")
	for _, z := range []string{filepath.Join(p.base, "electron-v"+electronVersion+"-win32-x64.zip"), filepath.Join(os.TempDir(), "electron-v"+electronVersion+"-win32-x64.zip")} {
		os.Remove(z)
		os.Remove(z + ".part")
	}
	if !quiet {
		if err != nil {
			messageBox(0, "DaevaMeter was removed, but some files are still in use and stay in\n"+p.rt+"\n\nYou can delete that folder after restarting Windows.", "Uninstall DaevaMeter", mbOK|mbIconInfo)
		} else {
			messageBox(0, "DaevaMeter has been removed.", "Uninstall DaevaMeter", mbOK|mbIconInfo)
		}
	}
	what := `del /f /q "` + p.uninstaller + `"`
	if deleteData {
		what = `rmdir /s /q "` + p.base + `"`
	}
	c := exec.Command(sysTool("cmd.exe"))
	c.Dir = os.TempDir()
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000,
		CmdLine: `cmd.exe /d /c "` + sysTool("ping.exe") + ` -n 4 127.0.0.1 >nul & ` + what + `"`}
	c.Start()
}
