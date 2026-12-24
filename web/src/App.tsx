import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  Activity, ArrowDownUp, ArrowLeft, ArrowRight, Bell, BookOpen, Bot, Check, ChevronDown,
  CircleHelp, Clock3, Crown, Flag, Gamepad2, Globe2, Hash, History, LogIn, LogOut,
  Menu, Monitor, Moon, MoreHorizontal, Plus, RefreshCw, Search, Send, Settings,
  Shield, ShieldCheck, Sparkles, Swords, Trophy, User, Users, X,
} from 'lucide-react';
import { api, websocketURL } from './lib/api';
import { configured, supabase } from './lib/supabase';
import { Board, fenFromPieces, piecesFromFen, type Piece } from './components/Board';
import { StockfishClient, type Difficulty } from './lib/stockfish';

const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
type Page = 'home' | 'play' | 'bots' | 'leaderboard' | 'profile' | 'settings';
type Profile = { id: string; username: string; avatar_url?: string | null; role?: string; rating: number; wins: number; losses: number; draws: number; created_at: string };
type Challenge = { id: string; from_user: string; to_user: string; room_code: string; status: string; created_at: string; time_control?: string; from_username?: string; to_username?: string };
type GameRoom = { id: string; room_code: string; white_user_id: string; black_user_id: string | null; status: string; fen: string; custom_state: Piece[] | null; is_custom: boolean; time_control: string; move_history?: string[] };

function cx(...items: (string | false | null | undefined)[]) { return items.filter(Boolean).join(' '); }
function initials(name?: string) { return (name || 'P').slice(0, 2).toUpperCase(); }
function shortId(id: string) { return id.slice(0, 8); }
function isChessSquare(value: string): value is Square { return /^[a-h][1-8]$/.test(value); }

export default function App() {
  const [page, setPage] = useState<Page>('home');
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [showAuth, setShowAuth] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('ka-theme') as 'dark' | 'light') || 'dark');
  const [toast, setToast] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('ka-theme', theme);
  }, [theme]);
  useEffect(() => {
    if (!supabase) { setAuthLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    let active = true;
    if (!session) { setProfile(null); setIsAdmin(false); return; }
    api<{ profile: Profile; isAdmin: boolean }>('me').then((res) => {
      if (active) { setProfile(res.profile); setIsAdmin(res.isAdmin); }
    }).catch((err) => { if (active) notify(err.message); });
    return () => { active = false; };
  }, [session, refreshKey]);
  useEffect(() => { setAuthLoading(false); }, [session]);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3600);
  }, []);
  const signOut = async () => { await supabase?.auth.signOut(); setPage('home'); notify('Signed out'); };
  const navigate = (next: Page) => { setPage(next); setMobileMenu(false); };

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => navigate('home')} aria-label="KnightArena home">
          <span className="brand-mark"><Crown size={22} fill="currentColor" /></span>
          <span>Knight<span className="brand-accent">Arena</span></span>
        </button>
        <nav className={cx('main-nav', mobileMenu && 'nav-open')}>
          <NavButton active={page === 'play'} onClick={() => navigate('play')} icon={<Swords size={17} />}>Play</NavButton>
          <NavButton active={page === 'bots'} onClick={() => navigate('bots')} icon={<Bot size={17} />}>Play Bots</NavButton>
          <NavButton active={page === 'leaderboard'} onClick={() => navigate('leaderboard')} icon={<Trophy size={17} />}>Leaderboard</NavButton>
          <NavButton active={page === 'profile'} onClick={() => navigate('profile')} icon={<User size={17} />}>Profile</NavButton>
        </nav>
        <div className="top-actions">
          <button className="icon-button theme-button" title="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Moon size={18} /> : <Monitor size={18} />}</button>
          {session ? (
            <div className="user-menu">
              <button className="profile-chip" onClick={() => navigate('profile')}>
                <span className="avatar">{initials(profile?.username || session.user?.email)}</span>
                <span className="user-chip-name">{profile?.username || 'Player'}</span>
                {isAdmin && <ShieldCheck size={14} className="admin-mini" />}
              </button>
              <button className="icon-button" title="Sign out" onClick={signOut}><LogOut size={17} /></button>
            </div>
          ) : <button className="btn btn-primary btn-small" onClick={() => setShowAuth(true)}><LogIn size={16} /> Sign in</button>}
          <button className="icon-button mobile-menu-btn" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Toggle menu">{mobileMenu ? <X /> : <Menu />}</button>
        </div>
      </header>

      {!configured && <div className="setup-banner"><CircleHelp size={17} /> Add your Supabase URL and publishable key to <code>web/.env</code>, then configure the Go API to enable accounts and online play.</div>}

      <main className="main-content">
        {page === 'home' && <HomePage onNavigate={navigate} profile={profile} onSignIn={() => setShowAuth(true)} />}
        {page === 'play' && <PlayPage profile={profile} isAdmin={isAdmin} session={session} notify={notify} onSignIn={() => setShowAuth(true)} refreshProfile={() => setRefreshKey((x) => x + 1)} />}
        {page === 'bots' && <BotsPage profile={profile} notify={notify} />}
        {page === 'leaderboard' && <LeaderboardPage />}
        {page === 'profile' && <ProfilePage profile={profile} session={session} onSignIn={() => setShowAuth(true)} />}
        {page === 'settings' && <SettingsPage theme={theme} setTheme={setTheme} notify={notify} />}
      </main>
      <footer className="footer"><span>♞ KnightArena</span><span>Play fair. Think ahead.</span><button onClick={() => navigate('settings')}><Settings size={14} /> Settings</button></footer>
      {toast && <div className="toast"><Check size={16} /> {toast}</div>}
      {showAuth && <AuthModal onClose={() => setShowAuth(false)} onDone={() => { setShowAuth(false); setRefreshKey((x) => x + 1); notify('You are signed in'); }} />}
    </div>
  );
}

function NavButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return <button className={cx('nav-button', active && 'active')} onClick={onClick}>{icon}<span>{children}</span></button>;
}

