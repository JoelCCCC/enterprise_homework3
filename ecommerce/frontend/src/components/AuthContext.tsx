"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, setInMemoryCsrfToken } from "@/lib/client-api";
import type { AuthUser, CartResponse } from "@/lib/types";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  cartCount: number;
  refreshCartCount: () => Promise<void>;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (fullName: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  hasScope: (scope: string) => boolean;
  isStaff: boolean;
}

const ROLE_SCOPES: Record<string, string[]> = {
  admin: ["*"],
  store_manager: [
    "catalog:read",
    "catalog:write",
    "cart:write",
    "orders:read",
    "orders:write",
    "orders:read_all",
    "promotions:read",
    "promotions:write",
    "reports:read",
  ],
  support: ["catalog:read", "orders:read", "orders:read_all", "orders:write", "promotions:read"],
  customer: ["catalog:read", "cart:write", "orders:read", "orders:write", "promotions:read"],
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
  const [cartCount, setCartCount] = useState<number>(0);

  const refreshCartCount = useCallback(async () => {
    try {
      const cart = await apiFetch<CartResponse>("/cart");
      const count = (cart.items || []).reduce((sum, it) => sum + it.quantity, 0);
      setCartCount(count);
    } catch {
      setCartCount(0);
    }
  }, []);

  useEffect(() => {
    if (initialUser !== null) {
      const t = setTimeout(() => {
        void refreshCartCount();
      }, 0);
      return () => clearTimeout(t);
    }
    let active = true;
    apiFetch<AuthUser>("/api/auth/me")
      .then((me) => {
        if (active) {
          setUser(me);
          void refreshCartCount();
        }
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
  }, [initialUser, refreshCartCount]);

  const login = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      const res = await apiFetch<{ user: AuthUser; csrfToken?: string }>("/api/auth/login", {
        method: "POST",
        body: { email, password },
        idempotent: false,
      });
      if (res.csrfToken) setInMemoryCsrfToken(res.csrfToken);
      setUser(res.user);
      await refreshCartCount();
      return res.user;
    },
    [refreshCartCount],
  );

  const register = useCallback(
    async (fullName: string, email: string, password: string): Promise<AuthUser> => {
      const res = await apiFetch<{ user: AuthUser; csrfToken?: string }>("/api/auth/register", {
        method: "POST",
        body: { full_name: fullName, email, password },
        idempotent: false,
      });
      if (res.csrfToken) setInMemoryCsrfToken(res.csrfToken);
      setUser(res.user);
      await refreshCartCount();
      return res.user;
    },
    [refreshCartCount],
  );

  const logout = useCallback(async () => {
    await apiFetch("/api/auth/logout", {
      method: "POST",
      idempotent: false,
    }).catch(() => null);
    setInMemoryCsrfToken(null);
    setUser(null);
    setCartCount(0);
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

  const isStaff = Boolean(
    user && (user.role === "admin" || user.role === "store_manager" || user.role === "support"),
  );

  return (
    <AuthContext.Provider
      value={{ user, loading, cartCount, refreshCartCount, login, register, logout, hasScope, isStaff }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
