package main

import (
	"bufio"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type contextFile struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type projectContext struct {
	Skills      []contextFile `json:"skills"`
	AgentsFiles []contextFile `json:"agentsFiles"`
}

func (s *server) handleContext(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Cwd string `json:"cwd"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	cwd, err := requireAbsPath(req.Cwd)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_path", err.Error())
		return
	}
	home, err := os.UserHomeDir()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "context_failed", err.Error())
		return
	}
	result, err := discoverContext(cwd, home)
	if err != nil {
		writeError(w, http.StatusBadRequest, "context_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, result)
}

// 只传技能文件头；正文和附属文件留在远端，由已有 read/bash 工具按需访问。
func skillHeader(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), textEditMaxBytes)
	if !scanner.Scan() {
		return "", scanner.Err()
	}
	if strings.TrimPrefix(scanner.Text(), "\uFEFF") != "---" {
		return "", nil
	}
	var header strings.Builder
	header.WriteString("---\n")
	for scanner.Scan() {
		line := scanner.Text()
		header.WriteString(line)
		header.WriteByte('\n')
		if header.Len() > textEditMaxBytes {
			return "", fmt.Errorf("技能文件头超过 1 MB：%s", path)
		}
		if line == "---" {
			return header.String(), nil
		}
	}
	return "", scanner.Err()
}

func discoverContext(cwd, home string) (projectContext, error) {
	result := projectContext{Skills: []contextFile{}, AgentsFiles: []contextFile{}}
	info, err := os.Stat(cwd)
	if err != nil {
		return result, err
	}
	if !info.IsDir() {
		return result, fmt.Errorf("项目路径不是目录：%s", cwd)
	}
	var visit func(string, bool) error
	visit = func(dir string, root bool) error {
		entries, err := os.ReadDir(dir)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if entry.Name() == "SKILL.md" && entry.Type().IsRegular() {
				path := filepath.Join(dir, entry.Name())
				header, err := skillHeader(path)
				if err != nil {
					return err
				}
				if header != "" {
					result.Skills = append(result.Skills, contextFile{path, header})
				}
				return nil
			}
		}
		for _, entry := range entries {
			path := filepath.Join(dir, entry.Name())
			if entry.IsDir() && !strings.HasPrefix(entry.Name(), ".") && entry.Name() != "node_modules" {
				if err := visit(path, false); err != nil {
					return err
				}
			} else if root && entry.Type().IsRegular() && strings.HasSuffix(entry.Name(), ".md") {
				header, err := skillHeader(path)
				if err != nil {
					return err
				}
				if header != "" {
					result.Skills = append(result.Skills, contextFile{path, header})
				}
			}
		}
		return nil
	}
	for _, dir := range []string{filepath.Join(cwd, ".agents", "skills"), filepath.Join(home, ".dela", "skills"), filepath.Join(home, ".agents", "skills")} {
		if err := visit(dir, true); err != nil {
			return result, err
		}
	}
	var ancestors []string
	for dir := cwd; ; dir = filepath.Dir(dir) {
		ancestors = append(ancestors, dir)
		if filepath.Dir(dir) == dir {
			break
		}
	}
	for i := len(ancestors) - 1; i >= 0; i-- {
		for _, name := range []string{"AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"} {
			path := filepath.Join(ancestors[i], name)
			content, err := os.ReadFile(path)
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err != nil {
				return result, err
			}
			result.AgentsFiles = append(result.AgentsFiles, contextFile{path, strings.TrimPrefix(string(content), "\uFEFF")})
			break
		}
	}
	return result, nil
}
