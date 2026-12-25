import {
  paiseToRupees,
  rupeesToPaise,
  type AddressDto,
  type Allergen,
  type CreateAddressInput,
  type ProfileDto,
  type UpdateAddressInput,
  type UpdateProfileInput,
} from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';
import type { Address, Prisma } from '../../generated/prisma/client.js';
import { AppError, notFound } from '../../lib/errors.js';
import { haversineKm } from '../../lib/geo.js';
import { getCityCentroids, MAX_DISTANCE_FROM_CITY_CENTRE_KM } from '../catalog/city-centroids.js';

type Tx = Prisma.TransactionClient;

// ─────────────── Profile ───────────────

export async function getProfile(prisma: PrismaClient | Tx, userId: string): Promise<ProfileDto> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true, allergens: { select: { allergenCode: true } } },
  });
  if (!user) throw notFound('User not found');
  const { profile } = user;
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    isEvalAccount: profile?.isEvalAccount ?? false,
    onboarded: Boolean(profile?.onboardedAt),
    city: profile?.city ?? null,
    diet: profile?.diet ?? null,
    allergens: user.allergens.map((a) => a.allergenCode as Allergen).sort(),
    budgetRupees: profile?.budgetPaise == null ? null : paiseToRupees(profile.budgetPaise),
    maxSpiceLevel: profile?.maxSpiceLevel ?? null,
    preferredCuisines: profile?.preferredCuisines ?? [],
    profileVersion: profile?.profileVersion ?? null,
  };
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

/**
 * Creates the profile on first call (onboarding) or applies a partial update.
 * Any change that affects ORDER SAFETY (diet, allergens, budget, city) bumps
 * `profileVersion`, which automatically invalidates outstanding order confirmations.
 */
export async function updateProfile(
  prisma: PrismaClient,
  userId: string,
  input: UpdateProfileInput,
): Promise<ProfileDto> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.userProfile.findUnique({ where: { userId } });
    const currentAllergens = (await tx.userAllergen.findMany({ where: { userId } })).map(
      (a) => a.allergenCode,
    );

    if (input.name !== undefined) {
      await tx.user.update({ where: { id: userId }, data: { name: input.name } });
    }

    const budgetPaise =
      input.budgetRupees === undefined
        ? undefined
        : input.budgetRupees === null
          ? null
          : rupeesToPaise(input.budgetRupees);
    const allergensChanged =
      input.allergens !== undefined && !sameSet(input.allergens, currentAllergens);

    if (allergensChanged) {
      await tx.userAllergen.deleteMany({ where: { userId } });
      await tx.userAllergen.createMany({
        data: input.allergens!.map((allergenCode) => ({ userId, allergenCode })),
      });
    }

    if (!existing) {
      if (!input.city || !input.diet) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Choose a city and a diet to complete your profile',
          {
            missing: [!input.city && 'city', !input.diet && 'diet'].filter(Boolean),
          },
        );
      }
      await tx.userProfile.create({
        data: {
          userId,
          city: input.city,
          diet: input.diet,
          budgetPaise: budgetPaise ?? null,
          maxSpiceLevel: input.maxSpiceLevel ?? null,
          preferredCuisines: input.preferredCuisines ?? [],
          onboardedAt: new Date(),
        },
      });
    } else {
      const safetyRelevantChange =
        allergensChanged ||
        (input.diet !== undefined && input.diet !== existing.diet) ||
        (input.city !== undefined && input.city !== existing.city) ||
        (budgetPaise !== undefined && budgetPaise !== existing.budgetPaise);

      await tx.userProfile.update({
        where: { userId },
        data: {
          city: input.city,
          diet: input.diet,
          budgetPaise,
          maxSpiceLevel: input.maxSpiceLevel,
          preferredCuisines: input.preferredCuisines,
          ...(safetyRelevantChange ? { profileVersion: { increment: 1 } } : {}),
        },
      });
    }
    return getProfile(tx, userId);
  });
}

// ─────────────── Addresses ───────────────

function toAddressDto(address: Address): AddressDto {
  return {
    id: address.id,
    label: address.label,
    line1: address.line1,
    line2: address.line2,
    area: address.area,
    city: address.city,
    pincode: address.pincode,
    lat: address.lat,
    lng: address.lng,
    isDefault: address.isDefault,
  };
}

