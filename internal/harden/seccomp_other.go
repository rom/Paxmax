//go:build linux && !amd64 && !arm64

package harden

import "errors"

func applySeccomp() error {
	return errors.New("seccomp filter is only built for amd64 and arm64")
}
