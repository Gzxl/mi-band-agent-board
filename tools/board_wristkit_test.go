// Run inside a disposable copy of wristkit/server/internal/bandapp.
package bandapp

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAgentBoard004(t *testing.T) {
	dir := os.Getenv("BOARD_DIR")
	if dir == "" {
		t.Fatal("BOARD_DIR missing")
	}
	rpk, a, err := BuildDir(os.DirFS(dir))
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("signed package %d bytes, %d files", len(rpk), len(a.Files))
	b := runApp(t, a)
	b.run("vm.pageH=541;vm.recomputeLayout();vm.renderAll()")
	for _, orientation := range []string{"90", "270"} {
		b.store("config", map[string]any{"orientation": orientation, "showSeconds": true})
		if b.run("vm.digits.length") != "8" {
			t.Fatal("seconds")
		}
		b.store("board", map[string]any{"sentAt": time.Now().Unix(), "cards": []any{
			map[string]any{"agent": "antigravity", "state": "running", "active": 2, "order": []int{1, 2},
				"tasks": []any{map[string]any{"no": 1, "state": "running", "source": "local"}, map[string]any{"no": 2, "state": "running", "source": "cloud"}}},
		}})
		b.run("vm.expandAgent('antigravity')")
		tree := b.tree()
		button := findNode(tree, func(n map[string]any) bool { return hasClass(n, "pager-hit") })
		if button == nil {
			t.Fatal("missing pager")
		}
		b.click(button["ev"].(string))
		if !strings.Contains(b.run("render()"), "agy-cloud-") {
			t.Fatal("cloud title")
		}
		b.run("vm.tapBody()")
		if b.run("vm.page") != "0" {
			t.Fatal("cannot collapse")
		}
	}
}

// Exercise the actual wristkit Mac server, permission checks and store bridge.
func TestAgentBoardMac004(t *testing.T) {
	dir := os.Getenv("BOARD_DIR")
	if dir == "" {
		t.Fatal("BOARD_DIR missing")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	now := time.Now().Unix()
	writeFiles(t, home, ".agent-hub", map[string]string{
		"state.json":     fmt.Sprintf(`{"sessions":{"antigravity:one":{"agent":"antigravity","model":"gemini-a","state":"running","lastTs":%d,"since":%d}}}`, now, now),
		"agy-cloud.json": fmt.Sprintf(`{"version":1,"at":%d,"tasks":[{"id":"11111111111111111111111111111111","state":"running","seen":%d,"changed":%d}]}`, now, now, now),
		"agy-usage.json": fmt.Sprintf(`{"version":1,"at":%d,"groups":[{"name":"Gemini Models","models":["gemini-a"],"buckets":[{"window":"weekly","pct":0}]}]}`, now),
	})
	apps := t.TempDir()
	if err := os.CopyFS(filepath.Join(apps, "agent-board"), os.DirFS(dir)); err != nil {
		t.Fatal(err)
	}
	h, f := startHost(t, nil, apps)
	info := h.Apps()[0]
	if info.Error != "" || !info.NeedGrant {
		t.Fatalf("initial app info %+v", info)
	}
	h.SetGrants(map[string]string{"agent-board": info.PermKey})
	h.HandleMessage(packageName("agent-board"), map[string]any{"t": "hello"})
	msg := f.wait(t, func(m map[string]any) bool { return m["t"] == "store" && m["name"] == "board" })
	raw, _ := json.Marshal(msg["v"])
	for _, want := range []string{`"active":2`, `"source":"cloud"`, `"source":"local"`, `"value":0`, `"group":0`} {
		if !strings.Contains(string(raw), want) {
			t.Fatalf("missing %s in %s", want, raw)
		}
	}
	b := runApp(t, h.find("agent-board"))
	b.run("vm.pageH=541;vm.recomputeLayout();vm.renderAll()")
	b.store("board", msg["v"])
	b.run("vm.expandAgent('antigravity')")
	if !strings.Contains(b.run("render()"), "/remaining-") {
		t.Fatal("quota not rendered")
	}
}
