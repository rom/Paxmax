// Package version holds build metadata injected with -ldflags.
package version

// These are overridden at build time, e.g.
//
//	go build -ldflags "-X github.com/rom/paxmax/internal/version.Version=1.2.3"
var (
	Version = "dev"
	Commit  = "unknown"
	Date    = "unknown"
)

// String returns a human readable version string.
func String() string {
	return "paxmax " + Version + " (commit " + Commit + ", built " + Date + ")"
}
