package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
)

func logError(root string, err error) {
	logDir := filepath.Join(root, "logs")
	if os.MkdirAll(logDir, 0755) != nil {
		return
	}
	file, openErr := os.OpenFile(filepath.Join(logDir, "updater.log"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if openErr != nil {
		return
	}
	defer file.Close()
	_, _ = fmt.Fprintf(file, "%s %v\n", time.Now().Format(time.RFC3339), err)
}

func main() {
	executable, err := os.Executable()
	if err != nil {
		logError(".", err)
		return
	}

	root := filepath.Dir(filepath.Dir(executable))
	fuzzPath := filepath.Join(root, "Fuzz.exe")
	command := exec.Command(fuzzPath, "--check-for-updates")
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := command.Start(); err != nil {
		logError(root, err)
	}
}
