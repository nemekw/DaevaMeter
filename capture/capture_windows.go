//go:build windows

package main

import (
	"bytes"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

var (
	kernel32             = syscall.NewLazyDLL("kernel32.dll")
	procSetDllDirectoryW = kernel32.NewProc("SetDllDirectoryW")
	procLoadLibraryExW   = kernel32.NewProc("LoadLibraryExW")
	user32               = syscall.NewLazyDLL("user32.dll")
	procEnumWindows      = user32.NewProc("EnumWindows")
	procGetWindowTextW   = user32.NewProc("GetWindowTextW")
	procIsWindowVisible  = user32.NewProc("IsWindowVisible")
	procGetForegroundWnd = user32.NewProc("GetForegroundWindow")
	procGetWindowPid     = user32.NewProc("GetWindowThreadProcessId")
	procGetClassNameW    = user32.NewProc("GetClassNameW")
	procOpenProcess      = kernel32.NewProc("OpenProcess")
	procCloseHandle      = kernel32.NewProc("CloseHandle")
	procQueryImageName   = kernel32.NewProc("QueryFullProcessImageNameW")
	procGetAsyncKeyState = user32.NewProc("GetAsyncKeyState")
	procGetCursorInfo    = user32.NewProc("GetCursorInfo")
	procGetClientRect    = user32.NewProc("GetClientRect")
	procClientToScreen   = user32.NewProc("ClientToScreen")
	procSetDpiAwareCtx   = user32.NewProc("SetProcessDpiAwarenessContext")
	procSetDPIAware      = user32.NewProc("SetProcessDPIAware")
	dwmapi               = syscall.NewLazyDLL("dwmapi.dll")
	procDwmGetWindowAttr = dwmapi.NewProc("DwmGetWindowAttribute")
	shell32              = syscall.NewLazyDLL("shell32.dll")
	procIsUserAnAdmin    = shell32.NewProc("IsUserAnAdmin")
)

const loadWithAlteredSearchPath = 0x00000008

type pcapLib struct {
	findalldevs, freealldevs, openLive, close, nextEx, datalink, compile, setfilter, freecode, geterr, setmintocopy, setbuff, libVersion uintptr
}

func (l *pcapLib) version() string {
	if l.libVersion == 0 {
		return ""
	}
	r, _, _ := syscall.SyscallN(l.libVersion)
	s := cstr(r)
	const prefix = "Npcap version "
	i := strings.Index(s, prefix)
	if i < 0 {
		return ""
	}
	v := s[i+len(prefix):]
	if j := strings.IndexAny(v, ", "); j >= 0 {
		v = v[:j]
	}
	if len(v) > 20 {
		return ""
	}
	return v
}

func loadPcap() (*pcapLib, error) {
	sys := os.Getenv("SystemRoot")
	if sys == "" {
		sys = `C:\Windows`
	}
	npcapDir := filepath.Join(sys, "System32", "Npcap")
	if p, err := syscall.UTF16PtrFromString(npcapDir); err == nil {
		procSetDllDirectoryW.Call(uintptr(unsafe.Pointer(p)))
	}
	var h uintptr
	for _, path := range []string{filepath.Join(npcapDir, "wpcap.dll"), "wpcap.dll"} {
		p, _ := syscall.UTF16PtrFromString(path)
		r, _, _ := procLoadLibraryExW.Call(uintptr(unsafe.Pointer(p)), 0, loadWithAlteredSearchPath)
		if r != 0 {
			h = r
			break
		}
	}
	if h == 0 {
		return nil, fmt.Errorf("wpcap.dll not found (is Npcap installed?)")
	}
	get := func(name string, required bool) (uintptr, error) {
		a, err := syscall.GetProcAddress(syscall.Handle(h), name)
		if err != nil && required {
			return 0, fmt.Errorf("%s: %v", name, err)
		}
		return a, nil
	}
	l := &pcapLib{}
	var err error
	for _, x := range []struct {
		dst  *uintptr
		name string
		req  bool
	}{
		{&l.findalldevs, "pcap_findalldevs", true},
		{&l.freealldevs, "pcap_freealldevs", true},
		{&l.openLive, "pcap_open_live", true},
		{&l.close, "pcap_close", true},
		{&l.nextEx, "pcap_next_ex", true},
		{&l.datalink, "pcap_datalink", true},
		{&l.compile, "pcap_compile", true},
		{&l.setfilter, "pcap_setfilter", true},
		{&l.freecode, "pcap_freecode", false},
		{&l.geterr, "pcap_geterr", false},
		{&l.setmintocopy, "pcap_setmintocopy", false},
		{&l.setbuff, "pcap_setbuff", false},
		{&l.libVersion, "pcap_lib_version", false},
	} {
		if *x.dst, err = get(x.name, x.req); err != nil {
			return nil, err
		}
	}
	return l, nil
}

func cstr(p uintptr) string {
	if p == 0 {
		return ""
	}
	var b []byte
	for i := 0; i < 4096; i++ {
		c := *(*byte)(unsafe.Pointer(p + uintptr(i)))
		if c == 0 {
			break
		}
		b = append(b, c)
	}
	return string(b)
}

func bufStr(b []byte) string {
	if i := bytes.IndexByte(b, 0); i >= 0 {
		b = b[:i]
	}
	return string(b)
}

type pcapIf struct {
	next        uintptr
	name        uintptr
	description uintptr
	addresses   uintptr
	flags       uint32
}

type pcapDev struct {
	name, desc     string
	loopback, addr bool
}

func (l *pcapLib) devices() ([]pcapDev, error) {
	var all uintptr
	errbuf := make([]byte, 512)
	r, _, _ := syscall.SyscallN(l.findalldevs, uintptr(unsafe.Pointer(&all)), uintptr(unsafe.Pointer(&errbuf[0])))
	if int32(r) != 0 || all == 0 {
		return nil, fmt.Errorf("pcap_findalldevs: %s", bufStr(errbuf))
	}
	var out []pcapDev
	for p := all; p != 0; {
		d := (*pcapIf)(unsafe.Pointer(p))
		dev := pcapDev{name: cstr(d.name), desc: cstr(d.description), loopback: d.flags&1 != 0, addr: d.addresses != 0}
		if strings.Contains(strings.ToLower(dev.name+dev.desc), "loopback") {
			dev.loopback = true
		}
		out = append(out, dev)
		p = d.next
	}
	syscall.SyscallN(l.freealldevs, all)
	return out, nil
}

func skipDevice(d pcapDev) bool {
	s := strings.ToLower(d.desc + " " + d.name)
	if d.loopback {
		return false
	}
	for _, bad := range []string{"wan miniport", "bluetooth", "vmware", "virtualbox", "wi-fi direct"} {
		if strings.Contains(s, bad) {
			return true
		}
	}
	return false
}

type pcapHdr struct {
	sec, usec int32
	caplen    uint32
	length    uint32
}

type bpfProgram struct {
	len   uint32
	_     uint32
	insns uintptr
}

func (l *pcapLib) capture(idx int, d pcapDev, out *output, stopped func()) error {
	name, _ := syscall.BytePtrFromString(d.name)
	errbuf := make([]byte, 512)
	h, _, _ := syscall.SyscallN(l.openLive, uintptr(unsafe.Pointer(name)), 262144, 0, 50, uintptr(unsafe.Pointer(&errbuf[0])))
	if h == 0 {
		return fmt.Errorf("%s", bufStr(errbuf))
	}
	if l.setbuff != 0 {
		syscall.SyscallN(l.setbuff, h, 32<<20)
	}
	if l.setmintocopy != 0 {
		syscall.SyscallN(l.setmintocopy, h, 0)
	}
	tcp := "tcp"
	if meterPort != 0 {
		tcp = fmt.Sprintf("tcp and not port %d", meterPort)
	}
	for _, bpf := range []string{fmt.Sprintf("(%s) or (pppoes and %s)", tcp, tcp), tcp} {
		var prog bpfProgram
		filter, _ := syscall.BytePtrFromString(bpf)
		if r, _, _ := syscall.SyscallN(l.compile, h, uintptr(unsafe.Pointer(&prog)), uintptr(unsafe.Pointer(filter)), 1, 0xffffffff); int32(r) == 0 {
			syscall.SyscallN(l.setfilter, h, uintptr(unsafe.Pointer(&prog)))
			if l.freecode != 0 {
				syscall.SyscallN(l.freecode, uintptr(unsafe.Pointer(&prog)))
			}
			break
		}
	}
	dl, _, _ := syscall.SyscallN(l.datalink, h)
	link := int(int32(dl))
	go func() {
		defer stopped()
		defer syscall.SyscallN(l.close, h)
		ff := newFlowFilter()
		var clock packetClock
		clockWarned := false
		var hdrP, dataP uintptr
		for {
			r, _, _ := syscall.SyscallN(l.nextEx, h, uintptr(unsafe.Pointer(&hdrP)), uintptr(unsafe.Pointer(&dataP)))
			switch int32(r) {
			case 1:
			case 0:
				continue
			default:
				msg := ""
				if l.geterr != 0 {
					e, _, _ := syscall.SyscallN(l.geterr, h)
					msg = cstr(e)
				}
				out.log("error", "capture stopped on %s: %s", d.desc, msg)
				return
			}
			if gameIdle(time.Now().UnixMilli()) {
				continue
			}
			hdr := (*pcapHdr)(unsafe.Pointer(hdrP))
			frame := unsafe.Slice((*byte)(unsafe.Pointer(dataP)), hdr.caplen)
			ip, ok := decodeFrame(link, frame)
			if !ok {
				continue
			}
			var s Segment
			if !decodeIP(ip, &s) {
				continue
			}
			now := time.Now()
			if !ff.allow(&s, now.UnixMilli()) {
				continue
			}
			var fell bool
			s.TsMs, fell = clock.time(float64(hdr.sec)*1000+float64(hdr.usec)/1000, clock.steady(now))
			if fell && !clockWarned {
				clockWarned = true
				out.log("warn", "Npcap's packet times on %s are wrong (%s): using this PC's clock instead", d.desc, time.UnixMilli(int64(hdr.sec)*1000+int64(hdr.usec)/1000).UTC().Format(time.RFC3339))
			}
			s.Dev = uint16(idx)
			s.Loopback = d.loopback
			s.Src = append([]byte(nil), s.Src...)
			s.Dst = append([]byte(nil), s.Dst...)
			s.Payload = append([]byte(nil), s.Payload...)
			out.segment(&s)
		}
	}()
	return nil
}

type npcapState struct {
	mu       sync.Mutex
	lib      *pcapLib
	open     map[string]bool
	index    map[string]int
	devices  []deviceInfo
	openedAt map[string]time.Time
	retryAt  map[string]time.Time
}

func (n *npcapState) scan(out *output) (opened int, changed bool, err error) {
	devs, err := n.lib.devices()
	if err != nil {
		return 0, false, err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	var infos []deviceInfo
	for _, d := range devs {
		idx, ok := n.index[d.name]
		if !ok {
			idx = len(n.index)
			n.index[d.name] = idx
		}
		info := deviceInfo{Index: idx, Name: d.name, Desc: d.desc, Loopback: d.loopback}
		if !skipDevice(d) {
			if n.open[d.name] {
				info.Open = true
			} else if time.Now().Before(n.retryAt[d.name]) {
				info.Error = "stopped; retrying later"
			} else {
				name := d.name
				if err := n.lib.capture(idx, d, out, func() {
					n.mu.Lock()
					delete(n.open, name)
					if time.Since(n.openedAt[name]) < 30*time.Second {
						n.retryAt[name] = time.Now().Add(5 * time.Minute)
					}
					n.mu.Unlock()
				}); err != nil {
					info.Error = err.Error()
				} else {
					n.open[d.name] = true
					n.openedAt[d.name] = time.Now()
					info.Open = true
					if n.devices != nil {
						out.log("info", "now also capturing on %s", d.desc)
					}
				}
			}
		}
		if info.Open {
			opened++
		}
		infos = append(infos, info)
	}
	if len(infos) != len(n.devices) {
		changed = true
	} else {
		for i := range infos {
			if infos[i] != n.devices[i] {
				changed = true
			}
		}
	}
	n.devices = infos
	return opened, changed, nil
}

func startNpcap(out *output) (status, error) {
	st := status{Mode: "npcap"}
	l, err := loadPcap()
	if err != nil {
		return st, err
	}
	st.Npcap = true
	st.NpcapVersion = l.version()
	n := &npcapState{lib: l, open: map[string]bool{}, index: map[string]int{}, openedAt: map[string]time.Time{}, retryAt: map[string]time.Time{}}
	opened, _, err := n.scan(out)
	st.Devices = n.devices
	if err != nil {
		return st, err
	}
	if opened == 0 {
		return st, fmt.Errorf("no network adapter could be opened (Npcap may be limited to administrators: try \"Run capture as admin\")")
	}
	go func() {
		for range time.Tick(10 * time.Second) {
			if opened, changed, err := n.scan(out); err == nil && changed {
				n.mu.Lock()
				devs := append([]deviceInfo(nil), n.devices...)
				n.mu.Unlock()
				publishStatus(out, func(s *status) {
					s.Devices = devs
					if opened == 0 {
						s.Error = "no network adapter is being captured any more"
					} else if strings.HasPrefix(s.Error, "no network adapter") {
						s.Error = ""
					}
				})
			}
		}
	}()
	return st, nil
}

const sioRcvall = 0x98000001

var (
	rawMu    sync.Mutex
	rawIPs   = map[string]bool{}
	rawIdx   = map[string]int{}
	rawNext  = 1000
	rawAgain atomic.Bool
)

func rawLost(ip string, why error, out *output) {
	publishStatus(out, func(s *status) {
		open := false
		devs := make([]deviceInfo, 0, len(s.Devices))
		for _, d := range s.Devices {
			if d.Desc == ip {
				d.Open, d.Error = false, "stopped: "+why.Error()
			}
			open = open || d.Open
			devs = append(devs, d)
		}
		s.Devices = devs
		if !open {
			s.Error = "raw capture stopped: " + why.Error()
		}
	})
	rawMu.Lock()
	delete(rawIPs, ip)
	rawMu.Unlock()
	if rawAgain.CompareAndSwap(false, true) {
		go func() {
			for {
				time.Sleep(5 * time.Second)
				rawReopen(out)
			}
		}()
	}
}

func rawReopen(out *output) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return
	}
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil {
				continue
			}
			ip := ipn.IP.To4()
			rawMu.Lock()
			on := rawIPs[ip.String()]
			idx, known := rawIdx[ip.String()]
			if !known {
				idx = rawNext
			}
			rawMu.Unlock()
			if on {
				continue
			}
			loop := ifc.Flags&net.FlagLoopback != 0
			if rawCapture(idx, ip, loop, out) != nil {
				continue
			}
			if !known {
				rawMu.Lock()
				rawNext++
				rawMu.Unlock()
			}
			out.log("info", "raw capture open again on %s", ip)
			info := deviceInfo{Index: idx, Name: ifc.Name, Desc: ip.String(), Loopback: loop, Open: true}
			publishStatus(out, func(s *status) {
				kept := make([]deviceInfo, 0, len(s.Devices)+1)
				for _, d := range s.Devices {
					if d.Desc != info.Desc && !strings.HasPrefix(d.Error, "stopped: ") {
						kept = append(kept, d)
					}
				}
				s.Devices = append(kept, info)
				s.Error = ""
			})
		}
	}
}

