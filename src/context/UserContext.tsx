import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppUser } from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { Session, User } from '@supabase/supabase-js';

export const DOMAIN_SUFFIX = '@aksarariksapjk3.com';

export const INITIAL_APP_USERS: AppUser[] = [
  { id: 'u1',  username: 'Angga',    role: 'Leader & Ahli Utama', email: 'angga@aksarariksapjk3.com',    full_name: 'Rama Regawa Sri Anggayana',       division: 'Ahli' },
  { id: 'u2',  username: 'Imam',     role: 'Ahli Spesialis',      email: 'imam@aksarariksapjk3.com',     full_name: 'Lalu Imam Taufik Rahman Hidayat', division: 'Ahli' },
  { id: 'u3',  username: 'Fauzan',   role: 'Ahli Spesialis',      email: 'fauzan@aksarariksapjk3.com',   full_name: 'Fauzan Akmaluddin',               division: 'Ahli' },
  { id: 'u4',  username: 'Fakhziar', role: 'Ahli Spesialis',      email: 'fakhziar@aksarariksapjk3.com', full_name: 'Fakhziar Wildan Hidayat',         division: 'Ahli' },
  { id: 'u5',  username: 'Fazar',    role: 'Ahli Spesialis',      email: 'fazar@aksarariksapjk3.com',    full_name: 'Muhammad Fazar Maulana',          division: 'Ahli' },
  { id: 'u6',  username: 'Demas',    role: 'Inspector Assistant', email: 'demas@aksarariksapjk3.com',    full_name: 'Demas Cahyadi Ningrat',           division: 'Ahli' },
  { id: 'u7',  username: 'Arya',     role: 'Support Staff',       email: 'arya@aksarariksapjk3.com',     full_name: 'Arya Rizki Pratama',              division: 'Admin' },
  { id: 'u8',  username: 'Rio',      role: 'Support Staff',       email: 'rio@aksarariksapjk3.com',      full_name: 'Rio Andrian',                     division: 'Admin' },
  { id: 'u9',  username: 'Aulia',    role: 'Support Staff',       email: 'aulia@aksarariksapjk3.com',    full_name: 'Aulia Zahra Dikrika',             division: 'Admin' },
  { id: 'u10', username: 'Disa',     role: 'Support Staff',       email: 'disa@aksarariksapjk3.com',     full_name: 'Disa Liestianie Putri',           division: 'Admin' },
  { id: 'u11', username: 'Marsya',   role: 'Support Staff',       email: 'marsya@aksarariksapjk3.com',   full_name: 'Marsya Aulia Rohman',             division: 'Admin' },
  { id: 'u12', username: 'Reyhan',   role: 'Support Staff',       email: 'reyhan@aksarariksapjk3.com',   full_name: 'Reyhan Afril Julianto',           division: 'Admin' },
  { id: 'u13', username: 'Zulfan',   role: 'IT Staff',            email: 'zulfan@aksarariksapjk3.com',   full_name: 'Zulfan Rafly Baihaqi',            division: 'IT' }
];

interface UserContextType {
  activeUser: string | null;
  activeUserRole: string | null;
  activeUserEmail: string | null;
  currentUser: AppUser | null;
  session: Session | null;
  appUsers: AppUser[];
  loading: boolean;
  mounted: boolean;
  error: string | null;
  login: (identifier: string, password?: string) => Promise<void>;
  logout: () => Promise<void>;
  setActiveUser: (username: string | null) => void;
  refreshUsers: () => Promise<void>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

// Helper to format email identifier
export function formatEmailIdentifier(identifier: string): string {
  const trimmed = identifier.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    return trimmed;
  }
  return `${trimmed}${DOMAIN_SUFFIX}`;
}

// Helper untuk membersihkan seluruh cache/sesi sensitif lintas-user saat logout
function clearSensitiveClientStorage() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('active_user');
    localStorage.removeItem('cached_pn_nomor');
    localStorage.removeItem('cached_pn_jenis');
    localStorage.removeItem('quick_links_pins_config');
    localStorage.removeItem('cached_quick_links');
    sessionStorage.removeItem('unlocked_quick_links');
    sessionStorage.removeItem('unlocked_divisions');
    sessionStorage.removeItem('riksa_ai_messages');
  } catch {}
}

