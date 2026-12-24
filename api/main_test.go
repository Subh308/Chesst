package main

import (
	"encoding/json"
	"testing"
)

func TestNormalizeTimeControl(t *testing.T) {
	cases := map[string]string{"1+0": "1+0", "15+10": "15+10", "10+5": "10+0", "": "10+0"}
	for input, want := range cases {
		if got := normalizeTimeControl(input); got != want {
			t.Errorf("normalizeTimeControl(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestValidCustomState(t *testing.T) {
	valid := json.RawMessage(`[{"square":"e4","color":"w","type":"q"},{"square":"a8","color":"b","type":"k"}]`)
	if !validCustomState(valid) {
		t.Fatal("expected a valid custom board to pass")
	}
	invalid := json.RawMessage(`[{"square":"e4","color":"white","type":"queen"}]`)
	if validCustomState(invalid) {
		t.Fatal("expected invalid piece values to be rejected")
	}
	nullBoard := json.RawMessage(`null`)
	if validCustomState(nullBoard) {
		t.Fatal("expected null board to be rejected")
	}
	duplicate := json.RawMessage(`[{"square":"e4","color":"w","type":"q"},{"square":"e4","color":"b","type":"p"}]`)
	if validCustomState(duplicate) {
		t.Fatal("expected duplicate squares to be rejected")
	}
}