function HomePage({ onNavigate, profile, onSignIn }: { onNavigate: (p: Page) => void; profile: Profile | null; onSignIn: () => void }) {
  return <div className="home-page">
    <section className="hero">
      <div className="hero-copy">
        <div className="eyebrow"><span className="eyebrow-dot" /> YOUR NEXT MOVE STARTS HERE</div>
        <h1>Make every<br /><span>move count.</span></h1>
        <p>Play chess with friends, sharpen your strategy against the computer, and climb the rankings one smart move at a time.</p>
        <div className="hero-buttons"><button className="btn btn-primary btn-large" onClick={() => onNavigate('play')}><Swords size={18} /> Play online <ArrowRight size={17} /></button><button className="btn btn-secondary btn-large" onClick={() => onNavigate('bots')}><Bot size={18} /> Play a bot</button></div>
        <div className="hero-stats"><div><strong>♟</strong><span>Classic chess</span></div><div><strong><Users size={19} /></strong><span>Play with friends</span></div><div><strong><Trophy size={19} /></strong><span>Climb the ranks</span></div></div>
        {!profile && <button className="hero-signup" onClick={onSignIn}>Create your free account <ArrowRight size={15} /></button>}
      </div>
      <div className="hero-art" aria-label="Chessboard illustration">
        <div className="art-glow" />
        <div className="art-board">
          {['♜','♞','♝','♛','♚','♝','♞','♜','♟','♟','♟','♟','♟','♟','♟','♟','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','','♙','♙','♙','♙','♙','♙','♙','♙','♖','♘','♗','♕','♔','♗','♘','♖'].map((piece, i) => <div key={i} className={cx('art-square', (Math.floor(i / 8) + i % 8) % 2 === 0 ? 'art-light' : 'art-dark')}>{piece && <span className={i < 16 ? 'art-black' : 'art-white'}>{piece}</span>}</div>)}
        </div>
        <div className="art-label"><span className="pulse-dot" /> LIVE MATCH</div>
        <div className="art-floating"><span>♔</span><div><strong>Play your way</strong><small>Every game is a new story</small></div></div>
      </div>
    </section>
    <section className="feature-grid">
      <FeatureCard icon={<Globe2 />} title="Play online" text="Challenge friends or find a room to play a live match." action="Start a game" onClick={() => onNavigate('play')} />
      <FeatureCard icon={<Bot />} title="Train with bots" text="Practice offline with four adjustable Stockfish levels." action="Choose a bot" onClick={() => onNavigate('bots')} />
      <FeatureCard icon={<Trophy />} title="Earn your rank" text="Track your wins, rating, and place on the leaderboard." action="View rankings" onClick={() => onNavigate('leaderboard')} />
    </section>
    <section className="quote-strip"><Sparkles size={18} /><span>Think clearly. Play boldly. Learn from every game.</span><span className="quote-mark">♞</span></section>
  </div>;
}
function FeatureCard({ icon, title, text, action, onClick }: { icon: React.ReactNode; title: string; text: string; action: string; onClick: () => void }) {
  return <button className="feature-card" onClick={onClick}><span className="feature-icon">{icon}</span><strong>{title}</strong><p>{text}</p><span className="feature-action">{action} <ArrowRight size={15} /></span></button>;
}

function AuthModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (!supabase) { setError('Supabase is not configured yet.'); return; }
    if (mode === 'signup' && (!/^[A-Za-z0-9_]{3,20}$/.test(username) || username.toLowerCase() === 'subh308')) { setError('Choose a username with 3–20 letters, numbers, or underscores.'); return; }
    if (password.length < 8) { setError('Use a password with at least 8 characters.'); return; }
    setBusy(true);
    try {
      if (mode === 'signup') {
        const { data: signUpData, error: authError } = await supabase.auth.signUp({ email, password, options: { data: { username } } });
        if (authError) throw authError;
        if (signUpData.session) { onDone(); return; }
        setError('Account created. Check your email to confirm your account, then sign in.');
        setMode('login');
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        onDone();
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Authentication failed'); }
    finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="auth-modal">
    <button className="modal-close" onClick={onClose}><X size={19} /></button><div className="auth-brand"><span className="brand-mark"><Crown size={21} fill="currentColor" /></span><strong>KnightArena</strong></div>
    <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2><p className="muted">{mode === 'login' ? 'Sign in and get back to the board.' : 'Create your player profile and start playing.'}</p>
    <div className="auth-tabs"><button className={mode === 'login' ? 'selected' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign in</button><button className={mode === 'signup' ? 'selected' : ''} onClick={() => { setMode('signup'); setError(''); }}>Sign up</button></div>
    <form onSubmit={submit} className="auth-form">
      {mode === 'signup' && <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Your chess name" autoComplete="username" maxLength={20} required /></label>}
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} required /></label>
      {error && <div className={error.startsWith('Account created') ? 'inline-success' : 'inline-error'}>{error}</div>}
      <button className="btn btn-primary btn-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
    </form>
    <small className="auth-foot">By continuing, you agree to play respectfully and keep your account secure.</small>
  </div></div>;
}

function PlayPage({ profile, isAdmin, session, notify, onSignIn, refreshProfile }: { profile: Profile | null; isAdmin: boolean; session: any; notify: (s: string) => void; onSignIn: () => void; refreshProfile: () => void }) {
  const [mode, setMode] = useState<'local' | 'online'>('online');
  const [room, setRoom] = useState<GameRoom | null>(null);
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [username, setUsername] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [timeControl, setTimeControl] = useState('10+0');
  const [busy, setBusy] = useState(false);
  const [showRoom, setShowRoom] = useState(false);
  const loadChallenges = async () => { try { setChallenges(await api<Challenge[]>('challenges')); } catch { /* sign-in required or API offline */ } };
  useEffect(() => { if (session) loadChallenges(); }, [session]);
  const createRoom = async () => { setBusy(true); try { const created = await api<GameRoom>('rooms', { method: 'POST', body: JSON.stringify({ timeControl }) }); setRoom(created); setShowRoom(false); } catch (e) { notify((e as Error).message); } finally { setBusy(false); } };
  const joinRoom = async (code = roomCode) => { setBusy(true); try { const joined = await api<GameRoom>('rooms/join', { method: 'POST', body: JSON.stringify({ code }) }); setRoom(joined); setShowRoom(false); } catch (e) { notify((e as Error).message); } finally { setBusy(false); } };
  const challenge = async () => { if (!username.trim()) return; setBusy(true); try { const result = await api<{ challenge: Challenge; opponent: Profile }>('challenges', { method: 'POST', body: JSON.stringify({ username, timeControl }) }); notify(`Challenge sent to ${result.opponent.username}`); setUsername(''); loadChallenges(); } catch (e) { notify((e as Error).message); } finally { setBusy(false); } };
  const answerChallenge = async (c: Challenge, accept: boolean) => { try { const result = await api<{ game?: GameRoom }>(`challenges/${c.id}`, { method: 'PATCH', body: JSON.stringify({ accept, timeControl }) }); if (result.game) setRoom(result.game); loadChallenges(); notify(accept ? 'Challenge accepted' : 'Challenge declined'); } catch (e) { notify((e as Error).message); } };

  if (room) return <GameRoomView key={room.id} room={room} profile={profile} isAdmin={isAdmin} session={session} onExit={() => { setRoom(null); loadChallenges(); refreshProfile(); }} notify={notify} />;
  return <div className="page-wrap">
    <div className="page-heading"><div><div className="eyebrow">THE BOARD IS YOURS</div><h1>Play chess</h1><p>Make a move, challenge a friend, or open a private room.</p></div><div className="online-status"><span className="pulse-dot" /> ONLINE PLAY</div></div>
    <div className="segmented"><button className={mode === 'online' ? 'active' : ''} onClick={() => setMode('online')}><Globe2 size={16} /> Online</button><button className={mode === 'local' ? 'active' : ''} onClick={() => setMode('local')}><Users size={16} /> Local pass & play</button></div>
    {mode === 'local' ? <LocalGame isAdmin={isAdmin} notify={notify} /> : !session ? <div className="signin-card"><div className="signin-icon"><Users size={25} /></div><h2>Sign in to play online</h2><p>Create an account to challenge friends, save your match history, and join private rooms.</p><button className="btn btn-primary" onClick={onSignIn}><LogIn size={17} /> Sign in or sign up</button></div> : <div className="online-grid">
      <section className="panel online-action-panel"><div className="panel-title"><div className="panel-icon"><Swords size={18} /></div><div><h2>Challenge a player</h2><p>Send a match invitation by username.</p></div></div><div className="challenge-form"><label>Player username<div className="input-with-icon"><Search size={17} /><input value={username} onChange={(e) => setUsername(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && challenge()} placeholder="Enter username" maxLength={20} /></div></label><label>Time control<select value={timeControl} onChange={(e) => setTimeControl(e.target.value)}><option value="1+0">1 min · Bullet</option><option value="3+0">3 min · Blitz</option><option value="5+0">5 min · Blitz</option><option value="10+0">10 min · Rapid</option><option value="15+10">15 + 10 · Rapid</option></select></label><button className="btn btn-primary btn-full" disabled={busy || !username.trim()} onClick={challenge}><Send size={16} /> Send challenge</button></div>
        <div className="panel-divider" /><div className="panel-title compact"><div className="panel-icon purple"><Hash size={18} /></div><div><h2>Private room</h2><p>Create a room or join with a code.</p></div></div><div className="room-actions"><button className="btn btn-secondary" disabled={busy} onClick={createRoom}><Plus size={16} /> Create room</button><button className="btn btn-quiet" onClick={() => setShowRoom(!showRoom)}><ArrowRight size={16} /> Join by code</button></div>
        {showRoom && <div className="join-room-form"><input value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} placeholder="ROOM CODE" maxLength={8} /><button className="btn btn-primary" disabled={busy || !roomCode.trim()} onClick={() => joinRoom()}>Join room</button></div>}
      </section>
      <section className="panel challenge-list"><div className="panel-heading-row"><div><h2><Bell size={17} /> Challenges</h2><p>Invitations sent to you and by you.</p></div><button className="icon-button" onClick={loadChallenges}><RefreshCw size={16} /></button></div>{challenges.length === 0 ? <div className="empty-state"><div className="empty-icon"><Clock3 size={22} /></div><strong>No active challenges</strong><span>When someone challenges you, it will show up here.</span></div> : <div className="challenge-items">{challenges.map((c) => <div className="challenge-row" key={c.id}><span className="avatar small-avatar">♟</span><div className="challenge-info"><strong>{c.from_user === profile?.id ? `To ${c.to_username || shortId(c.to_user)}` : `From ${c.from_username || shortId(c.from_user)}`}</strong><small>{c.status} · room {c.room_code}</small></div>{c.to_user === profile?.id && c.status === 'pending' ? <div className="challenge-controls"><button className="icon-button accept" title="Accept" onClick={() => answerChallenge(c, true)}><Check size={17} /></button><button className="icon-button reject" title="Reject" onClick={() => answerChallenge(c, false)}><X size={17} /></button></div> : <span className="status-pill">{c.status}</span>}</div>)}</div>}</section>
    </div>}
  </div>;
}

function LocalGame({ isAdmin, notify }: { isAdmin: boolean; notify: (s: string) => void }) {
  const [timeControl, setTimeControl] = useState('10+0');
  return <><div className="local-game-toolbar"><label>Time control <select value={timeControl} onChange={(e) => setTimeControl(e.target.value)}><option value="1+0">1 min · Bullet</option><option value="3+0">3 min · Blitz</option><option value="5+0">5 min · Blitz</option><option value="10+0">10 min · Rapid</option><option value="15+10">15 + 10 · Rapid</option></select></label></div><ChessGame key={timeControl} isAdmin={isAdmin} notify={notify} initialTimeControl={timeControl} /></>;
}

function GameRoomView({ room, profile, isAdmin, session, onExit, notify }: { room: GameRoom; profile: Profile | null; isAdmin: boolean; session: any; onExit: () => void; notify: (s: string) => void }) {
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [opponentName, setOpponentName] = useState('Opponent');
  const [opponentProfile, setOpponentProfile] = useState<Profile | null>(null);
  const [remoteInitial, setRemoteInitial] = useState<{ fen?: string; pieces?: Piece[]; custom?: boolean; adminMode?: boolean; history?: string[]; san?: string; resigned?: boolean; draw?: boolean } | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const sendRef = useRef<(payload: unknown) => void>(() => {});
  const myColor = room.white_user_id === profile?.id ? 'White' : 'Black';
  useEffect(() => {
    let disposed = false; let reconnectTimer = 0; let attempts = 0; let socket: WebSocket | null = null;
    const connect = async () => {
      const { data } = await supabase!.auth.getSession();
      if (!data.session || disposed) return;
      socket = new WebSocket(websocketURL(room.room_code)); socketRef.current = socket; setConnection('connecting');
      let heartbeat = 0;
      socket.onopen = () => { socket?.send(JSON.stringify({ type: 'auth', accessToken: data.session!.access_token })); heartbeat = window.setInterval(() => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' })); }, 25000); };
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === 'ready') { setConnection('connected'); setRemoteInitial({ fen: message.fen, pieces: message.customState, custom: message.isCustom, adminMode: message.adminMode, history: message.history || [] }); if (message.opponentOnline) setOpponentName('Opponent · online'); attempts = 0; }
        else if (message.type === 'error') notify(message.message || 'Online room error');
        else if (message.type === 'move') setRemoteInitial({ fen: message.fen, history: message.history || [], san: message.san });
        else if (message.type === 'admin_mode') setRemoteInitial((prev) => ({ ...(prev || {}), custom: Boolean(message.enabled), adminMode: Boolean(message.enabled) }));
        else if (message.type === 'custom') setRemoteInitial({ pieces: message.pieces, fen: message.fen, custom: true });
        else if (message.type === 'presence' && message.userId !== profile?.id) { if (message.online) api<Profile>(`profiles/${message.userId}`).then((p) => { setOpponentProfile(p); setOpponentName(`${p.username} · online`); }).catch(() => setOpponentName('Opponent · online')); else setOpponentName('Opponent · offline'); }
        else if (message.type === 'resign') { notify('Your opponent resigned'); setRemoteInitial((prev) => ({ ...(prev || {}), resigned: true }));  }
        else if (message.type === 'draw_offer') { const accepted = window.confirm('Your opponent offers a draw. Accept?'); if (accepted) { socket?.send(JSON.stringify({ type: 'draw_accept' })); api(`games/${room.id}/finish`, { method: 'POST', body: JSON.stringify({ result: 'draw' }) }).catch(() => {}); setRemoteInitial((prev) => ({ ...(prev || {}), draw: true })); notify('Draw agreed'); } else { socket?.send(JSON.stringify({ type: 'draw_decline' })); notify('Draw declined'); } }
        else if (message.type === 'draw_accept') { setRemoteInitial((prev) => ({ ...(prev || {}), draw: true })); api(`games/${room.id}/finish`, { method: 'POST', body: JSON.stringify({ result: 'draw' }) }).catch(() => {}); notify('Draw agreed'); }
        else if (message.type === 'draw_decline') notify('Your draw offer was declined');
      };
      socket.onclose = () => { window.clearInterval(heartbeat); if (!disposed) { setConnection('disconnected'); attempts++; reconnectTimer = window.setTimeout(connect, Math.min(9000, 900 * attempts)); } };
      socket.onerror = () => setConnection('disconnected');
    };
    connect();
    sendRef.current = (payload) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload)); };
    return () => { disposed = true; window.clearTimeout(reconnectTimer); socket?.close(); socketRef.current = null; }; 
  }, [room.room_code, notify, profile?.id]);
  useEffect(() => {
    const opponent = room.white_user_id === profile?.id ? room.black_user_id : room.white_user_id;
    if (!opponent) { setOpponentName('Waiting for opponent'); setOpponentProfile(null); return; }
    api<Profile>(`profiles/${opponent}`).then((p) => { setOpponentProfile(p); setOpponentName(p.username); }).catch(() => setOpponentName('Opponent'));
  }, [room, profile?.id]);
  const offerRematch = async () => { if (!opponentProfile) return; try { await api('challenges', { method: 'POST', body: JSON.stringify({ username: opponentProfile.username, timeControl: room.time_control }) }); notify(`Rematch invitation sent to ${opponentProfile.username}`); } catch (e) { notify((e as Error).message); } };
  return <div className="page-wrap"><div className="room-topline"><button className="back-link" onClick={onExit}><ArrowLeft size={16} /> Back to online play</button><div className="room-right-actions">{opponentProfile && <button className="btn btn-secondary btn-small" onClick={offerRematch}><RefreshCw size={14} /> Invite rematch</button>}<span className={cx('connection-pill', connection)}><span /> {connection === 'connected' ? 'Connected' : connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span></div></div><div className="game-layout"><ChessGame key={room.id} isAdmin={isAdmin} notify={notify} multiplayer={{ room, myColor, opponentName, send: (p) => sendRef.current(p), incoming: remoteInitial, sendResign: () => sendRef.current({ type: 'resign' }) }} /></div></div>;
}

