'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';

type SidebarContextType = {
  isCollapsed: boolean;
  setIsCollapsed: (value: boolean | ((prev: boolean) => boolean)) => void;
  toggleSidebar: () => void;
  isMobile: boolean;
  isMobileOpen: boolean;
  setIsMobileOpen: (value: boolean | ((prev: boolean) => boolean)) => void;
  toggleMobile: () => void;
  closeMobile: () => void;
};

const SidebarContext = createContext<SidebarContextType | undefined>(undefined);

export const SIDEBAR_COLLAPSED_COOKIE = 'sidebarCollapsed';

/**
 * `initialCollapsed` comes from the cookie on the server, so the first render already matches the
 * saved preference: no expanded-to-collapsed flash and no hydration mismatch.
 */
export function SidebarProvider({
  children,
  initialCollapsed,
}: {
  children: React.ReactNode;
  initialCollapsed?: boolean;
}) {
  // Without the cookie (first visit since it was added), fall back to the older localStorage
  // value once; the cookie written below makes every later load match the server.
  const [isCollapsed, setIsCollapsed] = useState(() => {
    if (initialCollapsed !== undefined) return initialCollapsed;
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_COOKIE) === '1';
    } catch {
      return false;
    }
  });
  const [isMobile, setIsMobile] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  // Screen size breakpoint detection (dynamic mobile/tablet/desktop)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const updateMobileState = () => {
      const mobile = mq.matches;
      setIsMobile(mobile);
      // If expanding to desktop, close mobile drawer automatically
      if (!mobile) {
        setIsMobileOpen(false);
      }
    };

    updateMobileState();
    mq.addEventListener('change', updateMobileState);
    return () => mq.removeEventListener('change', updateMobileState);
  }, []);

  // Persist desktop collapse preference to localStorage and the cookie the server reads
  useEffect(() => {
    if (isMobile) return;
    const value = isCollapsed ? '1' : '0';
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_COOKIE, value);
    } catch {
      // Ignore write errors
    }
    document.cookie = `${SIDEBAR_COLLAPSED_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax`;
  }, [isCollapsed, isMobile]);

  const toggleSidebar = useCallback(() => {
    setIsCollapsed(prev => !prev);
  }, []);

  const toggleMobile = useCallback(() => {
    setIsMobileOpen(prev => !prev);
  }, []);

  const closeMobile = useCallback(() => {
    setIsMobileOpen(false);
  }, []);

  // Keyboard shortcut listener (Cmd+B / Ctrl+B and Escape)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Ignore if user is currently typing in an input, textarea, or contentEditable element
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.getAttribute('role') === 'textbox')
      ) {
        return;
      }

      // Cmd+B or Ctrl+B
      if ((event.metaKey || event.ctrlKey) && (event.key === 'b' || event.key === 'B')) {
        event.preventDefault();
        if (isMobile) {
          setIsMobileOpen(prev => !prev);
        } else {
          setIsCollapsed(prev => !prev);
        }
      }

      // Escape key to close mobile drawer
      if (event.key === 'Escape' && isMobileOpen) {
        event.preventDefault();
        setIsMobileOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobile, isMobileOpen]);

  const value = useMemo(
    () => ({
      isCollapsed,
      setIsCollapsed,
      toggleSidebar,
      isMobile,
      isMobileOpen,
      setIsMobileOpen,
      toggleMobile,
      closeMobile,
    }),
    [isCollapsed, toggleSidebar, isMobile, isMobileOpen, toggleMobile, closeMobile]
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export function useSidebar() {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider');
  }
  return context;
}

export function useOptionalSidebar() {
  return useContext(SidebarContext);
}
