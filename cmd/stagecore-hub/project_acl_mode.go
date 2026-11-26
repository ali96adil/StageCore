package main

import (
	"fmt"
	"strings"
)

type projectACLMode string

const (
	projectACLModeLegacy        projectACLMode = "legacy"
	projectACLModeQualification projectACLMode = "qualification"
)

func parseProjectACLMode(value string) (projectACLMode, error) {
	value = strings.TrimSpace(value)
	if value == "" || value == string(projectACLModeLegacy) {
		return projectACLModeLegacy, nil
	}
	if value == string(projectACLModeQualification) {
		return projectACLModeQualification, nil
	}
	return "", fmt.Errorf("unsupported Project ACL mode %q (supported: legacy, qualification)", value)
}
