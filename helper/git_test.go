//go:build linux

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGitChangesHTTP(t *testing.T) {
	_, endpoint := newTestServer(t)
	cwd := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		if _, err := runGit(context.Background(), cwd, args...); err != nil {
			t.Fatal(err)
		}
	}
	write := func(path, content string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(cwd, path), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	request := func(path string, body map[string]any) map[string]any {
		t.Helper()
		body["cwd"] = cwd
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		code, result := call(t, endpoint, http.MethodPost, path, string(data))
		if code != http.StatusOK {
			t.Fatalf("%s: %d %v", path, code, result)
		}
		return result
	}
	git("init", "-q", "-b", "main")
	name := "中文 [a] 'file.txt"
	write(name, "before\n")
	first := request("/v1/git/changes", map[string]any{})
	if first["head"] != nil || first["branch"] != "main" || len(first["files"].([]any)) != 1 {
		t.Fatalf("首次提交前的列表：%v", first)
	}
	added := request("/v1/git/file", map[string]any{"path": name})
	if added["before"] != nil || added["after"] != "before\n" || !strings.Contains(added["patch"].(string), "+before") {
		t.Fatalf("新增文件差异：%v", added)
	}
	git("add", ".")
	git("-c", "user.name=Dela", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture")
	write(name, "staged\n")
	git("add", ".")
	write(name, "after\n")
	index, err := os.ReadFile(filepath.Join(cwd, ".git", "index"))
	if err != nil {
		t.Fatal(err)
	}
	summary := request("/v1/git/changes", map[string]any{})
	files := summary["files"].([]any)
	if summary["available"] != true || len(files) != 1 || files[0].(map[string]any)["path"] != name {
		t.Fatalf("工作区列表：%v", summary)
	}
	detail := request("/v1/git/file", map[string]any{"path": name})
	if detail["before"] != "before\n" || detail["after"] != "after\n" || !strings.Contains(detail["patch"].(string), "+after") {
		t.Fatalf("相对 HEAD 的差异：%v", detail)
	}
	probe := request("/v1/git/changes", map[string]any{"includeFiles": false})
	if probe["available"] != true || len(probe["files"].([]any)) != 0 {
		t.Fatalf("可用性检查：%v", probe)
	}
	afterIndex, err := os.ReadFile(filepath.Join(cwd, ".git", "index"))
	if err != nil || string(index) != string(afterIndex) {
		t.Fatal("读取改动修改了 Git 索引", err)
	}
	content, err := os.ReadFile(filepath.Join(cwd, name))
	if err != nil || string(content) != "after\n" {
		t.Fatal("读取改动修改了工作区文件", err)
	}
}

func TestGitChangesUnavailableAndValidation(t *testing.T) {
	_, endpoint := newTestServer(t)
	cwd := t.TempDir()
	body, _ := json.Marshal(map[string]any{"cwd": cwd})
	code, result := call(t, endpoint, http.MethodPost, "/v1/git/changes", string(body))
	if code != http.StatusOK || result["available"] != false || result["reason"] != "not-git" {
		t.Fatalf("非仓库：%d %v", code, result)
	}
	for _, path := range []string{"../outside", "/absolute", ""} {
		body, _ := json.Marshal(map[string]any{"cwd": cwd, "path": path})
		code, result := call(t, endpoint, http.MethodPost, "/v1/git/file", string(body))
		if code != http.StatusBadRequest {
			t.Fatalf("非法路径 %q: %d %v", path, code, result)
		}
	}
	t.Setenv("PATH", t.TempDir())
	code, result = call(t, endpoint, http.MethodPost, "/v1/git/changes", string(body))
	if code != http.StatusOK || result["reason"] != "git-unavailable" {
		t.Fatalf("未安装 Git：%d %v", code, result)
	}
}
