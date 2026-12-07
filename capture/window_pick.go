package main

type winCand struct {
	title string
	h     uintptr
	pid   uint32
	score int
}

type winPick struct {
	title     string
	h         uintptr
	pid       uint32
	count     int
	preferred bool
}

func pickGameWindow(cands []winCand, prefer uint32) winPick {
	var p winPick
	best := 0
	for _, c := range cands {
		if c.score >= 2 {
			p.count++
		}
		s := c.score
		if prefer != 0 && c.pid == prefer && c.score >= 2 {
			s += 10
		}
		if s > best {
			best = s
			p.title, p.h, p.pid = c.title, c.h, c.pid
			p.preferred = prefer != 0 && c.pid == prefer && c.score >= 2
		}
	}
	return p
}
