package main

import "testing"

func TestParseProjectACLModeDefaultsToLegacyAndOnlyOptsIntoQualification(t *testing.T) {
	for _, value := range []string{"", "legacy", " legacy "} {
		got, err := parseProjectACLMode(value)
		if err != nil || got != projectACLModeLegacy {
			t.Fatalf("parseProjectACLMode(%q) = %q, %v; want legacy", value, got, err)
		}
	}
	if got, err := parseProjectACLMode("qualification"); err != nil || got != projectACLModeQualification {
		t.Fatalf("qualification mode = %q, %v", got, err)
	}
	for _, value := range []string{"1", "true", "production", "cutover", "enabled"} {
		if got, err := parseProjectACLMode(value); err == nil || got != "" {
			t.Fatalf("parseProjectACLMode(%q) = %q, %v; unsupported modes must fail", value, got, err)
		}
	}
}
