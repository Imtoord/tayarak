'use client';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { type Actor, WebSession } from './web-session.mjs';

type Shared = { session: WebSession; actor: Actor | null; setActor: (actor: Actor | null) => void };
const Context = createContext<Shared | null>(null);

/** One in-memory session for the whole portal, so moving between screens does
 * not ask for the password again. Nothing is written to browser storage: a
 * reload or a closed tab still signs the person out. */
export default function SessionProvider({ children }: { children: ReactNode }) {
  const session = useRef<WebSession>(null);
  session.current ??= new WebSession();
  const [actor, setActor] = useState<Actor | null>(null);
  useEffect(() => {
    if (!actor) return;
    const timer = setInterval(() => { if (!session.current?.authenticated) setActor(null); }, 5000);
    return () => clearInterval(timer);
  }, [actor]);
  const value = useMemo(() => ({ session: session.current!, actor, setActor }), [actor]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useSharedSession() {
  const value = useContext(Context);
  if (!value) throw new Error('SessionProvider is required');
  return value;
}
