//go:build linux && cgo

package harden

// builtWithCgo is true when cgo is linked in. syscall.AllThreadsSyscall,
// which Landlock and capability dropping rely on, then returns ENOTSUP:
// build with CGO_ENABLED=0 (the Makefile does).
const builtWithCgo = true
