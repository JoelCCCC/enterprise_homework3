"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, setInMemoryCsrfToken } from "@/lib/client-api";
import type { AuthUser } from "@/lib/types";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<AuthUser | null>;
  hasScope: (scope: string) => boolean;
}

const ROLE_SCOPES: Record<string, string[]> = {
  admin: ["*"],
  inventory_manager: [
    "products:read",
    "products:write",
    "locations:read",
    "locations:write",
    "stock:read",
    "stock:write",
    "stock:adjust",
    "orders:read",
    "orders:write",
    "transfers:read",
    "transfers:write",
    "suppliers:read",
    "suppliers:write",
    "reports:read",
    "webhooks:write",
  ],
  warehouse_picker: [
    "products:read",
    "locations:read",
    "stock:read",
    "orders:read",
    "orders:write",
    "transfers:read",
    "transfers:write",
  ],
  auditor: [
    "products:read",
    "locations:read",
    "stock:read",
    "orders:read",
    "transfers:read",
    "suppliers:read",
    "reports:read",
    "audit:read",
  ],
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  initialUser,
  children,
}: {
  initialUser: AuthUser | null;
  children: React.ReactNode;
}) {
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const [loading, setLoading] = useState<boolean>(initialUser === null);

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const me = await apiFetch<AuthUser>("/api/auth/me");
      setUser(me);
      return me;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialUser !== null) return;
    let active = true;
    apiFetch<AuthUser>("/api/auth/me")
      .then((me) => {
        if (active) setUser(me);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialUser]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const res = await apiFetch<{ user: AuthUser; csrfToken?: string }>("/api/auth/login", {
      method: "POST",
      body: { email, password },
      idempotent: false,
    });
    if (res.csrfToken) {
      setInMemoryCsrfToken(res.csrfToken);
    }
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    await apiFetch("/api/auth/logout", {
      method: "POST",
      idempotent: false,
    }).catch(() => null);
    setInMemoryCsrfToken(null);
    setUser(null);
  }, []);

  const hasScope = useCallback(
    (scope: string): boolean => {
      if (!user) return false;
      if (user.role === "admin") return true;
      if (user.scopes?.includes("*") || user.scopes?.includes(scope)) return true;
      const roleDefaults = ROLE_SCOPES[user.role] || [];
      return roleDefaults.includes("*") || roleDefaults.includes(scope);
    },
    [user],
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshUser, hasScope }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
