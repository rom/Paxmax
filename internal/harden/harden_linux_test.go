//go:build linux

package harden

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"testing"
)

// The sandbox is irreversible, so the real checks run in a child process.
func TestSandboxInChild(t *testing.T) {
	if os.Getenv("PAXMAX_HARDEN_CHILD") == "1" {
		sandboxChild(t)
		return
	}
	dir := t.TempDir()
	cmd := exec.Command(os.Args[0], "-test.run=^TestSandboxInChild$", "-test.v")
	cmd.Env = append(os.Environ(), "PAXMAX_HARDEN_CHILD=1", "PAXMAX_HARDEN_DIR="+dir)
	out, err := cmd.CombinedOutput()
	t.Logf("child output:\n%s", out)
	if err != nil {
		t.Fatal(err)
	}
}

func sandboxChild(t *testing.T) {
	dir := os.Getenv("PAXMAX_HARDEN_DIR")
	ro := filepath.Join(dir, "ro")
	rw := filepath.Join(dir, "rw")
	os.MkdirAll(ro, 0o700)
	os.MkdirAll(rw, 0o700)
	os.WriteFile(filepath.Join(ro, "cert.pem"), []byte("x"), 0o600)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	rep, err := Apply(Options{DropCaps: true, Landlock: true, Seccomp: true,
		ReadOnly: []string{ro}, ReadWrite: []string{rw}, BindPorts: []int{port}})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("report: %+v", rep)
	if !rep.Seccomp || !rep.NoNewPrivs {
		t.Fatalf("expected seccomp and no_new_privs: %+v", rep)
	}

	// seccomp: exec is denied
	if err := syscall.Exec("/bin/true", []string{"true"}, nil); !errors.Is(err, syscall.EPERM) {
		t.Errorf("exec: want EPERM, got %v", err)
	}
	if err := syscall.Unshare(syscall.CLONE_NEWUSER); err == nil {
		t.Error("unshare should fail")
	}
	if _, err := syscall.Socket(syscall.AF_NETLINK, syscall.SOCK_RAW, 0); err == nil {
		t.Error("netlink socket should be denied")
	}
	if _, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_STREAM, 262); !errors.Is(err, syscall.EPROTONOSUPPORT) {
		t.Errorf("MPTCP socket: want EPROTONOSUPPORT, got %v", err)
	}
	if rep.LandlockABI == 0 {
		t.Log("landlock unavailable on this kernel; skipping landlock checks")
		return
	}
	if _, err := os.ReadFile(filepath.Join(ro, "cert.pem")); err != nil {
		t.Errorf("read-only file should be readable: %v", err)
	}
	if err := os.WriteFile(filepath.Join(ro, "new"), nil, 0o600); err == nil {
		t.Error("write into read-only dir should fail")
	}
	if err := os.WriteFile(filepath.Join(rw, "scores.json"), []byte("{}"), 0o600); err != nil {
		t.Errorf("write into data dir: %v", err)
	}
	if err := os.Rename(filepath.Join(rw, "scores.json"), filepath.Join(rw, "s2.json")); err != nil {
		t.Errorf("rename in data dir: %v", err)
	}
	if _, err := os.ReadFile("/etc/passwd"); err == nil {
		t.Error("/etc/passwd should be unreadable")
	}
	if rep.LandlockABI >= 4 {
		if c, err := net.Dial("tcp", ln.Addr().String()); err == nil {
			c.Close()
			t.Error("outgoing TCP connect should be denied")
		}
		other := net.JoinHostPort("127.0.0.1", strconv.Itoa(port+1))
		if l2, err := net.Listen("tcp", other); err == nil {
			l2.Close()
			t.Errorf("binding another port should be denied: %v", l2.Addr())
		}
	}
}