export const UserProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [activeUser, setActiveUserState] = useState<string | null>(null);
  const [activeUserRole, setActiveUserRole] = useState<string | null>(null);
  const [activeUserEmail, setActiveUserEmail] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [appUsers, setAppUsers] = useState<AppUser[]>(INITIAL_APP_USERS);
  const [loading, setLoading] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const appUsersRef = useRef<AppUser[]>(INITIAL_APP_USERS);

  // Sync ref when appUsers state changes
  useEffect(() => {
    appUsersRef.current = appUsers;
  }, [appUsers]);

  // Apply user profile from session user
  const applyUserProfile = (authUser: User | null, list?: AppUser[]) => {
    if (!authUser) {
      setActiveUserState(null);
      setActiveUserRole(null);
      setActiveUserEmail(null);
      setCurrentUser(null);
      return;
    }

    const email = authUser.email?.toLowerCase() || '';
    setActiveUserEmail(email);

    const users = list || appUsersRef.current || INITIAL_APP_USERS;
    const found = users.find(
      (u) =>
        (u.auth_id && u.auth_id === authUser.id) ||
        (u.email && u.email.toLowerCase() === email) ||
        (u.username && email === `${u.username.toLowerCase()}${DOMAIN_SUFFIX}`)
    );

    if (found) {
      setActiveUserState(found.username);
      setActiveUserRole(found.role);
      setCurrentUser(found);
      if (typeof window !== 'undefined') {
        localStorage.setItem('active_user', found.username);
      }
    } else {
      const namePart = email.split('@')[0] || 'User';
      const capitalized = namePart.charAt(0).toUpperCase() + namePart.slice(1);
      const fallbackUser: AppUser = {
        id: authUser.id,
        auth_id: authUser.id,
        username: capitalized,
        email: email,
        role: 'Staff',
        division: 'Umum'
      };
      setActiveUserState(capitalized);
      setActiveUserRole('Staff');
      setCurrentUser(fallbackUser);
      if (typeof window !== 'undefined') {
        localStorage.setItem('active_user', capitalized);
      }
    }
  };

  // Fetch all app_users from Supabase
  const fetchUsers = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) {
      return INITIAL_APP_USERS;
    }

    try {
      const { data, error: sbError } = await supabase.from('app_users').select('*');
      if (sbError) {
        console.warn('[UserContext] Could not fetch app_users from Supabase:', sbError.message);
        return INITIAL_APP_USERS;
      }

      if (data && Array.isArray(data) && data.length > 0) {
        const mappedUsers = data as AppUser[];
        setAppUsers(mappedUsers);
        appUsersRef.current = mappedUsers;
        return mappedUsers;
      }
    } catch (err: any) {
      console.warn('[UserContext] Fetch users exception:', err?.message || err);
    }
    return INITIAL_APP_USERS;
  }, []);

  // Initialize session and listeners on mount - ONCE ONLY
  useEffect(() => {
    setMounted(true);
    let isMounted = true;

    async function initAuth() {
      try {
        setError(null);

        // 0. Instant Local Session Check (0ms loading untuk laptop & HP yang sudah pernah login)
        const savedUser = typeof window !== 'undefined' ? localStorage.getItem('active_user') : null;
        if (savedUser) {
          const matched = INITIAL_APP_USERS.find((u) => u.username.toLowerCase() === savedUser.toLowerCase());
          if (matched && isMounted) {
            setActiveUserState(matched.username);
            setActiveUserRole(matched.role);
            setActiveUserEmail(matched.email || `${matched.username.toLowerCase()}${DOMAIN_SUFFIX}`);
            setCurrentUser(matched);
            setLoading(false); // Langsung matikan loading agar halaman langsung terbuka tanpa menunggu!
          }
        }

        // 1. Fetch user list from DB & Check Supabase Session dengan safe timeout 2.5s
        let currentUsers = INITIAL_APP_USERS;
        if (isSupabaseConfigured && supabase) {
          try {
            let timeoutId: ReturnType<typeof setTimeout> | null = null;
            const fetchPromise = Promise.all([
              supabase.from('app_users').select('*'),
              supabase.auth.getSession()
            ]);
            const timeoutPromise = new Promise<{ timeout: true }>((resolve) => {
              timeoutId = setTimeout(() => resolve({ timeout: true }), 2500);
            });

            const result: any = await Promise.race([fetchPromise, timeoutPromise]);
            if (timeoutId) clearTimeout(timeoutId);

            if (result && !result.timeout && Array.isArray(result) && isMounted) {
              const [usersRes, sessionRes] = result;
              if (usersRes?.data && Array.isArray(usersRes.data) && usersRes.data.length > 0) {
                currentUsers = usersRes.data as AppUser[];
                setAppUsers(currentUsers);
                appUsersRef.current = currentUsers;
              }

              const existingSession = sessionRes?.data?.session;
              const sessionError = sessionRes?.error;
              if (existingSession?.user) {
                setSession(existingSession);
                applyUserProfile(existingSession.user, currentUsers);
              } else if (!sessionError && savedUser) {
                // Sesi Supabase tidak ada/kedaluwarsa -> bersihkan sesi lokal yang basi agar tidak dapat di-spoof
                clearSensitiveClientStorage();
                setActiveUserState(null);
                setActiveUserRole(null);
                setActiveUserEmail(null);
                setCurrentUser(null);
              }
            }
          } catch (e) {
            console.warn('[Auth] Background sync error/timeout:', e);
          }
        }
      } catch (err: any) {
        console.error('[Auth Error] Session initialization failed:', err);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    initAuth();

    // 2. Listen to Auth state changes
    let authListener: { subscription: { unsubscribe: () => void } } | null = null;
    if (isSupabaseConfigured && supabase) {
      const { data } = supabase.auth.onAuthStateChange((event, newSession) => {
        if (!isMounted) return;
        setSession(newSession);
        if (newSession?.user) {
          applyUserProfile(newSession.user);
        } else if (event === 'SIGNED_OUT') {
          setActiveUserState(null);
          setActiveUserRole(null);
          setActiveUserEmail(null);
          setCurrentUser(null);
          clearSensitiveClientStorage();
        }
      });
      authListener = data;
    }

    return () => {
      isMounted = false;
      if (authListener) {
        authListener.subscription.unsubscribe();
      }
    };
  }, []); // Run strictly once on mount to prevent infinite fetch loop

  // Sign in with email or username + password (strict Supabase Auth when configured)
  const login = async (identifier: string, password?: string) => {
    setError(null);
    const trimmedIdentifier = identifier.trim();
    const cleanEmail = formatEmailIdentifier(trimmedIdentifier);
    const hasAt = trimmedIdentifier.includes('@');
    const isInternalDomain = !hasAt || trimmedIdentifier.toLowerCase().endsWith(DOMAIN_SUFFIX);
    const usernamePart = trimmedIdentifier.split('@')[0].trim().toLowerCase();

    const matched = appUsersRef.current.find(
      (u) =>
        (u.email && u.email.toLowerCase() === cleanEmail) ||
        (isInternalDomain && u.username.toLowerCase() === usernamePart)
    );

    if (!cleanEmail) {
      throw new Error('Username atau email tidak boleh kosong.');
    }

    // 1. Verifikasi password resmi via Supabase Auth jika Supabase terkonfigurasi
    if (isSupabaseConfigured && supabase) {
      if (!password) {
        throw new Error('Password wajib diisi untuk masuk.');
      }

      let networkFailed = false;
      try {
        const { data, error: authError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: password
        });

        if (!authError && data?.session) {
          setSession(data.session);
          applyUserProfile(data.session.user);
          return;
        }

        if (authError) {
          const msg = authError.message || '';
          if (/failed to fetch|network|timeout/i.test(msg)) {
            networkFailed = true;
          } else if (msg.includes('Email not confirmed')) {
            throw new Error('Akun belum dikonfirmasi di Supabase Auth. Hubungi IT Admin.');
          } else {
            throw new Error('Username/email atau password salah. Silakan periksa kembali.');
          }
        }
      } catch (e: any) {
        if (/failed to fetch|network|timeout/i.test(e?.message || '')) {
          networkFailed = true;
        } else {
          throw e;
        }
      }

      // Hanya izinkan offline fallback saat jaringan ke Supabase benar-benar terputus
      if (networkFailed && matched) {
        setActiveUserState(matched.username);
        setActiveUserRole(matched.role);
        setActiveUserEmail(matched.email || cleanEmail);
        setCurrentUser(matched);
        if (typeof window !== 'undefined') {
          localStorage.setItem('active_user', matched.username);
        }
        return;
      }

      throw new Error('Username/email atau password salah. Silakan periksa kembali.');
    }

    // 2. Mode lokal tanpa Supabase (dev offline)
    if (matched) {
      setActiveUserState(matched.username);
      setActiveUserRole(matched.role);
      setActiveUserEmail(matched.email || cleanEmail);
      setCurrentUser(matched);
      if (typeof window !== 'undefined') {
        localStorage.setItem('active_user', matched.username);
      }
      return;
    }

    throw new Error(`Akun tidak ditemukan. Pastikan Anda menggunakan salah satu dari ${appUsersRef.current.length} akun terdaftar.`);
  };

  // Sign out & bersihkan seluruh cache lintas-user
  const logout = async () => {
    try {
      if (isSupabaseConfigured && supabase) {
        await supabase.auth.signOut();
      }
    } catch (err) {
      console.warn('[Auth Logout Warning]', err);
    } finally {
      setSession(null);
      setActiveUserState(null);
      setActiveUserRole(null);
      setActiveUserEmail(null);
      setCurrentUser(null);
      clearSensitiveClientStorage();
    }
  };

  // Backwards-compatible setActiveUser (for legacy callers)
  const setActiveUser = (username: string | null) => {
    if (username) {
      const found = appUsersRef.current.find((u) => u.username.toLowerCase() === username.toLowerCase());
      setActiveUserState(username);
      setActiveUserRole(found?.role || 'Staff');
      setActiveUserEmail(found?.email || `${username.toLowerCase()}${DOMAIN_SUFFIX}`);
      setCurrentUser(found || null);
      if (typeof window !== 'undefined') {
        localStorage.setItem('active_user', username);
      }
    } else {
      logout();
    }
  };

  return (
    <UserContext.Provider
      value={{
        activeUser,
        activeUserRole,
        activeUserEmail,
        currentUser,
        session,
        appUsers,
        loading,
        mounted,
        error,
        login,
        logout,
        setActiveUser,
        refreshUsers: fetchUsers
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
};
