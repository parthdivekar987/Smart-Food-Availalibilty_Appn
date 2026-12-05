import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface GuestIdentity {
  email: string;
  name?: string;
  marketingOptIn: boolean;
}

interface GuestProfileState extends Partial<GuestIdentity> {
  /** When the guest last confirmed their details (a fresh confirmation is asked for each visit) */
  confirmedAt: number | null;
  saveIdentity: (identity: GuestIdentity) => void;
  /** Valid for one check-in flow (scan → seated); expires so the next visit asks again */
  hasFreshConfirmation: () => boolean;
}

const CONFIRMATION_TTL_MS = 15 * 60 * 1000;

export const useGuestProfileStore = create<GuestProfileState>()(
  persist(
    (set, get) => ({
      email: undefined,
      name: undefined,
      marketingOptIn: false,
      confirmedAt: null,
      saveIdentity: (identity) => set({ ...identity, confirmedAt: Date.now() }),
      hasFreshConfirmation: () => {
        const { confirmedAt, email } = get();
        return !!email && !!confirmedAt && Date.now() - confirmedAt < CONFIRMATION_TTL_MS;
      },
    }),
    { name: 'restaurant-guest-profile' }
  )
);
