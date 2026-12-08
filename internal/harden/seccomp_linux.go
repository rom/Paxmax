//go:build linux && (amd64 || arm64)

package harden

import (
	"fmt"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Namespace-creating clone(2) flags; plain thread creation by the Go
// runtime never uses them.
const cloneNamespaceFlags = unix.CLONE_NEWNS | unix.CLONE_NEWUTS | unix.CLONE_NEWIPC |
	unix.CLONE_NEWUSER | unix.CLONE_NEWPID | unix.CLONE_NEWNET | unix.CLONE_NEWCGROUP |
	unix.CLONE_NEWTIME

// BPF opcodes (linux/filter.h).
const (
	bpfLdWAbs = unix.BPF_LD | unix.BPF_W | unix.BPF_ABS
	bpfJeqK   = unix.BPF_JMP | unix.BPF_JEQ | unix.BPF_K
	bpfJgeK   = unix.BPF_JMP | unix.BPF_JGE | unix.BPF_K
	bpfJsetK  = unix.BPF_JMP | unix.BPF_JSET | unix.BPF_K
	bpfRetK   = unix.BPF_RET | unix.BPF_K

	// offsets in struct seccomp_data
	offNr   = 0
	offArch = 4
	offArg0 = 16 // low 32 bits on little-endian
	offArg2 = 32

	ipprotoMPTCP = 262
)

func stmt(code uint16, k uint32) unix.SockFilter { return unix.SockFilter{Code: code, K: k} }
func jump(code uint16, k uint32, jt, jf uint8) unix.SockFilter {
	return unix.SockFilter{Code: code, Jt: jt, Jf: jf, K: k}
}

// buildSeccompFilter returns a deny-list filter: listed calls return
// EPERM, socket(2) is limited to AF_UNIX/AF_INET/AF_INET6 without MPTCP,
// clone3 returns ENOSYS (forcing a fallback to clone, whose flags we can
// inspect), clone with namespace flags returns EPERM and anything from a
// foreign ABI kills the process.
func buildSeccompFilter() []unix.SockFilter {
	errno := func(e syscall.Errno) uint32 { return unix.SECCOMP_RET_ERRNO | uint32(e) }
	p := []unix.SockFilter{
		stmt(bpfLdWAbs, offArch),
		jump(bpfJeqK, auditArch, 1, 0),
		stmt(bpfRetK, unix.SECCOMP_RET_KILL_PROCESS),
		stmt(bpfLdWAbs, offNr),
	}
	if x32Bit != 0 { // x32 ABI calls share the arch value on amd64
		p = append(p, jump(bpfJgeK, x32Bit, 0, 1), stmt(bpfRetK, errno(unix.EPERM)))
	}
	for _, nr := range deniedSyscalls {
		p = append(p, jump(bpfJeqK, uint32(nr), 0, 1), stmt(bpfRetK, errno(unix.EPERM)))
	}
	// socket(2): only unix, IPv4 and IPv6 sockets, and no MPTCP. Landlock
	// TCP port rules do not cover MPTCP sockets, so refusing them makes
	// Go fall back to plain TCP, which Landlock does restrict.
	p = append(p,
		jump(bpfJeqK, uint32(unix.SYS_SOCKET), 0, 9),
		stmt(bpfLdWAbs, offArg0),
		jump(bpfJeqK, unix.AF_UNIX, 2, 0),
		jump(bpfJeqK, unix.AF_INET, 1, 0),
		jump(bpfJeqK, unix.AF_INET6, 0, 4),
		stmt(bpfLdWAbs, offArg2),
		jump(bpfJeqK, ipprotoMPTCP, 0, 1),
		stmt(bpfRetK, errno(unix.EPROTONOSUPPORT)),
		stmt(bpfRetK, unix.SECCOMP_RET_ALLOW),
		stmt(bpfRetK, errno(unix.EAFNOSUPPORT)),
	)
	p = append(p,
		jump(bpfJeqK, uint32(unix.SYS_CLONE3), 0, 1),
		stmt(bpfRetK, errno(unix.ENOSYS)),
		jump(bpfJeqK, uint32(unix.SYS_CLONE), 0, 3),
		stmt(bpfLdWAbs, offArg0),
		jump(bpfJsetK, cloneNamespaceFlags, 0, 1),
		stmt(bpfRetK, errno(unix.EPERM)),
		stmt(bpfRetK, unix.SECCOMP_RET_ALLOW),
	)
	return p
}

func applySeccomp() error {
	filter := buildSeccompFilter()
	prog := unix.SockFprog{Len: uint16(len(filter)), Filter: &filter[0]}
	// TSYNC applies the filter to every thread of the process atomically.
	if _, _, e := syscall.RawSyscall(unix.SYS_SECCOMP, unix.SECCOMP_SET_MODE_FILTER,
		unix.SECCOMP_FILTER_FLAG_TSYNC, uintptr(unsafe.Pointer(&prog))); e != 0 {
		return fmt.Errorf("seccomp(SET_MODE_FILTER): %w", e)
	}
	return nil
}
