package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type Config struct {
	Port, SupabaseURL, PublishableKey, SecretKey string
	AllowedOrigins                               map[string]bool
}

type App struct {
	cfg    Config
	client *http.Client
	hub    *Hub
}

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}
type Profile struct {
	ID        string    `json:"id"`
	Username  string    `json:"username"`
	AvatarURL *string   `json:"avatar_url"`
	Role      string    `json:"role"`
	Rating    int       `json:"rating"`
	Wins      int       `json:"wins"`
	Losses    int       `json:"losses"`
	Draws     int       `json:"draws"`
	CreatedAt time.Time `json:"created_at"`
}
type Game struct {
	ID          string          `json:"id"`
	RoomCode    string          `json:"room_code"`
	WhiteUserID string          `json:"white_user_id"`
	BlackUserID *string         `json:"black_user_id"`
	Status      string          `json:"status"`
	Result      *string         `json:"result"`
	FEN         string          `json:"fen"`
	CustomState json.RawMessage `json:"custom_state"`
	MoveHistory []string        `json:"move_history"`
	IsCustom    bool            `json:"is_custom"`
	AdminMode   bool            `json:"admin_mode"`
	DrawOfferBy *string         `json:"draw_offer_by"`
	TimeControl string          `json:"time_control"`
}
type Hub struct {
	mu    sync.RWMutex
	rooms map[string]map[*websocket.Conn]*sync.Mutex
}

func newHub() *Hub { return &Hub{rooms: make(map[string]map[*websocket.Conn]*sync.Mutex)} }
func (h *Hub) add(room string, c *websocket.Conn) *sync.Mutex {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[room] == nil {
		h.rooms[room] = map[*websocket.Conn]*sync.Mutex{}
	}
	writeMu := &sync.Mutex{}
	h.rooms[room][c] = writeMu
	return writeMu
}
func (h *Hub) remove(room string, c *websocket.Conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.rooms[room], c)
	if len(h.rooms[room]) == 0 {
		delete(h.rooms, room)
	}
}
func (h *Hub) count(room string) int { h.mu.RLock(); defer h.mu.RUnlock(); return len(h.rooms[room]) }
func (h *Hub) broadcast(room string, sender *websocket.Conn, payload []byte) {
	type peer struct {
		conn    *websocket.Conn
		writeMu *sync.Mutex
	}
	h.mu.RLock()
	peers := make([]peer, 0, len(h.rooms[room]))
	for c, writeMu := range h.rooms[room] {
		if c != sender {
			peers = append(peers, peer{c, writeMu})
		}
	}
	h.mu.RUnlock()
	for _, p := range peers {
		p.writeMu.Lock()
		p.conn.SetWriteDeadline(time.Now().Add(4 * time.Second))
		err := p.conn.WriteMessage(websocket.TextMessage, payload)
		p.writeMu.Unlock()
		if err != nil {
			h.remove(room, p.conn)
			p.conn.Close()
		}
	}
}

func main() {
	cfg := loadConfig()
	if cfg.SupabaseURL == "" || cfg.PublishableKey == "" || cfg.SecretKey == "" {
		log.Fatal("SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY are required")
	}
	app := &App{cfg: cfg, client: &http.Client{Timeout: 12 * time.Second}, hub: newHub()}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", app.health)
	mux.HandleFunc("/api/", app.api)
	server := &http.Server{Addr: ":" + cfg.Port, Handler: app.cors(mux), ReadHeaderTimeout: 8 * time.Second, IdleTimeout: 60 * time.Second}
	log.Printf("KnightArena API listening on :%s", cfg.Port)
	log.Fatal(server.ListenAndServe())
}

