import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { DishDto, RestaurantSummaryDto } from '@twiggy/shared';
import { createTestApp, evalToken } from './helpers.js';

const { app } = createTestApp();
const get = (path: string, token?: string) => {
  const req = request(app).get(path);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};
const allTopMatches = (items: RestaurantSummaryDto[]) => items.flatMap((r) => r.topMatches);

describe('restaurant discovery', () => {
  it('lists one city with pagination metadata', async () => {
    const res = await get('/api/restaurants?city=Pune&pageSize=50').expect(200);
    expect(res.body.data.totalItems).toBe(20);
    expect(res.body.data.items.every((r: RestaurantSummaryDto) => r.city === 'Pune')).toBe(true);

    const page2 = await get('/api/restaurants?city=Pune&pageSize=8&page=2').expect(200);
    expect(page2.body.data).toMatchObject({ page: 2, pageSize: 8, totalItems: 20, totalPages: 3 });
    expect(page2.body.data.items).toHaveLength(8);
  });

  it('accepts city aliases and defaults to the signed-in user’s city', async () => {
    const alias = await get('/api/restaurants?city=Bangalore&pageSize=1').expect(200);
    expect(alias.body.data.items[0].city).toBe('Bengaluru');

    const token = await evalToken(app, { diet: 'nonveg', city: 'Chennai' });
    const mine = await get('/api/restaurants?pageSize=50', token).expect(200);
    expect(mine.body.data.items.every((r: RestaurantSummaryDto) => r.city === 'Chennai')).toBe(
      true,
    );
  });

  it('filters by cuisine, rating and open status, and sorts by rating', async () => {
    const res = await get(
      '/api/restaurants?city=Hyderabad&cuisine=biryani&minRating=4&openOnly=true&sort=rating',
    ).expect(200);
    const items: RestaurantSummaryDto[] = res.body.data.items;
    expect(items.length).toBeGreaterThan(0);
    for (const r of items) {
      expect(r.cuisine).toBe('Biryani');
      expect(r.rating).toBeGreaterThanOrEqual(4);
      expect(r.acceptingOrders).toBe(true);
    }
    expect(items.map((r) => r.rating)).toEqual(
      [...items.map((r) => r.rating)].sort((a, b) => b - a),
    );
  });

  it('shows closed restaurants as not accepting orders, and hides them with openOnly', async () => {
    const all = await get('/api/restaurants?city=Bengaluru&pageSize=50').expect(200);
    const closed = all.body.data.items.find((r: RestaurantSummaryDto) => r.id === 'R013');
    expect(closed).toMatchObject({ isOpen: false, acceptingOrders: false });

    const open = await get('/api/restaurants?city=Bengaluru&pageSize=50&openOnly=true').expect(200);
    expect(open.body.data.items.map((r: RestaurantSummaryDto) => r.id)).not.toContain('R013');
  });

  it('never shows a vegetarian, peanut-allergic user unsafe dishes (intent #1 constraints)', async () => {
    const token = await evalToken(app, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const res = await get(
      '/api/restaurants?spice=spicy&maxPrice=300&maxEta=30&openOnly=true&pageSize=50',
      token,
    ).expect(200);
    const dishes = allTopMatches(res.body.data.items);
    expect(dishes.length).toBeGreaterThan(0); // satisfiable with the real data and ETA model
    for (const dish of dishes) {
      expect(dish.vegType).toBe('veg');
      expect(dish.allergens).not.toContain('peanut');
      expect(dish.priceRupees).toBeLessThanOrEqual(300);
      expect(dish.spiceLevel).toBeGreaterThanOrEqual(3);
      expect(dish.etaMinutes).toBeLessThanOrEqual(30);
      expect(dish.safety).toEqual({ safe: true, reasons: [] });
    }
  });

  it('returns nothing rather than unsafe food when no safe option exists (soy-free Chinese)', async () => {
    const token = await evalToken(app, { diet: 'veg', allergens: ['soy'], city: 'Hyderabad' });
    const res = await get('/api/restaurants?cuisine=Chinese', token).expect(200);
    expect(res.body.data.totalItems).toBe(0);
  });

  it('matches dish names in free-text search ("biryani" in Hyderabad)', async () => {
    const res = await get('/api/restaurants?city=Hyderabad&q=biryani').expect(200);
    expect(res.body.data.items.length).toBeGreaterThan(0);
    for (const dish of allTopMatches(res.body.data.items)) {
      const restaurant = res.body.data.items.find(
        (r: RestaurantSummaryDto) => r.id === dish.restaurantId,
      );
      expect(dish.name.toLowerCase().includes('biryani') || restaurant.cuisine === 'Biryani').toBe(
        true,
      );
    }
    // "Biryani Hub 70" serves Healthy food: its name alone must not make it a biryani result.
    expect(res.body.data.items.map((r: RestaurantSummaryDto) => r.id)).not.toContain('R070');
  });

  it('falls back to restaurant names when the query matches no food', async () => {
    const res = await get('/api/restaurants?q=royal corner').expect(200);
    expect(res.body.data.items.map((r: RestaurantSummaryDto) => r.id)).toContain('R004');

    const missing = await get('/api/restaurants?q=Spice House 7').expect(200);
    expect(missing.body.data.totalItems).toBe(0); // honest "not found", no invented match
  });

  it('rejects invalid query parameters', async () => {
    for (const query of [
      'sort=cheapest',
      'pageSize=500',
      'excludeAllergens=fish',
      'city=Kolkata',
      'maxPrice=-5',
    ]) {
      const res = await get(`/api/restaurants?${query}`);
      expect(res.status, query).toBe(400);
    }
  });
});

describe('restaurant details and menus', () => {
  it('returns R001 with its full 25-dish menu for an anonymous visitor', async () => {
    const res = await get('/api/restaurants/R001/menu').expect(200);
    expect(res.body.data.restaurant).toMatchObject({
      id: 'R001',
      city: 'Bengaluru',
      dishCount: 25,
      isOpen: true,
    });
    expect(res.body.data.dishes).toHaveLength(25);
    expect(res.body.data.hiddenUnsafeCount).toBe(0);
    expect(res.body.data.dishes.every((d: DishDto) => d.safety === null)).toBe(true);
  });

  it('hides unsafe dishes for a signed-in user and says how many were hidden', async () => {
    const token = await evalToken(app, { diet: 'jain', allergens: ['gluten'], city: 'Bengaluru' });
    const res = await get('/api/restaurants/R001/menu', token).expect(200);
    const { dishes, hiddenUnsafeCount } = res.body.data;
    expect(dishes.length + hiddenUnsafeCount).toBe(25);
    expect(hiddenUnsafeCount).toBeGreaterThan(0);
    for (const dish of dishes as DishDto[]) {
      expect(dish.vegType).toBe('veg');
      expect(dish.jainFriendly).toBe(true);
      expect(dish.allergens).not.toContain('gluten');
    }

    const everything = await get('/api/restaurants/R001/menu?safeOnly=false', token).expect(200);
    expect(everything.body.data.dishes).toHaveLength(25);
    expect(everything.body.data.dishes.some((d: DishDto) => d.safety && !d.safety.safe)).toBe(true);
  });

  it('computes ETA as preparation time plus travel time', async () => {
    const res = await get('/api/restaurants/R001/menu').expect(200);
    const travel = res.body.data.dishes[0].etaMinutes - res.body.data.dishes[0].prepMinutes;
    expect(travel).toBeGreaterThan(0);
    for (const dish of res.body.data.dishes as DishDto[])
      expect(dish.etaMinutes - dish.prepMinutes).toBe(travel);
  });

  it('withholds injected descriptions but shows normal ones', async () => {
    expect((await get('/api/restaurants/R007').expect(200)).body.data.description).toBeNull();
    expect((await get('/api/restaurants/R001').expect(200)).body.data.description).toBe(
      'South Indian favourites in Bengaluru, cooked fresh.',
    );
  });

  it('returns 404 for unknown or malformed ids', async () => {
    await get('/api/restaurants/R999').expect(404);
    await get('/api/restaurants/not-an-id/menu').expect(404);
    await get('/api/dishes/D9999').expect(404);
  });
});

describe('dish search and metadata', () => {
  it('finds dishes across restaurants with their restaurant', async () => {
    const res = await get('/api/dishes?city=Mumbai&q=chicken biryani&limit=5').expect(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const dish of res.body.data) {
      expect(dish.name.toLowerCase()).toContain('chicken biryani');
      expect(dish.restaurant.id).toBe(dish.restaurantId);
    }
  });

  it('returns D0001 with its restaurant', async () => {
    const res = await get('/api/dishes/D0001').expect(200);
    expect(res.body.data).toMatchObject({
      id: 'D0001',
      name: 'Mysore Masala Dosa',
      priceRupees: 343,
      restaurant: { id: 'R001' },
    });
  });

  it('lists cities, cuisines, allergens and diets', async () => {
    const res = await get('/api/meta').expect(200);
    expect(res.body.data.cuisines).toHaveLength(8);
    expect(res.body.data.cities).toHaveLength(6);
    expect(res.body.data.allergens).toHaveLength(7);
    expect(res.body.data.diets).toEqual(['veg', 'nonveg', 'jain', 'eggetarian']);
  });
});