function ChessGame({ isAdmin, notify, multiplayer, enableBot = false, initialDifficulty = 'Medium', initialTimeControl = '10+0' }: { isAdmin: boolean; notify: (s: string) => void; enableBot?: boolean; initialDifficulty?: Difficulty; initialTimeControl?: string; multiplayer?: { room: GameRoom; myColor: string; opponentName: string; send: (p: unknown) => void; incoming: { fen?: string; pieces?: Piece[]; custom?: boolean; adminMode?: boolean; history?: string[]; san?: string; resigned?: boolean; draw?: boolean } | null; sendResign: () => void } }) {
  const [fen, setFen] = useState(multiplayer?.room.fen || INITIAL_FEN);
  const [history, setHistory] = useState<string[]>(multiplayer?.room.move_history || []);
  const [selected, setSelected] = useState<string | null>(null);
  const [legal, setLegal] = useState<string[]>([]);
  const [adminMode, setAdminMode] = useState(false);
  const [customUsed, setCustomUsed] = useState(multiplayer?.room.is_custom || false);
  const [customPieces, setCustomPieces] = useState<Piece[]>(multiplayer?.room.custom_state?.length ? multiplayer.room.custom_state : piecesFromFen(multiplayer?.room.fen || INITIAL_FEN));
  const [tool, setTool] = useState<'move' | 'summon' | 'remove' | 'recolor'>('move');
  const [summonType, setSummonType] = useState<Piece['type']>('q');
  const [summonColor, setSummonColor] = useState<'w' | 'b'>('w');
  const [pieceColor, setPieceColor] = useState<'w' | 'b'>('w');
  const [difficulty, setDifficulty] = useState<Difficulty>(initialDifficulty);
  const [botEnabled, setBotEnabled] = useState(enableBot);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const baseSeconds = Math.max(60, Number((multiplayer?.room.time_control || initialTimeControl).split('+')[0]) * 60 || 600);
  const incrementSeconds = Number((multiplayer?.room.time_control || initialTimeControl).split('+')[1] || 0) || 0;
  const [clocks, setClocks] = useState<[number, number]>([baseSeconds, baseSeconds]);
  const [clockRunning, setClockRunning] = useState(true);
  const [matchEnded, setMatchEnded] = useState(multiplayer?.room.status === 'completed');
  const stockfishRef = useRef<StockfishClient | null>(null);
  const isRoom = Boolean(multiplayer);
  const isCustomGame = customUsed || Boolean(multiplayer?.incoming?.custom);
  const chess = useMemo(() => { try { return new Chess(fen); } catch { return new Chess(); } }, [fen]);
  const pieces = isCustomGame ? customPieces : piecesFromFen(fen);
  const positionValid = useMemo(() => { try { new Chess(fen); return true; } catch { return false; } }, [fen]);
  const playerIsWhite = !multiplayer || multiplayer.myColor === 'White';
  const canMove = !matchEnded && positionValid && (!multiplayer || chess.turn() === (playerIsWhite ? 'w' : 'b') || (adminMode && isAdmin));

  useEffect(() => {
    if (multiplayer?.room.custom_state?.length) setCustomPieces(multiplayer.room.custom_state);
  }, [multiplayer?.room.id]);
  useEffect(() => {
    const incoming = multiplayer?.incoming;
    if (!incoming) return;
    if (incoming.fen) {
      setFen(incoming.fen); setLastMove(null); if (incoming.history) setHistory(incoming.history); else if (incoming.san) setHistory((h) => [...h, incoming.san!]);
      if (multiplayer?.room.id && !customUsed) {
        try {
          const remote = new Chess(incoming.fen);
          if (remote.isCheckmate()) {
            setClockRunning(false); setMatchEnded(true);
            const losingColor = remote.turn() === 'w' ? 'White' : 'Black';
            if (multiplayer.myColor === losingColor) {
              const result = remote.turn() === 'w' ? 'black_win' : 'white_win';
              api(`games/${multiplayer.room.id}/finish`, { method: 'POST', body: JSON.stringify({ result }) }).catch(() => {});
            }
          } else if (remote.isDraw()) {
            // The client can display a rules-based draw, but only an agreed draw
            // is currently eligible for server-side match completion/rating updates.
            setClockRunning(false); setMatchEnded(true);
          }
        } catch { /* invalid custom or stale remote position */ }
      }
    }
    if (typeof incoming.adminMode === 'boolean' && isAdmin) setAdminMode(incoming.adminMode);
    if (incoming.pieces && (incoming.custom || incoming.pieces.length > 0)) { setCustomPieces(incoming.pieces); if (incoming.custom) setCustomUsed(true); }
    if (incoming.custom) setCustomUsed(true);
    if (incoming.resigned || incoming.draw) { setClockRunning(false); setMatchEnded(true); }
    setSelected(null); setLegal([]);
  }, [multiplayer?.incoming, customUsed, isAdmin]);
  useEffect(() => {
    if (!botEnabled || isRoom || isCustomGame || chess.turn() !== 'b' || chess.isGameOver()) return;
    let cancelled = false;
    const engine = stockfishRef.current || new StockfishClient(); stockfishRef.current = engine;
    engine.bestMove(fen, difficulty).then((uci) => {
      if (cancelled || !uci || uci === '(none)') return;
      const current = new Chess(fen);
      const made = current.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      if (made) { setFen(current.fen()); setHistory(current.history()); setLastMove([made.from, made.to]); setClocks((previous) => { const updated: [number, number] = [...previous]; updated[1] += incrementSeconds; return updated; }); }
    }).catch((e) => { if (!cancelled) notify((e as Error).message); });
    return () => { cancelled = true; engine.stop(); };
  }, [fen, botEnabled, difficulty, isRoom, isCustomGame]);
  useEffect(() => () => stockfishRef.current?.dispose(), []);
  useEffect(() => {
    if (clocks[0] === 0 || clocks[1] === 0) {
      setClockRunning(false); setMatchEnded(true);
      notify(`${clocks[0] === 0 ? 'White' : 'Black'} ran out of time.`);
    }
  }, [clocks, notify]);
  useEffect(() => {
    if (!clockRunning || chess.isGameOver()) return;
    const timer = window.setInterval(() => setClocks((current) => {
      const index = chess.turn() === 'w' ? 0 : 1;
      const next: [number, number] = [...current]; next[index] = Math.max(0, next[index] - 1); return next;
    }), 1000);
    return () => window.clearInterval(timer);
  }, [fen, clockRunning]);

  const broadcastCustom = (next: Piece[]) => {
    setCustomPieces(next); setCustomUsed(true); setSelected(null); setLegal([]); setPendingPromotion(null);
    const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const nextFen = fenFromPieces(next, turn);
    setFen(nextFen);
    multiplayer?.send({ type: 'custom', pieces: next, fen: nextFen });
  };
  const doMove = (from: string, to: string, promotion = 'q') => {
    if (matchEnded || chess.isGameOver()) return;
    if (from === to) { setSelected(null); setLegal([]); return; }
    if (adminMode && isAdmin) {
      const piece = customPieces.find((p) => p.square === from);
      if (!piece) return;
      const updated = customPieces.filter((p) => p.square !== from && p.square !== to).concat({ ...piece, square: to });
      broadcastCustom(updated); setLastMove([from, to]); return;
    }
    if (!canMove || !positionValid) { notify('This custom position needs to be made valid before legal moves can continue.'); return; }
    const next = new Chess(fen);
    try {
      const move = next.move({ from, to, promotion });
      setFen(next.fen()); setHistory(next.history()); setLastMove([move.from, move.to]); setSelected(null); setLegal([]); setClocks((current) => { const updated: [number, number] = [...current]; updated[move.color === 'w' ? 0 : 1] += incrementSeconds; return updated; });
      if (multiplayer) multiplayer.send({ type: 'move', fen: next.fen(), uci: `${move.from}${move.to}${move.promotion || ''}`, san: move.san });
      if (next.isCheckmate()) { setClockRunning(false); setMatchEnded(true); }
      if (next.isDraw()) { setClockRunning(false); setMatchEnded(true); }
    } catch { /* illegal move; keep current position */ }
  };
  const requestMove = (from: string, to: string) => {
    const piece = pieces.find((p) => p.square === from);
    const isFree = adminMode && isAdmin;
    if (!isFree && piece?.type === 'p' && ((piece.color === 'w' && to.endsWith('8')) || (piece.color === 'b' && to.endsWith('1')))) {
      setPendingPromotion({ from, to, color: piece.color });
      return;
    }
    doMove(from, to);
  };
  const onSquare = (square: string) => {
    if (!isChessSquare(square)) return;
    if (tool === 'summon' && adminMode && isAdmin) {
      if (customPieces.some((p) => p.square === square)) { notify('Choose an empty square'); return; }
      broadcastCustom([...customPieces, { square, color: summonColor, type: summonType }]); return;
    }
    if ((tool === 'remove' || tool === 'recolor') && adminMode && isAdmin) {
      const piece = customPieces.find((p) => p.square === square); if (!piece) return;
      if (tool === 'remove') broadcastCustom(customPieces.filter((p) => p.square !== square));
      else broadcastCustom(customPieces.map((p) => p.square === square ? { ...p, color: pieceColor } : p));
      return;
    }
    if (selected) {
      const selectedPiece = pieces.find((p) => p.square === selected);
      const targetPiece = pieces.find((p) => p.square === square);
      if (selectedPiece && adminMode && isAdmin) { doMove(selected, square); return; }
      if (legal.includes(square)) { requestMove(selected, square); return; }
      if (targetPiece && (!multiplayer || (targetPiece.color === (playerIsWhite ? 'w' : 'b')))) {
        setSelected(square); try { setLegal(new Chess(fen).moves({ square, verbose: true }).map((m) => m.to)); } catch { setLegal([]); } return;
      }
      setSelected(null); setLegal([]); return;
    }
    const piece = pieces.find((p) => p.square === square);
    if (piece && (!multiplayer || piece.color === (playerIsWhite ? 'w' : 'b') || isCustomGame)) {
      setSelected(square);
      if (adminMode && isAdmin) setLegal([]);
      else { try { setLegal(new Chess(fen).moves({ square, verbose: true }).map((m) => m.to)); } catch { setLegal([]); } }
    }
  };
  const reset = () => { setFen(INITIAL_FEN); setHistory([]); setLastMove(null); setSelected(null); setLegal([]); setClocks([baseSeconds, baseSeconds]); setClockRunning(true); setMatchEnded(false); if (customUsed || (adminMode && isAdmin)) { const fresh = piecesFromFen(INITIAL_FEN); broadcastCustom(fresh); } else { setCustomPieces(piecesFromFen(INITIAL_FEN)); multiplayer?.send({ type: 'move', fen: INITIAL_FEN, uci: 'a2a3', history: [] }); } };
  const clearBoard = () => broadcastCustom([]);
  const resign = () => { if (multiplayer) { const result = multiplayer.myColor === 'White' ? 'black_win' : 'white_win'; api(`games/${multiplayer.room.id}/finish`, { method: 'POST', body: JSON.stringify({ result }) }).catch(() => {}); multiplayer.sendResign(); } setClockRunning(false); setMatchEnded(true); notify('You resigned the game'); };
  const fmt = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const status = matchEnded ? 'Game over' : isCustomGame ? 'Custom game · Not rated' : chess.isCheckmate() ? 'Checkmate' : chess.isDraw() ? 'Draw' : chess.isCheck() ? 'Check' : `${chess.turn() === 'w' ? 'White' : 'Black'} to move`;

  return <div className="game-layout-inner">
    <div className="board-column">
      <div className="opponent-bar"><div className="player-ident"><span className="avatar">{multiplayer ? initials(multiplayer.opponentName) : '♟'}</span><div><strong>{multiplayer ? multiplayer.opponentName : botEnabled ? `Stockfish · ${difficulty}` : 'Black'}</strong><small>{multiplayer ? `Online · ${multiplayer.room.time_control}` : botEnabled ? 'Computer opponent' : 'Local player'}</small></div></div><div className={cx('clock', chess.turn() === 'b' && 'clock-active')}>{fmt(clocks[1])}</div></div>
      <div className="board-frame"><Board pieces={pieces} selected={selected} legalSquares={legal} lastMove={lastMove} flipped={Boolean(multiplayer && !playerIsWhite)} onSquare={onSquare} onDropPiece={requestMove} disabled={Boolean(multiplayer && !canMove && !isCustomGame && !adminMode)} /></div>
      <div className="opponent-bar bottom-player"><div className="player-ident"><span className="avatar own-avatar">{initials(multiplayer ? profileName(multiplayer.myColor) : 'You')}</span><div><strong>{multiplayer ? `You · ${multiplayer.myColor}` : 'White'}</strong><small>{multiplayer ? 'You are playing' : 'Local player'}</small></div></div><div className={cx('clock', chess.turn() === 'w' && 'clock-active')}>{fmt(clocks[0])}</div></div>
    </div>
    <aside className="game-sidebar">
      <div className="game-status-card"><div className="status-top"><span className="status-indicator" /> GAME STATUS</div><div className="status-main">{status}</div>{customUsed && <div className="custom-badge"><Sparkles size={13} /> CUSTOM GAME</div>}{!customUsed && <div className="status-note">{chess.isCheck() ? 'Your king is under attack.' : 'Play your best move.'}</div>}</div>
      {pendingPromotion && <section className="panel promotion-panel"><h3>Promote pawn</h3><p>Choose the new piece.</p><div>{(['q','r','b','n'] as const).map((type) => <button key={type} onClick={() => { doMove(pendingPromotion.from, pendingPromotion.to, type); setPendingPromotion(null); }}>{({q:'♛',r:'♜',b:'♝',n:'♞'} as Record<string,string>)[type]}</button>)}</div><button className="cancel-promotion" onClick={() => setPendingPromotion(null)}>Cancel</button></section>}
      {isAdmin && <section className="panel admin-panel"><div className="admin-head"><div className="panel-icon admin-icon"><Shield size={17} /></div><div><h3>Admin Mode</h3><p>Special board controls</p></div><label className="switch"><input type="checkbox" checked={adminMode} onChange={(e) => { const enabled = e.target.checked; setAdminMode(enabled); setTool('move'); if (enabled) setCustomUsed(true); multiplayer?.send({ type: 'admin_mode', enabled }); }} /><span /></label></div>
        {adminMode && <div className="admin-tools"><div className="admin-tip">Admin powers are available in this room. Any edit marks the game as custom and unrated.</div><div className="tool-buttons"><button className={tool === 'move' ? 'active' : ''} onClick={() => setTool('move')}><ArrowDownUp size={15} /> Free move</button><button className={tool === 'summon' ? 'active' : ''} onClick={() => setTool('summon')}><Plus size={15} /> Summon</button><button className={tool === 'remove' ? 'active' : ''} onClick={() => setTool('remove')}><X size={15} /> Remove</button><button className={tool === 'recolor' ? 'active' : ''} onClick={() => setTool('recolor')}><Sparkles size={15} /> Recolor</button></div>
          {tool === 'summon' && <div className="tool-options"><label>Piece<select value={summonType} onChange={(e) => setSummonType(e.target.value as Piece['type'])}><option value="q">Queen</option><option value="r">Rook</option><option value="b">Bishop</option><option value="n">Knight</option><option value="p">Pawn</option><option value="k">King</option></select></label><label>Color<select value={summonColor} onChange={(e) => setSummonColor(e.target.value as 'w'|'b')}><option value="w">White</option><option value="b">Black</option></select></label><small>Choose an empty board square.</small></div>}
          {tool === 'recolor' && <label className="one-option">New color<select value={pieceColor} onChange={(e) => setPieceColor(e.target.value as 'w'|'b')}><option value="w">White</option><option value="b">Black</option></select></label>}
          <div className="admin-reset-row"><button className="btn btn-quiet btn-small" onClick={clearBoard}>Clear board</button><button className="btn btn-quiet btn-small" onClick={reset}>Reset board</button></div>
        </div>}
      </section>}
      {!isRoom && <section className="panel game-controls"><h3>Game controls</h3><button onClick={reset}><RefreshCw size={16} /> New game</button><button onClick={() => { const last = chess.undo(); if (last) { setFen(chess.fen()); setHistory(chess.history()); setLastMove(null); } }}><ArrowLeft size={16} /> Undo move</button><button onClick={() => setClockRunning(!clockRunning)}><Clock3 size={16} /> {clockRunning ? 'Pause clock' : 'Resume clock'}</button></section>}
      {isRoom && <section className="panel game-controls"><h3>Match controls</h3><button onClick={resign}><Flag size={16} /> Resign</button><button onClick={() => multiplayer?.send({ type: 'draw_offer' })}><Users size={16} /> Offer draw</button><button onClick={() => navigator.clipboard.writeText(multiplayer!.room.room_code).then(() => notify('Room code copied'))}><Hash size={16} /> Copy room code</button></section>}
      <section className="panel move-history"><div className="history-heading"><h3><History size={16} /> Move history</h3><span>{history.length} moves</span></div>{history.length === 0 ? <div className="history-empty">Your moves will appear here.</div> : <div className="history-list">{Array.from({ length: Math.ceil(history.length / 2) }, (_, i) => <div className="history-row" key={i}><span>{i + 1}.</span><strong>{history[i * 2]}</strong><strong>{history[i * 2 + 1] || '—'}</strong></div>)}</div>}</section>
      {botEnabled && <section className="panel difficulty-panel"><h3><Bot size={16} /> Bot difficulty</h3><select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}><option>Easy</option><option>Medium</option><option>Hard</option><option>Expert</option></select></section>}
    </aside>
  </div>;
}
function profileName(color: string) { return color; }

