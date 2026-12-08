// Package harden confines the running server process.
//
// After the server has opened its listening sockets and read everything it
// needs at startup, Apply locks the process down so that a compromise of
// the HTTP handling code gains as little as possible:
//
//   - privileges: when started as root, switch to an unprivileged user
//   - no_new_privs: setuid binaries and file capabilities stop working
//   - capabilities: every capability set (incl. ambient and, where
//     permitted, the bounding set) is cleared
//   - Landlock: the filesystem becomes invisible except for the data
//     directory (read-write) and the TLS/web files (read-only); TCP bind is
//     limited to the configured ports and outgoing TCP connections are
//     forbidden; abstract unix sockets and signals to other processes are
//     scoped (on kernels that support it)
//   - seccomp-bpf: dangerous system calls (exec, ptrace, mount, module
//     loading, namespaces, bpf, keyring, ...) fail with EPERM; foreign
//     architectures are killed
//
// All layers are best effort unless Options.Strict is set, so the server
// still runs on kernels without Landlock or inside containers whose
// runtime already forbids seccomp.
package harden

import "log/slog"

// Options selects the layers to apply.
type Options struct {
	RunAs     string   // user[:group]; used only when running as root
	DropCaps  bool     // clear all capabilities
	Landlock  bool     // apply a Landlock ruleset
	Seccomp   bool     // install a seccomp filter
	Strict    bool     // fail instead of warning when a layer is unavailable
	ReadOnly  []string // paths (files or directories) readable after lockdown
	ReadWrite []string // directories readable and writable after lockdown
	BindPorts []int    // TCP ports the process may still bind
	Log       *slog.Logger
}

// Report says which layers ended up active.
type Report struct {
	User        string
	NoNewPrivs  bool
	CapsDropped bool
	LandlockABI int // 0 = not applied
	Seccomp     bool
}
