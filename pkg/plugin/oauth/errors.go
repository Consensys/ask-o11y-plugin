package oauth

import (
	"errors"
	"fmt"
	"net/url"

	"consensys-asko11y-app/pkg/mcp"
)

// ErrOAuthNotConnected is returned when no token is stored for the current
// user on a given MCP server. Callers surface it to the UI so the user can
// click "Connect".
var ErrOAuthNotConnected = errors.New("oauth: user not connected")

// ErrStateInvalid is returned by the callback handler when the OAuth state
// parameter is missing, expired, or does not match the one we issued. Never
// leak details beyond "invalid state" to the browser.
var ErrStateInvalid = errors.New("oauth: invalid state")

// redactTransportError keeps the cause of a failed HTTP request but drops the
// URL. net/http wraps failures in *url.Error, whose message embeds the full
// URL, and a token or registration endpoint may carry credentials in its
// query string. Callers log these errors at Warn level.
func redactTransportError(op, rawURL string, err error) error {
	var uerr *url.Error
	if errors.As(err, &uerr) {
		err = uerr.Err
	}
	return fmt.Errorf("%s %s: %w", op, mcp.RedactURL(rawURL), err)
}
