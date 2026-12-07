package main

import (
	"encoding/binary"
	"fmt"
	"math"
	"strconv"
	"strings"
)

const (
	grabHead    = 16
	grabMaxSide = 4096
)

func parseGrab(s string) (x, y, w, h int, err error) {
	p := strings.Split(s, ",")
	if len(p) != 4 {
		return 0, 0, 0, 0, fmt.Errorf("want x,y,w,h: %q", s)
	}
	v := make([]int, 4)
	for i, t := range p {
		if v[i], err = strconv.Atoi(strings.TrimSpace(t)); err != nil {
			return 0, 0, 0, 0, fmt.Errorf("want x,y,w,h: %q", s)
		}
	}
	x, y, w, h = v[0], v[1], v[2], v[3]
	if w < 8 || h < 8 || w > grabMaxSide || h > grabMaxSide || x < -100000 || x > 100000 || y < -100000 || y > 100000 {
		return 0, 0, 0, 0, fmt.Errorf("no such area: %q", s)
	}
	return x, y, w, h, nil
}

func putGrabHead(b []byte, w, h int, ms float64) {
	binary.LittleEndian.PutUint32(b, uint32(w))
	binary.LittleEndian.PutUint32(b[4:], uint32(h))
	binary.LittleEndian.PutUint64(b[8:], math.Float64bits(ms))
}

func grayFromBGRA(dst, src []byte, w, h int) {
	n := w * h
	if len(dst) < n || len(src) < n*4 {
		return
	}
	for i := 0; i < n; i++ {
		s := src[i*4 : i*4+3 : i*4+3]
		dst[i] = byte((25*uint32(s[0]) + 129*uint32(s[1]) + 66*uint32(s[2]) + 0x1080) >> 8)
	}
}