function BotsPage({ profile, notify }: { profile: Profile | null; notify: (s: string) => void }) {
  const [difficulty, setDifficulty] = useState<Difficulty>('Medium');
  const [started, setStarted] = useState(false);
  return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">PRACTICE MAKES PROGRESS</div><h1>Play bots</h1><p>Train at your own pace against Stockfish.</p></div><div className="bot-availability"><span className="pulse-dot" /> WORKS OFFLINE AFTER LOAD</div></div>
    {!started ? <div className="bot-setup-grid"><div className="panel bot-picker"><div className="bot-avatar-large"><Bot size={38} /></div><h2>Choose your opponent</h2><p>Pick a level that fits your practice session.</p><div className="difficulty-options">{(['Easy','Medium','Hard','Expert'] as Difficulty[]).map((d, i) => <button key={d} className={difficulty === d ? 'active' : ''} onClick={() => setDifficulty(d)}><span className="difficulty-dot">{i + 1}</span><span><strong>{d}</strong><small>{['Casual practice','Learning the basics','A serious test','Strong engine play'][i]}</small></span>{difficulty === d && <Check size={17} />}</button>)}</div><button className="btn btn-primary btn-full btn-large" onClick={() => setStarted(true)}><Swords size={18} /> Start game</button><small className="bot-footnote">Uses the Stockfish WebAssembly engine included in this project.</small></div><div className="bot-info panel"><div className="info-art">♞</div><h2>Get better, one game at a time.</h2><p>There is no pressure and no timer requirement. Experiment with openings, practice tactics, and learn from each position.</p><div className="bot-info-row"><span><Activity size={16} /> Four skill levels</span><span><Globe2 size={16} /> Offline-capable</span><span><ShieldCheck size={16} /> No rating impact</span></div></div></div> : <div className="panel bot-game-card"><div className="bot-game-head"><div><span className="eyebrow">PRACTICE MATCH</span><h2>You vs Stockfish · {difficulty}</h2></div><button className="btn btn-quiet" onClick={() => setStarted(false)}>Change level</button></div><ChessGame isAdmin={false} notify={notify} enableBot initialDifficulty={difficulty} /><button className="btn btn-secondary" onClick={() => setStarted(false)}>End practice</button></div>}
  </div>;
}

