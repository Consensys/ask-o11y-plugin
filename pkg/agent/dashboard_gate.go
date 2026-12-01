package agent

import (
	"consensys-asko11y-app/pkg/mcp"
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

// dashboardWriteToolSuffixes names the dashboard write tools the gate reacts to.
// The match is by name on purpose: these tools come from the external Grafana
// MCP server, so this package cannot compile against their types or their
// schemas. The "<serverID>_<toolName>" form is the only stable handle.
var dashboardWriteToolSuffixes = []string{"update_dashboard", "create_dashboard"}

// dashboardReadToolSuffix is the read tool used for the readback. It is resolved
// to a full name through the same server that served the write.
const dashboardReadToolSuffix = "get_dashboard_by_uid"

// dashboardGate verifies one dashboard write within one run. It reads the
// dashboard back and compares it with the object the model sent, then reports a
// verdict. It never fails the run and never rolls back (that is a later slice).
type dashboardGate struct {
	proxy  *mcp.Proxy
	logger log.Logger
}

func newDashboardGate(proxy *mcp.Proxy, logger log.Logger) *dashboardGate {
	return &dashboardGate{proxy: proxy, logger: logger}
}

// verdict inspects one successful tool result. It returns the line to append to
// the tool result the model sees, or "" when the call is not a dashboard write.
func (g *dashboardGate) verdict(ctx context.Context, toolName, arguments string, req LoopRequest) string {
	if !isDashboardWriteTool(toolName) {
		return ""
	}
	unverified := func(reason string) string {
		if g.logger != nil {
			g.logger.Debug("dashboard gate: unverified", "tool", toolName, "reason", reason)
		}
		return unverifiedVerdict(reason)
	}

	intent, err := parseDashboardShape(arguments)
	if err != nil {
		return unverified("the write arguments are not a readable dashboard object")
	}
	if intent.uid == "" {
		return unverified("the write arguments carry no dashboard uid")
	}
	// A patch write carries operations and no dashboard object. The gate cannot
	// know the expected result of a patch, so comparing the readback with the
	// request would find nothing to check and report a false Verified — even
	// when the patch dropped a panel.
	switch dashboardWriteForm(arguments) {
	case "patch":
		return unverified("this is a patch write (operations without a dashboard object); the readback cannot be compared with it, so a dropped panel would go unnoticed")
	case "":
		return unverified("the write arguments carry no dashboard object")
	}

	readTool := dashboardReadToolName(g.proxy, toolName)
	if readTool == "" {
		return unverified("the " + dashboardReadToolSuffix + " tool is not available")
	}

	result, err := g.proxy.CallToolWithContext(
		mcp.WithUserID(ctx, req.UserID),
		readTool,
		map[string]interface{}{"uid": intent.uid},
		req.OrgID,
		req.OrgName,
		req.ScopeOrgID,
	)
	if err != nil {
		return unverified("the readback failed: " + shortenReason(err.Error()))
	}
	if result == nil {
		return unverified("the readback returned no result")
	}
	if result.IsError {
		return unverified("the readback returned an error")
	}

	readback, err := parseDashboardShape(extractText(result))
	if err != nil {
		return unverified("the readback is not a readable dashboard")
	}

	readPanels := indexPanels(readback.panels)
	for _, want := range intent.panels {
		var got panelShape
		found := false
		for _, key := range want.keys() {
			if panel, ok := readPanels[key]; ok {
				got, found = panel, true
				break
			}
		}
		if !found {
			return unverified(fmt.Sprintf("panel %q is missing from the readback", panelLabel(want)))
		}
		if want.title != "" && got.title != want.title {
			return unverified(fmt.Sprintf("panel %q now has the title %q", panelLabel(want), got.title))
		}
		if want.gridPos != "" && got.gridPos != want.gridPos {
			return unverified(fmt.Sprintf("panel %q is at gridPos %s in the readback, not %s", panelLabel(want), got.gridPos, want.gridPos))
		}
	}

	readVariables := make(map[string]struct{}, len(readback.variables))
	for _, name := range readback.variables {
		readVariables[name] = struct{}{}
	}
	for _, want := range intent.variables {
		if _, ok := readVariables[want]; !ok {
			return unverified(fmt.Sprintf("template variable %q is missing from the readback", want))
		}
	}

	return verifiedVerdict(len(readback.panels), len(readback.variables))
}

// isDashboardWriteTool reports whether name is one of the dashboard write tools.
func isDashboardWriteTool(name string) bool {
	for _, suffix := range dashboardWriteToolSuffixes {
		if name == suffix || strings.HasSuffix(name, "_"+suffix) {
			return true
		}
	}
	return false
}

// dashboardWriteForm reports how the write arguments carry the dashboard:
// "dashboard" when the object (or its panels or templating) is present, "patch"
// when the call carries operations only, and "" when neither is present.
func dashboardWriteForm(arguments string) string {
	var root map[string]any
	if err := json.Unmarshal([]byte(arguments), &root); err != nil {
		return ""
	}
	for _, key := range []string{"dashboard", "panels", "templating"} {
		if _, ok := root[key]; ok {
			return "dashboard"
		}
	}
	if _, ok := root["operations"]; ok {
		return "patch"
	}
	return ""
}

// dashboardReadToolName resolves the full read tool name through the server that
// served the write, so a multi-server proxy picks the same server and settings.
func dashboardReadToolName(proxy *mcp.Proxy, writeTool string) string {
	if proxy == nil {
		return ""
	}
	serverID, ok := proxy.ServerIDForTool(writeTool)
	if !ok {
		return ""
	}
	name := serverID + "_" + dashboardReadToolSuffix
	if _, found := proxy.FindToolByName(name); !found {
		return ""
	}
	return name
}

func verifiedVerdict(panels, variables int) string {
	return fmt.Sprintf("Verified: read back %d panels and %d variables; all present.", panels, variables)
}

func unverifiedVerdict(reason string) string {
	reason = strings.TrimSuffix(strings.TrimSpace(reason), ".")
	return "Unverified: " + reason + "."
}

func shortenReason(reason string) string {
	reason = strings.Join(strings.Fields(reason), " ")
	if len(reason) > 160 {
		return reason[:160] + "..."
	}
	return reason
}

// dashboardShape is the part of a dashboard object this slice compares: panel
// ids, titles and gridPos, plus template variable names.
type dashboardShape struct {
	uid       string
	panels    []panelShape
	variables []string
}

type panelShape struct {
	id      string
	title   string
	gridPos string
}

func (p panelShape) keys() []string {
	var keys []string
	if p.id != "" {
		keys = append(keys, "id:"+p.id)
	}
	if p.title != "" {
		keys = append(keys, "title:"+p.title)
	}
	return keys
}

func panelLabel(p panelShape) string {
	switch {
	case p.title != "":
		return p.title
	case p.id != "":
		return "#" + p.id
	default:
		return "unnamed panel"
	}
}

func indexPanels(panels []panelShape) map[string]panelShape {
	index := make(map[string]panelShape, len(panels)*2)
	for _, panel := range panels {
		for _, key := range panel.keys() {
			if _, exists := index[key]; !exists {
				index[key] = panel
			}
		}
	}
	return index
}

// parseDashboardShape reads a dashboard object out of tool arguments or a
// readback payload. Both wrap the object in a "dashboard" key; the arguments
// may carry it as a JSON string, and the readback may nest it beside "meta".
func parseDashboardShape(text string) (dashboardShape, error) {
	var root map[string]any
	if err := json.Unmarshal([]byte(text), &root); err != nil {
		return dashboardShape{}, err
	}
	object, ok := root["dashboard"]
	if !ok {
		object = root
	}
	if encoded, ok := object.(string); ok {
		var decoded map[string]any
		if err := json.Unmarshal([]byte(encoded), &decoded); err != nil {
			return dashboardShape{}, err
		}
		object = decoded
	}
	dashboard, ok := object.(map[string]any)
	if !ok {
		return dashboardShape{}, fmt.Errorf("dashboard is not an object")
	}

	shape := dashboardShapeFromMap(dashboard)
	if shape.uid == "" {
		if uid, ok := root["uid"].(string); ok {
			shape.uid = uid
		}
	}
	return shape, nil
}

func dashboardShapeFromMap(dashboard map[string]any) dashboardShape {
	shape := dashboardShape{}
	if uid, ok := dashboard["uid"].(string); ok {
		shape.uid = uid
	}
	shape.panels = readPanelShapes(dashboard["panels"])
	if templating, ok := dashboard["templating"].(map[string]any); ok {
		if list, ok := templating["list"].([]any); ok {
			for _, item := range list {
				variable, ok := item.(map[string]any)
				if !ok {
					continue
				}
				if name, ok := variable["name"].(string); ok && name != "" {
					shape.variables = append(shape.variables, name)
				}
			}
		}
	}
	return shape
}

// readPanelShapes reads panels and the panels nested inside row panels, so a
// collapsed row does not hide the panels under it.
func readPanelShapes(raw any) []panelShape {
	list, ok := raw.([]any)
	if !ok {
		return nil
	}
	var panels []panelShape
	for _, item := range list {
		panel, ok := item.(map[string]any)
		if !ok {
			continue
		}
		shape := panelShape{
			id:      numberText(panel["id"]),
			title:   stringField(panel, "title"),
			gridPos: gridPosText(panel["gridPos"]),
		}
		panels = append(panels, shape)
		panels = append(panels, readPanelShapes(panel["panels"])...)
	}
	return panels
}

func stringField(object map[string]any, key string) string {
	value, _ := object[key].(string)
	return value
}

func numberText(value any) string {
	switch typed := value.(type) {
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	case json.Number:
		return typed.String()
	case int:
		return strconv.Itoa(typed)
	case string:
		return typed
	default:
		return ""
	}
}

func gridPosText(raw any) string {
	pos, ok := raw.(map[string]any)
	if !ok {
		return ""
	}
	parts := []string{
		numberText(pos["x"]),
		numberText(pos["y"]),
		numberText(pos["w"]),
		numberText(pos["h"]),
	}
	for _, part := range parts {
		if part == "" {
			return ""
		}
	}
	return strings.Join(parts, ",")
}
