package winres

import (
	"encoding/binary"
	"os"
	"testing"
)

func TestParseICOAndGroup(t *testing.T) {
	b, err := os.ReadFile("../../assets/icon.ico")
	if err != nil {
		t.Skip(err)
	}
	icons, err := ParseICO(b)
	if err != nil {
		t.Fatal(err)
	}
	if len(icons) < 5 || icons[len(icons)-1].Width != 256 {
		t.Fatalf("icons: %d", len(icons))
	}
	g := GroupIcon(icons, 1)
	if len(g) != 6+14*len(icons) || binary.LittleEndian.Uint16(g[4:]) != uint16(len(icons)) {
		t.Fatal("bad group")
	}
}
