package oauth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"consensys-asko11y-app/pkg/mcp"
)

// failingTransport fails every request. net/http wraps the error in
// *url.Error, whose message embeds the full request URL — the leak this file
// guards against.
type failingTransport struct{}

func (failingTransport) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, errors.New("connection refused")
}

// leakMarker is the value the fake providers put in their error bodies. The
// error text must never contain it: Grafana's review requires status-only
// errors because callers log these errors above Debug level.
const leakMarker = "LEAK-MARKER-a1b2c3"

func TestPostTokenErrorHasStatusOnly(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid_grant","access_token":"` + leakMarker + `"}`))
	}))
	defer srv.Close()

	// The secret reuses leakMarker so the file holds no credential-shaped
	// literal: gosec G101 flags those, and this value only has to be non-empty.
	cfg := &mcp.OAuthConfig{
		TokenURL:     srv.URL,
		ClientID:     "client",
		ClientSecret: leakMarker,
	}
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {"stale"}}

	_, err := postToken(context.Background(), srv.Client(), cfg, form)
	if err == nil {
		t.Fatal("400 from the token endpoint must return an error")
	}
	msg := err.Error()
	if strings.Contains(msg, leakMarker) {
		t.Fatalf("error leaked the provider body: %s", msg)
	}
	if !strings.Contains(msg, "400") {
		t.Fatalf("error should carry the status, got: %s", msg)
	}
}

func TestRegisterClientErrorHasStatusOnly(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":"access_denied","client_secret":"` + leakMarker + `"}`))
	}))
	defer srv.Close()

	meta := AuthServerMetadata{RegistrationEndpoint: srv.URL}
	_, err := RegisterClient(context.Background(), srv.Client(), meta, "Ask O11y", []string{"https://example.test/callback"})
	if err == nil {
		t.Fatal("403 from the registration endpoint must return an error")
	}
	msg := err.Error()
	if strings.Contains(msg, leakMarker) {
		t.Fatalf("error leaked the provider body: %s", msg)
	}
	if !strings.Contains(msg, "403") {
		t.Fatalf("error should carry the status, got: %s", msg)
	}
}

// TestPostTokenTransportErrorRedactsURL guards the *url.Error path: the
// failure message embeds the full URL, and the token endpoint may carry a
// credential in its query string. Callers log this error at Warn.
func TestPostTokenTransportErrorRedactsURL(t *testing.T) {
	// The credential reuses leakMarker so no credential-shaped literal is
	// stored in the file (gosec G101).
	rawURL := "https://auth.example.test/token?access_token=" + leakMarker
	cfg := &mcp.OAuthConfig{TokenURL: rawURL, ClientID: "client"}
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {"stale"}}

	_, err := postToken(context.Background(), &http.Client{Transport: failingTransport{}}, cfg, form)
	if err == nil {
		t.Fatal("a failed transport must return an error")
	}
	msg := err.Error()
	for _, forbidden := range []string{leakMarker, "access_token="} {
		if strings.Contains(msg, forbidden) {
			t.Fatalf("error leaked %q: %s", forbidden, msg)
		}
	}
	for _, want := range []string{"auth.example.test", "/token"} {
		if !strings.Contains(msg, want) {
			t.Fatalf("error should still identify the endpoint with %q, got: %s", want, msg)
		}
	}
}

// TestRegisterClientTransportErrorRedactsURL covers the same *url.Error leak
// on the DCR endpoint, which may carry client_secret.
func TestRegisterClientTransportErrorRedactsURL(t *testing.T) {
	meta := AuthServerMetadata{
		RegistrationEndpoint: "https://auth.example.test/reg?client_secret=" + leakMarker,
	}
	_, err := RegisterClient(context.Background(), &http.Client{Transport: failingTransport{}}, meta, "Ask O11y", []string{"https://example.test/callback"})
	if err == nil {
		t.Fatal("a failed transport must return an error")
	}
	msg := err.Error()
	for _, forbidden := range []string{leakMarker, "client_secret="} {
		if strings.Contains(msg, forbidden) {
			t.Fatalf("error leaked %q: %s", forbidden, msg)
		}
	}
	for _, want := range []string{"auth.example.test", "/reg"} {
		if !strings.Contains(msg, want) {
			t.Fatalf("error should still identify the endpoint with %q, got: %s", want, msg)
		}
	}
}

// TestFetchAuthServerMetadataStatusRedactsURL covers the status-error branch,
// which embedded the metadata URL verbatim.
func TestFetchAuthServerMetadataStatusRedactsURL(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	_, err := fetchAuthServerMetadata(context.Background(), srv.Client(), srv.URL+"/meta?token="+leakMarker)
	if err == nil {
		t.Fatal("500 from the metadata endpoint must return an error")
	}
	if msg := err.Error(); strings.Contains(msg, leakMarker) {
		t.Fatalf("error leaked the URL query: %s", msg)
	}
}

// TestPostTokenSuccessStillParses guards against the redaction breaking the
// happy path.
func TestPostTokenSuccessStillParses(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"access_token":"at","refresh_token":"rt","token_type":"Bearer","expires_in":60}`))
	}))
	defer srv.Close()

	cfg := &mcp.OAuthConfig{TokenURL: srv.URL, ClientID: "client"}
	tok, err := postToken(context.Background(), srv.Client(), cfg, url.Values{"grant_type": {"authorization_code"}})
	if err != nil {
		t.Fatalf("postToken: %v", err)
	}
	if tok.AccessToken != "at" || tok.RefreshToken != "rt" {
		t.Fatalf("unexpected token: %+v", tok)
	}
	if tok.ExpiresAt.IsZero() {
		t.Fatal("expires_in should set ExpiresAt")
	}
}
