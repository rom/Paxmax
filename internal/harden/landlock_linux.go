//go:build linux

package harden

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Landlock access rights grouped by the ABI version that introduced them.
const (
	llFsV1 = unix.LANDLOCK_ACCESS_FS_EXECUTE | unix.LANDLOCK_ACCESS_FS_WRITE_FILE |
		unix.LANDLOCK_ACCESS_FS_READ_FILE | unix.LANDLOCK_ACCESS_FS_READ_DIR |
		unix.LANDLOCK_ACCESS_FS_REMOVE_DIR | unix.LANDLOCK_ACCESS_FS_REMOVE_FILE |
		unix.LANDLOCK_ACCESS_FS_MAKE_CHAR | unix.LANDLOCK_ACCESS_FS_MAKE_DIR |
		unix.LANDLOCK_ACCESS_FS_MAKE_REG | unix.LANDLOCK_ACCESS_FS_MAKE_SOCK |
		unix.LANDLOCK_ACCESS_FS_MAKE_FIFO | unix.LANDLOCK_ACCESS_FS_MAKE_BLOCK |
		unix.LANDLOCK_ACCESS_FS_MAKE_SYM
	llFsV2 = llFsV1 | unix.LANDLOCK_ACCESS_FS_REFER
	llFsV3 = llFsV2 | unix.LANDLOCK_ACCESS_FS_TRUNCATE
	llFsV5 = llFsV3 | unix.LANDLOCK_ACCESS_FS_IOCTL_DEV

	// Rights that make sense on a regular file (others are EINVAL).
	llFileRights = unix.LANDLOCK_ACCESS_FS_EXECUTE | unix.LANDLOCK_ACCESS_FS_WRITE_FILE |
		unix.LANDLOCK_ACCESS_FS_READ_FILE | unix.LANDLOCK_ACCESS_FS_TRUNCATE |
		unix.LANDLOCK_ACCESS_FS_IOCTL_DEV

	llRead      = unix.LANDLOCK_ACCESS_FS_READ_FILE | unix.LANDLOCK_ACCESS_FS_READ_DIR
	llReadWrite = llRead | unix.LANDLOCK_ACCESS_FS_WRITE_FILE |
		unix.LANDLOCK_ACCESS_FS_REMOVE_FILE | unix.LANDLOCK_ACCESS_FS_MAKE_REG |
		unix.LANDLOCK_ACCESS_FS_MAKE_DIR | unix.LANDLOCK_ACCESS_FS_REMOVE_DIR |
		unix.LANDLOCK_ACCESS_FS_TRUNCATE | unix.LANDLOCK_ACCESS_FS_REFER

	llNet = unix.LANDLOCK_ACCESS_NET_BIND_TCP | unix.LANDLOCK_ACCESS_NET_CONNECT_TCP

	llRuleNetPort = 2
)

// landlockNetPortAttr mirrors struct landlock_net_port_attr (packed).
type landlockNetPortAttr struct {
	AllowedAccess uint64
	Port          uint64
}

// LandlockABI returns the kernel's Landlock ABI version (0 if absent).
func LandlockABI() int {
	v, _, e := syscall.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, 0, 0, unix.LANDLOCK_CREATE_RULESET_VERSION)
	if e != 0 {
		return 0
	}
	return int(v)
}

func applyLandlock(readOnly, readWrite []string, bindPorts []int) (int, error) {
	abi := LandlockABI()
	if abi <= 0 {
		return 0, errors.New("landlock is not supported or not enabled by this kernel")
	}
	attr := unix.LandlockRulesetAttr{Access_fs: llFsV1}
	switch {
	case abi >= 5:
		attr.Access_fs = llFsV5
	case abi >= 3:
		attr.Access_fs = llFsV3
	case abi >= 2:
		attr.Access_fs = llFsV2
	}
	if abi >= 4 {
		attr.Access_net = llNet
	}
	if abi >= 6 {
		attr.Scoped = unix.LANDLOCK_SCOPE_ABSTRACT_UNIX_SOCKET | unix.LANDLOCK_SCOPE_SIGNAL
	}
	fd, _, e := syscall.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET,
		uintptr(unsafe.Pointer(&attr)), unsafe.Sizeof(attr), 0)
	if e != 0 {
		return 0, fmt.Errorf("landlock_create_ruleset: %w", e)
	}
	rfd := int(fd)
	defer unix.Close(rfd)

	addPath := func(path string, access uint64) error {
		f, err := os.OpenFile(path, unix.O_PATH|unix.O_CLOEXEC, 0)
		if err != nil {
			return err
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return err
		}
		if !st.IsDir() {
			access &= llFileRights
		}
		access &= attr.Access_fs
		pb := unix.LandlockPathBeneathAttr{Allowed_access: access, Parent_fd: int32(f.Fd())}
		if _, _, e := syscall.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, uintptr(rfd),
			unix.LANDLOCK_RULE_PATH_BENEATH, uintptr(unsafe.Pointer(&pb)), 0, 0, 0); e != 0 {
			return fmt.Errorf("landlock_add_rule %s: %w", path, e)
		}
		return nil
	}
	for _, p := range expandSymlinks(readOnly) {
		if err := addPath(p, llRead); err != nil {
			return 0, err
		}
	}
	for _, p := range expandSymlinks(readWrite) {
		if err := addPath(p, llReadWrite); err != nil {
			return 0, err
		}
	}
	if abi >= 4 {
		for _, port := range bindPorts {
			np := landlockNetPortAttr{AllowedAccess: unix.LANDLOCK_ACCESS_NET_BIND_TCP, Port: uint64(port)}
			if _, _, e := syscall.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, uintptr(rfd),
				llRuleNetPort, uintptr(unsafe.Pointer(&np)), 0, 0, 0); e != 0 {
				return 0, fmt.Errorf("landlock net rule for port %d: %w", port, e)
			}
		}
	}
	// Every OS thread must be restricted: Landlock domains are per thread.
	if _, _, e := syscall.AllThreadsSyscall(unix.SYS_LANDLOCK_RESTRICT_SELF, uintptr(rfd), 0, 0); e != 0 {
		return 0, fmt.Errorf("landlock_restrict_self: %w", e)
	}
	return abi, nil
}

// expandSymlinks returns each existing path plus, for symlinked paths
// (e.g. Let's Encrypt's live/ -> archive/), the resolved target and its
// directory, because Landlock checks the real file.
func expandSymlinks(paths []string) []string {
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		if p == "" || seen[p] {
			return
		}
		if _, err := os.Stat(p); err != nil {
			return
		}
		seen[p] = true
		out = append(out, p)
	}
	for _, p := range paths {
		abs, err := filepath.Abs(p)
		if err != nil {
			continue
		}
		add(abs)
		if real, err := filepath.EvalSymlinks(abs); err == nil && real != abs {
			add(real)
			if st, err := os.Stat(real); err == nil && !st.IsDir() {
				add(filepath.Dir(real))
			}
		}
	}
	return out
}