export async function listAddresses(prisma: PrismaClient, userId: string): Promise<AddressDto[]> {
  const addresses = await prisma.address.findMany({
    where: { userId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  return addresses.map(toAddressDto);
}

async function assertCoordinatesInCity(
  prisma: PrismaClient,
  city: CreateAddressInput['city'],
  lat: number | null | undefined,
  lng: number | null | undefined,
): Promise<void> {
  if (lat == null || lng == null) return;
  const centre = (await getCityCentroids(prisma)).get(city);
  if (centre && haversineKm(centre, { lat, lng }) > MAX_DISTANCE_FROM_CITY_CENTRE_KM) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `That location is outside our ${city} delivery area`,
    );
  }
}

/** Delivery location changes can change ETAs and totals, so they also invalidate confirmations. */
async function bumpProfileVersion(tx: Tx, userId: string): Promise<void> {
  await tx.userProfile.updateMany({
    where: { userId },
    data: { profileVersion: { increment: 1 } },
  });
}

/** Loads an address only if it belongs to the user; otherwise 404 (we never reveal other users' ids). */
async function findOwnedAddress(
  tx: Tx | PrismaClient,
  userId: string,
  addressId: string,
): Promise<Address> {
  const address = await tx.address.findFirst({ where: { id: addressId, userId } });
  if (!address) throw notFound('Address not found');
  return address;
}

export async function createAddress(
  prisma: PrismaClient,
  userId: string,
  input: CreateAddressInput,
): Promise<AddressDto> {
  await assertCoordinatesInCity(prisma, input.city, input.lat, input.lng);
  return prisma.$transaction(async (tx) => {
    const isFirst = (await tx.address.count({ where: { userId } })) === 0;
    const makeDefault = isFirst || input.isDefault === true;
    if (makeDefault) {
      await tx.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
      await bumpProfileVersion(tx, userId);
    }
    const address = await tx.address.create({
      data: {
        userId,
        label: input.label,
        line1: input.line1,
        line2: input.line2 ?? null,
        area: input.area ?? null,
        city: input.city,
        pincode: input.pincode ?? null,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        isDefault: makeDefault,
      },
    });
    return toAddressDto(address);
  });
}

export async function updateAddress(
  prisma: PrismaClient,
  userId: string,
  addressId: string,
  input: UpdateAddressInput,
): Promise<AddressDto> {
  const existing = await findOwnedAddress(prisma, userId, addressId);
  const city = input.city ?? existing.city;
  // Changing the city without new coordinates makes the old coordinates meaningless.
  const coordinatesGiven = input.lat !== undefined || input.lng !== undefined;
  const lat = coordinatesGiven
    ? (input.lat ?? null)
    : input.city && input.city !== existing.city
      ? null
      : existing.lat;
  const lng = coordinatesGiven
    ? (input.lng ?? null)
    : input.city && input.city !== existing.city
      ? null
      : existing.lng;
  await assertCoordinatesInCity(prisma, city, lat, lng);

  return prisma.$transaction(async (tx) => {
    if (input.isDefault === true && !existing.isDefault) {
      await tx.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }
    if (input.isDefault === false && existing.isDefault) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Choose another address as default instead of unsetting this one',
      );
    }
    const updated = await tx.address.update({
      where: { id: existing.id },
      data: {
        label: input.label,
        line1: input.line1,
        line2: input.line2,
        area: input.area,
        city,
        pincode: input.pincode,
        lat,
        lng,
        isDefault: input.isDefault ?? existing.isDefault,
      },
    });
    if (updated.isDefault) await bumpProfileVersion(tx, userId);
    return toAddressDto(updated);
  });
}

export async function deleteAddress(
  prisma: PrismaClient,
  userId: string,
  addressId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const existing = await findOwnedAddress(tx, userId, addressId);
    await tx.address.delete({ where: { id: existing.id } });
    if (existing.isDefault) {
      // Promote the most recently added remaining address, if any.
      const next = await tx.address.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      await bumpProfileVersion(tx, userId);
    }
  });
}