func loadConfig() Config {
	port := env("PORT", "8080")
	origins := map[string]bool{}
	for _, item := range strings.Split(env("ALLOWED_ORIGINS", "http://localhost:5173"), ",") {
		item = strings.TrimSpace(item)
		if item != "" {
			origins[item] = true
		}
	}
	return Config{Port: port, SupabaseURL: strings.TrimRight(os.Getenv("SUPABASE_URL"), "/"), PublishableKey: first(os.Getenv("SUPABASE_PUBLISHABLE_KEY"), os.Getenv("SUPABASE_ANON_KEY")), SecretKey: first(os.Getenv("SUPABASE_SECRET_KEY"), os.Getenv("SUPABASE_SERVICE_ROLE_KEY")), AllowedOrigins: origins}
}
func env(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}
func first(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
func (a *App) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && a.cfg.AllowedOrigins[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Credentials", "true")
		}
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, apikey")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
func (a *App) health(w http.ResponseWriter, _ *http.Request) {
	jsonOut(w, 200, map[string]any{"ok": true, "service": "knightarena-api"})
}
func jsonOut(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func fail(w http.ResponseWriter, status int, message string) {
	jsonOut(w, status, map[string]string{"error": message})
}
func readJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}
func bearer(r *http.Request) string {
	v := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(v), "bearer ") {
		return strings.TrimSpace(v[7:])
	}
	return ""
}

func (a *App) api(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if path == "ws" || strings.HasPrefix(path, "ws/") {
		a.websocketHandler(w, r, strings.TrimPrefix(path, "ws/"))
		return
	}
	if path == "leaderboard" && r.Method == http.MethodGet {
		a.leaderboard(w)
		return
	}
	user, err := a.authenticate(r)
	if err != nil {
		fail(w, http.StatusUnauthorized, "Sign in to continue")
		return
	}
	switch {
	case path == "me" && r.Method == http.MethodGet:
		a.me(w, r, user)
	case path == "history" && r.Method == http.MethodGet:
		a.history(w, user)
	case strings.HasPrefix(path, "profiles/") && r.Method == http.MethodGet:
		a.profile(w, strings.TrimPrefix(path, "profiles/"))
	case path == "challenges" && r.Method == http.MethodGet:
		a.listChallenges(w, user)
	case path == "challenges" && r.Method == http.MethodPost:
		a.createChallenge(w, r, user)
	case strings.HasPrefix(path, "challenges/") && r.Method == http.MethodPatch:
		a.respondChallenge(w, r, user, strings.TrimPrefix(path, "challenges/"))
	case path == "rooms" && r.Method == http.MethodPost:
		a.createRoom(w, r, user)
	case path == "rooms/join" && r.Method == http.MethodPost:
		a.joinRoom(w, r, user)
	case strings.HasPrefix(path, "rooms/") && r.Method == http.MethodGet:
		a.getRoom(w, user, strings.TrimPrefix(path, "rooms/"))
	case strings.HasPrefix(path, "games/") && strings.HasSuffix(path, "/finish") && r.Method == http.MethodPost:
		a.finishGame(w, r, user, strings.TrimSuffix(strings.TrimPrefix(path, "games/"), "/finish"))
	default:
		fail(w, http.StatusNotFound, "Route not found")
	}
}