func startRaw(out *output) (status, error) {
	st := status{Mode: "raw"}
	ifaces, err := net.Interfaces()
	if err != nil {
		return st, err
	}
	opened := 0
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil {
				continue
			}
			idx := 1000 + len(st.Devices)
			info := deviceInfo{Index: idx, Name: ifc.Name, Desc: ipn.IP.String(), Loopback: ifc.Flags&net.FlagLoopback != 0}
			if err := rawCapture(idx, ipn.IP.To4(), info.Loopback, out); err != nil {
				info.Error = err.Error()
			} else {
				info.Open = true
				opened++
			}
			st.Devices = append(st.Devices, info)
		}
	}
	rawMu.Lock()
	rawNext = 1000 + len(st.Devices)
	rawMu.Unlock()
	if opened == 0 {
		return st, fmt.Errorf("raw sockets need administrator rights")
	}
	return st, nil
}

func rawCapture(idx int, ip net.IP, loop bool, out *output) error {
	fd, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_RAW, syscall.IPPROTO_IP)
	if err != nil {
		return err
	}
	sa := &syscall.SockaddrInet4{}
	copy(sa.Addr[:], ip)
	if err := syscall.Bind(fd, sa); err != nil {
		syscall.Closesocket(fd)
		return err
	}
	in := uint32(1)
	var ret uint32
	if err := syscall.WSAIoctl(fd, sioRcvall, (*byte)(unsafe.Pointer(&in)), 4, nil, 0, &ret, nil, 0); err != nil {
		syscall.Closesocket(fd)
		return err
	}
	syscall.SetsockoptInt(fd, syscall.SOL_SOCKET, syscall.SO_RCVBUF, 32<<20)
	rawMu.Lock()
	rawIPs[ip.String()] = true
	rawIdx[ip.String()] = idx
	rawMu.Unlock()
	go func() {
		ff := newFlowFilter()
		buf := make([]byte, 65536)
		for {
			n, _, err := syscall.Recvfrom(fd, buf, 0)
			if err != nil {
				out.log("error", "raw capture stopped on %s: %v", ip, err)
				syscall.Closesocket(fd)
				time.Sleep(time.Second)
				rawLost(ip.String(), err, out)
				return
			}
			if gameIdle(time.Now().UnixMilli()) {
				continue
			}
			var s Segment
			if !decodeIP(buf[:n], &s) {
				continue
			}
			now := time.Now()
			if !ff.allow(&s, now.UnixMilli()) {
				continue
			}
			s.TsMs = float64(now.UnixNano()) / 1e6
			s.Dev = uint16(idx)
			s.Loopback = loop
			s.Src = append([]byte(nil), s.Src...)
			s.Dst = append([]byte(nil), s.Dst...)
			s.Payload = append([]byte(nil), s.Payload...)
			out.segment(&s)
		}
	}()
	return nil
}