function LeaderboardPage() {
  const [rows, setRows] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => { api<Profile[]>('leaderboard').then(setRows).catch((e) => setError((e as Error).message)).finally(() => setLoading(false)); }, []);
  return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">THE TOP PLAYERS</div><h1>Leaderboard</h1><p>See who's making the best moves.</p></div><div className="ranking-note"><Trophy size={18} /> RATED MATCHES ONLY</div></div><section className="panel leaderboard-panel"><div className="leaderboard-head"><h2><Trophy size={18} /> Global rankings</h2><span>Updated live from player profiles</span></div>{loading ? <div className="empty-state">Loading leaderboard…</div> : error ? <div className="empty-state">{error}<small>Sign in and check that the API is deployed.</small></div> : rows.length === 0 ? <div className="empty-state">No players yet. Be the first to play!</div> : <div className="table-scroll"><table className="leaderboard-table"><thead><tr><th>Rank</th><th>Player</th><th>Rating</th><th>Wins</th><th>Losses</th><th>Draws</th><th>Matches</th><th>Win %</th></tr></thead><tbody>{rows.map((p, i) => { const total=p.wins+p.losses+p.draws; return <tr key={p.id}><td><span className={cx('rank-number', i < 3 && `rank-${i+1}`)}>{i === 0 ? '♛' : i+1}</span></td><td><div className="leader-player"><span className="avatar small-avatar">{initials(p.username)}</span><strong>{p.username}</strong></div></td><td className="rating-cell">{p.rating}</td><td>{p.wins}</td><td>{p.losses}</td><td>{p.draws}</td><td>{total}</td><td>{total ? `${Math.round((p.wins/total)*100)}%` : '—'}</td></tr>; })}</tbody></table></div>}</section></div>;
}

