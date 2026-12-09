//go:build linux

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"
)

func TestMatchGlob(t *testing.T) {
	cases := []struct {
		pattern, name string
		want          bool
	}{
		{"**/*.ts", "a.ts", true},
		{"**/*.ts", "src/deep/a.ts", true},
		{"src/*.ts", "src/a.ts", true},
		{"src/*.ts", "src/deep/a.ts", false},
		{"src/**/a.ts", "src/a.ts", true},
		{"**/a?.go", "x/ab.go", true},
		{"**/*.ts", "a.tsx", false},
	}
	for _, c := range cases {
		if got := matchGlob(c.pattern, c.name); got != c.want {
			t.Errorf("matchGlob(%q, %q) = %v", c.pattern, c.name, got)
		}
	}
}

func fixture(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	files := map[string]string{
		"a.ts":                "const alpha = 1;\nconst beta = 2;\nconst gamma = 3;\n",
		"src/b.ts":            "// alpha here\nexport {}\n",
		"src/c.go":            "package alpha\n",
		"name:with:colon.txt": "alpha in a file whose name has colons\n",
		"node_modules/x.ts":   "alpha\n",
		".git/config":         "alpha\n",
	}
	for name, body := range files {
		full := filepath.Join(root, name)
		os.MkdirAll(filepath.Dir(full), 0o755)
		os.WriteFile(full, []byte(body), 0o644)
	}
	return root
}

// 有 rg 与没有 rg 时结果要一致：Dela 侧只认一种结构。
func TestGlobBackendsAgree(t *testing.T) {
	root := fixture(t)
	walk, err := globFiles(context.Background(), root, []string{globPattern("*.ts")}, 100)
	if err != nil || walk.Backend == "" {
		t.Fatal(err)
	}
	want := []string{"a.ts", "src/b.ts"}
	if rg := rgPath(); rg != "" {
		files, _, err := rgFiles(context.Background(), rg, root, []string{globPattern("*.ts")}, 100)
		if err != nil {
			t.Fatal(err)
		}
		sort.Strings(files)
		if !reflect.DeepEqual(files, want) {
			t.Errorf("rg: %v", files)
		}
	}
	var walked []string
	walkFiles(context.Background(), root, func(rel string, _ os.DirEntry) bool {
		if matchGlob(globPattern("*.ts"), rel) {
			walked = append(walked, rel)
		}
		return true
	})
	if !reflect.DeepEqual(walked, want) {
		t.Errorf("walk: %v", walked)
	}
}

func TestFindFiles(t *testing.T) {
	root := fixture(t)
	for _, name := range []string{"needle/needle.md", "needle/deep/extra.txt", "docs[1]/a*.txt", "docs[1]/abc.txt", "notes{old}/x?.md"} {
		full := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, nil, 0644); err != nil {
			t.Fatal(err)
		}
	}
	_, endpoint := newTestServer(t)
	backends := map[string]string{"walk": ""}
	if rg := rgPath(); rg != "" {
		backends["rg"] = filepath.Dir(rg)
	}
	for backend, searchPath := range backends {
		t.Run(backend, func(t *testing.T) {
			t.Setenv("PATH", searchPath)
			for _, tc := range []struct {
				query     string
				limit     int
				files     []any
				truncated bool
			}{
				{" NeEdLe ", 2, []any{"needle/deep/extra.txt", "needle/needle.md"}, false},
				{"needle", 1, []any{"needle/deep/extra.txt"}, true},
				{"needle/deep", 1, []any{"needle/deep/extra.txt"}, false},
				{"[1]/a*", 10, []any{"docs[1]/a*.txt"}, false},
				{"notes{old}/x?", 10, []any{"notes{old}/x?.md"}, false},
				{"missing", 1, []any{}, false},
			} {
				body, _ := json.Marshal(map[string]any{"path": root, "query": tc.query, "limit": tc.limit})
				code, result := call(t, endpoint, http.MethodPost, "/v1/fs/find-files", string(body))
				if code != http.StatusOK || result["backend"] != backend || !reflect.DeepEqual(result["files"], tc.files) || result["truncated"] != tc.truncated {
					t.Errorf("query=%q limit=%d: %d %v", tc.query, tc.limit, code, result)
				}
			}
		})
	}
}

func TestSearchBackendsAgree(t *testing.T) {
	root := fixture(t)
	req := searchRequest{Pattern: "alpha", Limit: 100}
	walk, err := walkSearch(context.Background(), root, req)
	if err != nil {
		t.Fatal(err)
	}
	results := map[string]searchResult{"walk": walk}
	if rg := rgPath(); rg != "" {
		got, err := rgSearch(context.Background(), rg, root, req)
		if err != nil {
			t.Fatal(err)
		}
		results["rg"] = got
	}
	for backend, result := range results {
		var where []string
		for _, match := range result.Matches {
			where = append(where, match.Path)
		}
		sort.Strings(where)
		want := []string{"a.ts", "name:with:colon.txt", "src/b.ts", "src/c.go"}
		if !reflect.DeepEqual(where, want) {
			t.Errorf("%s 命中 %v", backend, where)
		}
	}
}

func TestSearchContextAndLimit(t *testing.T) {
	root := fixture(t)
	req := searchRequest{Pattern: "beta", Glob: "*.ts", Context: 1, Limit: 10}
	check := func(backend string, result searchResult) {
		if len(result.Matches) != 1 {
			t.Fatalf("%s 命中 %d 条", backend, len(result.Matches))
		}
		match := result.Matches[0]
		want := []searchLine{{1, "const alpha = 1;"}, {3, "const gamma = 3;"}}
		if match.Line != 2 || !reflect.DeepEqual(match.Context, want) {
			t.Errorf("%s 上下文 %+v", backend, match)
		}
	}
	walk, _ := walkSearch(context.Background(), root, req)
	check("walk", walk)
	if rg := rgPath(); rg != "" {
		got, _ := rgSearch(context.Background(), rg, root, req)
		check("rg", got)
	}

	limited, _ := walkSearch(context.Background(), root, searchRequest{Pattern: "const", Limit: 2})
	if len(limited.Matches) != 2 || !limited.Truncated {
		t.Errorf("上限：%d 条，truncated=%v", len(limited.Matches), limited.Truncated)
	}
}

func TestWalkSearchRejectsUnsupportedRegex(t *testing.T) {
	if _, err := walkSearch(context.Background(), t.TempDir(), searchRequest{Pattern: `(a)\1`, Limit: 1}); err == nil {
		t.Fatal("RE2 不支持的反向引用应当报错，而不是静默返回空结果")
	}
}
