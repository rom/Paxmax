//go:build linux

package harden

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/user"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Supported reports whether in-process sandboxing exists on this platform.
const Supported = true

// Apply locks down the process. It must be called after all listeners are
// open and before any untrusted input is processed.
func Apply(o Options) (Report, error) {
	log := o.Log
	if log == nil {
		log = slog.Default()
	}
	var rep Report

	// Load lazily initialised state that would need filesystem access
	// later (the local time zone) while we still have it.
	_, _ = time.Now().Zone()

	if builtWithCgo {
		log.Warn("binary built with cgo: per-thread sandbox layers are unavailable; rebuild with CGO_ENABLED=0")
	}

	fail := func(layer string, err error) error {
		if o.Strict {
			return fmt.Errorf("%s: %w", layer, err)
		}
		log.Warn("sandbox layer unavailable, continuing without it", "layer", layer, "err", err)
		return nil
	}

	// 1. Leave root.
	if os.Geteuid() == 0 {
		if o.RunAs == "" {
			log.Warn("running as root without --run-as; strongly consider an unprivileged user")
		} else {
			name, err := switchUser(o.RunAs)
			if err != nil {
				return rep, fmt.Errorf("run-as %q: %w", o.RunAs, err)
			}
			rep.User = name
		}
	}

	// 2. no_new_privs on every thread: required for unprivileged
	// Landlock/seccomp and blocks privilege gain through execve.
	if _, _, e := syscall.AllThreadsSyscall6(syscall.SYS_PRCTL, unix.PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0, 0); e != 0 {
		if err := fail("no_new_privs", e); err != nil {
			return rep, err
		}
	} else {
		rep.NoNewPrivs = true
	}

	// 3. Capabilities.
	if o.DropCaps {
		if err := dropCapabilities(); err != nil {
			if err := fail("capabilities", err); err != nil {
				return rep, err
			}
		} else {
			rep.CapsDropped = true
		}
	}

	// 4. Landlock.
	if o.Landlock {
		abi, err := applyLandlock(o.ReadOnly, o.ReadWrite, o.BindPorts)
		if err != nil {
			if err := fail("landlock", err); err != nil {
				return rep, err
			}
		}
		rep.LandlockABI = abi
	}

	// 5. seccomp last: it forbids some of the calls used above.
	if o.Seccomp {
		if err := applySeccomp(); err != nil {
			if err := fail("seccomp", err); err != nil {
				return rep, err
			}
		} else {
			rep.Seccomp = true
		}
	}
	return rep, nil
}

func lookupIDs(spec string) (uid, gid int, name string, err error) {
	uname, gname, hasGroup := strings.Cut(spec, ":")
	u, err := user.Lookup(uname)
	if err != nil {
		if _, numErr := strconv.Atoi(uname); numErr != nil {
			return 0, 0, "", err
		}
		u, err = user.LookupId(uname)
		if err != nil {
			return 0, 0, "", err
		}
	}
	uid, _ = strconv.Atoi(u.Uid)
	gid, _ = strconv.Atoi(u.Gid)
	if hasGroup {
		g, err := user.LookupGroup(gname)
		if err != nil {
			if g, err = user.LookupGroupId(gname); err != nil {
				return 0, 0, "", err
			}
		}
		gid, _ = strconv.Atoi(g.Gid)
	}
	if uid == 0 {
		return 0, 0, "", errors.New("refusing to run as uid 0")
	}
	return uid, gid, u.Username, nil
}

// ChownForRunAs hands paths to the --run-as user before privileges are
// dropped, so the unprivileged process can still write its data.
func ChownForRunAs(spec string, paths ...string) error {
	if spec == "" || os.Geteuid() != 0 {
		return nil
	}
	uid, gid, _, err := lookupIDs(spec)
	if err != nil {
		return err
	}
	for _, p := range paths {
		if err := os.Lchown(p, uid, gid); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

func switchUser(spec string) (string, error) {
	uid, gid, name, err := lookupIDs(spec)
	if err != nil {
		return "", err
	}
	// Go applies these to all OS threads (since Go 1.16).
	if err := syscall.Setgroups(nil); err != nil {
		return "", fmt.Errorf("setgroups: %w", err)
	}
	if err := syscall.Setresgid(gid, gid, gid); err != nil {
		return "", fmt.Errorf("setresgid: %w", err)
	}
	if err := syscall.Setresuid(uid, uid, uid); err != nil {
		return "", fmt.Errorf("setresuid: %w", err)
	}
	if syscall.Setuid(0) == nil {
		return "", errors.New("privilege drop failed: could regain root")
	}
	return name, nil
}

func dropCapabilities() error {
	// The bounding set can only be reduced while we hold CAP_SETPCAP
	// (i.e. as root); otherwise it is irrelevant because no_new_privs
	// already prevents gaining capabilities via execve.
	for c := 0; c <= unix.CAP_LAST_CAP; c++ {
		_, _, _ = syscall.AllThreadsSyscall6(syscall.SYS_PRCTL, unix.PR_CAPBSET_DROP, uintptr(c), 0, 0, 0, 0)
	}
	if _, _, e := syscall.AllThreadsSyscall6(syscall.SYS_PRCTL, unix.PR_CAP_AMBIENT, unix.PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0, 0); e != 0 && e != syscall.EINVAL {
		return fmt.Errorf("clear ambient capabilities: %w", e)
	}
	hdr := unix.CapUserHeader{Version: unix.LINUX_CAPABILITY_VERSION_3}
	var data [2]unix.CapUserData // zero = empty effective, permitted, inheritable
	if _, _, e := syscall.AllThreadsSyscall(syscall.SYS_CAPSET, uintptr(unsafe.Pointer(&hdr)), uintptr(unsafe.Pointer(&data[0])), 0); e != 0 {
		return fmt.Errorf("capset: %w", e)
	}
	return nil
}
