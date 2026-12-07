package winres

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
	"unicode/utf16"
)

type Icon struct {
	Width, Height int
	Colors        uint8
	Planes        uint16
	BitCount      uint16
	Data          []byte
}

func ParseICO(b []byte) ([]Icon, error) {
	if len(b) < 6 || binary.LittleEndian.Uint16(b[0:]) != 0 || binary.LittleEndian.Uint16(b[2:]) != 1 {
		return nil, errors.New("not an .ico file")
	}
	n := int(binary.LittleEndian.Uint16(b[4:]))
	if n == 0 || len(b) < 6+16*n {
		return nil, errors.New("bad .ico header")
	}
	out := make([]Icon, 0, n)
	for i := 0; i < n; i++ {
		e := b[6+16*i:]
		size := binary.LittleEndian.Uint32(e[8:])
		off := binary.LittleEndian.Uint32(e[12:])
		if uint64(off)+uint64(size) > uint64(len(b)) {
			return nil, fmt.Errorf("icon %d out of range", i)
		}
		w, h := int(e[0]), int(e[1])
		if w == 0 {
			w = 256
		}
		if h == 0 {
			h = 256
		}
		out = append(out, Icon{Width: w, Height: h, Colors: e[2], Planes: binary.LittleEndian.Uint16(e[4:]), BitCount: binary.LittleEndian.Uint16(e[6:]), Data: b[off : off+size]})
	}
	return out, nil
}

func GroupIcon(icons []Icon, firstID uint16) []byte {
	var buf bytes.Buffer
	w := func(v any) { binary.Write(&buf, binary.LittleEndian, v) }
	w(uint16(0))
	w(uint16(1))
	w(uint16(len(icons)))
	for i, ic := range icons {
		buf.WriteByte(byte(ic.Width % 256))
		buf.WriteByte(byte(ic.Height % 256))
		buf.WriteByte(ic.Colors)
		buf.WriteByte(0)
		w(ic.Planes)
		w(ic.BitCount)
		w(uint32(len(ic.Data)))
		w(firstID + uint16(i))
	}
	return buf.Bytes()
}

type Version struct {
	File, Product [4]uint16
	Strings       [][2]string
	Lang, CP      uint16
}

type node struct {
	key      string
	text     bool
	value    []byte
	valueLen uint16
	children []node
}

func utf16z(s string) []byte {
	u := utf16.Encode([]rune(s))
	b := make([]byte, 2*len(u)+2)
	for i, c := range u {
		binary.LittleEndian.PutUint16(b[2*i:], c)
	}
	return b
}

func pad4(b *bytes.Buffer) {
	for b.Len()%4 != 0 {
		b.WriteByte(0)
	}
}

func (n node) encode() []byte {
	var b bytes.Buffer
	b.Write([]byte{0, 0})
	binary.Write(&b, binary.LittleEndian, n.valueLen)
	t := uint16(0)
	if n.text {
		t = 1
	}
	binary.Write(&b, binary.LittleEndian, t)
	b.Write(utf16z(n.key))
	pad4(&b)
	b.Write(n.value)
	for _, c := range n.children {
		pad4(&b)
		b.Write(c.encode())
	}
	out := b.Bytes()
	binary.LittleEndian.PutUint16(out, uint16(len(out)))
	return out
}

func VersionInfo(v Version) []byte {
	ms := func(a [4]uint16) (uint32, uint32) {
		return uint32(a[0])<<16 | uint32(a[1]), uint32(a[2])<<16 | uint32(a[3])
	}
	fms, fls := ms(v.File)
	pms, pls := ms(v.Product)
	var fixed bytes.Buffer
	for _, x := range []uint32{0xFEEF04BD, 0x00010000, fms, fls, pms, pls, 0x3F, 0, 0x00040004, 1, 0, 0, 0} {
		binary.Write(&fixed, binary.LittleEndian, x)
	}
	var strs []node
	for _, kv := range v.Strings {
		val := utf16z(kv[1])
		strs = append(strs, node{key: kv[0], text: true, value: val, valueLen: uint16(len(val) / 2)})
	}
	lang := v.Lang
	if lang == 0 {
		lang = 0x0409
	}
	cp := v.CP
	if cp == 0 {
		cp = 0x04B0
	}
	table := node{key: strings.ToUpper(fmt.Sprintf("%04x%04x", lang, cp)), text: true, children: strs}
	trans := make([]byte, 4)
	binary.LittleEndian.PutUint16(trans, lang)
	binary.LittleEndian.PutUint16(trans[2:], cp)
	root := node{
		key: "VS_VERSION_INFO", value: fixed.Bytes(), valueLen: uint16(fixed.Len()),
		children: []node{
			{key: "StringFileInfo", text: true, children: []node{table}},
			{key: "VarFileInfo", text: true, children: []node{{key: "Translation", value: trans, valueLen: 4}}},
		},
	}
	return root.encode()
}
