//go:build linux

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestContextDiscovery(t *testing.T) {
	root := t.TempDir()
	cwd, home := filepath.Join(root, "project"), filepath.Join(root, "home")
	write := func(path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	header := "---\nname: sample\ndescription: |\n  first line\n  second line\n---\n"
	paths := []string{
		filepath.Join(cwd, ".agents", "skills", "sample", "SKILL.md"),
		filepath.Join(home, ".dela", "skills", "sample", "SKILL.md"),
		filepath.Join(home, ".agents", "skills", "sample", "SKILL.md"),
	}
	for _, path := range paths {
		write(path, "\uFEFF"+strings.ReplaceAll(header, "\n", "\r\n")+strings.Repeat("正文", 1<<20))
	}
	write(filepath.Join(filepath.Dir(paths[0]), "references", "SKILL.md"), header+"附属技能不独立发现")
	write(filepath.Join(root, "AGENTS.md"), "祖先规则")
	write(filepath.Join(cwd, "AGENTS.md"), "项目规则")
	write(filepath.Join(cwd, "AGENTS.override.md"), "优先规则")
	result, err := discoverContext(cwd, home)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Skills) != 3 {
		t.Fatalf("skills: %+v", result.Skills)
	}
	for i, file := range result.Skills {
		if file.Path != paths[i] || file.Content != header {
			t.Fatalf("不是文件头：%+v", file)
		}
	}
	last := result.AgentsFiles[len(result.AgentsFiles)-2:]
	if last[0].Content != "祖先规则" || last[1].Content != "优先规则" {
		t.Fatalf("rules: %+v", last)
	}
}