func startCapture(mode string, out *output) status {
	var npErr error
	npcap, npcapVersion := false, ""
	if mode == "auto" || mode == "npcap" {
		st, err := startNpcap(out)
		if err == nil {
			return st
		}
		npErr, npcap, npcapVersion = err, st.Npcap, st.NpcapVersion
		out.log("warn", "Npcap capture unavailable: %v", err)
		if mode == "npcap" {
			st.Error = err.Error()
			return st
		}
	}
	st, err := startRaw(out)
	st.Npcap, st.NpcapVersion = npcap, npcapVersion
	if err != nil {
		if npErr != nil {
			st.Error = fmt.Sprintf("Npcap: %v; raw socket: %v", npErr, err)
		} else {
			st.Error = err.Error()
		}
		out.log("error", "raw socket capture unavailable: %v", err)
	}
	return st
}

func isAdmin() bool {
	if procIsUserAnAdmin.Find() != nil {
		return false
	}
	r, _, _ := procIsUserAnAdmin.Call()
	return r != 0
}

var (
	enumHwnds []uintptr
	enumCb    = syscall.NewCallback(func(hwnd uintptr, _ uintptr) uintptr {
		if v, _, _ := procIsWindowVisible.Call(hwnd); v == 0 {
			return 1
		}
		if isGameTitle(windowText(hwnd)) || windowClass(hwnd) == "UnrealWindow" {
			enumHwnds = append(enumHwnds, hwnd)
		}
		return 1
	})
)

