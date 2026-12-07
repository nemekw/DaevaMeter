package main

import (
	"bufio"
	"fmt"
	"io"
	"os/exec"
	"testing"
	"time"
)

func TestNamedPipeTransport(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("Node.js is required for the Windows IPC integration test")
	}
	address := fmt.Sprintf(`\\.\pipe\DaevaMeter-test-%d`, time.Now().UnixNano())
	script := `const n=require('net');const s=n.createServer(c=>c.on('data',b=>c.write(b)));s.listen(process.argv[1],()=>console.log('ready'));`
	child := exec.Command(node, "-e", script, address)
	output, err := child.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = child.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { child.Process.Kill(); child.Wait() }()
	ready := make(chan bool, 1)
	go func() { scanner := bufio.NewScanner(output); ready <- scanner.Scan() }()
	select {
	case ok := <-ready:
		if !ok {
			t.Fatal("Node pipe server failed")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("pipe server startup timed out")
	}
	conn, err := connectMeter(address)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	response := make(chan error, 1)
	go func() {
		b := make([]byte, 10)
		_, e := io.ReadFull(conn, b)
		if e == nil && string(b) != "named-pipe" {
			e = fmt.Errorf("wrong echo")
		}
		response <- e
	}()
	time.Sleep(30 * time.Millisecond)
	written := make(chan error, 1)
	go func() { _, e := conn.Write([]byte("named-pipe")); written <- e }()
	select {
	case err = <-written:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		child.Process.Kill()
		t.Fatal("pending command read blocked the outgoing capture write")
	}
	select {
	case err = <-response:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		child.Process.Kill()
		t.Fatal("pipe read timed out")
	}
	go func() { _, e := conn.Read(make([]byte, 1)); response <- e }()
	time.Sleep(30 * time.Millisecond)
	closed := make(chan error, 1)
	go func() { closed <- conn.Close() }()
	select {
	case <-closed:
	case <-time.After(3 * time.Second):
		child.Process.Kill()
		t.Fatal("closing the pipe did not cancel its pending read")
	}
	select {
	case err = <-response:
		if err == nil {
			t.Fatal("closed pipe returned no error")
		}
	case <-time.After(3 * time.Second):
		child.Process.Kill()
		t.Fatal("pipe read survived close")
	}
}

func TestCaptureTransportIsLocalOnly(t *testing.T) {
	for _, address := range []string{"example.com:1234", `\\remote\pipe\DaevaMeter-x`, `\\.\pipe\DaevaMeter-x\nested`} {
		if c, e := connectMeter(address); e == nil {
			c.Close()
			t.Fatalf("accepted unsafe address %q", address)
		}
	}
}