func (a *App) authenticate(r *http.Request) (*User, error) {
	token := bearer(r)
	if token == "" {
		return nil, errors.New("missing token")
	}
	req, _ := http.NewRequest(http.MethodGet, a.cfg.SupabaseURL+"/auth/v1/user", nil)
	req.Header.Set("apikey", a.cfg.PublishableKey)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := a.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errors.New("invalid session")
	}
	var u User
	if err := json.NewDecoder(res.Body).Decode(&u); err != nil || u.ID == "" {
		return nil, errors.New("invalid user")
	}
	return &u, nil
}
func (a *App) admin(user *User) bool {
	var profiles []Profile
	if err := a.db(http.MethodGet, "/rest/v1/profiles?select=id,username,role,rating,wins,losses,draws,created_at&id=eq."+url.QueryEscape(user.ID), nil, &profiles, ""); err != nil || len(profiles) != 1 {
		return false
	}
	var settings []struct {
		AdminUserID *string `json:"admin_user_id"`
	}
	if err := a.db(http.MethodGet, "/rest/v1/platform_settings?select=admin_user_id&singleton=eq.true", nil, &settings, ""); err != nil || len(settings) != 1 || settings[0].AdminUserID == nil {
		return false
	}
	return *settings[0].AdminUserID == user.ID && profiles[0].Role == "admin" && strings.EqualFold(profiles[0].Username, "Subh308")
}
func (a *App) db(method, path string, body any, out any, prefer string) error {
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, a.cfg.SupabaseURL+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("apikey", a.cfg.SecretKey)
	req.Header.Set("Authorization", "Bearer "+a.cfg.SecretKey)
	req.Header.Set("Content-Type", "application/json")
	if prefer != "" {
		req.Header.Set("Prefer", prefer)
	}
	res, err := a.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("database request failed (%d): %s", res.StatusCode, string(data))
	}
	if out != nil && len(data) > 0 {
		return json.Unmarshal(data, out)
	}
	return nil
}
func (a *App) getProfileByID(id string) (*Profile, error) {
	var rows []Profile
	err := a.db(http.MethodGet, "/rest/v1/profiles?select=id,username,avatar_url,role,rating,wins,losses,draws,created_at&id=eq."+url.QueryEscape(id), nil, &rows, "")
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, errors.New("profile not found")
	}
	return &rows[0], nil
}
func (a *App) getProfileByName(name string) (*Profile, error) {
	if len(name) < 3 || len(name) > 20 {
		return nil, errors.New("invalid username")
	}
	for _, r := range name {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_') {
			return nil, errors.New("invalid username")
		}
	}
	var rows []Profile
	q := url.QueryEscape("ilike." + name)
	err := a.db(http.MethodGet, "/rest/v1/profiles?select=id,username,avatar_url,role,rating,wins,losses,draws,created_at&username="+q, nil, &rows, "")
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, errors.New("player not found")
	}
	return &rows[0], nil
}
func (a *App) me(w http.ResponseWriter, _ *http.Request, u *User) {
	p, err := a.getProfileByID(u.ID)
	if err != nil {
		fail(w, 500, "Could not load profile")
		return
	}
	jsonOut(w, 200, map[string]any{"user": u, "profile": p, "isAdmin": a.admin(u)})
}
func (a *App) leaderboard(w http.ResponseWriter) {
	var rows []Profile
	err := a.db(http.MethodGet, "/rest/v1/profiles?select=id,username,avatar_url,rating,wins,losses,draws,created_at&order=rating.desc,wins.desc&limit=100", nil, &rows, "")
	if err != nil {
		fail(w, 502, "Leaderboard unavailable")
		return
	}
	jsonOut(w, 200, rows)
}
func (a *App) history(w http.ResponseWriter, u *User) {
	filter := url.QueryEscape(fmt.Sprintf("(white_user_id.eq.%s,black_user_id.eq.%s)", u.ID, u.ID))
	path := "/rest/v1/games?select=id,room_code,white_user_id,black_user_id,status,result,is_custom,time_control,created_at,finished_at,white_profile:profiles!games_white_user_id_fkey(username),black_profile:profiles!games_black_user_id_fkey(username)&or=" + filter + "&order=created_at.desc&limit=25"
	var rows []map[string]any
	if err := a.db(http.MethodGet, path, nil, &rows, ""); err != nil {
		fail(w, 502, "Match history unavailable")
		return
	}
	jsonOut(w, 200, rows)
}
func (a *App) profile(w http.ResponseWriter, name string) {
	name, err := url.PathUnescape(name)
	if err != nil {
		fail(w, 400, "Invalid username")
		return
	}
	var p *Profile
	if len(name) == 36 && strings.Count(name, "-") == 4 {
		p, err = a.getProfileByID(name)
	} else {
		p, err = a.getProfileByName(name)
	}
	if err != nil {
		fail(w, 404, "Player not found")
		return
	}
	jsonOut(w, 200, p)
}

