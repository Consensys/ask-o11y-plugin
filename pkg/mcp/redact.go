package mcp

import (
	"errors"
	"net/url"
	"strings"
)

// RedactURL returns scheme://host/path only, dropping userinfo, query
// parameters and fragments. Use this everywhere an MCP server URL would
// otherwise be logged: the URL is user config and may embed a token.
func RedactURL(raw string) string {
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "<invalid-url>"
	}
	return u.Scheme + "://" + u.Host + u.Path
}

// RedactError replaces the request URL embedded in a transport error with
// scheme://host/path, so a token in the userinfo section or a query
// parameter cannot reach a log line.
//
// net/http wraps every failure of a round trip in a *url.Error whose message
// embeds the full request URL verbatim, and callers log these at ERROR.
//
// The result keeps a redacted *url.Error in the chain, so errors.Is,
// errors.As and Timeout() still work. Limits: RedactURL keeps the path, so
// a token in a path segment is not removed, and a message that carries a
// URL never present in a *url.Error passes through unchanged.
func RedactError(err error) error {
	if err == nil {
		return nil
	}
	msg := err.Error()
	rest := err
	var lastOp, lastURL string
	var cause error
	changed := false
	for {
		var uerr *url.Error
		if !errors.As(rest, &uerr) {
			break
		}
		if uerr.URL != "" {
			if redacted := RedactURL(uerr.URL); redacted != uerr.URL {
				if strings.Contains(msg, uerr.URL) {
					msg = strings.ReplaceAll(msg, uerr.URL, redacted)
					changed = true
				}
				lastOp, lastURL = uerr.Op, redacted
				cause = uerr.Err
			}
		}
		rest = uerr.Err
		if rest == nil {
			break
		}
	}
	if !changed {
		return err
	}
	return &redactedError{msg: msg, cause: &url.Error{Op: lastOp, URL: lastURL, Err: cause}}
}

// redactedError carries a message with the URL already redacted while keeping
// the original cause reachable through errors.Is and errors.As.
type redactedError struct {
	msg   string
	cause error
}

func (e *redactedError) Error() string { return e.msg }

func (e *redactedError) Unwrap() error { return e.cause }
