package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// 项目根只用于限定此次操作；父目录不能经过符号链接，叶子链接只操作链接本身。
func projectFilePath(root, value string) (string, error) {
	if root != strings.TrimSpace(root) || value != strings.TrimSpace(value) {
		return "", fmt.Errorf("路径首尾不能有空白")
	}
	root, err := requireAbsPath(root)
	if err != nil {
		return "", err
	}
	path, err := requireAbsPath(value)
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(root, path)
	if err != nil || relative == "." || !filepath.IsLocal(relative) {
		return "", fmt.Errorf("只能操作项目内部的文件，不能修改项目根目录")
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return "", fmt.Errorf("项目根目录不存在")
	}
	parent := root
	parts := strings.Split(relative, string(filepath.Separator))
	for _, part := range parts[:len(parts)-1] {
		parent = filepath.Join(parent, part)
		info, err := os.Lstat(parent)
		if err != nil || !info.IsDir() {
			return "", fmt.Errorf("父路径不是普通文件夹：%s", parent)
		}
	}
	return path, nil
}

func (s *server) handleMove(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "bad_method", "只支持 POST")
		return
	}
	var req struct {
		Root string `json:"root"`
		From string `json:"from"`
		To   string `json:"to"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	from, err := projectFilePath(req.Root, req.From)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_path", err.Error())
		return
	}
	to, err := projectFilePath(req.Root, req.To)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_path", err.Error())
		return
	}
	info, err := os.Lstat(from)
	if err != nil {
		writeError(w, http.StatusBadRequest, "not_found", err.Error())
		return
	}
	if from != to {
		relative, _ := filepath.Rel(from, to)
		if info.IsDir() && filepath.IsLocal(relative) {
			writeError(w, http.StatusBadRequest, "bad_path", "不能移入自身或子文件夹")
			return
		}
		if _, err = os.Lstat(to); !os.IsNotExist(err) {
			writeError(w, http.StatusConflict, "exists", "目标已存在或无法访问")
			return
		}
		if err = os.Rename(from, to); err != nil {
			writeError(w, http.StatusBadRequest, "move_failed", err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *server) handleRemove(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "bad_method", "只支持 POST")
		return
	}
	var req struct {
		Root string `json:"root"`
		Path string `json:"path"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	path, err := projectFilePath(req.Root, req.Path)
	if err == nil {
		_, err = os.Lstat(path)
	}
	if err == nil {
		err = os.RemoveAll(path)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, "remove_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