func isBrowserClass(cls string) bool {
	return strings.HasPrefix(cls, "Chrome_WidgetWin") || strings.HasPrefix(cls, "Mozilla") || cls == "ApplicationFrameWindow"
}

func gameWindowTitle() string {
	t, _ := gameWindow()
	return t
}

func gameWindow() (string, uintptr) {
	p := gameWindowPick()
	return p.title, p.h
}

func gameProcessRunning() bool {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return true
	}
	defer syscall.CloseHandle(snap)
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		if isGameExe(syscall.UTF16ToString(e.ExeFile[:])) {
			return true
		}
	}
	return false
}

func gameWindowNow(title, cls, exe string, pid uint32) bool {
	return isGameWindow(title, cls, exe) || (title == "" && cls == "UnrealWindow" && exe == "" && pid != 0 && isGameProcess(pid))
}

func isGameProcess(pid uint32) bool {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(snap)
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		if e.ProcessID == pid {
			return isGameExe(syscall.UTF16ToString(e.ExeFile[:]))
		}
	}
	return false
}

func gameWindowPick() winPick {
	enumHwnds = nil
	procEnumWindows.Call(enumCb, 0)
	var cands []winCand
	for _, h := range enumHwnds {
		cls := windowClass(h)
		if isBrowserClass(cls) {
			continue
		}
		var pid uint32
		procGetWindowPid.Call(h, uintptr(unsafe.Pointer(&pid)))
		if !gameWindowNow(windowText(h), cls, processName(pid), pid) {
			continue
		}
		score := 1
		if isGameExe(processName(pid)) {
			score = 3
		} else if cls == "UnrealWindow" {
			score = 2
		}
		cands = append(cands, winCand{title: windowText(h), h: h, pid: pid, score: score})
	}
	return pickGameWindow(cands, preferPid.Load())
}