func randomCode(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return strings.ToUpper(hex.EncodeToString(b))[:n*2]
}
func normalizeTimeControl(value string) string {
	allowed := map[string]bool{"1+0": true, "3+0": true, "5+0": true, "10+0": true, "15+10": true}
	if allowed[value] {
		return value
	}
	return "10+0"
}
func (a *App) createChallenge(w http.ResponseWriter, r *http.Request, u *User) {
	var in struct {
		Username    string `json:"username"`
		TimeControl string `json:"timeControl"`
	}
	if readJSON(r, &in) != nil || len(in.Username) < 3 || len(in.Username) > 20 {
		fail(w, 400, "Enter a valid username")
		return
	}
	opponent, err := a.getProfileByName(in.Username)
	if err != nil || opponent.ID == u.ID {
		fail(w, 404, "Player not found or cannot challenge yourself")
		return
	}
	tc := in.TimeControl
	if tc == "" {
		tc = "10+0"
	}
	tc = normalizeTimeControl(tc)
	challenge := map[string]any{"from_user": u.ID, "to_user": opponent.ID, "room_code": randomCode(4), "time_control": tc, "status": "pending"}
	var rows []map[string]any
	if err := a.db(http.MethodPost, "/rest/v1/challenges", challenge, &rows, "return=representation"); err != nil {
		fail(w, 502, "Could not send challenge")
		return
	}
	jsonOut(w, 201, map[string]any{"challenge": firstRow(rows), "opponent": opponent, "timeControl": tc})
}
func validCustomState(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '[' {
		return false
	}
	type piece struct {
		Square string `json:"square"`
		Color  string `json:"color"`
		Type   string `json:"type"`
	}
	var pieces []piece
	if len(raw) == 0 || json.Unmarshal(raw, &pieces) != nil || len(pieces) > 64 {
		return false
	}
	seen := map[string]bool{}
	for _, p := range pieces {
		if len(p.Square) != 2 || !strings.Contains("abcdefgh", p.Square[:1]) || !strings.Contains("12345678", p.Square[1:]) {
			return false
		}
		if p.Color != "w" && p.Color != "b" {
			return false
		}
		if !strings.Contains("pnbrqk", p.Type) || len(p.Type) != 1 {
			return false
		}
		if seen[p.Square] {
			return false
		}
		seen[p.Square] = true
	}
	return true
}

