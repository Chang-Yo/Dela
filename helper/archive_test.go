//go:build linux

package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func TestDirectoryArchiveHTTPRoundTrip(t *testing.T) {
	_, endpoint := newTestServer(t)
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.MkdirAll(filepath.Join(source, "子目录", "空目录"), 0755); err != nil {
		t.Fatal(err)
	}
	content := []byte{0, 255, 42, 10}
	if err := os.WriteFile(filepath.Join(source, "子目录", "脚本.sh"), content, 0755); err != nil {
		t.Fatal(err)
	}
	request, _ := http.NewRequest(http.MethodGet, endpoint.URL+"/v1/fs/archive?path="+url.QueryEscape(source), nil)
	request.Header.Set("Authorization", "Bearer "+testToken)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	packed, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != http.StatusOK {
		t.Fatalf("download: %d %v", response.StatusCode, err)
	}
	destination := filepath.Join(root, "copy")
	path := "/v1/fs/archive?path=" + url.QueryEscape(destination)
	code, result := call(t, endpoint, http.MethodPut, path, string(packed))
	if code != http.StatusOK {
		t.Fatalf("upload: %d %v", code, result)
	}
	actual, err := os.ReadFile(filepath.Join(destination, "子目录", "脚本.sh"))
	if err != nil || !bytes.Equal(actual, content) {
		t.Fatalf("content: %v %v", actual, err)
	}
	info, err := os.Stat(filepath.Join(destination, "子目录", "脚本.sh"))
	if err != nil || info.Mode().Perm() != 0755 {
		t.Fatalf("mode: %v %v", info, err)
	}
	entries, err := os.ReadDir(filepath.Join(destination, "子目录", "空目录"))
	if err != nil || len(entries) != 0 {
		t.Fatalf("empty directory: %v %v", entries, err)
	}
	code, _ = call(t, endpoint, http.MethodPut, path, string(packed))
	if code == http.StatusOK {
		t.Fatal("overwrote existing directory")
	}
	actual, err = os.ReadFile(filepath.Join(destination, "子目录", "脚本.sh"))
	if err != nil || !bytes.Equal(actual, content) {
		t.Fatal("existing content changed")
	}
}

func TestDirectoryArchiveRejectsUnsafeAndTruncatedInput(t *testing.T) {
	for _, name := range []string{"../outside", "/outside", "nested/../../outside", "link", "hardlink", "truncated"} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			destination := filepath.Join(root, "copy")
			var packed bytes.Buffer
			compressed := gzip.NewWriter(&packed)
			archive := tar.NewWriter(compressed)
			header := &tar.Header{Name: name, Mode: 0644, Typeflag: tar.TypeReg}
			if name == "link" {
				header.Typeflag = tar.TypeSymlink
				header.Linkname = "../outside"
			}
			if name == "hardlink" {
				header.Typeflag = tar.TypeLink
				header.Linkname = "../outside"
			}
			if err := archive.WriteHeader(header); err != nil {
				t.Fatal(err)
			}
			if err := archive.Close(); err != nil {
				t.Fatal(err)
			}
			if err := compressed.Close(); err != nil {
				t.Fatal(err)
			}
			data := packed.Bytes()
			if name == "truncated" {
				data = data[:len(data)-8]
			}
			if err := receiveDirectory(bytes.NewReader(data), destination); err == nil {
				t.Fatal("accepted unsafe/incomplete archive")
			}
			entries, err := os.ReadDir(root)
			if err != nil || len(entries) != 0 {
				t.Fatalf("left partial content: %v %v", entries, err)
			}
		})
	}
}

func TestDirectoryArchiveDoesNotFollowSymlinks(t *testing.T) {
	root := t.TempDir()
	if err := os.Symlink(t.TempDir(), filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	var packed bytes.Buffer
	if err := sendDirectory(&packed, root); err == nil {
		t.Fatal("followed symlink")
	}
}
