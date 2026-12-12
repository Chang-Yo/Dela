//go:build linux

package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestProjectFileListing(t *testing.T) {
	_, endpoint := newTestServer(t)
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "folder"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "file"), []byte("keep"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "folder"), filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(filepath.Join(root, "pipe"), 0600); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]string{"path": root})
	code, result := call(t, endpoint, http.MethodPost, "/v1/fs/list", string(body))
	if code != http.StatusOK {
		t.Fatalf("list: %d %v", code, result)
	}
	entries := result["entries"].([]any)
	if len(entries) != 2 {
		t.Fatalf("listed links or special files: %v", entries)
	}
	for _, entry := range entries {
		name := entry.(map[string]any)["name"]
		if name != "file" && name != "folder" {
			t.Fatalf("unexpected entry: %v", entry)
		}
	}
}

func TestProjectFileMutations(t *testing.T) {
	_, endpoint := newTestServer(t)
	root := t.TempDir()
	source := filepath.Join(root, "资料")
	destination := filepath.Join(root, "新位置")
	if err := os.Mkdir(source, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "note.md"), []byte("content"), 0644); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]string{"root": root, "from": source, "to": destination})
	code, result := call(t, endpoint, http.MethodPost, "/v1/fs/move", string(body))
	if code != http.StatusOK {
		t.Fatalf("move: %d %v", code, result)
	}
	content, err := os.ReadFile(filepath.Join(destination, "note.md"))
	if err != nil || string(content) != "content" {
		t.Fatalf("lost content: %s %v", content, err)
	}
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "keep"), []byte("keep"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(destination, "link")); err != nil {
		t.Fatal(err)
	}
	body, _ = json.Marshal(map[string]string{"root": root, "path": destination})
	code, result = call(t, endpoint, http.MethodPost, "/v1/fs/remove", string(body))
	if code != http.StatusOK {
		t.Fatalf("remove: %d %v", code, result)
	}
	if _, err := os.Stat(destination); !os.IsNotExist(err) {
		t.Fatal("directory still exists")
	}
	if _, err := os.Stat(filepath.Join(outside, "keep")); err != nil {
		t.Fatal("followed symlink during deletion")
	}
}

func TestProjectFileMutationsRejectUnsafeTargets(t *testing.T) {
	_, endpoint := newTestServer(t)
	root := t.TempDir()
	outside := t.TempDir()
	source := filepath.Join(root, "source")
	existing := filepath.Join(root, "existing")
	os.Mkdir(source, 0755)
	os.Mkdir(filepath.Join(source, "child"), 0755)
	os.WriteFile(existing, []byte("keep"), 0644)
	os.WriteFile(filepath.Join(outside, "keep"), []byte("keep"), 0644)
	os.Symlink(outside, filepath.Join(root, "link"))
	for _, target := range []string{existing, filepath.Join(source, "child", "nested"), outside, root, filepath.Join(root, "link", "new")} {
		body, _ := json.Marshal(map[string]string{"root": root, "from": source, "to": target})
		code, _ := call(t, endpoint, http.MethodPost, "/v1/fs/move", string(body))
		if code == http.StatusOK {
			t.Fatalf("accepted unsafe move to %s", target)
		}
	}
	for _, target := range []string{root, outside, filepath.Join(root, "link", "keep"), existing + " "} {
		body, _ := json.Marshal(map[string]string{"root": root, "path": target})
		code, _ := call(t, endpoint, http.MethodPost, "/v1/fs/remove", string(body))
		if code == http.StatusOK {
			t.Fatalf("accepted unsafe removal %s", target)
		}
	}
	data, err := os.ReadFile(existing)
	if err != nil || string(data) != "keep" {
		t.Fatal("overwrote destination")
	}
	if _, err := os.Stat(source); err != nil {
		t.Fatal("lost source")
	}
	if _, err := os.Stat(filepath.Join(outside, "keep")); err != nil {
		t.Fatal("deleted outside project")
	}
}
