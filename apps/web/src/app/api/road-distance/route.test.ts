import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  roadDistanceMetres: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createAnonClient: () => ({ auth: { getUser: mocks.getUser } }),
  createServiceClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@drivers/shared', async (original) => ({
  ...(await original<typeof import('@drivers/shared')>()),
  roadDistanceMetres: mocks.roadDistanceMetres,
}));

import { POST } from './route';

const trip = { pickup: { lat: -33.57, lng: 18.49 }, dropoff: { lat: -33.6, lng: 18.47 } };
const call = (body: unknown, token: string | null = 'jwt') =>
  POST(
    new Request('http://localhost/api/road-distance', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.roadDistanceMetres.mockResolvedValue(4200);
});

describe('POST /api/road-distance', () => {
  it('needs a signed-in rider', async () => {
    expect((await call(trip, null)).status).toBe(401);
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new Error('bad jwt') });
    expect((await call(trip)).status).toBe(401);
    expect(mocks.roadDistanceMetres).not.toHaveBeenCalled();
  });

  it('refuses bad points', async () => {
    expect((await call({ pickup: { lat: 'x', lng: 1 }, dropoff: trip.dropoff })).status).toBe(400);
    expect((await call({ pickup: { lat: 91, lng: 1 }, dropoff: trip.dropoff })).status).toBe(400);
  });

  it('works the distance out on the server and saves it', async () => {
    const res = await call(trip);
    expect(await res.json()).toEqual({ distance_m: 4200 });
    expect(mocks.rpc).toHaveBeenCalledWith('save_road_distance', {
      p_pickup_lat: -33.57,
      p_pickup_lng: 18.49,
      p_dropoff_lat: -33.6,
      p_dropoff_lng: 18.47,
      p_distance_m: 4200,
    });
  });

  it('answers null when routing is down or the database refuses the figure', async () => {
    mocks.roadDistanceMetres.mockResolvedValueOnce(null);
    expect(await (await call(trip)).json()).toEqual({ distance_m: null });
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await (await call(trip)).json()).toEqual({ distance_m: null });
  });
});
