package main

import _ "embed"

var version = "dev"

//go:embed payload/app.zip
var appZip []byte

//go:embed payload/icon.ico
var iconICO []byte

//go:embed res/setup.manifest
var setupManifest []byte
