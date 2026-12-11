package mcp

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

// leakMarker is threaded through every credential-bearing URL below. A test
// that finds it in output proves the URL reached the message verbatim.
const leakMarker = "LEAK-MARKER-a1b2c3"

// secretURL carries the marker twice: once in the userinfo section and once in
// a query parameter. Both are places an MCP server URL can hold a token.
const secretURL = "https://user:" + leakMarker + "@mcp.example.com/mcp?api_key=" + leakMarker

// transportError mimics what net/http returns when a round trip fails: a
// *url.Error whose URL field is the full request URL.
func transportError() error {
	return &url.Error{Op: "Post", URL: secretURL, Err: errors.New("connection refused")}
}

// timeoutStub is a transport failure that reports itself only through
// Timeout(). Its message contains no substring from transportSubstrings, so
// classification must reach Timeout() rather than fall back to text matching.
type timeoutStub struct{ msg string }

func (e timeoutStub) Error() string { return e.msg }

func (e timeoutStub) Timeout() bool { return true }

// TestRedactErrorRemovesURLFromTransportError guards the log-redaction
// contract for transport errors: the URL that net/http embeds in a *url.Error
// can carry a token, so only scheme://host/path may survive.
func TestRedactErrorRemovesURLFromTransportError(t *testing.T) {
	got := RedactError(transportError())
	if got == nil {
		t.Fatal("RedactError returned nil for a non-nil error")
	}
	msg := got.Error()
	if !strings.Contains(msg, "mcp.example.com") {
		t.Fatalf("redacted message dropped the host: %q", msg)
	}
	for _, leak := range []string{leakMarker, "api_key", "user:"} {
		if strings.Contains(msg, leak) {
			t.Fatalf("redacted message leaked %q: %q", leak, msg)
		}
	}
}

// TestRedactErrorRedactsWrappedTransportError checks that an outer wrap does
// not hide the *url.Error from errors.As.
func TestRedactErrorRedactsWrappedTransportError(t *testing.T) {
	wrapped := fmt.Errorf("failed to call tool: %w", transportError())
	got := RedactError(wrapped)
	msg := got.Error()
	if !strings.HasPrefix(msg, "failed to call tool: ") {
		t.Fatalf("redaction dropped the outer prefix: %q", msg)
	}
	if strings.Contains(msg, leakMarker) {
		t.Fatalf("wrapped transport error leaked the marker: %q", msg)
	}
}

// TestRedactErrorRedactsNestedTransportErrors covers the redirect case:
// net/http nests *url.Error values, each with its own URL, and the outer
// message embeds the inner one. Every URL must be redacted, and the innermost
// cause must stay reachable.
func TestRedactErrorRedactsNestedTransportErrors(t *testing.T) {
	innerURL := "https://second-" + leakMarker + "@b.example.com/x?k=" + leakMarker
	outerURL := "https://first-" + leakMarker + "@a.example.com/y?k=" + leakMarker
	sentinel := errors.New("inner sentinel")

	inner := &url.Error{Op: "Get", URL: innerURL, Err: fmt.Errorf("dial: %w", sentinel)}
	outer := &url.Error{Op: "Post", URL: outerURL, Err: inner}
	wrapped := fmt.Errorf("failed to call tool: %w", outer)

	got := RedactError(wrapped)
	msg := got.Error()
	if strings.Contains(msg, leakMarker) {
		t.Fatalf("nested transport error leaked the marker: %q", msg)
	}
	for _, host := range []string{"a.example.com", "b.example.com"} {
		if !strings.Contains(msg, host) {
			t.Fatalf("redacted message dropped %q: %q", host, msg)
		}
	}
	if !errors.Is(got, sentinel) {
		t.Fatalf("errors.Is lost the innermost sentinel: %v", got)
	}
}

// TestRedactErrorKeepsURLNodeInChain guards the classification contract:
// ClassifyError needs errors.As(err, **url.Error) and Timeout(), so the
// redacted result must keep a *url.Error node carrying the redacted URL.
func TestRedactErrorKeepsURLNodeInChain(t *testing.T) {
	got := RedactError(&url.Error{Op: "Post", URL: secretURL, Err: timeoutStub{msg: "awaiting headers"}})

	var urlErr *url.Error
	if !errors.As(got, &urlErr) {
		t.Fatalf("errors.As lost *url.Error: %v", got)
	}
	if !urlErr.Timeout() {
		t.Fatalf("url.Error.Timeout() is false after redaction: %#v", urlErr)
	}
	if urlErr.URL != RedactURL(secretURL) {
		t.Fatalf("url.Error.URL = %q, want %q", urlErr.URL, RedactURL(secretURL))
	}
	if strings.Contains(urlErr.URL, leakMarker) {
		t.Fatalf("kept *url.Error leaked the marker: %q", urlErr.URL)
	}
}