type rect struct{ Left, Top, Right, Bottom int32 }

func windowRect(h uintptr) (rect, bool) {
	var r rect
	const dwmwaExtendedFrameBounds = 9
	if procDwmGetWindowAttr.Find() == nil {
		if hr, _, _ := procDwmGetWindowAttr.Call(h, dwmwaExtendedFrameBounds, uintptr(unsafe.Pointer(&r)), unsafe.Sizeof(r)); hr == 0 {
			return r, r.Right > r.Left && r.Bottom > r.Top
		}
	}
	return r, false
}

func clientRect(h uintptr) (rect, bool) {
	var r rect
	if ok, _, _ := procGetClientRect.Call(h, uintptr(unsafe.Pointer(&r))); ok == 0 || r.Right <= r.Left || r.Bottom <= r.Top {
		return r, false
	}
	pt := [2]int32{0, 0}
	if ok, _, _ := procClientToScreen.Call(h, uintptr(unsafe.Pointer(&pt))); ok == 0 {
		return r, false
	}
	return rect{Left: pt[0], Top: pt[1], Right: pt[0] + r.Right - r.Left, Bottom: pt[1] + r.Bottom - r.Top}, true
}

func dpiAware() {
	if procSetDpiAwareCtx.Find() == nil {
		const perMonitorAwareV2 = ^uintptr(3)
		if r, _, _ := procSetDpiAwareCtx.Call(perMonitorAwareV2); r != 0 {
			return
		}
	}
	if procSetDPIAware.Find() == nil {
		procSetDPIAware.Call()
	}
}

