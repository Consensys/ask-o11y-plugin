package oauth

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"consensys-asko11y-app/pkg/mcp"
)

// tokenResponse matches the OAuth2 token-endpoint response body.
type tokenResponse struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type,omitempty"`
	ExpiresIn    int64  `json:"expires_in,omitempty"`
	RefreshToken string `json:"refresh_token,omitempty"`
	Scope        string `json:"scope,omitempty"`
}

// exchangeCode trades an authorization code for a token pair.
func exchangeCode(ctx context.Context, httpClient *http.Client, cfg *mcp.OAuthConfig, code, codeVerifier, redirectURI string) (Token, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("client_id", cfg.ClientID)
	form.Set("redirect_uri", redirectURI)
	if cfg.PKCE && codeVerifier != "" {
		form.Set("code_verifier", codeVerifier)
	}
	return postToken(ctx, httpClient, cfg, form)
}

// refreshToken trades a refresh token for a fresh access token. The server
// may or may not rotate the refresh token; whatever comes back is persisted.
func refreshToken(ctx context.Context, httpClient *http.Client, cfg *mcp.OAuthConfig, refresh string) (Token, error) {
	form := url.Values{}
	form.Set("grant_type", "refresh_token")
	form.Set("refresh_token", refresh)
	form.Set("client_id", cfg.ClientID)
	return postToken(ctx, httpClient, cfg, form)
}

func postToken(ctx context.Context, httpClient *http.Client, cfg *mcp.OAuthConfig, form url.Values) (Token, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return Token{}, fmt.Errorf("build token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	if cfg.ClientSecret != "" {
		// RFC 6749 §2.3.1: credentials in the Basic header are form-urlencoded.
		req.SetBasicAuth(url.QueryEscape(cfg.ClientID), url.QueryEscape(cfg.ClientSecret))
	}

	resp, err := httpClient.Do(req)
	if err != nil {
		return Token{}, redactTransportError("token endpoint", cfg.TokenURL, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Token{}, fmt.Errorf("read token response: %w", err)
	}
	if resp.StatusCode >= 400 {
		// Never embed the provider body in the error: it can carry tokens,
		// refresh tokens or client secrets, and callers log errors at Warn.
		return Token{}, fmt.Errorf("token endpoint returned %s", resp.Status)
	}

	var parsed tokenResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return Token{}, fmt.Errorf("decode token response: %w", err)
	}
	if parsed.AccessToken == "" {
		return Token{}, fmt.Errorf("token endpoint returned empty access_token")
	}

	// A missing expires_in means the token does not expire (e.g. GitHub OAuth
	// app tokens). Leave ExpiresAt zero — Expired/NeedsRefresh treat zero as
	// never — rather than inventing a lifetime that would force refreshes the
	// provider cannot serve.
	var expiresAt time.Time
	if parsed.ExpiresIn > 0 {
		expiresAt = time.Now().Add(time.Duration(parsed.ExpiresIn) * time.Second)
	}
	return Token{
		AccessToken:  parsed.AccessToken,
		RefreshToken: parsed.RefreshToken,
		TokenType:    parsed.TokenType,
		ExpiresAt:    expiresAt,
	}, nil
}
