//go:build linux

package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
)

func TestSaveTextPreservesFileAndRejectsConflict(t *testing.T) {
	_, endpoint := newTestServer(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "脚本.sh")
	original := "\ufeffecho original\r\n"
	if err := os.WriteFile(path, []byte(original), 0755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "alias.sh")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	before, _ := os.Stat(path)
	revision := fmt.Sprintf("%x", sha256.Sum256([]byte(original)))
	requestPath := "/v1/fs/save-text?path=" + url.QueryEscape(link) + "&revision=" + revision
	next := "\ufeffx\r\n"
	code, result := call(t, endpoint, http.MethodPut, requestPath, next)
	if code != http.StatusOK || result["revision"] != fmt.Sprintf("%x", sha256.Sum256([]byte(next))) {
		t.Fatalf("save: %d %v", code, result)
	}
	data, _ := os.ReadFile(path)
	after, _ := os.Stat(path)
	linkInfo, _ := os.Lstat(link)
	if string(data) != next || !os.SameFile(before, after) || after.Mode().Perm() != 0755 || linkInfo.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("保存改变了正文以外的属性：%q %v %v", data, after.Mode(), linkInfo.Mode())
	}
	code, _ = call(t, endpoint, http.MethodPut, requestPath, next)
	if code != http.StatusOK {
		t.Fatal("重复提交相同正文应成功")
	}
	code, _ = call(t, endpoint, http.MethodPut, requestPath, "stale")
	data, _ = os.ReadFile(path)
	if code != http.StatusConflict || string(data) != next {
		t.Fatal("旧版本保存覆盖了文件")
	}
}

func TestSaveTextAcceptsFilesAboveHighlightLimit(t *testing.T) {
	_, endpoint := newTestServer(t)
	path := filepath.Join(t.TempDir(), "big.log")
	original := strings.Repeat("a", 21<<20)
	if err := os.WriteFile(path, []byte(original), 0644); err != nil {
		t.Fatal(err)
	}
	revision := fmt.Sprintf("%x", sha256.Sum256([]byte(original)))
	next := strings.Repeat("b", 21<<20)
	code, result := call(
		t,
		endpoint,
		http.MethodPut,
		"/v1/fs/save-text?path="+url.QueryEscape(path)+"&revision="+revision,
		next,
	)
	if code != http.StatusOK || result["revision"] != fmt.Sprintf("%x", sha256.Sum256([]byte(next))) {
		t.Fatalf("保存 21 MB 文件：%d %v", code, result)
	}
	data, _ := os.ReadFile(path)
	if string(data) != next {
		t.Fatal("保存结果与提交正文不一致")
	}
}

func TestCreateImageDoesNotOverwriteExistingFile(t *testing.T) {
	_, endpoint := newTestServer(t)
	path := filepath.Join(t.TempDir(), "image.jpg")
	requestPath := "/v1/fs/write?exclusive=1&path=" + url.QueryEscape(path)
	original := "\xff\xd8\xff\xd9"
	code, _ := call(t, endpoint, http.MethodPut, requestPath, original)
	if code != http.StatusOK {
		t.Fatalf("创建失败：%d", code)
	}
	code, _ = call(t, endpoint, http.MethodPut, requestPath, "replacement")
	data, _ := os.ReadFile(path)
	if code != http.StatusConflict || string(data) != original {
		t.Fatal("覆盖了已有图片")
	}
}

func TestInterruptedUploadKeepsDestination(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "existing.bin")
	if err := os.WriteFile(path, []byte("original"), 0644); err != nil {
		t.Fatal(err)
	}
	reader := io.MultiReader(strings.NewReader("partial"), iotest.ErrReader(errors.New("connection interrupted")))
	request := httptest.NewRequest(http.MethodPut, "/v1/fs/write?path="+url.QueryEscape(path), reader)
	response := httptest.NewRecorder()
	s := &server{}
	s.handleWrite(response, request)
	content, _ := os.ReadFile(path)
	entries, _ := os.ReadDir(dir)
	if response.Code != http.StatusInternalServerError || string(content) != "original" || len(entries) != 1 {
		t.Fatalf("中断上传影响了目标文件：%d %q %v", response.Code, content, entries)
	}
}