func watchGameWindow(out *output) {
	dpiAware()
	last := "\x00"
	idleSaid := false
	for {
		p := gameWindowPick()
		title, h := p.title, p.h
		if h != 0 || gameProcessRunning() {
			if gameGoneSince.Swap(0) > 0 && idleSaid {
				idleSaid = false
				out.log("info", "a game client is open: the capture goes on")
			}
		} else {
			now := time.Now().UnixMilli()
			if gameGoneSince.Load() == 0 {
				gameGoneSince.Store(now)
			} else if gameIdle(now) && !idleSaid {
				idleSaid = true
				out.log("info", "no game client open: the capture rests (nothing read on) till one is")
			}
		}
		var pid uint32
		if h != 0 {
			procGetWindowPid.Call(h, uintptr(unsafe.Pointer(&pid)))
		}
		gamePid.Store(pid)
		msg := map[string]any{"running": h != 0, "title": title}
		key := title
		if h != 0 {
			if r, ok := windowRect(h); ok {
				msg["rect"] = map[string]int32{"x": r.Left, "y": r.Top, "w": r.Right - r.Left, "h": r.Bottom - r.Top}
				key = fmt.Sprintf("%s|%d,%d,%d,%d", title, r.Left, r.Top, r.Right, r.Bottom)
			}
			if c, ok := clientRect(h); ok {
				msg["client"] = map[string]int32{"x": c.Left, "y": c.Top, "w": c.Right - c.Left, "h": c.Bottom - c.Top}
				key += fmt.Sprintf("|%d,%d,%d,%d", c.Left, c.Top, c.Right, c.Bottom)
			}
			msg["pid"], msg["hwnd"], msg["count"], msg["preferred"] = pid, uint64(h), p.count, p.preferred
			key += fmt.Sprintf("|%d|%d|%d|%t", pid, h, p.count, p.preferred)
		}
		if key != last {
			out.sendJSON(msgWindow, msg)
			last = key
		}
		time.Sleep(time.Second)
	}
}

