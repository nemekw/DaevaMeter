package main

import (
	"encoding/binary"
	"time"
)

type Segment struct {
	TsMs     float64
	Dev      uint16
	Loopback bool
	IPVer    uint8
	Src, Dst []byte
	SPort    uint16
	DPort    uint16
	Seq      uint32
	Flags    uint8
	Payload  []byte
}

const (
	dltNull   = 0
	dltEN10MB = 1
	dltRaw    = 12
	dltRaw2   = 14
	dltLoop   = 108
	dltRawV4  = 101
)

func decodeFrame(linkType int, frame []byte) (ip []byte, ok bool) {
	switch linkType {
	case dltEN10MB:
		if len(frame) < 14 {
			return nil, false
		}
		et := binary.BigEndian.Uint16(frame[12:14])
		off := 14
		for et == 0x8100 || et == 0x88a8 {
			if len(frame) < off+4 {
				return nil, false
			}
			et = binary.BigEndian.Uint16(frame[off+2 : off+4])
			off += 4
		}
		if et == 0x8864 {
			if len(frame) < off+8 {
				return nil, false
			}
			if pp := binary.BigEndian.Uint16(frame[off+6 : off+8]); pp == 0x0021 || pp == 0x0057 {
				return frame[off+8:], true
			}
			return nil, false
		}
		if et != 0x0800 && et != 0x86dd {
			return nil, false
		}
		return frame[off:], true
	case dltNull, dltLoop:
		if len(frame) < 4 {
			return nil, false
		}
		return frame[4:], true
	case dltRaw, dltRaw2, dltRawV4:
		return frame, true
	default:
		if len(frame) > 0 && (frame[0]>>4 == 4 || frame[0]>>4 == 6) {
			return frame, true
		}
		return nil, false
	}
}

func decodeIP(ip []byte, seg *Segment) bool {
	if len(ip) < 20 {
		return false
	}
	var tcp []byte
	switch ip[0] >> 4 {
	case 4:
		ihl := int(ip[0]&0x0f) * 4
		if ihl < 20 || len(ip) < ihl || ip[9] != 6 {
			return false
		}
		if binary.BigEndian.Uint16(ip[6:8])&0x3fff != 0 {
			return false
		}
		total := int(binary.BigEndian.Uint16(ip[2:4]))
		end := len(ip)
		if total >= ihl && total < end {
			end = total
		}
		seg.IPVer = 4
		seg.Src = ip[12:16]
		seg.Dst = ip[16:20]
		tcp = ip[ihl:end]
	case 6:
		if len(ip) < 40 || ip[6] != 6 {
			return false
		}
		plen := int(binary.BigEndian.Uint16(ip[4:6]))
		end := len(ip)
		if 40+plen < end {
			end = 40 + plen
		}
		seg.IPVer = 6
		seg.Src = ip[8:24]
		seg.Dst = ip[24:40]
		tcp = ip[40:end]
	default:
		return false
	}
	if len(tcp) < 20 {
		return false
	}
	doff := int(tcp[12]>>4) * 4
	if doff < 20 || doff > len(tcp) {
		return false
	}
	seg.SPort = binary.BigEndian.Uint16(tcp[0:2])
	seg.DPort = binary.BigEndian.Uint16(tcp[2:4])
	seg.Seq = binary.BigEndian.Uint32(tcp[4:8])
	seg.Flags = tcp[13]
	seg.Payload = tcp[doff:]
	return true
}

type flowKey struct {
	a, b   [16]byte
	pa, pb uint16
}

type flowFilter struct {
	ignored map[flowKey]int64
	busy map[flowKey]int
}

func newFlowFilter() *flowFilter {
	return &flowFilter{ignored: make(map[flowKey]int64), busy: make(map[flowKey]int)}
}

func keyOf(s *Segment) flowKey {
	var k flowKey
	copy(k.a[:], s.Src)
	copy(k.b[:], s.Dst)
	k.pa, k.pb = s.SPort, s.DPort
	return k
}

func looksLikeOther(p []byte) bool {
	if len(p) >= 5 && p[0] >= 0x14 && p[0] <= 0x17 && p[1] == 0x03 && p[2] <= 0x04 && p[3] < 0x48 {
		return true
	}
	if len(p) >= 4 {
		s := string(p[:4])
		if s == "GET " || s == "POST" || s == "HTTP" || s == "PUT " || s == "HEAD" {
			return true
		}
	}
	return false
}

var meterPort uint16

const rtmpPort = 1935

func (f *flowFilter) allow(s *Segment, nowMs int64) bool {
	if meterPort != 0 && (s.SPort == meterPort || s.DPort == meterPort) {
		return false
	}
	if s.SPort == rtmpPort || s.DPort == rtmpPort {
		return false
	}
	k := keyOf(s)
	if t, ok := f.ignored[k]; ok {
		if nowMs-t < 120000 {
			return false
		}
		delete(f.ignored, k)
	}
	if len(s.Payload) > 0 && f.busy[k] < 64 && looksLikeOther(s.Payload) {
		if len(f.ignored) > 20000 {
			f.ignored = make(map[flowKey]int64)
		}
		f.ignored[k] = nowMs
		return false
	}
	if len(s.Payload) == 0 && s.Flags&0x07 == 0 {
		return false
	}
	if n := f.busy[k]; n < 64 {
		if len(f.busy) > 20000 {
			f.busy = make(map[flowKey]int)
		}
		f.busy[k] = n + 1
	}
	return true
}

const clockSlackMs = 5000

const frozenMs = 2000

type packetClock struct {
	last    float64
	since   float64
	frozen  bool
	start   time.Time
	startMs float64
}

func (c *packetClock) steady(t time.Time) float64 {
	if c.start.IsZero() {
		c.start, c.startMs = t, float64(t.UnixNano())/1e6
	}
	return c.startMs + float64(t.Sub(c.start).Nanoseconds())/1e6
}

func (c *packetClock) time(capMs, nowMs float64) (ms float64, said bool) {
	if c.frozen {
		return nowMs, false
	}
	if capMs < 1.5e12 || capMs > 4e12 {
		return nowMs, true
	}
	if capMs != c.last || c.since == 0 {
		c.last, c.since = capMs, nowMs
		return capMs, false
	}
	if nowMs-c.since > frozenMs && nowMs-capMs > clockSlackMs {
		c.frozen = true
		return nowMs, true
	}
	return capMs, false
}