// TestRedactErrorFindsInnerURLAfterEmptyURL pins that an empty URL does not
// stop the walk: a deeper *url.Error is still redacted.
func TestRedactErrorFindsInnerURLAfterEmptyURL(t *testing.T) {
	got := RedactError(&url.Error{Op: "Post", URL: "", Err: transportError()})
	if strings.Contains(got.Error(), leakMarker) {
		t.Fatalf("inner URL survived an empty outer URL: %q", got.Error())
	}
}

// TestRedactErrorSecondPassIsIdentity requires idempotence: RedactError is
// applied at more than one sink, and the second pass must not rewrap or leak.
func TestRedactErrorSecondPassIsIdentity(t *testing.T) {
	once := RedactError(transportError())
	twice := RedactError(once)
	if strings.Contains(twice.Error(), leakMarker) {
		t.Fatalf("second pass leaked the marker: %q", twice.Error())
	}
	var urlErr *url.Error
	if !errors.As(twice, &urlErr) {
		t.Fatalf("second pass lost *url.Error: %v", twice)
	}
}

// TestClassifyErrorTreatsRedactedClientTimeoutAsTransport answers the
// objector's question with behaviour: an http.Client.Timeout arrives as a
// *url.Error whose cause is not context.DeadlineExceeded, so only the kept
// *url.Error node with Timeout() classifies it as transport.
func TestClassifyErrorTreatsRedactedClientTimeoutAsTransport(t *testing.T) {
	got := RedactError(&url.Error{Op: "Post", URL: secretURL, Err: timeoutStub{msg: "awaiting headers"}})
	if kind := ClassifyError(context.Background(), got); kind != ErrKindTransport {
		t.Fatalf("ClassifyError(redacted timeout) = %v, want %v", kind, ErrKindTransport)
	}
}

// TestRedactErrorPreservesCause requires errors.Is and errors.As to keep
// working through the redacted wrapper: the retry and cancel paths depend on
// them.
func TestRedactErrorPreservesCause(t *testing.T) {
	got := RedactError(&url.Error{Op: "Post", URL: secretURL, Err: context.Canceled})
	if !errors.Is(got, context.Canceled) {
		t.Fatalf("errors.Is lost context.Canceled: %v", got)
	}

	opErr := &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("connection refused")}
	got = RedactError(&url.Error{Op: "Post", URL: secretURL, Err: opErr})
	var target *net.OpError
	if !errors.As(got, &target) {
		t.Fatalf("errors.As lost *net.OpError: %v", got)
	}
}

// TestRedactErrorNilAndPlain pins the pass-through cases: nil stays nil and an
// error without a URL is returned by identity, not copied.
func TestRedactErrorNilAndPlain(t *testing.T) {
	if got := RedactError(nil); got != nil {
		t.Fatalf("RedactError(nil) = %v, want nil", got)
	}
	plain := errors.New("plain failure")
	if got := RedactError(plain); got != plain {
		t.Fatalf("RedactError(plain) = %v, want the original error unchanged", got)
	}
}

// TestSanitizeErrorRedactsURL covers the log path: sanitizeError truncates and
// now also redacts, because its output feeds log lines and health.LastError.
func TestSanitizeErrorRedactsURL(t *testing.T) {
	msg := sanitizeError(transportError())
	if strings.Contains(msg, leakMarker) {
		t.Fatalf("sanitizeError leaked the marker: %q", msg)
	}
	if !strings.Contains(msg, "mcp.example.com") {
		t.Fatalf("sanitizeError dropped the host: %q", msg)
	}
}

// TestCallToolErrorDoesNotLeakCredentialURL is the end-to-end guard: a Client
// pointed at a credential-bearing URL, whose transport always fails, must not
// return the marker on any path that reaches the HTTP client.
func TestCallToolErrorDoesNotLeakCredentialURL(t *testing.T) {
	failing := roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("connection refused")
	})
	newProbe := func() *Client {
		return NewClient(
			context.Background(),
			ServerConfig{ID: "probe", URL: secretURL, Type: "standard"},
			log.DefaultLogger,
			&http.Client{Transport: failing},
		)
	}

	assertNoLeak := func(t *testing.T, err error) {
		t.Helper()
		if err == nil {
			t.Fatal("expected a transport error from the failing RoundTripper")
		}
		if strings.Contains(err.Error(), leakMarker) {
			t.Fatalf("returned error leaked the credential URL: %v", err)
		}
	}

	t.Run("list tools", func(t *testing.T) {
		c := newProbe()
		defer c.Close()
		_, err := c.ListToolsWithContext(context.Background())
		assertNoLeak(t, err)
	})

	t.Run("call tool", func(t *testing.T) {
		c := newProbe()
		defer c.Close()
		_, err := c.CallToolWithContext(context.Background(), "probe_tool", nil, "", "", "")
		assertNoLeak(t, err)
	})

	t.Run("openapi spec", func(t *testing.T) {
		c := newProbe()
		defer c.Close()
		_, err := c.listOpenAPITools(context.Background())
		assertNoLeak(t, err)
	})
}
