package main

import (
	"archive/tar"
	"compress/gzip"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func (s *server) handleArchive(w http.ResponseWriter, r *http.Request) {
	path, err := requireAbsPath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_path", err.Error())
		return
	}
	switch r.Method {
	case http.MethodPut:
		if err := receiveDirectory(r.Body, path); err != nil {
			writeError(w, http.StatusBadRequest, "archive_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	case http.MethodGet:
		info, err := os.Lstat(path)
		if err != nil || !info.IsDir() {
			writeError(w, http.StatusBadRequest, "not_directory", "请选择普通文件夹")
			return
		}
		w.Header().Set("Content-Type", "application/gzip")
		if err := sendDirectory(w, path); err != nil {
			s.logger.Printf("目录下载失败：%v", err)
			panic(http.ErrAbortHandler)
		}
	default:
		w.Header().Set("Allow", "GET, PUT")
		writeError(w, http.StatusMethodNotAllowed, "bad_method", "只支持 GET 和 PUT")
	}
}

func receiveDirectory(source io.Reader, destination string) (err error) {
	if err = os.Mkdir(destination, 0755); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			if cleanup := os.RemoveAll(destination); cleanup != nil {
				err = fmt.Errorf("%w；清理未完成的目录失败：%v", err, cleanup)
			}
		}
	}()
	compressed, err := gzip.NewReader(source)
	if err != nil {
		return err
	}
	defer compressed.Close()
	archive := tar.NewReader(compressed)
	for {
		header, next := archive.Next()
		if next == io.EOF {
			break
		}
		if next != nil {
			return next
		}
		name := filepath.FromSlash(header.Name)
		if !filepath.IsLocal(name) || strings.Contains(header.Name, "\\") {
			return fmt.Errorf("归档路径越界：%s", header.Name)
		}
		for _, part := range strings.Split(header.Name, "/") {
			if part == ".." || part != strings.TrimRight(part, " \t\r\n") {
				return fmt.Errorf("归档路径不受支持：%s", header.Name)
			}
		}
		path := filepath.Join(destination, name)
		switch header.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(path, 0755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
				return err
			}
			file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644|os.FileMode(header.Mode&0111))
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(file, archive)
			closeErr := file.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
		default:
			return fmt.Errorf("归档包含不支持的条目：%s", header.Name)
		}
	}
	// tar 结束后仍需读完 gzip，校验截断和压缩校验和。
	_, err = io.Copy(io.Discard, compressed)
	return err
}

func sendDirectory(destination io.Writer, source string) error {
	compressed := gzip.NewWriter(destination)
	archive := tar.NewWriter(compressed)
	err := filepath.WalkDir(source, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			return fmt.Errorf("文件夹包含不支持传输的条目：%s", path)
		}
		header, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		name, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		header.Name = filepath.ToSlash(name)
		if err := archive.WriteHeader(header); err != nil {
			return err
		}
		if info.IsDir() {
			return nil
		}
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		_, err = io.Copy(archive, file)
		return err
	})
	if err != nil {
		return err
	}
	if err = archive.Close(); err != nil {
		return err
	}
	return compressed.Close()
}
