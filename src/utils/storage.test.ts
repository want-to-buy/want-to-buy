import { getAds, addAd, toggleFulfilled, deleteAd } from './storage';
import type { Ad } from '../types';

const STORAGE_KEY = 'want-to-buy-ads';

function makeAd(overrides: Partial<Ad> = {}): Ad {
  return {
    id: 'test-id',
    title: 'Test Ad',
    description: 'Test description',
    category: 'other',
    budget: '1000',
    contact: 'test@test.com',
    location: 'Test City',
    urgency: 'medium',
    createdAt: new Date().toISOString(),
    isFulfilled: false,
    ...overrides,
  };
}

describe('storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('getAds', () => {
    it('returns sample ads and saves them when storage is empty', () => {
      const ads = getAds();
      expect(ads.length).toBeGreaterThan(0);
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    });

    it('returns sample ads when stored JSON is corrupted', () => {
      localStorage.setItem(STORAGE_KEY, '{not valid json');
      const ads = getAds();
      expect(ads.length).toBeGreaterThan(0);
    });

    it('returns valid stored ads', () => {
      const ad = makeAd({ id: 'custom-1' });
      localStorage.setItem(STORAGE_KEY, JSON.stringify([ad]));
      const ads = getAds();
      expect(ads).toHaveLength(1);
      expect(ads[0].id).toBe('custom-1');
    });

    it('filters out invalid entries but keeps valid ones', () => {
      const valid = makeAd({ id: 'valid-1' });
      localStorage.setItem(STORAGE_KEY, JSON.stringify([valid, { invalid: true }, null]));
      const ads = getAds();
      expect(ads).toHaveLength(1);
      expect(ads[0].id).toBe('valid-1');
    });

    it('returns sample ads when stored value is not an array', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ foo: 'bar' }));
      const ads = getAds();
      expect(ads.length).toBeGreaterThan(0);
    });
  });

  describe('addAd', () => {
    it('creates a new ad with id, createdAt and isFulfilled=false', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([]));
      const created = addAd({
        title: 'New Ad',
        description: 'Desc',
        category: 'books',
        budget: '500',
        contact: 'me',
        location: 'City',
        urgency: 'low',
      });
      expect(created.id).toBeTruthy();
      expect(created.isFulfilled).toBe(false);
      expect(created.createdAt).toBeTruthy();
      const stored = getAds();
      expect(stored).toHaveLength(1);
      expect(stored[0].title).toBe('New Ad');
    });
  });

  describe('toggleFulfilled', () => {
    it('flips isFulfilled of the matching ad', () => {
      const ad = makeAd({ id: 'toggle-1', isFulfilled: false });
      localStorage.setItem(STORAGE_KEY, JSON.stringify([ad]));
      toggleFulfilled('toggle-1');
      expect(getAds()[0].isFulfilled).toBe(true);
      toggleFulfilled('toggle-1');
      expect(getAds()[0].isFulfilled).toBe(false);
    });

    it('does nothing when id is unknown', () => {
      const ad = makeAd({ id: 'existing', isFulfilled: false });
      localStorage.setItem(STORAGE_KEY, JSON.stringify([ad]));
      toggleFulfilled('unknown');
      expect(getAds()[0].isFulfilled).toBe(false);
    });
  });

  describe('deleteAd', () => {
    it('removes the ad with matching id', () => {
      const a = makeAd({ id: 'a' });
      const b = makeAd({ id: 'b' });
      localStorage.setItem(STORAGE_KEY, JSON.stringify([a, b]));
      deleteAd('a');
      expect(getAds()).toHaveLength(1);
      expect(getAds()[0].id).toBe('b');
    });
  });
});