func windowText(hwnd uintptr) string {
	buf := make([]uint16, 256)
	n, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), 256)
	return string(utf16.Decode(buf[:n]))
}

func windowClass(hwnd uintptr) string {
	buf := make([]uint16, 128)
	n, _, _ := procGetClassNameW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), 128)
	return string(utf16.Decode(buf[:n]))
}

func processName(pid uint32) string {
	const processQueryLimitedInformation = 0x1000
	h, _, _ := procOpenProcess.Call(processQueryLimitedInformation, 0, uintptr(pid))
	if h == 0 {
		return ""
	}
	defer procCloseHandle.Call(h)
	buf := make([]uint16, 1024)
	n := uint32(len(buf))
	if r, _, _ := procQueryImageName.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n))); r == 0 {
		return ""
	}
	full := string(utf16.Decode(buf[:n]))
	if i := strings.LastIndexAny(full, `\/`); i >= 0 {
		full = full[i+1:]
	}
	return full
}

func processElevated(pid uint32) (elevated, known bool) {
	const processQueryLimitedInformation = 0x1000
	h, _, _ := procOpenProcess.Call(processQueryLimitedInformation, 0, uintptr(pid))
	if h == 0 {
		return false, false
	}
	defer procCloseHandle.Call(h)
	return tokenElevated(syscall.Handle(h))
}

func tokenElevated(proc syscall.Handle) (elevated, known bool) {
	var tok syscall.Token
	if err := syscall.OpenProcessToken(proc, syscall.TOKEN_QUERY, &tok); err != nil {
		denied := err == syscall.ERROR_ACCESS_DENIED
		return denied, denied
	}
	defer tok.Close()
	const tokenElevation = 20
	var v, n uint32
	if err := syscall.GetTokenInformation(tok, tokenElevation, (*byte)(unsafe.Pointer(&v)), 4, &n); err != nil {
		return false, false
	}
	return v != 0, true
}

var selfElevated = sync.OnceValue(func() bool {
	p, err := syscall.GetCurrentProcess()
	if err != nil {
		return false
	}
	e, _ := tokenElevated(p)
	return e
})

type elevation struct{ elevated, known bool }

