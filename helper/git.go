package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	gitTextLimit = 1 << 20
	gitFileLimit = 10_000
	gitTimeout   = 15 * time.Second
)

type gitFileChange struct {
	Path        string `json:"path"`
	Status      string `json:"status"`
	BeforeBytes *int64 `json:"beforeBytes"`
	AfterBytes  *int64 `json:"afterBytes"`
	TextDiff    bool   `json:"textDiff"`
}

type gitChanges struct {
	Available      bool            `json:"available"`
	Reason         *string         `json:"reason"`
	Cwd            string          `json:"cwd"`
	RepositoryRoot *string         `json:"repositoryRoot"`
	Head           *string         `json:"head"`
	Branch         *string         `json:"branch"`
	Warnings       []string        `json:"warnings"`
	Files          []gitFileChange `json:"files"`
}

type gitFileDetail struct {
	gitFileChange
	Before *string `json:"before"`
	After  *string `json:"after"`
	Patch  *string `json:"patch"`
	Note   *string `json:"note"`
}

func (s *server) handleGitChanges(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "仅支持 POST")
		return
	}
	var req struct {
		Cwd          string `json:"cwd"`
		Path         string `json:"path"`
		IncludeFiles *bool  `json:"includeFiles"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	cwd, err := requireAbsPath(req.Cwd)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_path", err.Error())
		return
	}
	detail := r.URL.Path == "/v1/git/file"
	if detail && (!filepath.IsLocal(req.Path) || strings.ContainsRune(req.Path, '\x00') ||
		strings.Contains("/"+req.Path+"/", "/../")) {
		writeError(w, http.StatusBadRequest, "bad_path", "文件路径超出工作目录")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	summary, err := readGitChanges(ctx, cwd, detail || req.IncludeFiles == nil || *req.IncludeFiles)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "git_failed", err.Error())
		return
	}
	if !detail {
		writeJSON(w, http.StatusOK, summary)
		return
	}
	for _, file := range summary.Files {
		if file.Path != req.Path {
			continue
		}
		result, err := readGitFileChange(ctx, summary, file)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "git_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, result)
		return
	}
	writeError(w, http.StatusNotFound, "not_changed", "此文件当前没有未提交改动")
}

// Git 参数直接传给进程；读取不运行外部 diff 或文本转换程序，也不更新索引。
func runGit(ctx context.Context, cwd string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = cwd
	cmd.Env = append(os.Environ(), "LC_ALL=C", "GIT_OPTIONAL_LOCKS=0", "GIT_LITERAL_PATHSPECS=1")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		return out, fmt.Errorf("%w: %s", err, strings.TrimSpace(stderr.String()))
	}
	return out, nil
}

func readGitChanges(ctx context.Context, cwd string, includeFiles bool) (gitChanges, error) {
	result := gitChanges{Cwd: cwd, Warnings: []string{}, Files: []gitFileChange{}}
	if _, err := exec.LookPath("git"); err != nil {
		reason := "git-unavailable"
		result.Reason = &reason
		return result, nil
	}
	root, err := runGit(ctx, cwd, "rev-parse", "--show-toplevel")
	if err != nil {
		if strings.Contains(err.Error(), "not a git repository") {
			reason := "not-git"
			result.Reason = &reason
			return result, nil
		}
		return result, err
	}
	result.Cwd, err = filepath.EvalSymlinks(cwd)
	if err != nil {
		return result, err
	}
	repositoryRoot := strings.TrimSuffix(string(root), "\n")
	result.RepositoryRoot = &repositoryRoot
	head, err := runGit(ctx, cwd, "rev-parse", "--verify", "-q", "HEAD")
	if err == nil {
		value := strings.TrimSpace(string(head))
		result.Head = &value
	} else {
		var exit *exec.ExitError
		if !errors.As(err, &exit) || exit.ExitCode() != 1 {
			return result, err
		}
	}
	branch, err := runGit(ctx, cwd, "symbolic-ref", "--quiet", "--short", "HEAD")
	if err != nil {
		branch, err = runGit(ctx, cwd, "rev-parse", "--short", "HEAD")
		if err != nil {
			return result, err
		}
	}
	name := strings.TrimSpace(string(branch))
	result.Branch = &name
	result.Available = true
	if !includeFiles {
		return result, nil
	}
	files := map[string]string{}
	if result.Head != nil {
		out, err := runGit(ctx, cwd, "diff", "--relative", "--no-ext-diff", "--no-textconv",
			"--no-renames", "--name-status", "-z", *result.Head, "--", ".")
		if err != nil {
			return result, err
		}
		records := strings.Split(string(out), "\x00")
		for i := 0; i+1 < len(records); i += 2 {
			status := "modified"
			if records[i] == "A" {
				status = "added"
			} else if records[i] == "D" {
				status = "deleted"
			}
			files[records[i+1]] = status
		}
	}
	args := []string{"ls-files", "--others", "--exclude-standard", "-z"}
	if result.Head == nil {
		args = append(args, "--cached")
	}
	out, err := runGit(ctx, cwd, append(args, "--", ".")...)
	if err != nil {
		return result, err
	}
	for _, path := range strings.Split(string(out), "\x00") {
		if path != "" {
			files[path] = "added"
		}
	}
	for path, status := range files {
		result.Files = append(result.Files, gitFileChange{Path: path, Status: status})
	}
	sort.Slice(result.Files, func(i, j int) bool { return result.Files[i].Path < result.Files[j].Path })
	if len(result.Files) > gitFileLimit {
		result.Files = result.Files[:gitFileLimit]
		result.Warnings = append(result.Warnings, "变更超过 10,000 个文件，列表不完整")
	}
	return result, nil
}

func readGitFileChange(ctx context.Context, summary gitChanges, file gitFileChange) (gitFileDetail, error) {
	result := gitFileDetail{gitFileChange: file}
	var before, after []byte
	note := ""
	if summary.Head != nil {
		out, err := runGit(ctx, summary.Cwd, "ls-tree", "-l", "-z", *summary.Head, "--", file.Path)
		if err != nil {
			return result, err
		}
		if len(out) != 0 {
			metadata, _, _ := strings.Cut(string(out), "\t")
			fields := strings.Fields(metadata)
			if fields[0] == "120000" || fields[0] == "160000" {
				note = "符号链接或子模块暂不提供文本差异"
			} else {
				size, err := strconv.ParseInt(fields[3], 10, 64)
				if err != nil {
					return result, err
				}
				result.BeforeBytes = &size
				if size <= gitTextLimit {
					before, err = runGit(ctx, summary.Cwd, "cat-file", "blob", fields[2])
					if err != nil {
						return result, err
					}
				}
			}
		}
	}
	path := filepath.Join(summary.Cwd, file.Path)
	info, err := os.Lstat(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return result, err
	}
	if err == nil {
		if !info.Mode().IsRegular() {
			note = "符号链接或子模块暂不提供文本差异"
		} else {
			size := info.Size()
			result.AfterBytes = &size
			if size <= gitTextLimit {
				f, err := os.Open(path)
				if err != nil {
					return result, err
				}
				after, err = io.ReadAll(io.LimitReader(f, gitTextLimit+1))
				f.Close()
				if err != nil {
					return result, err
				}
			}
		}
	}
	decode := func(size *int64, data []byte) *string {
		if size == nil {
			return nil
		}
		if *size > gitTextLimit || len(data) > gitTextLimit {
			note = "文件超过 1 MiB，只提供变更标记"
			return nil
		}
		if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
			note = "二进制或非 UTF-8 文件，不提供文本差异"
			return nil
		}
		value := string(data)
		return &value
	}
	result.Before = decode(result.BeforeBytes, before)
	result.After = decode(result.AfterBytes, after)
	if note != "" {
		result.Note = &note
		return result, nil
	}
	args := []string{"diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color",
		"--src-prefix=a/", "--dst-prefix=b/", "--unified=3"}
	tracked := summary.Head != nil && result.BeforeBytes != nil
	if tracked {
		args = append(args, "--relative", *summary.Head, "--", file.Path)
	} else {
		args = append(args, "--no-index", "--", "/dev/null", file.Path)
	}
	patch, err := runGit(ctx, summary.Cwd, args...)
	if err != nil {
		var exit *exec.ExitError
		if tracked || !errors.As(err, &exit) || exit.ExitCode() != 1 {
			return result, err
		}
	}
	value := string(patch)
	result.Patch = &value
	result.TextDiff = true
	return result, nil
}
