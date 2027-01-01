import { getAds, addAd, toggleFulfilled, deleteAd } from './storage';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const mockAd = {
  id: '1',
  title: 'Test',
  description: 'Desc',
  category: 'other',
  budget: '100',
  contact: '123',
  location: 'City',
  urgency: 'low',
  createdAt: new Date().toISOString(),
  isFulfilled: false,
};

describe('storage API', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('getAds fetches data from /api/ads', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => [mockAd],
    } as Response);

    const result = await getAds();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/ads',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('Test');
  });

  it('addAd sends POST request', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => mockAd,
    } as Response);

    const result = await addAd({
      title: 'Test',
      description: 'Desc',
      category: 'other',
      budget: '100',
      contact: '123',
      location: 'City',
      urgency: 'low',
    });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/ads',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result.id).toBe('1');
  });

  it('toggleFulfilled sends PATCH request', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({}));
    await toggleFulfilled('123');
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/ads/123/toggle',
      expect.objectContaining({ method: 'PATCH' }),
    );
  });

  it('deleteAd sends DELETE request', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await deleteAd('123');
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/ads/123',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});
