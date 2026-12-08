// Package web embeds the browser client (HTML, CSS and JavaScript).
package web

import "embed"

// Files is the web client, served at the site root.
//
//go:embed index.html favicon.svg manifest.webmanifest css js
var Files embed.FS