func firstRow(rows []map[string]any) map[string]any {
	if len(rows) > 0 {
		return rows[0]
	}
	return map[string]any{}
}
func (a *App) listChallenges(w http.ResponseWriter, u *User) {
	filter := url.QueryEscape(fmt.Sprintf("(from_user.eq.%s,to_user.eq.%s)", u.ID, u.ID))
	path := "/rest/v1/challenges?select=id,from_user,to_user,room_code,time_control,status,created_at&or=" + filter + "&order=created_at.desc&limit=50"
	var rows []map[string]any
	if err := a.db(http.MethodGet, path, nil, &rows, ""); err != nil {
		fail(w, 502, "Could not load challenges")
		return
	}
	for _, row := range rows {
		if fromID, ok := row["from_user"].(string); ok {
			if p, err := a.getProfileByID(fromID); err == nil {
				row["from_username"] = p.Username
			}
		}
		if toID, ok := row["to_user"].(string); ok {
			if p, err := a.getProfileByID(toID); err == nil {
				row["to_username"] = p.Username
			}
		}
	}
	jsonOut(w, 200, rows)
}
func (a *App) respondChallenge(w http.ResponseWriter, r *http.Request, u *User, id string) {
	var in struct {
		Accept      bool   `json:"accept"`
		TimeControl string `json:"timeControl"`
	}
	if readJSON(r, &in) != nil {
		fail(w, 400, "Invalid request")
		return
	}
	var c []struct {
		ID          string `json:"id"`
		From        string `json:"from_user"`
		To          string `json:"to_user"`
		Room        string `json:"room_code"`
		Status      string `json:"status"`
		TimeControl string `json:"time_control"`
	}
	if err := a.db(http.MethodGet, "/rest/v1/challenges?select=id,from_user,to_user,room_code,time_control,status&id=eq."+url.QueryEscape(id), nil, &c, ""); err != nil || len(c) != 1 || c[0].To != u.ID || c[0].Status != "pending" {
		fail(w, 404, "Challenge not found")
		return
	}
	status := "rejected"
	if in.Accept {
		status = "accepted"
	}
	var updated []map[string]any
	err := a.db(http.MethodPatch, "/rest/v1/challenges?id=eq."+url.QueryEscape(id)+"&to_user=eq."+url.QueryEscape(u.ID)+"&status=eq.pending", map[string]any{"status": status, "responded_at": time.Now().UTC()}, &updated, "return=representation")
	if err != nil || len(updated) == 0 {
		fail(w, 502, "Could not update challenge")
		return
	}
	if !in.Accept {
		jsonOut(w, 200, map[string]any{"status": status})
		return
	}
	tc := in.TimeControl
	if tc == "" {
		tc = c[0].TimeControl
	}
	tc = normalizeTimeControl(tc)
	game := map[string]any{"room_code": c[0].Room, "white_user_id": c[0].From, "black_user_id": c[0].To, "status": "active", "time_control": tc, "started_at": time.Now().UTC()}
	var games []Game
	if err := a.db(http.MethodPost, "/rest/v1/games", game, &games, "return=representation"); err != nil || len(games) == 0 {
		fail(w, 502, "Challenge accepted but room creation failed")
		return
	}
	jsonOut(w, 201, map[string]any{"status": "accepted", "game": games[0]})
}
func (a *App) createRoom(w http.ResponseWriter, r *http.Request, u *User) {
	var in struct {
		TimeControl string `json:"timeControl"`
	}
	_ = readJSON(r, &in)
	in.TimeControl = normalizeTimeControl(in.TimeControl)
	data := map[string]any{"room_code": randomCode(4), "white_user_id": u.ID, "status": "waiting", "time_control": in.TimeControl}
	var games []Game
	if err := a.db(http.MethodPost, "/rest/v1/games", data, &games, "return=representation"); err != nil || len(games) == 0 {
		fail(w, 502, "Could not create room")
		return
	}
	jsonOut(w, 201, games[0])
}
func (a *App) joinRoom(w http.ResponseWriter, r *http.Request, u *User) {
	var in struct {
		Code string `json:"code"`
	}
	if readJSON(r, &in) != nil || strings.TrimSpace(in.Code) == "" {
		fail(w, 400, "Room code is required")
		return
	}
	var rows []Game
	err := a.db(http.MethodPost, "/rest/v1/rpc/join_game_room", map[string]any{"p_room_code": strings.ToUpper(strings.TrimSpace(in.Code)), "p_user_id": u.ID}, &rows, "")
	if err != nil || len(rows) != 1 {
		fail(w, 409, "Could not join room. It may be full or unavailable.")
		return
	}
	jsonOut(w, 200, rows[0])
}

