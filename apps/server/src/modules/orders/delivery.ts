import type { City, DeliveryAddressDto } from '@twiggy/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Coordinates } from '../catalog/city-centroids.js';

/**
 * Where an order goes. It comes ONLY from the user's saved profile — never from a request,
 * a tool argument or restaurant text. Without a saved address in the delivery city (e.g.
 * evaluation accounts) the order is delivered to the city centre and the ETA uses the centroid.
 */
export async function resolveDelivery(
  db: Prisma.TransactionClient,
  userId: string,
  city: City,
  centroid: Coordinates,
): Promise<{ address: DeliveryAddressDto; location: Coordinates }> {
  const saved = await db.address.findFirst({ where: { userId, isDefault: true, city } });
  if (!saved) {
    return {
      address: {
        label: 'City centre',
        line1: `${city} city centre (no saved address)`,
        line2: null,
        area: null,
        city,
        pincode: null,
        exactLocation: false,
      },
      location: centroid,
    };
  }
  const exact = saved.lat != null && saved.lng != null;
  return {
    address: {
      label: saved.label,
      line1: saved.line1,
      line2: saved.line2,
      area: saved.area,
      city: saved.city,
      pincode: saved.pincode,
      exactLocation: exact,
    },
    location: exact ? { lat: saved.lat!, lng: saved.lng! } : centroid,
  };
}
