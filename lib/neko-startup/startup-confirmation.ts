// Private display handoff between the separately loaded extension entrypoints.
export const STARTUP_CONFIRMATION_EVENT = 'gentle-pi:startup-confirmation';

export type StartupConfirmation = {
  sessionId: string;
  profile: string;
  provider: string;
  modelId: string;
  effort?: string;
};

export type StartupConfirmationOffer = StartupConfirmation & {
  /** Claim once, then report whether this exact summary made the first frame. */
  accept(): ((painted: boolean) => void) | undefined;
};

// Only an accepted offer waits. Never make the serial session_start handlers
// wait for one another or for the asynchronous header snapshot/render.
export function offerStartupConfirmation(
  identity: StartupConfirmation,
  emit: (offer: StartupConfirmationOffer) => void,
  fallback: () => void,
) {
  let state: 'offered' | 'accepted' | 'settled' = 'offered';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (painted: boolean) => {
    if (state === 'settled') return;
    state = 'settled';
    clearTimeout(timer);
    if (!painted) fallback();
  };
  const offer: StartupConfirmationOffer = { ...identity, accept() {
    if (state !== 'offered') return;
    state = 'accepted';
    timer = setTimeout(() => settle(false), 500);
    return settle;
  } };
  try { emit(offer); }
  finally { if (state === 'offered') settle(false); }
}

export function isStartupConfirmationOffer(value: unknown): value is StartupConfirmationOffer {
  if (!value || typeof value !== 'object') return false;
  const { sessionId, profile, provider, modelId, effort, accept } = value as Partial<StartupConfirmationOffer>;
  return typeof sessionId === 'string' && typeof profile === 'string' && typeof provider === 'string' &&
    typeof modelId === 'string' && (effort === undefined || typeof effort === 'string') && typeof accept === 'function';
}