func (a *App) getRoom(w http.ResponseWriter, u *User, code string) {
	var rows []Game
	err := a.db(http.MethodGet, "/rest/v1/games?select=id,room_code,white_user_id,black_user_id,status,fen,custom_state,move_history,is_custom,admin_mode,draw_offer_by,time_control&room_code=eq."+url.QueryEscape(strings.ToUpper(code)), nil, &rows, "")
	if err != nil || len(rows) != 1 {
		fail(w, 404, "Room not found")
		return
	}
	g := rows[0]
	if g.WhiteUserID != u.ID && (g.BlackUserID == nil || *g.BlackUserID != u.ID) {
		fail(w, 403, "You are not a player in this room")
		return
	}
	jsonOut(w, 200, g)
}
func (a *App) completeGameForUser(gameID, userID, result string) error {
	var rows []Game
	if err := a.db(http.MethodGet, "/rest/v1/games?select=id,white_user_id,black_user_id,status,result,is_custom,draw_offer_by&id=eq."+url.QueryEscape(gameID), nil, &rows, ""); err != nil {
		return err
	}
	if len(rows) != 1 {
		return errors.New("game not found")
	}
	g := rows[0]
	if g.BlackUserID == nil || userID != g.WhiteUserID && userID != *g.BlackUserID {
		return errors.New("not a player in this game")
	}
	if g.Status == "completed" && g.Result != nil && *g.Result == result {
		return nil // idempotent: REST and WebSocket completion can arrive together.
	}
	if g.Status != "active" {
		return errors.New("game is not active")
	}
	switch result {
	case "white_win":
		if userID != *g.BlackUserID {
			return errors.New("only the losing player can report this result")
		}
	case "black_win":
		if userID != g.WhiteUserID {
			return errors.New("only the losing player can report this result")
		}
	case "draw":
		if g.DrawOfferBy == nil || *g.DrawOfferBy == userID {
			return errors.New("a draw must be offered by the other player and accepted")
		}
	default:
		return errors.New("invalid result")
	}
	if g.IsCustom {
		patch := map[string]any{"status": "completed", "result": result, "finished_at": time.Now().UTC(), "draw_offer_by": nil, "admin_mode": false}
		var updated []map[string]any
		err := a.db(http.MethodPatch, "/rest/v1/games?id=eq."+url.QueryEscape(gameID)+"&status=eq.active", patch, &updated, "return=representation")
		if err != nil {
			return err
		}
		if len(updated) == 0 {
			return errors.New("game already finished")
		}
		return nil
	}
	var output map[string]any
	return a.db(http.MethodPost, "/rest/v1/rpc/finish_competitive_match", map[string]any{"p_game_id": gameID, "p_result": result}, &output, "")
}

func (a *App) finishGame(w http.ResponseWriter, r *http.Request, u *User, id string) {
	var in struct {
		Result string `json:"result"`
	}
	if readJSON(r, &in) != nil {
		fail(w, 400, "Invalid result")
		return
	}
	if err := a.completeGameForUser(id, u.ID, in.Result); err != nil {
		fail(w, 409, "Could not finish match: "+err.Error())
		return
	}
	jsonOut(w, 200, map[string]any{"ok": true, "result": in.Result})
}

var upgrader = websocket.Upgrader{ReadBufferSize: 1024, WriteBufferSize: 2048, HandshakeTimeout: 6 * time.Second, CheckOrigin: func(r *http.Request) bool { return true }}

