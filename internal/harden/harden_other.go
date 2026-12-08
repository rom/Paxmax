//go:build !linux

package harden

import "errors"

// Supported reports whether in-process sandboxing exists on this platform.
const Supported = false

// Apply is a no-op outside Linux (Strict makes it an error).
func Apply(o Options) (Report, error) {
	if o.Strict && (o.Landlock || o.Seccomp || o.DropCaps) {
		return Report{}, errors.New("sandboxing is only supported on Linux")
	}
	if o.Log != nil {
		o.Log.Warn("in-process sandboxing is only supported on Linux; continuing without it")
	}
	return Report{}, nil
}

// ChownForRunAs is a no-op outside Linux.
func ChownForRunAs(string, ...string) error { return nil }
