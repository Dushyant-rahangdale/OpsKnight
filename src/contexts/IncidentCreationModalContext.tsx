'use client';

import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';

type OpenOptions = {
  serviceId?: string;
  templateId?: string;
};

type IncidentCreationModalContextType = {
  isOpen: boolean;
  openOptions: OpenOptions | null;
  openCreateIncident: (options?: OpenOptions) => void;
  closeCreateIncident: () => void;
};

const defaultContextValue: IncidentCreationModalContextType = {
  isOpen: false,
  openOptions: null,
  openCreateIncident: () => {},
  closeCreateIncident: () => {},
};

const IncidentCreationModalContext =
  createContext<IncidentCreationModalContextType>(defaultContextValue);

export function IncidentCreationModalProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [openOptions, setOpenOptions] = useState<OpenOptions | null>(null);

  const openCreateIncident = useCallback((options?: OpenOptions) => {
    setOpenOptions(options || null);
    setIsOpen(true);
  }, []);

  // Deep link from /incidents/create?template=&serviceId=: open once, then drop the params.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname !== '/incidents' && url.pathname !== '/') return;
    if (url.searchParams.get('create') !== '1') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is only readable on the client after mount
    openCreateIncident({
      templateId: url.searchParams.get('createTemplateId') ?? undefined,
      serviceId: url.searchParams.get('createServiceId') ?? undefined,
    });
    ['create', 'createTemplateId', 'createServiceId'].forEach(key => url.searchParams.delete(key));
    window.history.replaceState(window.history.state, '', url);
  }, [openCreateIncident]);

  const closeCreateIncident = useCallback(() => {
    setIsOpen(false);
    setOpenOptions(null);
  }, []);

  return (
    <IncidentCreationModalContext.Provider
      value={{ isOpen, openOptions, openCreateIncident, closeCreateIncident }}
    >
      {children}
    </IncidentCreationModalContext.Provider>
  );
}

export function useCreateIncidentModal() {
  return useContext(IncidentCreationModalContext);
}