func (a *App) websocketHandler(w http.ResponseWriter, r *http.Request, code string) {
	if r.Method != http.MethodGet || code == "" {
		fail(w, 404, "Not found")
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && !a.cfg.AllowedOrigins[origin] {
		fail(w, 403, "Origin not allowed")
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	conn.SetReadLimit(1 << 20)
	conn.SetReadDeadline(time.Now().Add(8 * time.Second))
	var auth struct {
		Type        string `json:"type"`
		AccessToken string `json:"accessToken"`
	}
	if err := conn.ReadJSON(&auth); err != nil || auth.Type != "auth" || auth.AccessToken == "" {
		_ = conn.WriteJSON(map[string]string{"type": "error", "message": "Authentication required"})
		return
	}
	req, _ := http.NewRequest(http.MethodGet, a.cfg.SupabaseURL+"/auth/v1/user", nil)
	req.Header.Set("apikey", a.cfg.PublishableKey)
	req.Header.Set("Authorization", "Bearer "+auth.AccessToken)
	res, err := a.client.Do(req)
	if err != nil || res.StatusCode != 200 {
		if res != nil {
			res.Body.Close()
		}
		_ = conn.WriteJSON(map[string]string{"type": "error", "message": "Session expired"})
		return
	}
	var user User
	err = json.NewDecoder(res.Body).Decode(&user)
	res.Body.Close()
	if err != nil || user.ID == "" {
		return
	}
	var games []Game
	err = a.db(http.MethodGet, "/rest/v1/games?select=id,room_code,white_user_id,black_user_id,fen,custom_state,move_history,is_custom,admin_mode,draw_offer_by,status&room_code=eq."+url.QueryEscape(strings.ToUpper(code)), nil, &games, "")
	if err != nil || len(games) != 1 {
		_ = conn.WriteJSON(map[string]string{"type": "error", "message": "Room not found"})
		return
	}
	game := games[0]
	if game.WhiteUserID != user.ID && (game.BlackUserID == nil || *game.BlackUserID != user.ID) {
		_ = conn.WriteJSON(map[string]string{"type": "error", "message": "Not a room member"})
		return
	}
	onlineBefore := a.hub.count(game.RoomCode)
	writeMu := a.hub.add(game.RoomCode, conn)
	writeJSON := func(value any) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		return conn.WriteJSON(value)
	}
	defer func() {
		a.hub.remove(game.RoomCode, conn)
		payload, _ := json.Marshal(map[string]any{"type": "presence", "userId": user.ID, "online": false})
		a.hub.broadcast(game.RoomCode, conn, payload)
	}()
	presence, _ := json.Marshal(map[string]any{"type": "presence", "userId": user.ID, "online": true})
	a.hub.broadcast(game.RoomCode, conn, presence)
	_ = writeJSON(map[string]any{"type": "ready", "fen": game.FEN, "customState": game.CustomState, "history": game.MoveHistory, "opponentOnline": onlineBefore > 0, "isCustom": game.IsCustom, "adminMode": game.AdminMode})
	conn.SetReadDeadline(time.Time{})
	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			break
		}
		var msg map[string]json.RawMessage
		if json.Unmarshal(raw, &msg) != nil {
			continue
		}
		var typ string
		_ = json.Unmarshal(msg["type"], &typ)
		if typ == "ping" {
			_ = writeJSON(map[string]string{"type": "pong"})
			continue
		}
		if typ == "admin_mode" {
			if !a.admin(&user) {
				_ = writeJSON(map[string]string{"type": "error", "message": "Administrator permission required"})
				continue
			}
			var enabled bool
			if json.Unmarshal(msg["enabled"], &enabled) != nil {
				continue
			}
			patch := map[string]any{"admin_mode": enabled}
			if enabled {
				patch["is_custom"] = true
			}
			var updated []map[string]any
			err := a.db(http.MethodPatch, "/rest/v1/games?id=eq."+url.QueryEscape(game.ID)+"&status=eq.active", patch, &updated, "return=representation")
			if err != nil || len(updated) == 0 {
				_ = writeJSON(map[string]string{"type": "error", "message": "Admin mode is unavailable after the game ends"})
				continue
			}
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
		if typ == "custom" {
			if !a.admin(&user) {
				_ = writeJSON(map[string]string{"type": "error", "message": "Administrator permission required"})
				continue
			}
			var modeState []struct {
				AdminMode bool   `json:"admin_mode"`
				Status    string `json:"status"`
			}
			if err := a.db(http.MethodGet, "/rest/v1/games?select=admin_mode,status&id=eq."+url.QueryEscape(game.ID), nil, &modeState, ""); err != nil || len(modeState) != 1 || !modeState[0].AdminMode || modeState[0].Status != "active" {
				_ = writeJSON(map[string]string{"type": "error", "message": "Turn Admin Mode on before editing this board"})
				continue
			}
			state := msg["pieces"]
			if !validCustomState(state) {
				_ = writeJSON(map[string]string{"type": "error", "message": "Invalid custom board"})
				continue
			}
			patch := map[string]any{"is_custom": true, "custom_state": json.RawMessage(state)}
			var customFEN string
			_ = json.Unmarshal(msg["fen"], &customFEN)
			if len(customFEN) >= 20 && len(customFEN) <= 128 {
				patch["fen"] = customFEN
			}
			var updated []map[string]any
			err := a.db(http.MethodPatch, "/rest/v1/games?id=eq."+url.QueryEscape(game.ID)+"&status=eq.active", patch, &updated, "return=representation")
			if err != nil || len(updated) == 0 {
				_ = writeJSON(map[string]string{"type": "error", "message": "Move was not accepted; the game may have ended"})
				continue
			}
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
		if typ == "move" {
			var fen, uci string
			_ = json.Unmarshal(msg["fen"], &fen)
			_ = json.Unmarshal(msg["uci"], &uci)
			fields := strings.Fields(fen)
			if len(fen) < 20 || len(fen) > 128 || len(fields) < 2 || (fields[1] != "w" && fields[1] != "b") {
				continue
			}
			if len(uci) < 4 || len(uci) > 5 {
				continue
			}
			var current []struct {
				FEN       string `json:"fen"`
				IsCustom  bool   `json:"is_custom"`
				AdminMode bool   `json:"admin_mode"`
				Status    string `json:"status"`
			}
			if err := a.db(http.MethodGet, "/rest/v1/games?select=fen,is_custom,admin_mode,status&id=eq."+url.QueryEscape(game.ID), nil, &current, ""); err != nil || len(current) != 1 || current[0].Status != "active" {
				continue
			}
			if !(current[0].AdminMode && a.admin(&user)) {
				side := "w"
				if game.WhiteUserID != user.ID {
					side = "b"
				}
				currentFields := strings.Fields(current[0].FEN)
				if len(currentFields) < 2 || currentFields[1] != side || fields[1] == side {
					_ = writeJSON(map[string]string{"type": "error", "message": "It is not your turn"})
					continue
				}
			}
			patch := map[string]any{"fen": fen}
			if len(msg["history"]) > 0 && len(msg["history"]) < 16*1024 {
				var moves []string
				if json.Unmarshal(msg["history"], &moves) == nil && len(moves) <= 400 {
					patch["move_history"] = moves
				}
			}
			var updated []map[string]any
			err := a.db(http.MethodPatch, "/rest/v1/games?id=eq."+url.QueryEscape(game.ID)+"&status=eq.active", patch, &updated, "return=representation")
			if err != nil || len(updated) == 0 {
				_ = writeJSON(map[string]string{"type": "error", "message": "Move was not accepted; the game may have ended"})
				continue
			}
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
		if typ == "draw_offer" {
			_ = a.db(http.MethodPatch, "/rest/v1/games?id=eq."+url.QueryEscape(game.ID)+"&status=eq.active", map[string]any{"draw_offer_by": user.ID}, nil, "")
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
		if typ == "draw_decline" {
			_ = a.db(http.MethodPatch, "/rest/v1/games?id=eq."+url.QueryEscape(game.ID)+"&draw_offer_by=neq."+url.QueryEscape(user.ID), map[string]any{"draw_offer_by": nil}, nil, "")
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
		if typ == "resign" {
			result := "white_win"
			if user.ID == game.WhiteUserID {
				result = "black_win"
			}
			if err := a.completeGameForUser(game.ID, user.ID, result); err != nil {
				_ = writeJSON(map[string]string{"type": "error", "message": "Could not resign this game"})
				continue
			}
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
		if typ == "draw_accept" {
			if err := a.completeGameForUser(game.ID, user.ID, "draw"); err != nil {
				_ = writeJSON(map[string]string{"type": "error", "message": "No valid opponent draw offer to accept"})
				continue
			}
			a.hub.broadcast(game.RoomCode, conn, raw)
			continue
		}
	}
}
