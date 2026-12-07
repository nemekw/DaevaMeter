package main

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

func testMutexName(t *testing.T) string {
	return fmt.Sprintf(`Local\DaevaMeter-Test-%d-%s`, os.Getpid(), t.Name())
}

func TestInstallLockTimeoutNeverAllowsConcurrentInstall(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	name := testMutexName(t)
	owner, err := takeNamedInstallLock(name, time.Second, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer owner.release()
	type result struct {
		lock   *installLock
		err    error
		waited bool
	}
	done := make(chan result, 1)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		waited := false
		lock, err := takeNamedInstallLock(name, 20*time.Millisecond, func() { waited = true })
		if lock != nil {
			lock.release()
		}
		done <- result{lock, err, waited}
	}()
	r := <-done
	if r.lock != nil || !errors.Is(r.err, syscall.Errno(258)) || !r.waited {
		t.Fatalf("contending installer must fail closed: %+v", r)
	}
	owner.release()
	retry, err := takeNamedInstallLock(name, time.Second, nil)
	if err != nil {
		t.Fatal(err)
	}
	retry.release()
}

func TestInstallLockWaiterAcquiresOnlyAfterOwnerFinishes(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	name := testMutexName(t)
	owner, err := takeNamedInstallLock(name, time.Second, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer owner.release()
	waiting := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		lock, err := takeNamedInstallLock(name, 5*time.Second, func() { close(waiting) })
		if lock != nil {
			lock.release()
		}
		done <- err
	}()
	select {
	case <-waiting:
	case err := <-done:
		t.Fatalf("waiter did not wait: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("waiter did not start")
	}
	select {
	case err := <-done:
		t.Fatalf("waiter escaped the held lock: %v", err)
	default:
	}
	owner.release()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestInstallLockCreationFailureNeverAllowsInstall(t *testing.T) {
	name, _ := syscall.UTF16PtrFromString(testMutexName(t))
	h, _, err := kernel32.NewProc("CreateEventW").Call(0, 0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(syscall.Handle(h))
	lock, lockErr := takeNamedInstallLock(testMutexName(t), time.Second, nil)
	if lock != nil || lockErr == nil {
		t.Fatalf("creation failure must fail closed: lock=%v error=%v", lock, lockErr)
	}
}
