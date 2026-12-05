import axiosClient from './axiosClient';

export interface GuestContactRow {
  id: string;
  email: string;
  name: string | null;
  marketingOptIn: boolean;
  optInAt: string | null;
  optOutAt: string | null;
  visitCount: number;
  lastVisitAt: string | null;
  createdAt: string;
}

export interface GuestListResponse {
  data: GuestContactRow[];
  summary: { total: number; optedIn: number };
  pagination: { total: number; page: number; limit: number; totalPages: number };
}

export interface OfferResult {
  mode: 'test' | 'all';
  sent: number;
  failed: number;
  recipients: number;
}

export const guestsApi = {
  list: (params: { search?: string; optIn?: 'true' | 'false'; page?: number; limit?: number }) =>
    axiosClient.get('/guests', { params }) as unknown as Promise<GuestListResponse>,

  /** Downloads all guests as a CSV file */
  exportCsv: async () => {
    const blob = (await axiosClient.get('/guests/export', { responseType: 'blob' })) as unknown as Blob;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `guests-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  sendOffer: (data: { subject: string; message: string; testTo?: string }) =>
    axiosClient.post('/guests/offers', data, { timeout: 5 * 60 * 1000 }) as unknown as Promise<OfferResult>,
};