function ProfilePage({ profile, session, onSignIn }: { profile: Profile | null; session: any; onSignIn: () => void }) {
  const [matches, setMatches] = useState<any[]>([]);
  useEffect(() => { if (session && profile?.id) api<any[]>('history').then(setMatches).catch(() => setMatches([])); else setMatches([]); }, [profile?.id, session]);
  if (!session) return <div className="signin-card profile-signin"><div className="signin-icon"><User size={25} /></div><h2>Your player profile</h2><p>Sign in to see your rating, stats, and match history.</p><button className="btn btn-primary" onClick={onSignIn}>Sign in</button></div>;
  if (!profile) return <div className="page-wrap"><div className="empty-state">Loading profile…</div></div>;
  const total = profile.wins + profile.losses + profile.draws;
  return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">PLAYER CARD</div><h1>Your profile</h1><p>Your progress and chess statistics.</p></div></div><section className="panel profile-panel"><div className="profile-banner"><div className="profile-avatar">{initials(profile.username)}</div><div><h2>{profile.username} {profile.role === 'admin' && <span className="admin-profile-tag"><ShieldCheck size={13} /> Admin</span>}</h2><p>Member since {new Date(profile.created_at).toLocaleDateString(undefined,{month:'long',year:'numeric'})}</p></div><div className="profile-rating"><small>RATING</small><strong>{profile.rating}</strong><span>♟ Arena rating</span></div></div><div className="profile-stat-grid"><StatTile label="Wins" value={profile.wins} icon={<Trophy />} /><StatTile label="Losses" value={profile.losses} icon={<Flag />} /><StatTile label="Draws" value={profile.draws} icon={<ArrowDownUp />} /><StatTile label="Total matches" value={total} icon={<Swords />} /></div><div className="profile-bottom"><div><strong>Win percentage</strong><div className="win-bar"><span style={{width:`${total ? profile.wins/total*100 : 0}%`}} /></div><small>{total ? `${Math.round(profile.wins/total*100)}% wins across ${total} matches` : 'Play rated matches to build your statistics.'}</small></div><div className="profile-email"><span>ACCOUNT EMAIL</span><strong>{session.user.email}</strong></div></div></section><section className="panel profile-history"><div className="leaderboard-head"><h2><History size={17} /> Recent matches</h2><span>Latest 25 games</span></div>{matches.length === 0 ? <div className="empty-state">No saved multiplayer matches yet.</div> : <div className="profile-match-list">{matches.map((m) => <div className="profile-match-row" key={m.id}><span className={cx('match-result', m.is_custom ? 'pending' : m.result === 'draw' ? 'draw' : ((m.white_user_id === profile.id && m.result === 'white_win') || (m.black_user_id === profile.id && m.result === 'black_win')) ? 'win' : 'pending')}>{m.is_custom ? 'CUSTOM' : m.status === 'completed' ? (m.result === 'draw' ? 'DRAW' : (m.white_user_id === profile.id ? m.result === 'white_win' : m.result === 'black_win') ? 'WIN' : 'LOSS') : m.status.toUpperCase()}</span><div><strong>{m.white_profile?.username || 'White'} vs {m.black_profile?.username || 'Waiting'}</strong><small>{new Date(m.created_at).toLocaleDateString()} · {m.time_control}</small></div><span className="match-room-code">{m.room_code}</span></div>)}</div>}</section></div>;
}
function StatTile({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) { return <div className="stat-tile"><span>{icon}</span><strong>{value}</strong><small>{label}</small></div>; }
function SettingsPage({ theme, setTheme, notify }: { theme: 'dark'|'light'; setTheme: (v: 'dark'|'light') => void; notify: (s: string) => void }) {
  return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">MAKE IT YOURS</div><h1>Settings</h1><p>Adjust your KnightArena experience.</p></div></div><div className="settings-grid"><section className="panel settings-panel"><h2><Monitor size={18} /> Appearance</h2><p>Choose the look that's comfortable for you.</p><div className="setting-row"><div><strong>Theme</strong><small>Change between dark and light mode.</small></div><div className="theme-choice"><button className={theme==='dark'?'active':''} onClick={() => setTheme('dark')}><Moon size={16} /> Dark</button><button className={theme==='light'?'active':''} onClick={() => setTheme('light')}><Monitor size={16} /> Light</button></div></div></section><section className="panel settings-panel"><h2><ShieldCheck size={18} /> Account & privacy</h2><p>Your login is managed securely by Supabase Auth. Passwords are never stored by the KnightArena API.</p><button className="btn btn-quiet" onClick={() => notify('Account security is managed in Supabase Auth.')}>Learn about account security <ArrowRight size={15} /></button></section></div></div>;
}