func watchForeground(out *output) {
	last := ""
	names := map[string]string{}
	elevations := map[uint32]elevation{}
	for {
		h, _, _ := procGetForegroundWnd.Call()
		var pid uint32
		title, cls, exe := "", "", ""
		if h != 0 {
			procGetWindowPid.Call(h, uintptr(unsafe.Pointer(&pid)))
			title = windowText(h)
			cls = windowClass(h)
			nk := fmt.Sprintf("%d|%d", pid, h)
			if n, ok := names[nk]; ok && n != "" {
				exe = n
			} else {
				exe = processName(pid)
				if len(names) > 256 {
					names = map[string]string{}
				}
				names[nk] = exe
			}
		}
		game := gameWindowNow(title, cls, exe, pid)
		key := fmt.Sprintf("%d|%d|%s|%v|%s", h, pid, cls, game, title)
		if key != last {
			if len([]rune(title)) > 60 {
				title = string([]rune(title)[:60])
			}
			m := map[string]any{"game": game, "pid": pid, "cls": cls, "exe": exe, "title": title}
			if game && pid != 0 {
				e, ok := elevations[pid]
				if !ok {
					if len(elevations) > 64 {
						elevations = map[uint32]elevation{}
					}
					e.elevated, e.known = processElevated(pid)
					elevations[pid] = e
				}
				if e.known {
					m["elevated"] = e.elevated
					m["selfElevated"] = selfElevated()
				}
			}
			out.sendJSON(msgFocus, m)
			last = key
		}
		time.Sleep(150 * time.Millisecond)
	}
}

func watchClicks(out *output) {
	buttons := []struct {
		vk   uintptr
		name string
	}{{0x01, "left"}, {0x02, "right"}, {0x04, "middle"}, {0x1B, "esc"}}
	w := newClickWatcher(len(buttons))
	held := make([]bool, len(buttons))
	for {
		if !clickWatch.Load() {
			w.reset()
			time.Sleep(100 * time.Millisecond)
			continue
		}
		for i, b := range buttons {
			r, _, _ := procGetAsyncKeyState.Call(b.vk)
			held[i] = r&0x8000 != 0
		}
		pressed, released := w.stepBoth(held)
		for _, i := range pressed {
			out.sendJSON(msgClick, map[string]any{"button": buttons[i].name})
		}
		for _, i := range released {
			if buttons[i].name == "left" {
				out.sendJSON(msgClick, map[string]any{"button": "left", "up": true})
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
}

type cursorInfo struct {
	cbSize  uint32
	flags   uint32
	hCursor uintptr
	ptX     int32
	ptY     int32
}

const cursorShowing = 0x0001

func cursorShown() bool {
	var ci cursorInfo
	ci.cbSize = uint32(unsafe.Sizeof(ci))
	r, _, _ := procGetCursorInfo.Call(uintptr(unsafe.Pointer(&ci)))
	return r != 0 && ci.flags&cursorShowing != 0 && ci.hCursor != 0
}

func anyKeyDown() bool {
	for vk := uintptr(1); vk <= 254; vk++ {
		switch vk {
		case 0x14, 0x90, 0x91:
			continue
		}
		r, _, _ := procGetAsyncKeyState.Call(vk)
		if r&0x8000 != 0 {
			return true
		}
	}
	return false
}

func altKeyDown() bool {
	r, _, _ := procGetAsyncKeyState.Call(0x12)
	return r&0x8000 != 0
}

func mouseButtonDown() bool {
	for _, vk := range []uintptr{0x01, 0x02, 0x04, 0x05, 0x06} {
		r, _, _ := procGetAsyncKeyState.Call(vk)
		if r&0x8000 != 0 {
			return true
		}
	}
	return false
}

func watchCursor(out *output) {
	r := newCursorReporter()
	for {
		if !cursorWatch.Load() {
			r.reset()
			time.Sleep(100 * time.Millisecond)
			continue
		}
		if m, ok := r.step(time.Now(), cursorShown(), anyKeyDown, altKeyDown, mouseButtonDown); ok {
			out.sendJSON(msgCursor, m)
		}
		time.Sleep(cursorTick)
	}
}

func listDevices() {
	l, err := loadPcap()
	if err != nil {
		fmt.Println("Npcap:", err)
	} else {
		devs, err := l.devices()
		if err != nil {
			fmt.Println(err)
		}
		for i, d := range devs {
			fmt.Printf("[%d] %s  %s  loopback=%v addr=%v skip=%v\n", i, d.desc, d.name, d.loopback, d.addr, skipDevice(d))
		}
	}
	fmt.Println("admin:", isAdmin())
	fmt.Println("game window:", gameWindowTitle())
}
